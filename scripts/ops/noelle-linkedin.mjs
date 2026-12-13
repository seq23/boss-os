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
 * scripts/linkedin_auth.py). Only after every gate (rule auto-send-after-gates):
 *   1. her switch reads `run` (noelle_control on Boss OS); unread is refused (fail closed);
 *   2. the post's own gates are all "pass": expert panel, quality, buyer, legal; anything else holds it with the reason;
 *   3. the post is not already in the ledger (~/.boss-os/noelle/linkedin-ledger.json), so nothing posts twice.
 * Without --live it is a dry run: it says what it would post and posts nothing. Rule 0: the last line is
 * `OUTPUT: posted N, held M, waiting W` or a NAMED STOP (exit 3); an empty bank is NAMED STOP [LINKEDIN_BANK_EMPTY].
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const GATES = Object.freeze(["panel", "quality", "buyer", "legal"]);
export const API_VERSION = "202510";
export const TOKEN_KEY = "LINKEDIN_AUTHORITY_ACCESS_TOKEN";
const HERE = dirname(fileURLToPath(import.meta.url));
export const BANK = join(HERE, "noelle", "post-bank.json");
export const LEDGER = join(homedir(), ".boss-os", "noelle", "linkedin-ledger.json");
// LinkedIn's "little text" reserves these characters in commentary; unescaped, a post is cut or refused.
export const littleText = (s) => String(s).replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);

/** Why a banked post may not go yet, or null when every gate passed. */
export function heldWhy(p) {
  if (!p || typeof p.id !== "string" || !p.id) return "no id";
  if (p.channel !== "linkedin") return `channel is ${p.channel ?? "missing"}, not linkedin`;
  if (typeof p.text !== "string" || p.text.trim().length < 40) return "no post text";
  const g = p.gates ?? {};
  const open = GATES.filter((k) => g[k] !== "pass");
  return open.length ? `gates not passed: ${open.map((k) => `${k}=${g[k] ?? "not run"}`).join(", ")}` : null;
}

/** The plan: { next, held: [{id, why}], waiting } — the first post every gate passed and the ledger lacks. */
export function choose(bank, ledger) {
  const posted = new Set((ledger?.posted ?? []).map((x) => x.id));
  const queue = (bank?.posts ?? []).filter((p) => !posted.has(p?.id));
  const held = [];
  let next = null;
  for (const p of queue) {
    const why = heldWhy(p);
    if (why) held.push({ id: p?.id ?? "?", why });
    else if (!next) next = p;
  }
  return { next, held, waiting: queue.length - held.length - (next ? 1 : 0) };
}

export const postBody = (author, text) => ({ author, commentary: littleText(text), visibility: "PUBLIC", distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false });

/** One run. deps: { bank, ledger, control: async () => "run"|..., env, fetchImpl, live, saveLedger, now }. */
export async function run({ bank, ledger, control, env = process.env, fetchImpl = fetch, live = false, saveLedger = () => {}, now = Date.now() }) {
  const lines = [];
  if (!Array.isArray(bank?.posts) || !bank.posts.length) return { lines, stop: "NAMED STOP [LINKEDIN_BANK_EMPTY] the post bank holds no posts; Noelle banks the next ones" };
  let state;
  try { state = await control(); } catch (e) { state = null; lines.push(`her switch could not be read (${String(e?.message ?? e).slice(0, 120)})`); }
  const plan = choose(bank, ledger);
  for (const h of plan.held) lines.push(`held ${h.id}: ${h.why}`);
  if (state !== "run") return { lines, stop: `NAMED STOP [NOELLE_OFF] her switch reads ${state ?? "unread"}, not run; nothing posts while she is off` };
  if (!plan.next) return { lines, out: `OUTPUT: posted 0, held ${plan.held.length}, waiting ${plan.waiting}` };
  if (!live) { lines.push(`dry run: would post ${plan.next.id} (${plan.next.business ?? "?"}): ${plan.next.text.slice(0, 80)}…`); return { lines, out: `OUTPUT: posted 0 (dry run), held ${plan.held.length}, waiting ${plan.waiting + 1}` }; }
  const token = env[TOKEN_KEY];
  if (!token) return { lines, stop: `NAMED STOP [LINKEDIN_KEY_MISSING] ${TOKEN_KEY} is not in the vault` };
  const me = await fetchImpl("https://api.linkedin.com/v2/userinfo", { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  const sub = me.ok ? (await me.json().catch(() => null))?.sub : null;
  if (!sub) return { lines, stop: `NAMED STOP [LINKEDIN_KEY_REFUSED] LinkedIn refused the key (${me.status}); renew it with authority-backlink-network scripts/linkedin_auth.py` };
  const res = await fetchImpl("https://api.linkedin.com/rest/posts", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "linkedin-version": API_VERSION, "x-restli-protocol-version": "2.0.0" }, body: JSON.stringify(postBody(`urn:li:person:${sub}`, plan.next.text)), signal: AbortSignal.timeout(20_000) });
  const urn = res.headers?.get?.("x-restli-id") ?? null;
  if (res.status !== 201 || !urn) return { lines, stop: `NAMED STOP [LINKEDIN_POST_REFUSED] ${plan.next.id}: LinkedIn answered ${res.status}${urn ? "" : " with no post id"}` };
  saveLedger({ posted: [...(ledger?.posted ?? []), { id: plan.next.id, urn, at: now }] });
  lines.push(`posted ${plan.next.id} as ${urn}`);
  return { lines, out: `OUTPUT: posted 1, held ${plan.held.length}, waiting ${plan.waiting}` };
}

async function main() {
  const a = process.argv.slice(2);
  const opt = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const bankFile = opt("--bank") ?? BANK, ledgerFile = opt("--ledger") ?? LEDGER;
  const bank = JSON.parse(readFileSync(bankFile, "utf8"));
  const ledger = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, "utf8")) : { posted: [] };
  const control = async () => { const { bossMachine } = await import("./noelle.mjs"); return (await bossMachine()("GET", "/control"))?.state ?? null; };
  const r = await run({ bank, ledger, control, live: a.includes("--live"), saveLedger: (l) => { mkdirSync(dirname(ledgerFile), { recursive: true }); writeFileSync(ledgerFile, JSON.stringify(l, null, 2)); } });
  for (const l of r.lines) console.log(l);
  console.log(r.stop ?? r.out);
  if (r.stop) process.exitCode = 3;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.log(`NAMED STOP [LINKEDIN_RUN_FAILED] ${String(e?.message ?? e).slice(0, 200)}`); process.exitCode = 3; });
