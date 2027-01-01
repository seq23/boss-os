// A FREE LANE READS, SORTS AND DRAFTS. IT NEVER ACTS (build step p0-chains, her go 1 Jan 2027).
//
// When no lane with tools can run, the free lanes of the agents' order (chains.json kind "agents") may draft an
// answer to her mail, so the item carries a draft while it waits and nothing is silently stuck. The walls are here:
// - only her own mail: chat, a console box, a spoken note, the daily run (her calendar) and every other kind of
//   item are refused, so a new kind is refused until someone adds it here;
// - only its subject and her own words, never the context (attachments, forwarded text, thread, files) or brains;
// - names and addresses masked by maskNames.mjs; a masking error, or a sender or recipient still readable after
//   it, refuses the lane (rule private-data-routes);
// - readFreeLane hands a model no tools, and nothing here sends, files or marks the item done.
import { readFreeLane } from "../../../src/worker/boss/router/freeModel.ts";
import { readJsonObject } from "../../../src/worker/boss/router/types.ts";
import { maskNames } from "../../../src/shared/boss/mail/maskNames.mjs";
import { stripConfidential } from "../../../src/shared/boss/brains/brain.mjs";

export const DRAFT_MAX_CHARS = 4_000;

const INSTRUCTION = `You read one email the owner sent to her assistant, so that a draft is waiting when the assistant can act.
You have no tools: you cannot send, file, book, look anything up or change anything, and you never say or imply that any of that was done.
In "draft", say in one line what the email asks for, then write the answer or text it calls for, under 3,000 characters.
Set "needs_tools" to false only when words alone answer the whole request; if anything must be sent, filed, booked, looked up, changed or checked, set it to true.`;

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["draft", "needs_tools"],
  properties: { draft: { type: "string" }, needs_tools: { type: "boolean" } },
};

/** Why this item never reaches a free lane, or null when it may. Only her own emailed words may. */
export function refusedKind(message) {
  if (message?.source !== "boss_inbound_mail") return `${message?.source ?? "an unnamed item"} is not her mail`;
  if (message.console) return "a console box message is chat";
  // Our own stamp on a spoken note's mail, and on any reply to or forward of it (agents/simoneAsks.ts).
  if (String(message.subject ?? "").includes("By voice")) return "a spoken note";
  return null;
}

const EMAIL = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;

/** The second look after the mask: a sender or recipient still readable means it was not masked. */
function stillNamed(message, source) {
  const parties = `${message.from ?? ""} ${message.to ?? ""}`;
  const text = source.toLowerCase();
  const addresses = `${parties} ${message.subject ?? ""} ${message.body ?? ""}`.match(EMAIL) ?? [];
  if (addresses.some((address) => text.includes(address.toLowerCase()))) return true;
  const names = parties.replace(EMAIL, " ").match(/\p{Lu}[\p{L}’'-]{2,}/gu) ?? [];
  return names.some((name) => new RegExp(`(?<!\\p{L})${name}(?!\\p{L})`, "iu").test(source));
}

/**
 * One free lane's draft for one claimed item: `{ draft: { lane, text, needs_tools } }`, or `{ why }` when the lane
 * was refused or gave nothing usable. It never throws, and a `why` never carries the mail's words.
 */
export async function freeDraft(call, lane, { hasCredential = () => false, env = process.env, read = readFreeLane, mask = maskNames } = {}) {
  const message = call?.message;
  const refused = refusedKind(message);
  if (refused) return { why: `refused: ${refused}` };
  let masked;
  try {
    const subject = stripConfidential(message.subject ?? "");
    const words = stripConfidential(message.body ?? "");
    if (!`${subject}${words}`.trim()) return { why: "nothing of hers to draft from" };
    const source = JSON.stringify({ subject, her_words: words });
    if (hasCredential(source)) return { why: "refused: a credential is in the mail" };
    masked = mask({ instruction: INSTRUCTION, source, names: [message.from, message.to].filter(Boolean).map(String) });
    if (stillNamed(message, masked.source)) return { why: "refused: a name is still readable after masking" };
  } catch (error) {
    return { why: `refused: the names could not be masked (${error?.name ?? "Error"})` };
  }
  try {
    const answer = await read(lane, {
      worker: "simone", instruction: masked.instruction, source: masked.source, maxOutputTokens: 1_500,
      json: { name: "simone_draft", schema: SCHEMA },
    }, env);
    if (answer.status !== "ok") return { why: answer.why ?? answer.status };
    const parsed = readJsonObject(answer.text);
    const text = typeof parsed?.draft === "string" ? masked.restore(parsed.draft).trim().slice(0, DRAFT_MAX_CHARS) : "";
    if (!text) return { why: "no usable draft" };
    if (hasCredential(text)) return { why: "the draft carried a credential" };
    // Anything but a plain "no" means something waits for a lane with tools.
    return { draft: { lane, text, needs_tools: parsed.needs_tools !== false } };
  } catch (error) {
    return { why: `the lane failed (${error?.name ?? "Error"})` };
  }
}
