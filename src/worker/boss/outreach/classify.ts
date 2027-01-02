import type { WorkerReadingCredentials } from "../router/freeModel.ts";
import { readJsonObject, type JsonOutput } from "../router/types.ts";
import { API_LANE, CLAUDE_API_POOL, chainFor } from "../../../shared/models/chains.mjs";
import { quotedFrom } from "../../../shared/boss/mail/verbatim.mjs";
interface ReplyMessage {
  id: string;
  headers: Record<string, string>;
  body: string;
}

const classifications = ["auto_reply", "complaint", "unsubscribe", "wrong_person", "not_now", "interested"] as const;
const replyKinds = ["asks", "invites", "auto_reply", "pass_along", "reviewing", "thanks", "fyi", "nothing_asked"] as const;
export type ReplyClass = "bounce" | "uncertain" | typeof classifications[number];
type ReplyKind = typeof replyKinds[number];

export interface ReplyMeaning {
  classification: typeof classifications[number];
  replyNeed: ReplyKind;
  excerpt: string;
  asksPrice: boolean;
  groupSize: number | null;
}

/** `uncertain` is the model's own answer (or an answer that broke the shape): final, never read again (migration 0424). */
export type ReplyResult = { status: "ok"; meaning: ReplyMeaning } | { status: "unavailable" | "allowance-exhausted" | "uncertain" };

const prompt = `Read the entire email thread and classify the target inbound message. The
other messages and quotes are context only: judge the target writer's own contribution. A
question mark is not required for interest. An affirmative response such as yes, let's talk
next month is interested, with an invitation; a polite decline asking for a later date is not_now.
If they request no more mail permanently, use unsubscribe; if they complain about the outreach,
use complaint. A quoted unsubscribe footer is not a request. Do not infer an automatic reply from
bulk headers alone. Only an actual question, request, affirmative interest, or invitation needs
a reply. A pass-along, FYI, acknowledgment or promise to get back needs no reply unless they also
ask us to do something. A question addressed only to their colleague is not a question for us.
Return classification, replyNeed, a verbatim excerpt from the target writer's own words (or "",
maximum 600 characters), asksPrice, and groupSize (only a group size explicitly stated by the
writer, otherwise null). If you cannot classify confidently, use uncertain.`;

function readingOf(text: string, target: ReplyMessage): ReplyMeaning | null {
  const row = readJsonObject(text);
  if (!row) return null;
  const { excerpt, asksPrice, groupSize } = row;
  const classification = classifications.find((value) => value === row.classification);
  const replyNeed = replyKinds.find((value) => value === row.replyNeed);
  if (!classification || !replyNeed || typeof excerpt !== "string" || excerpt.length > 600
    || typeof asksPrice !== "boolean"
    || (groupSize !== null && (typeof groupSize !== "number" || !Number.isSafeInteger(groupSize) || groupSize < 1))) return null;
  // The excerpt is display only: a quote not in the mail becomes "", never a failed read.
  return { classification, replyNeed, excerpt: quotedFrom(target.body, excerpt), asksPrice, groupSize };
}

/** One reply read: the instruction, the whole thread with its target, and the shape and check the answer must pass. */
export interface ReplyReadInput {
  worker: "monique"; instruction: string; source: string; maxOutputTokens: number; json: JsonOutput; accept: (text: string) => boolean;
}
/** What a reader says. Anything but ok keeps the reply unread: the engine holds it and reads it again next tick. */
export type ReplyReadResult =
  | { status: "ok"; text: string }
  | { status: "allowance-exhausted" | "unavailable" | "uncertain" | "refused"; why?: string };
/** The reader a reply is read with. The Mac hands in any-model's walker with `private: MASKED` (lp-followups.mjs). */
export type ReplyReader = (input: ReplyReadInput, credentials: WorkerReadingCredentials) => Promise<ReplyReadResult>;

/** The reply read's kind (chains.json 3, reading and sorting) and its model: that kind's capped Claude API step. */
export const REPLY_KIND = "3";
export const REPLY_MODEL: string | null = chainFor(REPLY_KIND).find((step) => step.lane === API_LANE)?.modelId ?? null;
/** The caller on its claude_api_ledger rows. */
export const REPLY_CALLER = "outreach_reply";
/** One call's deadline: well past a Haiku read of a thread, short enough that a hung call never holds the hourly tick. */
const REPLY_DEADLINE_MS = 60_000;
/** The adapter's refusals that mean the API's money is out (the cap, a key out of credit, the next key not held here). */
const MONEY_OUT = [CLAUDE_API_POOL.stop, CLAUDE_API_POOL.creditStop, CLAUDE_API_POOL.unreachable].map((stop) => `NAMED STOP [${stop}]`);

/**
 * OUTREACH REPLIES ARE READ ON THE CAPPED CLAUDE API FIRST (her answer 16 Dec 2026, asked "How should outreach replies be
 * sorted in the cloud?": "ok keep this to paid models then sinc its important"). The one named exception to her 11 Dec 2026
 * ruling that the API is the last resort (rule claude-api-cap): the Worker reads each reply thread on kind 3's capped API
 * model at once, without waiting for her Mac, through `cappedClaudeApi`, so every call is a claude_api_ledger row (caller
 * outreach_reply) counted against the cap. When that paid read is out (cap, credit, key, outage) the free lanes read the
 * thread WITH EVERY NAME MASKED (her words 25 Dec 2026: "mask names and move on"; rule private-data-routes). With no free
 * answer either it fails closed, never a guess: the cap or the credit reached is `allowance-exhausted` (the rest of the
 * tick's replies wait), no key or a failed or timed-out call is `unavailable`; the reply stays unread and the next tick
 * reads it again. A paid answer that breaks the shape is `uncertain`, and no free lane is asked; one cut short or refused is
 * `uncertain` once the free lanes have tried.
 */
