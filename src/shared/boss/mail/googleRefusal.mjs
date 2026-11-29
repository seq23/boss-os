/**
 * GOOGLE'S OWN REASON, AND WHEN TO WAIT IT OUT (29 Nov 2026).
 *
 * Simone's invitations duty read "West Peek inbox (Gmail answered 400)": Google had put the cause in
 * the response body (`error.status`, `error.errors[].reason`, `error.message`) and the duty threw it
 * away, so her email and the repair job it opened carried a number where a reason belonged, and a
 * rate limit could not be told from a mailbox that cannot be read. Toni's mailbox read had the same
 * two faults; #636 fixed its waiting and this module is that rule, MOVED here (not copied) so the
 * Worker and the Mac read Google's refusals one way.
 *
 * Pure, no node imports: the Worker and the Mac both load it. Pinned by
 * scripts/validate/a-refusal-carries-its-reason.mjs and tests/boss/invitations.test.ts.
 */

/** Tries per Gmail read, the first included (#636). */
export const GMAIL_TRIES = 5;

const RATE = /^(?:rateLimitExceeded|userRateLimitExceeded)$/;
const PERMISSION = /^(?:insufficientPermissions|forbidden|authError|unauthorized_client|access_denied|invalid_grant|PERMISSION_DENIED|UNAUTHENTICATED)$/;
const MAILBOX = /^(?:failedPrecondition|FAILED_PRECONDITION|notFound|NOT_FOUND|invalidArgument|INVALID_ARGUMENT|mailboxNotFound)$/;
/** A sentence is bounded, and anything that looks like a token or a key is cut out of it. */
const MAX_WORDS = 240;
const SECRET_SHAPES = [/ya29\.[\w.-]+/g, /eyJ[\w-]+\.[\w-]+\.?[\w-]*/g, /-----BEGIN[\s\S]*?(?:-----END[^-]*-----|$)/g, /\b[A-Za-z0-9_-]{40,}\b/g, /Bearer\s+\S+/gi];

const clean = (s) => {
  let out = String(s ?? "").replace(/\s+/g, " ").trim();
  for (const re of SECRET_SHAPES) out = out.replace(re, "[hidden]");
  return out.length > MAX_WORDS ? `${out.slice(0, MAX_WORDS - 1)}…` : out;
};

/** Google's reasons out of an error body (Gmail/Calendar `{error:{status,errors[],message}}` or OAuth `{error, error_description}`). */
export function googleReasons(body) {
  const e = body && typeof body === "object" ? body.error : null;
  if (typeof e === "string") return { reasons: [e], message: clean(body.error_description ?? "") };
  if (!e || typeof e !== "object") return { reasons: [], message: "" };
  const reasons = [e.status, ...(Array.isArray(e.errors) ? e.errors.map((x) => x?.reason) : [])]
    .filter((r) => typeof r === "string" && r).map(String);
  return { reasons: [...new Set(reasons)], message: clean(e.message ?? "") };
}

const PLAIN = {
  transient: "Google was busy and asked us to slow down",
  permission: "Google refused Boss OS permission to read it",
  mailbox: "Google says that mailbox cannot be read as asked",
  other: "Google refused the read",
};

/**
 * One refusal read into a kind and a sentence.
 *   kind: transient (429, 403 rate limit, 5xx) · permission (401, 403 other, OAuth refusals)
 *         · mailbox (400 failedPrecondition / invalid argument, 404) · other
 *   reason: Google's own reason codes joined, or "" when the body carried none
 *   detail: Google's reason and message, bounded, never a token or a key ("" when none)
 *   says:   "<service> answered <status>[: <detail>]" — the line the duty records
 *   plain:  plain words for her email (no code words)
 */
export function googleRefusal(status, body, service = "Gmail") {
  const { reasons, message } = googleReasons(body);
  const n = Number(status) || 0;
  let kind = "other";
  if (n === 429 || n >= 500 || (n === 403 && reasons.some((r) => RATE.test(r)))) kind = "transient";
  else if (n === 401 || n === 403 || reasons.some((r) => PERMISSION.test(r))) kind = "permission";
  else if (n === 404 || (n === 400 && (reasons.some((r) => MAILBOX.test(r)) || reasons.length === 0))) kind = "mailbox";
  const reason = reasons.join(", ");
  const detail = clean([reason, message].filter(Boolean).join(" — "));
  return { kind, status: n, reason, detail, says: `${service} answered ${n}${detail ? `: ${detail}` : " with no reason given"}`, plain: PLAIN[kind] };
}

/** Read a refused Response's body once (a clone, so the caller may still read it) as JSON, or null. */
export async function refusalBody(response) {
  try { return await response.clone().json(); } catch { return null; }
}

/**
 * GMAIL'S "SLOW DOWN" (#636, 29 Nov 2026): Google's answer to 429, to a 403 whose reason is a rate
 * limit, and to a 5xx is to wait and retry with exponential backoff (Retry-After when given). Any other
 * refusal is final at once. Milliseconds to wait, or null when this refusal is not waited out.
 */
export async function retryDelayMs(response, attempt) {
  const r = googleRefusal(response.status, response.status === 403 ? await refusalBody(response) : null);
  if (r.kind !== "transient") return null;
  const after = Number(response.headers.get("retry-after"));
  return Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : Math.min(1000 * 2 ** (attempt - 1), 16_000) + Math.floor(Math.random() * 500);
}
