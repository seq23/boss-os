/**
 * THE SECOND READ (26 Dec 2026, her plan: "Simone fixes the shared tools and Boss OS, and gives a second read on fixes
 * touching private data"). Code reads the pull request from GitHub, one Claude reader with no tool answers the
 * private-data checklist over the whole change, and the Worker (never the reader) decides PASS or FAIL from the answers.
 * The verdict is bound to the commit asked about: the head is checked before and after the read, and again each time
 * the answer is asked for. Anything that cannot be read is a wait or a CANNOT, never a PASS.
 * https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request (the diff media type)
 */
import { PRODUCTION_LANES, claudeSeat, readAnyModel, seatPrompt } from "../lib/any-model.mjs";
import { READER_FLAGS } from "../lib/sealed-mail.mjs";
import { SECOND_CHECKS } from "../../../src/shared/boss/techDoor.mjs";

/** More than this and she cannot say she read all of it. */
export const SECOND_MAX_CHARS = 150_000;
const MAX_FILES = 100;
const MAX_LINES = 3_000;
const READ_TIMEOUT_MS = 8 * 60_000;

const SCHEMA = {
  type: "object", required: ["checks"], additionalProperties: false,
  properties: { checks: { type: "array", items: {
    type: "object", required: ["n", "ok"], additionalProperties: false,
    properties: { n: { type: "integer" }, ok: { type: "boolean" }, note: { type: "string" } },
  } } },
};

export function secondInput(ask, diff) {
  return {
    instruction: [
      "You give the second read on a code change that touches private data. You have no tool.",
      "Answer every numbered check for the whole change. ok is true only when the change does none of what the check names. If you cannot tell, ok is false.",
      "For each check that is not ok, say in note which file and what, in one short sentence, without repeating any personal data or secret.",
      ...SECOND_CHECKS.map((check, i) => `${i + 1}. ${check}`),
    ].join("\n"),
    source: JSON.stringify({ report: { component: ask.component, observed: ask.observed, expected: ask.expected }, diff }),
    json: { schema: SCHEMA },
    maxOutputTokens: 1_500,
  };
}

/** Every check answered once, in the shape asked for, else null. */
export function readChecks(text) {
  let body;
  try { body = JSON.parse(String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return null; }
  if (!body || !Array.isArray(body.checks) || body.checks.length !== SECOND_CHECKS.length) return null;
  const seen = new Set();
  for (const c of body.checks) {
    if (!c || !Number.isInteger(c.n) || c.n < 1 || c.n > SECOND_CHECKS.length || seen.has(c.n) || typeof c.ok !== "boolean") return null;
    seen.add(c.n);
  }
  return body.checks.map((c) => ({ n: c.n, ok: c.ok, ...(typeof c.note === "string" && c.note.trim() ? { note: c.note.trim().slice(0, 200) } : {}) }));
}

/** A review, walked in the chain's own order by the Mac's one walker (claude-api-last), on the two Claude lanes only. */
const SECOND_KIND = "hard_internal";
/** Her Claude seat with every tool taken away, then the capped API, which has none. */
export const secondLanes = {
  claude_seat: (step, input, ctx) => claudeSeat(seatPrompt(input), { env: ctx.env, mac: ctx.mac, model: step.modelId, extraArgs: READER_FLAGS, timeoutMs: READ_TIMEOUT_MS }),
  claude_api: PRODUCTION_LANES.claude_api,
};

/** `{ read, head_sha }`, or `{ code }`: a wait, a failed try, or the reason no verdict can be given. */
export async function secondRead(ask, { gh, lanes = secondLanes, walk = {} }) {
  const path = `repos/seq23/${ask.repo}/pulls/${ask.pr}`;
  const unread = { code: "SECOND_GITHUB_UNAVAILABLE" };
  const pull = async () => {
    const p = JSON.parse(await gh(["api", path, "--method=GET"]));
    if (typeof p?.head?.sha !== "string") throw new Error("no head");
    return p;
  };
  let diff;
  try {
    const p = await pull();
    if (p.base?.repo?.private !== false) return { code: "SECOND_NOT_PUBLIC" };
    if (p.head.sha !== ask.head_sha) return { code: "SECOND_HEAD_MOVED" };
    if (!(p.changed_files <= MAX_FILES && p.additions + p.deletions <= MAX_LINES)) return { code: "SECOND_TOO_LARGE" };
    diff = await gh(["api", path, "--method=GET", "-H", "Accept: application/vnd.github.diff"]);
  } catch {
    return unread;
  }
  if (!diff.trim()) return unread;
  // A file GitHub shows only as "binary" is a file nobody read.
  if (diff.length > SECOND_MAX_CHARS || /^(?:Binary files .* differ|GIT binary patch)$/m.test(diff)) return { code: "SECOND_TOO_LARGE" };
  let answer;
  try {
    answer = await readAnyModel({ ...secondInput(ask, diff), kind: SECOND_KIND, onlyLanes: Object.keys(secondLanes) }, process.env, undefined, { lanes, ...walk });
  } catch {
    return { code: "SECOND_NO_MODEL" };
  }
  if (answer.status === "uncertain") return { code: "SECOND_ANSWER_UNREADABLE" };
  if (answer.status !== "ok") return { code: "SECOND_NO_MODEL" };
  const read = readChecks(answer.text);
  if (!read) return { code: "SECOND_ANSWER_UNREADABLE" };
  try {
    if ((await pull()).head.sha !== ask.head_sha) return { code: "SECOND_HEAD_MOVED" };
  } catch {
    return unread;
  }
  return { read, head_sha: ask.head_sha };
}
