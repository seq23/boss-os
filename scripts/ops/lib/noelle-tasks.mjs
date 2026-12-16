// NOELLE'S TASKS, EACH ON ITS KIND'S CHAIN (her words 4 Dec 2026: "WE SHOULD BE USING THE ORDER U SET IN THE MODEL
// WORK U DID ----EVERY TASKS HAS A CHAIN SOMETIMES IT WOULD MAKE SENSE TO NOT USE FREE").
// One table: task -> kind of src/shared/models/chains.json. The order of each kind lives there only (chains.mjs,
// any-model.mjs walk it); nothing here lists a lane. Tested row by row in tests/noelleTasks.test.ts.
//   kind 1 high_stakes    her judgement: her main session, bets, verdicts, the Monday review, what ships, the step-up
//                         check on anything drafted free, one-off public pieces under a brand. No free lane.
//   kind 2 hard_internal  building and fixing (PRs, pages as code, job repairs). Claude's plan first (15 Dec 2026).
//   kind 3 reading        reading sources, sorting, summaries of public material. Free first.
//   kind 4 public_bulk    repeatable bulk under a fixed recipe. Free first, then the kind-1 step-up check.
// Never free, whatever the kind (private-data-routing): WKYS client material, P&P customer names, anything from a
// private brain section. Decided by WHERE THE SOURCE SITS, never by its words, and fail closed: a source is "open"
// (free lanes allowed) only when every check below proves it; anything unproven is private.
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, sep } from "node:path";
import { REPOS } from "./noelle-reads.mjs";

export const TASKS = Object.freeze({
  session: { kind: "1", what: "her main session (her judgement)" },
  "pick-bets": { kind: "1", what: "picking the 3 bets" },
  "bet-verdict": { kind: "1", what: "a bet's verdict" },
  "monday-review": { kind: "1", what: "the Monday review" },
  "ship-decision": { kind: "1", what: "deciding what ships" },
  "step-up": { kind: "1", what: "the check on anything drafted on a free lane" },
  "brand-piece": { kind: "1", what: "one-off public piece under a brand: launch post, customer email, store text, outreach" },
  build: { kind: "2", what: "building: PRs, pages as code" },
  fix: { kind: "2", what: "fixing: job repairs" },
  read: { kind: "3", what: "reading a source" },
  sort: { kind: "3", what: "sorting" },
  summary: { kind: "3", what: "a summary of public material" },
  "pin-captions": { kind: "4", what: "pin captions (bulk, fixed recipe)" },
  "question-pages": { kind: "4", what: "question-page drafts (bulk, fixed recipe)" },
  "social-variants": { kind: "4", what: "social variants (bulk, fixed recipe)" },
});

/** The kind a task walks; null for a task not in the table (the caller refuses it, never guesses one). */
export function taskKind(task) {
  return Object.hasOwn(TASKS, task) ? TASKS[task].kind : null;
}

/** Tasks of one kind, for the verbs: `read` takes kind 3, `draft` kind 4. */
export const tasksOfKind = (kind) => Object.keys(TASKS).filter((t) => TASKS[t].kind === kind);

/** Businesses whose every source is private: WKYS (client material; brains/wkys.md, "client data"). */
export const PRIVATE_BUSINESSES = Object.freeze(["wkys", "we-keep-you-spry"]); // the brain slug and the playbook key
/** The only businesses a source may be open for: her own (the read grid's REPOS). Any other name, misspelt or
 * padded included, is private: a name she was never given cannot be proven to be hers. */
export const OPEN_BUSINESSES = Object.freeze(Object.keys(REPOS).filter((b) => !PRIVATE_BUSINESSES.includes(b)));
/** Longest instruction a free lane may see. The instruction is client-sent text the broker cannot place; a long one
 * can carry a pasted client note, so anything longer makes the whole task private (no free lane). */
export const OPEN_INSTRUCTION_MAX = 500;
/** The one repo whose checkouts hold WKYS material, wherever they are cloned. */
const WKYS_REPO = /github\.com[:/]seq23\/WKYS(\.git)?$/i;

/** Places, under her home, whose files are private: WKYS's own folders, and her `private/` folder (P&P customer
 * names, anything from a private brain section, anything she is handed that is not hers to publish). */
