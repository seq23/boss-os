#!/usr/bin/env node
/**
 * NOELLE'S LINKEDIN POSTER: her alias profile through its saved API key, never by hand (task 47; rule post-by-api, her
 * words 11 Dec 2026: "i thought we had dev acct for linekdin? i thought reddit was the only thing i had todo manually").
 *
 *   node scripts/ops/noelle-linkedin.mjs [--live] [--bank <file>] [--ledger <file>]
 *
 * Posts the NEXT banked post (scripts/ops/noelle/post-bank.json: WKYS posts, slices of her long LinkedIn articles such
 * as the 100 Coffees essay) as the alias member, through LinkedIn's Posts API with the "Share on LinkedIn" key the
 * vault holds (LINKEDIN_AUTHORITY_ACCESS_TOKEN, renewed every ~60 days by authority-backlink-network's
 * scripts/linkedin_auth.py). What a post passes, in this same run, before it goes out (rule auto-send-after-gates):
 *   1. her switch reads `run` (noelle_control on Boss OS); unread is refused (fail closed);
 *   2. the post is not marked posted in the ledger (~/.boss-os/noelle/linkedin-ledger.json), so nothing posts twice;
 *   3. the four send gates every business shares (~/bin/pov-gates.mjs send-gates: expert, quality, buyer, legal) are RUN
 *      on its exact text, judged by the business's live brain. A verdict typed in the bank counts for nothing. A hold,
 *      an error, silence or an unreadable playbook all hold it with the reason. A prior gate hold is reused only
 *      when the current gate inputs match;
 *   4. just before the post: the bank and her switch are read again, and the gates' record must still fit the text.
 * Without --live it is a dry run: the gates really run, and it says what it would post and posts nothing. Rule 0: the
 * last line is `OUTPUT: posted N, held M, waiting W` or a NAMED STOP (exit 3); an empty bank is NAMED STOP
 * [LINKEDIN_BANK_EMPTY], and gates that gave no answer are NAMED STOP [SEND_GATES_UNKNOWN].
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sectionBody, stripConfidential } from "../../src/shared/boss/brains/brain.mjs";

// LinkedIn refuses a version about a year after its release. 202611 ends 16 Nov 2027: move it before then, from the table at
// https://learn.microsoft.com/en-us/linkedin/marketing/integrations/migrations
export const API_VERSION = "202611";
export const TOKEN_KEY = "LINKEDIN_AUTHORITY_ACCESS_TOKEN";
const HERE = dirname(fileURLToPath(import.meta.url));
export const BANK = join(HERE, "noelle", "post-bank.json");
export const MAP = join(HERE, "..", "..", "src", "shared", "boss", "business-map.json");
export const GATES_CMD = join(homedir(), "bin", "pov-gates.mjs");
/** Gates with no answer this many times in one run: the reader is down, so the run stops asking. */
export const MAX_UNKNOWN = 2;
export const LEDGER = join(homedir(), ".boss-os", "noelle", "linkedin-ledger.json");
// LinkedIn's "little text" reserves these characters in commentary; unescaped, a post is cut or refused.
export const littleText = (s) => String(s).replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);

const holdKey = (post) => createHash("sha256").update(JSON.stringify(post)).digest("hex");

/** Why a banked post cannot even be read by the gates, or null. Its own "gates" words are never looked at. */
function heldWhy(p) {
  if (!p || typeof p.id !== "string" || !p.id) return "no id";
  if (p.channel !== "linkedin") return `channel is ${p.channel ?? "missing"}, not linkedin`;
  if (typeof p.text !== "string" || p.text.trim().length < 40) return "no post text";
  return null;
}

/** The plan: { ready: posts the gates may read, in bank order, held: [{id, why}] }, without what the ledger posted. */
export function choose(bank, ledger) {
  const posted = new Set((ledger?.posted ?? []).map((x) => x.id));
  const ready = [], held = [];
  for (const p of (bank?.posts ?? []).filter((x) => !posted.has(x?.id))) {
    const why = heldWhy(p);
    if (why) held.push({ id: p?.id ?? "?", why }); else ready.push(p);
  }
  return { ready, held };
}

