/**
 * THE MAC HALF OF SIMONE'S publish_post (26 Dec 2026, loop zjhe3z). The Worker
 * (src/worker/boss/agents/gatedPublish.ts) decides who may ask, which channel and whether this is the
 * first post of its kind; only her Mac has the post gates and the LinkedIn key. Both are the ones the
 * scheduled posting already uses: `pov-gates.mjs send-gates` and `noelle-linkedin.mjs`.
 *
 * The model sends only {tool, task}: it never sees the check, the gate answer or the key. Anything that
 * cannot be read or run posts nothing.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { BANK, LEDGER, MAP, gatePost, mapRow, playbookFrom, publishLinkedIn } from "../noelle-linkedin.mjs";
import { liveBrainMd } from "../noelle-weekly.mjs";
import { ownerTo, sendAsEmployee } from "../notify.mjs";
import { runSendGates } from "./simone-send-gates.mjs";

/** What was posted from this Mac. No file is an empty record; a file that cannot be read throws. */
export function readPostLedger(file = LEDGER) {
  let raw;
  try { raw = readFileSync(file, "utf8"); } catch (e) { if (e?.code === "ENOENT") return { posted: [], held: [] }; throw e; }
  const book = JSON.parse(raw);
  if (!Array.isArray(book?.posted)) throw new Error("the posted record has no posted list");
  return { ...book, held: book.held ?? [] };
}

function writePostLedger(file, book) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(book, null, 2));
}

/** The four gates on these exact words, and whether anything has ever posted for this business. */
export async function publishGate(check, { gates = runSendGates, brain = liveBrainMd, env = process.env, ledger = LEDGER, bank = BANK, map = MAP } = {}) {
  const sha256 = check?.sha256;
  const not = (why, verdict = "UNKNOWN") => ({ sha256, verdict, why });
  try {
    const { business, channel, text } = check;
    if (channel !== "linkedin") return not(`there are no post gates for ${channel}`, "HELD");
    const row = mapRow(JSON.parse(await readFile(map, "utf8")), business.key);
    const md = await brain(business.brain, env);
    const playbook = md ? playbookFrom(md) : null;
    if (!playbook) return not(`the ${business.brain} brain could not be read, or has no Voice, Settled decisions and Growth`);
    const gated = gatePost({ business: business.key, text }, { row, playbook });
    if (!gated.post) return not(gated.why, "HELD");
    const answer = await gates(gated.post);
    if (answer?.verdict !== "PASS") return not(String(answer?.why ?? "no reason given"), String(answer?.verdict ?? "UNKNOWN"));
    // Only a post LinkedIn gave an id for counts: an unclear one still waits for her yes.
    const done = readPostLedger(ledger).posted.filter((p) => p.urn);
    // Entries written before 26 Dec 2026 carry no business; the post bank says whose they were.
    const banked = done.some((p) => !p.business) ? JSON.parse(await readFile(bank, "utf8")).posts : [];
    const first = !done.some((p) => (p.business ?? banked.find((b) => b.id === p.id)?.business) === business.key);
    return { sha256, verdict: "PASS", first, why: "" };
  } catch {
    return not("the check could not be run");
  }
}

/** One email to her from the agent who asked. Returns whether the mail service took it. */
export async function mailOwner({ subject, text, why, act }, { env = process.env, send = sendAsEmployee, who = "Simone" } = {}) {
  try {
    const res = await send(who, { to: ownerTo(env), subject, text, owner: { layout: "note", why, ...(act ? { act } : {}) }, alert: "publish-note" });
    return res?.ok === true;
  } catch {
    return false;
  }
}

/**
 * The whole exchange after the Worker says GATES_NEEDED: gates, ask again, post once, record it, tell
 * her. `request({gate})` is the same tool call with the Mac's answer. Simone and Noelle both come
 * through here (`who`), with ONE ledger keyed by the words, so the two can never post the same post twice.
 */
export async function publishWithGates(check, { request, env = process.env, ledger = LEDGER, gate = publishGate, post = publishLinkedIn, mail = mailOwner, now = () => new Date(), who = "Simone", ...deps } = {}) {
  const answer = await gate(check, { env, ledger, ...deps });
  const result = await request({ gate: answer });
  if (result.code === "FIRST_POST_WAITS" && result.raised) {
    const emailed = await mail({
      subject: `First LinkedIn post for ${result.preview?.business ?? check.business.label}: your yes`,
      why: `The first post for ${check.business.label} on LinkedIn waits for your yes.`,
      act: `Open Decisions in Boss OS and say yes or no, then ask ${who} to post it.`,
      text: `It passed the post gates. Nothing has posted.\n\n${check.text}`,
    }, { env, who });
    return { ...result, emailed };
  }
  if (result.code !== "POST_NOW") return result;

  const id = `simone:${answer.sha256}`;
  const entry = { id, business: check.business.key, urn: null, at: now().toISOString() };
  // Boss OS holds a receipt too; it is let go only when nothing can have left.
  const notSent = async () => { try { await request({ gate: { ...answer, not_sent: true } }); } catch { /* it stays held */ } };
  let before;
  try {
    // Read and claim with nothing awaited in between, so two calls in one run cannot both post.
    before = readPostLedger(ledger);
    if (before.posted.some((p) => p.id === id)) {
      return { ok: false, code: "ALREADY_POSTED", why: "these exact words were already posted, or may have been; look on LinkedIn" };
    }
    writePostLedger(ledger, { ...before, posted: [...before.posted, entry] });
  } catch {
    await notSent();
    return { ok: false, code: "LEDGER_UNREADABLE", why: "the posted record on the Mac could not be read or written; nothing posted" };
  }
  const forget = () => {
    const book = readPostLedger(ledger);
    writePostLedger(ledger, { ...book, posted: book.posted.filter((p) => p.id !== id) });
  };

  let sent;
  try {
    sent = await post(check.text, { env });
  } catch {
    // It may have left: the claim stays, so it is never posted twice.
    return { ok: false, code: "POST_UNCLEAR", why: "LinkedIn did not answer; it may have posted, so look on LinkedIn before asking again" };
  }
  if (!sent?.urn) {
    if (sent?.clear) { forget(); await notSent(); }
    return { ok: false, code: sent?.code ?? "POST_UNCLEAR", why: `${sent?.why ?? "no post id came back"}${sent?.clear ? "" : "; it may have posted, so look on LinkedIn before asking again"}` };
  }
  try {
    const book = readPostLedger(ledger);
    writePostLedger(ledger, { ...book, posted: book.posted.map((p) => (p.id === id ? { ...p, urn: sent.urn } : p)) });
  } catch { /* the claim stays, so it cannot post again */ }

  const url = `https://www.linkedin.com/feed/update/${sent.urn}/`;
  let recorded = false;
  try {
    recorded = (await request({ gate: { ...answer, urn: sent.urn } })).code === "POSTED";
  } catch { /* posted all the same */ }
  const emailed = await mail({
    subject: `Posted on LinkedIn for ${check.business.label}`,
    why: `${who} posted this after the post gates. Nothing to do unless you want it down.`,
    text: `Read it: ${url}\n\nPull it back: open the link, press the three dots on the post, then Delete post.\n\n${check.text}`,
  }, { env, who });
  return { ok: true, business: check.business.label, channel: check.channel, url, recorded, emailed };
}