export function privateRoots(home = homedir()) {
  return [join(home, "Work", "wkys"), join(home, "Projects", "WKYS"), join(home, "Work", "noelle", "private")];
}
/** The only places a source may sit and still go to a free lane: her home folder and her run folders. */
export function openRoots(env = process.env, home = homedir()) {
  return [env.NOELLE_HOME ?? join(home, "Work", "noelle"), env.NOELLE_RUNS ?? join(home, ".boss-os", "noelle", "runs")];
}

// .native: the OS's own answer, so on a case-blind disk (APFS) `Private/x` and `PRIVATE/x` come back as `private/x`.
const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };
const under = (p, root) => !!root && (p === root || p.startsWith(root.endsWith(sep) ? root : root + sep));

/** The git checkout holding `file`, if any: its origin URL, read from its own .git/config (a worktree's .git file too). */
export function checkoutOrigin(file) {
  for (let d = dirname(file); d !== dirname(d); d = dirname(d)) {
    const g = join(d, ".git");
    if (!existsSync(g)) continue;
    try {
      let cfg = join(g, "config");
      if (!existsSync(cfg)) {
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(g, "utf8"));
        if (!m) return "unreadable";
        const common = join(m[1].trim(), "commondir");
        cfg = existsSync(common) ? join(m[1].trim(), readFileSync(common, "utf8").trim(), "config") : join(m[1].trim(), "config");
      }
      const url = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(readFileSync(cfg, "utf8"));
      return url ? url[1] : "";
    } catch { return "unreadable"; }
  }
  return "";
}

/**
 * Where a source sits -> { lane: "open" | "private", why }. `path` is the path the caller named (client-sent, so
 * proven here, never trusted), `content` the bytes it sent. Open only when: the business is one of hers and not a
 * private one, the path is absolute and resolves, it sits under her own folders and in no private place, its checkout
 * is not a WKYS one, the file has one name on disk (no hard link to it from elsewhere), and the bytes on disk are the
 * bytes sent (so a named path cannot launder another file's text).
 */
export function sourceLane({ business, path, content }, { env = process.env, home = homedir() } = {}) {
  const no = (why) => ({ lane: "private", why });
  const biz = String(business ?? "").trim().toLowerCase();
  if (PRIVATE_BUSINESSES.includes(biz)) return no(`${biz} material never goes to a free lane`);
  if (!OPEN_BUSINESSES.includes(biz)) return no("the business is not one of hers, so the source cannot be proven open");
  if (typeof path !== "string" || !isAbsolute(path)) return no("the source's place is not an absolute path, so it cannot be proven");
  const at = real(path);
  if (!at) return no("the source's place could not be read");
  const roots = openRoots(env, home).map(real).filter(Boolean);
  if (!roots.some((r) => under(at, r))) return no("the source sits outside her own folders");
  const hidden = privateRoots(home).map((p) => real(p) ?? p);
  if (hidden.some((r) => under(at, r))) return no("the source sits in a private place");
  const origin = checkoutOrigin(at);
  if (origin === "unreadable") return no("the source's checkout could not be read");
  if (WKYS_REPO.test(origin)) return no("the source sits in a WKYS checkout");
  let disk, links;
  let fd = null;
  try { fd = openSync(at, "r"); links = fstatSync(fd).nlink; disk = readFileSync(fd); } catch { return no("the source could not be read again"); } finally { if (fd !== null) closeSync(fd); }
  if (links !== 1) return no("the source has another name on disk (a hard link), so where it really sits cannot be proven");
  const sent = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ""), "utf8");
  const h = (b) => createHash("sha256").update(b).digest("hex");
  if (h(disk) !== h(sent)) return no("the bytes sent are not the bytes at that place");
  return { lane: "open", why: "her own file, in no private place" };
}

const anyModel = async (...a) => (await import("./any-model.mjs")).readAnyModel(...a);
/** The shared reader's input: Noelle's reads, her own budget line on the free lanes; `private` only when true. */
const MAX_OUT = 2000;
export const reading = ({ kind, instruction, source, json, priv }) =>
  ({ worker: "noelle", kind, instruction, source, maxOutputTokens: MAX_OUT, ...(json ? { json } : {}), ...(priv ? { private: true } : {}) });