// ── The send gates: what the post is, the run, and the last check ──

/** A business's row on the business map (a business or one of its units), or null. */
export const mapRow = (map, key) => (map?.businesses ?? []).flatMap((b) => [b, ...(b.units ?? [])]).find((b) => b.key === key) ?? null;

/** What the gates judge by: the live brain's Voice, Settled decisions and Growth, private parts cut. null if one is missing. */
export function playbookFrom(md) {
  const clean = stripConfidential(md);
  const parts = ["Voice", "Settled decisions", "Growth"].map((name) => [name, sectionBody(clean, name)?.trim()]);
  return parts.every(([, body]) => body) ? parts.map(([name, body]) => `## ${name}\n${body}`).join("\n\n") : null;
}

/** The post as ~/bin/pov-gates.mjs reads it, or { why } when nothing true can be said about who it is for. */
export function gatePost(p, { row, playbook }) {
  if (!row?.brain) return { why: `"${p.business ?? "no business"}" is not on the business map` };
  if (row.status !== "live") return { why: `${row.label} is ${row.status ?? "of unknown status"} on the business map` };
  const offers = (row.offers ?? []).filter((o) => o.buyer);
  if (!offers.length) return { why: `the business map names no buyer for ${row.label}` };
  return { post: {
    channel: "LinkedIn post", business: row.label, dest: "linkedin:alias-profile", dest_name: "the feed of the owner's alias LinkedIn profile",
    rules: "", text: p.text, photo: null, playbook,
    facts: [`- What ${row.label} sells: ${(row.offers ?? []).map((o) => `${o.name}${o.price ? ` (${o.price})` : ""}`).join("; ")}.`, "- It goes out from the owner's alias LinkedIn profile, her settled decision. It is a text post with no picture."].join("\n"),
    expert: `the growth lead who owns ${row.label}'s playbook, and who has run business-to-business LinkedIn for owner-operators for fifteen years`,
    expert_card: "growth",
    buyer: `${offers.map((o) => o.buyer).join("; or ")}, scrolling LinkedIn between two jobs, tired of sales posts`,
  } };
}

