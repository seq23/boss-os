/**
 * DOES EVERY BACKUP AI LANE STILL ANSWER? One tiny made-up question to each, once a day, inside the credential check.
 *
 * Why (30 Dec 2026): when her Claude seat key was revoked, the lanes meant to take over were mostly unable to, and
 * nothing had said so. `cred_claude_seat` and the Claude API key were already checked daily; the lanes behind them never.
 *
 * live    — it answered, or it is signed in and only out of allowance (that comes back by itself; the detail says so).
 * dead    — the sign-in or key is missing or refused. A person has to fix it, so it is an alert.
 * unknown — it did not answer for any other reason. Never `live` (Rule 0).
 *
 * The question holds no private text, so a free lane may read it. A detail names the lane and the reason, never the
 * reply, a key or an address. The capped Claude API is never called from here: this check spends no API money.
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAINS } from "../../../src/shared/models/chains.mjs";
import { readFreeLane } from "../../../src/worker/boss/router/freeModel.ts";
import { agySeat, agyUsage, codexSeat } from "./any-model.mjs";
import { onMac } from "./seat-env.mjs";

export const LANE_SENTINEL = "LANE-CHECK-OK";
const PROMPT = `This is a connection check. Reply with exactly ${LANE_SENTINEL} and nothing else.`;

/** lane in chains.json -> its row in the register. Both Antigravity lanes share one sign-in, so they share one row. */
export const LANE_ROWS = Object.freeze({
  codex_seat: "cred_lane_codex",
  agy_claude: "cred_lane_agy",
  agy_gemini: "cred_lane_agy",
  gemini_free: "cred_lane_gemini_free",
  workers_ai_cf2: "cred_lane_workers_ai_cf2",
  openrouter_free: "cred_lane_openrouter_free",
});
/** Simone's own Antigravity sign-in, separate from the Mac's: the one her runs really use. */
export const SIMONE_AGY_ROW = "cred_lane_agy_simone";
/**
 * Lanes with no row here, on purpose: the seat (probeSeat) and the API key (the Worker) have their own; West Peek's seat
 * is West Peek OS's; workers_ai_main is a binding inside the Worker, so it has no sign-in to lapse and none on the Mac.
 */
export const NOT_HERE = Object.freeze(["claude_seat", "claude_api", "wp_claude_seat", "workers_ai_main"]);

const OUT = /usage limit|hit your .{0,20}limit|weekly limit|rate.?limit|quota|allowance|too many requests|\b429\b/i;
const REFUSED = /not (logged|signed) in|log ?in again|sign ?in again|please (log|sign) ?in|unauthori[sz]ed|revoked|expired|invalid.{0,20}(key|token|credential)|\b401\b/i;

/** The kind of failure, never its text: a CLI's own words can carry an address or a key. */
export function laneState(words) {
  const t = String(words ?? "");
  if (OUT.test(t)) return { state: "live", detail: "Signed in, but out of allowance for now, so it cannot take over until that resets." };
  if (REFUSED.test(t)) return { state: "dead", detail: "The sign-in or key was refused." };
  if (/ETIMEDOUT|timed out|deadline/i.test(t)) return { state: "unknown", detail: "It did not answer in time." };
  return { state: "unknown", detail: "It gave no answer and no reason this check knows." };
}

const ANSWERED = { state: "live", detail: "Answered today's check." };

export function probeCodex({ env = process.env, run = spawnSync, usable } = {}) {
  let seen = null;
  const capture = (...a) => { seen = run(...a); return seen; };
  const out = codexSeat(PROMPT, { env, run: capture, ...(usable ? { usable } : {}) });
  if (out.text?.includes(LANE_SENTINEL)) return ANSWERED;
  if (out.skipped) return { state: "dead", detail: "Codex is not signed in on the ChatGPT plan." };
  return laneState(`${out.why ?? ""} ${seen?.stderr ?? ""} ${seen?.stdout ?? ""}`);
}