const named = (code, why) => ({ ok: false, stop: `NAMED STOP [${code}] ${why}` });
/** Free lanes only when the broker proved the source open AND the instruction is short text (never a pasted note). */
export const freeAllowed = ({ lane, instruction }) =>
  lane === "open" && typeof instruction === "string" && instruction.length <= OPEN_INSTRUCTION_MAX;

/** `read <task>`: a kind-3 task on kind 3's chain; private unless the broker proved the source open and the
 * instruction is short. */
export async function readTask({ task, instruction, source, lane }, { read = anyModel, env = process.env } = {}) {
  if (taskKind(task) !== "3") return named("TASK_KIND", `read takes a reading task (${tasksOfKind("3").join(", ")}), not "${task}"`);
  const priv = !freeAllowed({ lane, instruction });
  const r = await read(reading({ kind: "3", instruction, source, priv }), env);
  if (r?.status !== "ok" || typeof r.text !== "string") return named("READ_NO_MODEL", `no lane of the reading chain answered (${r?.status ?? "no result"}${r?.why ? `: ${r.why}` : ""})`);
  return { ok: true, text: r.text, provider: r.provider, private: priv };
}

export const STEP_UP_SCHEMA = Object.freeze({
  type: "object", required: ["verdict", "why"],
  properties: { verdict: { type: "string", enum: ["PASS", "FAIL"] }, why: { type: "string" } },
});
export function stepUpInstruction(business, recipe) {
  return `You are the last check before a public draft for ${business} ships under its brand. The recipe it was written to: ${recipe}\n` +
    "Say PASS only if every one holds: it does what the recipe asks; every fact in it is backed by the source; it makes no claim the business could be sued over (health, money, legal, guarantees); it holds no private data (a client, customer or private person named, a private note); it reads as a person wrote it. Otherwise FAIL, and say which one failed in one sentence.";
}
/** The verdict, or null when the check's answer cannot be read (which is never a PASS). */
export function verdictOf(text) {
  try { const v = JSON.parse(String(text).match(/\{[\s\S]*\}/)?.[0] ?? ""); return v?.verdict === "PASS" || v?.verdict === "FAIL" ? v : null; } catch { return null; }
}

/**
 * `draft <task>`: a kind-4 task on kind 4's chain (free first), then the step-up check on kind 1 (no free lane, and
 * private:true so no chain change can ever put one there). Text comes back ONLY on the check's PASS; a FAIL, an
 * unreadable verdict or no check at all is NAMED STOP [STEP_UP_REFUSED] and no text.
 */
export async function draftTask({ task, business, instruction, source, lane }, { read = anyModel, env = process.env } = {}) {
  if (taskKind(task) !== "4") return named("TASK_KIND", `draft takes a bulk public task (${tasksOfKind("4").join(", ")}), not "${task}"`);
  const priv = !freeAllowed({ lane, instruction });
  const d = await read(reading({ kind: "4", instruction, source, priv }), env);
  if (d?.status !== "ok" || typeof d.text !== "string" || !d.text.trim()) return named("DRAFT_NO_MODEL", `no lane of the bulk writing chain answered (${d?.status ?? "no result"}${d?.why ? `: ${d.why}` : ""})`);
  const c = await read(reading({ kind: taskKind("step-up"), priv: true, instruction: stepUpInstruction(business, instruction), source: `DRAFT:\n${d.text}\n\nSOURCE:\n${source}`, json: { schema: STEP_UP_SCHEMA } }), env);
  const v = c?.status === "ok" ? verdictOf(c.text) : null;
  if (!v) return named("STEP_UP_REFUSED", `the step-up check did not answer (${c?.status ?? "no result"}${c?.why ? `: ${c.why}` : ""}); the draft is not handed back`);
  if (v.verdict !== "PASS") return named("STEP_UP_REFUSED", `the step-up check failed it: ${String(v.why ?? "").slice(0, 300)}`);
  return { ok: true, text: d.text, provider: d.provider, checkedBy: c.provider, private: priv };
}