function gatesRun(args, post, cmd) {
  const dir = mkdtempSync(join(tmpdir(), "noelle-linkedin-"));
  try {
    const file = join(dir, "post.json"), record = join(dir, "record.json");
    writeFileSync(file, JSON.stringify(post), { mode: 0o600 });
    if (args.record) writeFileSync(record, JSON.stringify(args.record), { mode: 0o600 });
    const r = spawnSync(process.execPath, [cmd, args.cmd, "--file", file, args.record ? "--record" : "--out", record], { encoding: "utf8", timeout: 45 * 60_000 });
    let rec = null;
    if (!args.record) { try { rec = JSON.parse(readFileSync(record, "utf8")); } catch { /* no record: unknown below */ } }
    return { r, rec };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
/** Run the four gates on this exact post → their record. No record, or a PASS with a bad exit, is UNKNOWN, never a pass. */
export function runGates(post, cmd = GATES_CMD) {
  const { r, rec } = gatesRun({ cmd: "send-gates" }, post, cmd);
  if (!rec) return { verdict: "UNKNOWN", why: `the gates gave no answer (${r.error?.code ?? `exit ${r.status}`})`, gates: [] };
  return r.status !== 0 && rec.verdict === "PASS" ? { ...rec, verdict: "UNKNOWN", why: `the gates ended with exit ${r.status}` } : rec;
}
/** null when this record passed every gate for exactly this post, else why it may not go out. */
export function checkGates(post, record, cmd = GATES_CMD) {
  const { r } = gatesRun({ cmd: "send-gates-check", record }, post, cmd);
  if (r.status === 0 && /^SEND GATES: PASS/m.test(String(r.stdout))) return null;
  return String(r.stdout ?? "").trim().split("\n").pop().replace(/^SEND GATES: HELD — /, "") || `the gates gave no answer (${r.error?.code ?? `exit ${r.status}`})`;
}

export const postBody = (author, text) => ({ author, commentary: littleText(text), visibility: "PUBLIC", distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false });

/**
 * THE ONE LINKEDIN POST CALL (the alias profile), shared by Noelle's run and Simone's publish_post. Answers
 * { urn } or { code, why, clear }: clear means nothing can have been posted (no key, a refused key, or a 4xx answer).
 * A 5xx or a 201 with no post id is NOT clear; a lost connection throws.
 */
export async function publishLinkedIn(text, { env = process.env, fetchImpl = fetch } = {}) {
  const token = env[TOKEN_KEY];
  if (!token) return { code: "LINKEDIN_KEY_MISSING", why: `${TOKEN_KEY} is not in the vault`, clear: true };
  let me; try { me = await fetchImpl("https://api.linkedin.com/v2/userinfo", { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }); }
  catch (e) { return { code: "LINKEDIN_NOT_REACHED", why: `LinkedIn did not answer the key check (${String(e?.message ?? e).slice(0, 80)})`, clear: true }; }
  const sub = me.ok ? (await me.json().catch(() => null))?.sub : null;
  if (!sub) return { code: "LINKEDIN_KEY_REFUSED", why: `LinkedIn refused the key (${me.status}); renew it with authority-backlink-network scripts/linkedin_auth.py`, clear: true };
  const res = await fetchImpl("https://api.linkedin.com/rest/posts", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "linkedin-version": API_VERSION, "x-restli-protocol-version": "2.0.0" }, body: JSON.stringify(postBody(`urn:li:person:${sub}`, text)), signal: AbortSignal.timeout(20_000) });
  const urn = res.headers?.get?.("x-restli-id") ?? null;
  if (res.status !== 201 || !urn) return { code: "LINKEDIN_POST_REFUSED", why: `LinkedIn answered ${res.status}${urn ? "" : " with no post id"}`, clear: res.status >= 400 && res.status < 500 };
  return { urn };
}