export const readOnClaudeApi: ReplyReader = async (input, credentials) => {
  const paid = await readPaid(input, credentials);
  if (paid.status !== "unavailable" && paid.status !== "allowance-exhausted") return paid;
  const free = await readFreeMasked(input, credentials);
  if (free) return free;
  // Cut or refused once is cut or refused every hour, and each try is billed: final, like an answer that broke the shape.
  return paid.status === "unavailable" && paid.why?.includes("[CLAUDE_API_CUT]") ? { status: "uncertain", why: paid.why } : paid;
};

/** The free lanes' read of the thread, names masked before it leaves and put back here; null when they give no answer. */
async function readFreeMasked(input: ReplyReadInput, credentials: WorkerReadingCredentials): Promise<ReplyReadResult | null> {
  try {
    const { maskNames } = await import("../../../shared/boss/mail/maskNames.mjs");
    const { readWorkerSource } = await import("../router/freeModel.ts");
    // A mask that throws sends nothing.
    const sent = maskNames({ instruction: input.instruction, source: input.source });
    const read = await readWorkerSource({
      worker: input.worker, instruction: sent.instruction, source: sent.source, json: input.json,
      maxOutputTokens: input.maxOutputTokens, kind: REPLY_KIND, accept: (text) => input.accept(sent.restore(text)),
    }, credentials);
    return read.status === "ok" ? { status: "ok", text: sent.restore(read.text) } : null;
  } catch (err) {
    console.error(`outreach reply: the masked free read failed (${(err instanceof Error ? err.message : String(err)).slice(0, 120)})`);
    return null;
  }
}

async function readPaid(input: ReplyReadInput, credentials: WorkerReadingCredentials): Promise<ReplyReadResult> {
  const db = credentials.DB;
  if (!db) return { status: "unavailable", why: "no D1 binding, so no Claude API ledger: the API is never called without one" };
  if (!REPLY_MODEL) return { status: "unavailable", why: `chains.json kind ${REPLY_KIND} has no claude_api step` };
  try {
    // Loaded here, not at the top: the Mac imports this file under plain Node for `classifyReply` with its own reader,
    // and the Worker's adapter registry is not a Node module graph.
    const { cappedClaudeApi } = await import("../router/claudeApi.ts");
    const api = cappedClaudeApi(credentials, { db, caller: REPLY_CALLER, kind: REPLY_KIND });
    if (!api.ready) return { status: "unavailable", why: api.detail };
    const text = await api.call({
      model: REPLY_MODEL, system: input.instruction, prompt: input.source, json: input.json,
      maxOutputTokens: input.maxOutputTokens, signal: AbortSignal.timeout(REPLY_DEADLINE_MS),
    });
    return input.accept(text) ? { status: "ok", text } : { status: "uncertain" };
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).slice(0, 240);
    return MONEY_OUT.some((stop) => why.includes(stop)) ? { status: "allowance-exhausted", why } : { status: "unavailable", why };
  }
}

/**
 * Read one reply in its whole thread. The thread is full mail text, so paid lanes read it first and a free lane only
 * with names masked (rule private-data-routes, her ruling 25 Dec 2026). The Worker's outreach engine uses
 * `readOnClaudeApi`, the default; a caller on the Mac hands in `read`: any-model's walker with `private: MASKED`.
 */
export async function classifyReply(target: ReplyMessage, thread: ReplyMessage[], credentials: WorkerReadingCredentials, read: ReplyReader = readOnClaudeApi): Promise<ReplyResult> {
  const result = await read({
    worker: "monique", instruction: prompt, source: JSON.stringify({ targetMessageId: target.id, thread }),
    maxOutputTokens: 1024,
    json: {
      name: "outreach_reply",
      schema: {
        type: "object",
        properties: {
          classification: { type: "string", enum: [...classifications, "uncertain"] },
          replyNeed: { type: "string", enum: replyKinds },
          excerpt: { type: "string" },
          asksPrice: { type: "boolean" },
          groupSize: { type: ["integer", "null"] },
        },
        required: ["classification", "replyNeed", "excerpt", "asksPrice", "groupSize"],
      },
    },
    accept: (text) => Boolean(readingOf(text, target)),
  }, credentials);
  const meaning = result.status === "ok" ? readingOf(result.text, target) : null;
  if (meaning) return { status: "ok", meaning };
  // The model could not tell (or its answer broke the shape): that is an answer, not an outage. Retrying it every hour
  // spent one capped API call a tick for ever (hostile review 18 Dec 2026); the engine records it and tells her once.
  return { status: result.status === "allowance-exhausted" || result.status === "uncertain" ? result.status : "unavailable" };
}

/** The address a bounce says failed, read from the DSN text. */
export function bouncedAddress(body: string, headers: Record<string, string> = {}): string | null {
  const fromHeader = headers["x-failed-recipients"];
  if (fromHeader) return (fromHeader.split(",")[0] ?? "").trim().toLowerCase();
  const m = /^Final-Recipient:\s*rfc822;[ \t]*([^\s<>]+@[^\s<>]+)/im.exec(body);
  return m?.[1] ? m[1].toLowerCase().replace(/[.,;]$/, "") : null;
}
