#!/usr/bin/env node
/**
 * One business's market and rival read, by hand or from Noelle's weekly run (her ask 5 Dec 2026).
 *
 *   npm run vault:run -- node scripts/ops/noelle-market.mjs --business keepmyproof [--seeds "phrase a|phrase b"] [--dry]
 *
 * Reads the rival map in ~/Brains/<business>.md, the AI-answer misses from Noelle's context (machine token), then
 * every reader in scripts/ops/lib/noelle-market.mjs. Prints one line per source ("N read" or "not read: why") and
 * writes the whole read, every row cited, to ~/.boss-os/noelle/market/<business>-<date>.json. --dry keeps last
 * week's snapshot untouched (a by-hand look never moves the week-over-week baseline).
 * Exit 0 when at least one rival part and one market source read; NAMED STOP and exit 2 when nothing read (rule 0).
 */
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readWithTopics } from "../../src/shared/boss/brains/brain.mjs";
import { readBusiness, fileStore } from "./lib/noelle-market.mjs";
import { AI_SITES } from "../../src/shared/boss/growth/aiAnswers.mjs";

const arg = (a, k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
const PRIVATE = new Set(["wkys", "we-keep-you-spry"]);

/** One line per source; a stop when nothing read. */
export function summary(business, out) {
  const lines = [], line = (label, r) => lines.push(`${label}: ${r.error ? `not read: ${r.error}` : `${r.items.length} read`}`);
  if (out.note) lines.push(`rival list: ${out.note}`);
  if (out.rivals.error) lines.push(`rivals: not read: ${out.rivals.error}`);
  else for (const r of out.rivals) for (const [id, p] of Object.entries(r.parts)) line(`rival ${r.name}${r.site ? ` (${r.site})` : ""} ${id}`, p);
  for (const [id, p] of Object.entries(out.market)) line(`market ${id}`, p);
  const rivalRead = Array.isArray(out.rivals) && out.rivals.some((r) => Object.values(r.parts).some((p) => !p.error));
  const marketRead = Object.values(out.market).some((p) => !p.error);
  const stop = rivalRead && marketRead ? null : `NAMED STOP [MARKET_READ_EMPTY] ${business}: ${rivalRead ? "" : "no rival part read"}${!rivalRead && !marketRead ? "; " : ""}${marketRead ? "" : "no market source read"}`;
  return { lines, stop };
}

async function main(a = process.argv.slice(2)) {
  const business = arg(a, "--business");
  if (!business || !/^[a-z0-9-]+$/.test(business)) { console.error("usage: noelle-market.mjs --business <slug> [--seeds \"a|b\"] [--dry]"); process.exit(64); }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  let brainText = "";
  try { brainText = readWithTopics(business, (x) => readFileSync(join(homedir(), "Brains", `${x}.md`), "utf8")) ?? ""; } catch { /* the reader names it not read */ }
  let aiMisses = null;
  try { const { bossMachine } = await import("./noelle.mjs"); aiMisses = (await bossMachine()("GET", "/context"))?.aiMisses ?? null; } catch (e) { console.error(`AI-answer misses not read: ${String(e?.message ?? e).slice(0, 160)}`); }
  const { readAnyModel } = await import("./lib/any-model.mjs");
  const ask = async ({ kind, instruction, source, priv }) => {
    const r = await readAnyModel({ worker: "noelle", kind: String(kind), instruction, source, maxOutputTokens: 800, ...(priv ? { private: true } : {}) });
    return r?.status === "ok" ? { text: r.text } : { text: null, why: `${r?.status ?? "no result"}${r?.why ? `: ${r.why}` : ""}` };
  };
  const host = Object.entries(AI_SITES).find(([, s]) => s.business === business)?.[0] ?? null;
  const seeds = (arg(a, "--seeds") ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  const real = fileStore();
  const store = a.includes("--dry") ? { get: real.get, put() {} } : real;
  const out = await readBusiness(business, { brainText, ask, priv: PRIVATE.has(business), store, today, seeds, aiMisses, host });
  const dir = join(homedir(), ".boss-os", "noelle", "market");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${business}-${today}.json`);
  writeFileSync(file, JSON.stringify({ business, today, ...out }, null, 1));
  const { lines, stop } = summary(business, out);
  console.log(lines.join("\n"));
  console.log(`written: ${file}`);
  // One stamped line per source in the run log, so a read-only check can see the readers worked.
  const logDir = join(homedir(), "Library", "Logs", "boss-noelle-market");
  mkdirSync(logDir, { recursive: true });
  appendFileSync(join(logDir, "noelle-market.log"), [...lines, stop ?? "OK"].map((l) => `${today} ${business} ${l}\n`).join(""));
  if (stop) { console.log(stop); process.exit(2); }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(`NAMED STOP [MARKET_READ_CRASHED] ${String(e?.stack ?? e).slice(0, 400)}`); process.exit(2); });
