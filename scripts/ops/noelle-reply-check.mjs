#!/usr/bin/env node
/**
 * THE REPLY CHECK ON NOELLE'S OWN RUNS (task 47 (f): "the same gates on her runs"). Her run loads none of Sequoia's
 * settings (--setting-sources=), so the rules registry's Stop hook (seq-bin reply-check.mjs) never saw her closing words.
 * This is that hook for her sessions, from the SAME module: its HARD check, LIVE_CLAIM (a sold product said to be live,
 * launched or taking payments without a real-sale PASS today), refuses every time, exactly as for Claude's own replies.
 * Its soft checks are left out on purpose: her last line is `OUTPUT: <n> done …` or a NAMED STOP (noelle.mjs finish
 * judges it), never the "NEEDS YOU" line meant for Sequoia, so LAST_LINE would bounce every session.
 * Fail closed: the module unreadable or the check throwing blocks the stop with the reason (her run then ends on the
 * guard's turn cap, a named stop, never a silent pass).
 *   hook: JSON on stdin { transcript_path, stop_hook_active } → {"decision":"block","reason":…} or nothing
 *   --self-test: proves a live claim is blocked and a plain closing line passes, with no network and no model.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MODULE = () => process.env.NOELLE_REPLY_CHECK_MODULE || join(homedir(), "bin", "reply-check.mjs");

/** The decision for one closing reply: { block: reason } or { pass: true }. deps lets the self-test pin the module. */
export async function decide(text, { mod, liveDeps = {} } = {}) {
  let m = mod;
  try { m ??= await import(pathToFileURL(MODULE()).href); }
  catch (e) { return { block: `noelle reply-check: the rules module ${MODULE()} could not be loaded (${String(e?.message ?? e).slice(0, 120)}); fail closed` }; }
  if (typeof m.liveClaimProblems !== "function") return { block: "noelle reply-check: the rules module has no liveClaimProblems; fail closed" };
  try {
    const live = await m.liveClaimProblems(String(text ?? ""), liveDeps);
    return live.hard?.length ? { block: `reply-check (rules registry, LIVE_CLAIM is hard): ${live.hard.join(" ")}` } : { pass: true };
  } catch (e) { return { block: `noelle reply-check: the live-claim check failed (${String(e?.message ?? e).slice(0, 120)}); fail closed` }; }
}

async function hook() {
  let input = {};
  try { input = JSON.parse(readFileSync(0, "utf8") || "{}"); } catch { /* an empty hook input reads as no reply */ }
  let tr = "";
  try { tr = input.transcript_path ? readFileSync(input.transcript_path, "utf8") : ""; } catch { tr = ""; }
  let m = null;
  try { m = await import(pathToFileURL(MODULE()).href); } catch { /* decide() names it */ }
  const reply = m?.lastReply ? m.lastReply(tr) : "";
  if (!reply) return;
  const d = await decide(reply, m ? { mod: m } : {});
  if (d.block) process.stdout.write(JSON.stringify({ decision: "block", reason: `${d.block} Fix the closing words, then end again.` }));
}

async function selfTest() {
  let fails = 0;
  const ok = (c, what) => { console.log(`${c ? "ok" : "FAIL"} ${what}`); if (!c) fails++; };
  const mod = { liveClaimProblems: async (t) => ({ hard: /\bis live\b/i.test(t) ? ["LIVE_CLAIM: WKYS has no real-sale PASS today"] : [], soft: [] }) };
  ok(Boolean((await decide("WKYS is live and taking payments.\nOUTPUT: 2 done", { mod })).block), "a live claim is blocked");
  ok(Boolean((await decide("OUTPUT: 3 done - 3 posts banked", { mod })).pass), "her plain closing line passes (no NEEDS YOU line asked of her)");
  ok(Boolean((await decide("x", { mod: {} })).block), "a module with no live-claim check blocks (fail closed)");
  ok(Boolean((await decide("x", { mod: { liveClaimProblems: async () => { throw new Error("down"); } } })).block), "a check that throws blocks (fail closed)");
  console.log(fails ? `NAMED STOP [SELF_TEST_FAILED] ${fails} failed` : "OUTPUT 4 checks passed");
  process.exitCode = fails ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  (process.argv[2] === "--self-test" ? selfTest() : hook()).catch((e) => { process.stdout.write(JSON.stringify({ decision: "block", reason: `noelle reply-check failed (${String(e?.message ?? e).slice(0, 120)}); fail closed` })); });
}