/** One run. deps: { bank, ledger, control, map, brain: async (slug) => md|null, gates, check, reload: () => bank, env, fetchImpl, live, saveLedger, now }. */
export async function run({ bank, ledger, control, map, brain, gates = runGates, check = checkGates, reload = () => bank, env = process.env, fetchImpl = fetch, live = false, saveLedger = () => {}, now = Date.now() }) {
  const lines = [];
  if (!Array.isArray(bank?.posts) || !bank.posts.length) return { lines, stop: "NAMED STOP [LINKEDIN_BANK_EMPTY] the post bank holds no posts; Noelle banks the next ones" };
  const switchState = async () => { try { return await control(); } catch (e) { lines.push(`her switch could not be read (${String(e?.message ?? e).slice(0, 120)})`); return null; } };
  const off = (state) => ({ lines, stop: `NAMED STOP [NOELLE_OFF] her switch reads ${state ?? "unread"}, not run; nothing posts while she is off` });
  const { ready, held } = choose(bank, ledger);
  for (const h of held) lines.push(`held ${h.id}: ${h.why}`);
  const state = await switchState();
  if (state !== "run") return off(state);
  const book = { posted: ledger?.posted ?? [], held: ledger?.held ?? [] };
  let next = null, unknown = 0, heldNow = held.length, read = 0;
  const hold = (p, why) => { heldNow += 1; lines.push(`held ${p.id}: ${why}`); };
  for (const p of ready) {
    if (next || unknown >= MAX_UNKNOWN) break;
    read += 1;
    const row = mapRow(map, p.business);
    const made = gatePost(p, { row, playbook: null });
    if (made.why) { hold(p, made.why); continue; }
    const playbook = playbookFrom(await Promise.resolve(brain(row.brain)).catch(() => null));
    if (!playbook) { unknown += 1; hold(p, `the live ${row.brain} brain could not be read, so nothing can judge it`); continue; }
    const post = { ...made.post, playbook };
    const key = holdKey(post);
    const cached = book.held.find((h) => h.key === key);
    if (cached) { hold(p, `${cached.why} (read ${cached.day})`); continue; }
    let rec; try { rec = await gates(post); } catch (e) { rec = { verdict: "UNKNOWN", why: `the gates failed (${String(e?.message ?? e).slice(0, 120)})` }; }
    if (rec?.verdict === "PASS") { next = { p, post, rec }; continue; }
    hold(p, String(rec?.why || "the gates gave no reason"));
    // Only a gate that read it and said no is remembered; a gate that never answered is asked again next run.
    if (rec?.verdict === "HELD") { book.held = [...book.held, { id: p.id, key, why: String(rec.why).slice(0, 400), day: new Date(now).toISOString().slice(0, 10) }]; saveLedger(book); }
    else unknown += 1;
  }
  const waiting = () => ready.length - read;
  if (!next) return unknown ? { lines, stop: `NAMED STOP [SEND_GATES_UNKNOWN] posted 0, held ${heldNow}, waiting ${waiting()}: the gates gave no clear answer on ${unknown} post${unknown === 1 ? "" : "s"}, so nothing went out` } : { lines, out: `OUTPUT: posted 0, held ${heldNow}, waiting ${waiting()}` };
  // The gates take minutes: what goes out is the bank as it reads now, and only if it is still what they passed.
  let again = null; try { again = (await reload())?.posts?.find((x) => x?.id === next.p.id) ?? null; } catch { /* unread: held below */ }
  let moved = again ? null : "it is no longer in the bank, or the bank could not be read again";
  if (again && (again.channel !== next.p.channel || again.business !== next.p.business)) moved = "its channel or business changed after the gates passed";
  if (!moved) { try { moved = await check({ ...next.post, text: again.text }, next.rec); } catch (e) { moved = `the last check failed (${String(e?.message ?? e).slice(0, 120)})`; } }
  if (moved) { hold(next.p, moved); return { lines, out: `OUTPUT: posted 0, held ${heldNow}, waiting ${waiting()}` }; }
  if (!live) { lines.push(`dry run: passed every gate, would post ${next.p.id} (${next.p.business}): ${next.p.text.slice(0, 80)}…`); return { lines, out: `OUTPUT: posted 0 (dry run), held ${heldNow}, waiting ${waiting() + 1}` }; }
  const still = await switchState();
  if (still !== "run") return off(still);
  const sent = await publishLinkedIn(next.p.text, { env, fetchImpl });
  if (!sent.urn) return { lines, stop: `NAMED STOP [${sent.code}] ${sent.code === "LINKEDIN_POST_REFUSED" ? `${next.p.id}: ` : ""}${sent.why}` };
  const { urn } = sent;
  saveLedger({ ...book, posted: [...book.posted, { id: next.p.id, business: next.p.business, urn, at: now }] });
  lines.push(`posted ${next.p.id} as ${urn}`);
  return { lines, out: `OUTPUT: posted 1, held ${heldNow}, waiting ${waiting()}` };
}

async function main() {
  const a = process.argv.slice(2);
  const opt = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const bankFile = opt("--bank") ?? BANK, ledgerFile = opt("--ledger") ?? LEDGER;
  const reload = () => JSON.parse(readFileSync(bankFile, "utf8"));
  const bank = reload();
  const map = JSON.parse(readFileSync(MAP, "utf8"));
  const ledger = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, "utf8")) : { posted: [] };
  const control = async () => { const { bossMachine } = await import("./noelle.mjs"); return (await bossMachine()("GET", "/control"))?.state ?? null; };
  const brain = async (slug) => (await import("./noelle-weekly.mjs")).liveBrainMd(slug);
  const r = await run({ bank, ledger, control, map, brain, reload, live: a.includes("--live"), saveLedger: (l) => { mkdirSync(dirname(ledgerFile), { recursive: true }); writeFileSync(ledgerFile, JSON.stringify(l, null, 2)); } });
  for (const l of r.lines) console.log(l);
  console.log(r.stop ?? r.out);
  if (r.stop) process.exitCode = 3;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.log(`NAMED STOP [LINKEDIN_RUN_FAILED] ${String(e?.message ?? e).slice(0, 200)}`); process.exitCode = 3; });
