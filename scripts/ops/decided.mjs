#!/usr/bin/env node
/**
 * LOG ONE DECISION ON HER "DECIDED FOR YOU" PAGE (owner, 28 Nov 2026: "an central place to look for all
 * decisions you made for me (that are consequential in any way)"). What counts: docs/boss/DECIDED_FOR_YOU.md.
 *
 *   npm run decided -- --by coordinator --what "Moved the P&P reels to 7 PM" --why "Their views peak at 7" \
 *     --undo "Set the Buffer slot back to 12 PM" --kind her-taste [--alt "Keep noon"] [--business porch-and-party] \
 *     [--link https://github.com/…] [--ref <your own id>] [--source cli|pr]
 *
 * Runs through the vault (`npm run decided` wraps vault:run): BOSS_PASSCODE → POST /api/boss/auth/unlock →
 * POST /api/boss/decisions. The same --ref (default: who + what + today) twice is one row.
 *
 * RULE 0: exit 0 only when the API answered with the stored row (new, or the same ref already there).
 *   2 [DECIDED_USAGE]       a missing or wrong flag, named
 *   3 [DECISION_REFUSED]    the API refused the decision (its reason printed); [FUND_DECISION_REFUSED] a
 *                           West Peek Ventures decision, refused before sending (it stays in West Peek OS)
 *   4 [NO_PASSCODE]         not run through the vault
 *   5 [UNLOCK_FAILED]       Boss OS refused the passcode
 *   6 [BOSS_UNREACHABLE]    no answer, a server error, or an answer without the row
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { FUND_REFUSED, decisionProblems } from "../../src/shared/boss/decisions/decisions.mjs";
import { BRAIN_SLUGS } from "../../src/shared/boss/brains/brain.mjs";
import { dayOf } from "../../src/shared/boss/schedule/clock.mjs";

const FLAGS = { by: "by", what: "what", why: "why", undo: "undo", kind: "kind", alt: "alternatives", business: "business", link: "link", ref: "source_ref", source: "source" };

/** argv → the decision body, or { usage } naming what is wrong. Pure. */
export function readArgs(argv, now = Date.now()) {
  const b = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z]+)$/.exec(argv[i]);
    if (!m || !(m[1] in FLAGS)) return { usage: `unknown argument ${argv[i]}` };
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) return { usage: `--${m[1]} needs a value` };
    b[FLAGS[m[1]]] = v; i++;
  }
  b.source ??= "cli";
  if (b.source !== "cli" && b.source !== "pr") return { usage: "--source is cli or pr" };
  b.business ??= "all";
  b.source_ref ??= `cli:${createHash("sha256").update(`${b.by ?? ""}\n${b.what ?? ""}\n${dayOf(now)}`).digest("hex").slice(0, 24)}`;
  const problems = decisionProblems(b, { slugs: BRAIN_SLUGS });
  const fund = problems.find((p) => p.includes(`[${FUND_REFUSED}]`));
  if (fund) return { refused: fund.replace(/^NAMED STOP \[[A-Z_]+\]\s*/, "") };
  if (problems.length) return { usage: problems.join("; ") };
  return { body: b };
}

/** One run. Returns the exit code; prints one line. */
export async function run(argv, { env = process.env, fetchImpl = fetch, out = console.log, err = console.error, now = Date.now(), onLogged = null } = {}) {
  const stop = (code, tag, why) => { err(`NAMED STOP [${tag}] ${why}`); return code; };
  const a = readArgs(argv, now);
  if (a.refused) return stop(3, FUND_REFUSED, `${a.refused}; nothing was logged`);
  if (a.usage) return stop(2, "DECIDED_USAGE", `${a.usage}. Usage: npm run decided -- --by <who> --what <what> --why <why> --undo <how> --kind <${["money", "public", "data", "account", "business-rule", "hard-to-undo", "her-taste"].join("|")}>`);
  if (!env.BOSS_PASSCODE) return stop(4, "NO_PASSCODE", "run it through the vault: npm run decided -- …");
  const origin = env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
  let res;
  try {
    const u = await fetchImpl(`${origin}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE, jobKey: env.BOSS_JOB_KEY }) });
    if (!u.ok) return stop(5, "UNLOCK_FAILED", `Boss OS refused the passcode (${u.status}); nothing was logged`);
    const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
    res = await fetchImpl(`${origin}/api/boss/decisions`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(a.body) });
  } catch (e) {
    return stop(6, "BOSS_UNREACHABLE", `${e instanceof Error ? e.message : String(e)}; nothing was logged`);
  }
  const json = await res.json().catch(() => null);
  if (res.status >= 400 && res.status < 500) return stop(3, "DECISION_REFUSED", `${json?.error ?? `refused (${res.status})`}${json?.hint ? `: ${json.hint}` : ""}`);
  const d = json?.data?.decision;
  if (!res.ok || !d?.id || d.source_ref !== a.body.source_ref) return stop(6, "BOSS_UNREACHABLE", `Boss OS answered ${res.status} without the stored decision; nothing is confirmed logged`);
  const line = json.data.created ? `LOGGED ${d.id}: ${d.what}` : `ALREADY LOGGED ${d.id} (same ref): ${d.what}`;
  out(line);
  if (onLogged) { try { await onLogged(`${new Date(now).toISOString()} ${line}`); } catch { /* the row is stored; the log is a convenience */ } }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // The Mac's own record (~/Library/Logs/decided.log), the PR's read-only outcome check. Ids and her words only.
  // Loaded here, not at the top: the module is also imported by the Workers test pool, which has no node:fs.
  const onLogged = async (line) => {
    const { appendFileSync, mkdirSync } = await import("node:fs");
    const dir = `${process.env.HOME}/Library/Logs`;
    mkdirSync(dir, { recursive: true });
    appendFileSync(`${dir}/decided.log`, `${line}\n`);
  };
  run(process.argv.slice(2), { onLogged }).then((code) => process.exit(code), (e) => { console.error(`NAMED STOP [BOSS_UNREACHABLE] ${e?.message ?? e}`); process.exit(6); });
}