export function probeAgy({ env = process.env, run = spawnSync } = {}) {
  let usageRun = null;
  const usage = agyUsage({ run: (...a) => { usageRun = run(...a); return usageRun; } });
  if (!usage) return laneState(`${usageRun?.error?.code ?? ""} ${usageRun?.stderr ?? ""} ${usageRun?.stdout ?? ""}`);
  const notes = [];
  let worst = null;
  for (const [lane, model] of [["agy_claude", "claude_opus"], ["agy_gemini", "neon_high"]]) {
    const name = lane === "agy_claude" ? "Claude models" : "Gemini models";
    const left = usage[CHAINS.lanes[lane].agyGroup];
    if (left !== undefined && left <= 0) { notes.push(`${name}: weekly allowance used up.`); continue; }
    let seen = null;
    const out = agySeat(PROMPT, { env, run: (...a) => { seen = run(...a); return seen; }, model: CHAINS.models.agy[model] });
    const r = out.text?.includes(LANE_SENTINEL) ? ANSWERED : laneState(`${out.why ?? ""} ${seen?.stderr ?? ""} ${seen?.stdout ?? ""}`);
    notes.push(`${name}: ${r.detail}`);
    if (r.state !== "live" && worst !== "dead") worst = r.state;
  }
  return { state: worst ?? "live", detail: `Signed in. ${notes.join(" ")}` };
}

/** Read-only: asks, inside Simone's own walls, whether her Antigravity is signed in. Spends no allowance. */
export function probeSimoneAgy({ run = spawnSync } = {}) {
  const script = join(fileURLToPath(new URL(".", import.meta.url)), "..", "simone-agy-signin.mjs");
  const r = run(process.execPath, [script, "--check"], { encoding: "utf8", timeout: 180_000, cwd: homedir(), maxBuffer: 4 * 1024 * 1024 });
  const said = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  if (!r.error && r.status === 0) return { state: "live", detail: "Simone's own Antigravity is signed in." };
  if (said.includes("[AGY_SIGNIN_NEEDED]")) return { state: "dead", detail: "Simone's own Antigravity is not signed in, so her runs skip it." };
  return { state: "unknown", detail: "Simone's Antigravity sign-in could not be read." };
}

export async function probeFree(lane, { env = process.env, read = readFreeLane } = {}) {
  let r;
  try {
    r = await read(lane, { worker: "toni", instruction: PROMPT, source: "Connection check.", maxOutputTokens: 200 }, env);
  } catch (e) {
    return laneState(e?.message);
  }
  if (r.status === "ok") return String(r.text).includes(LANE_SENTINEL) ? ANSWERED : { state: "live", detail: "It answered, though not word for word." };
  if (r.status === "allowance-exhausted") return laneState("allowance");
  if (r.skipped) return { state: "dead", detail: "Its key is missing or not usable here, so it is skipped every time." };
  return laneState(r.why);
}

/** One row per sign-in. A lane that throws is `unknown`; it never stops the others or the login checks before them. */
export async function probeLanes({ env = process.env, mac = onMac(env), probes = {} } = {}) {
  const rows = [];
  const add = async (id, fn) => {
    let r;
    try { r = await fn(); } catch { r = { state: "unknown", detail: "The check itself failed on this lane." }; }
    rows.push({ id, ...r });
  };
  const off = { state: "unknown", detail: "Checked off the Mac, where this sign-in does not exist." };
  await add("cred_lane_codex", () => (mac ? (probes.codex ?? probeCodex)({ env }) : off));
  await add("cred_lane_agy", () => (mac ? (probes.agy ?? probeAgy)({ env }) : off));
  await add(SIMONE_AGY_ROW, () => (mac ? (probes.simoneAgy ?? probeSimoneAgy)({}) : off));
  for (const lane of ["gemini_free", "workers_ai_cf2", "openrouter_free"]) {
    await add(LANE_ROWS[lane], () => (probes.free ?? probeFree)(lane, { env }));
  }
  return rows;
}
