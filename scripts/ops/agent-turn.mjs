#!/usr/bin/env node
/**
 * The GitHub lane for one Simone turn (her ask 25 Dec 2026: "simone and noelle should also work on maca nd github
 * with failover"). The Worker takes the lease and dispatches `.github/workflows/agent-turn.yml` only while her Mac
 * is not seen; this takes that exact lease (`/claimed`), never claims a second call, and runs the same runner, the
 * same walls and the same tools her Mac runs, on her Claude seat only.
 *
 * THE LOG OF A PUBLIC REPOSITORY IS PUBLIC. The workflow throws this process's output away; all that is printed is the
 * one line in AGENT_TURN_RESULT, built from a fixed state word and a fixed stop code, never from a message.
 */
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { containsCredential } from "../../src/shared/boss/service/secretLines.mjs";
import { aiRunBin, runAs } from "./lib/ai-run.mjs";
import { bossMachine } from "./noelle.mjs";
import { laneLimits, runAgent, runSimone, simoneLanes } from "./simone.mjs";

export const MAC_ONLY = "MAC_ONLY";

const GITHUB_NOTE = `

This run is on GitHub, not her Mac. If the work needs her Mac (Chrome, keychain, Mac files, Mac-only commands), say what is left and end your reply with a final line ${MAC_ONLY}`;

/**
 * The runner's view of the Boss API for one dispatched turn: its claim is the lease the Worker already holds, and a
 * reply that says the work needs her Mac is put back for the Mac, keeping the finished steps, instead of being sent as
 * the answer.
 */
export function dispatchedApi(api, turn) {
  return async (method, path, body) => {
    if (path === "/claim") return api("POST", "/claimed", { id: turn.id, lease: turn.lease, turn: turn.turn });
    if (path === "/reply" && typeof body?.text === "string" && body.text.split("\n").some((l) => l.trim() === MAC_ONLY)) {
      const text = body.text.split("\n").filter((l) => l.trim() !== MAC_ONLY).join("\n").trim().slice(0, 4000);
      const work = (Array.isArray(body.work) ? body.work : []).filter((w) => typeof w === "string" && w.trim()).map((w) => w.slice(0, 200)).slice(0, 100);
      await api("POST", "/release", { id: body.id, lease: body.lease, code: MAC_ONLY, ...(work.length ? { partial: { text, work } } : {}) });
      return { replied: true };
    }
    return api(method, path, body);
  };
}

/** The one line the public log may carry: a state word and a stop code, nothing from the turn itself. */
export function publicLine(state, code) {
  const word = ["done", "refused", "idle", "retry", "dry-run"].includes(state) ? state : "retry";
  return /^[A-Z0-9_]{1,50}$/.test(code ?? "") ? `${word} ${code}` : word;
}

/** The turn the Worker dispatched, or null when the inputs are not one. */
export function dispatchedTurn(env) {
  const lease = Number(env.AGENT_TURN_LEASE);
  const turn = { id: env.AGENT_TURN_ID ?? "", lease, turn: env.AGENT_TURN_TOKEN ?? "" };
  return turn.id && Number.isSafeInteger(lease) && lease > 0 && turn.turn ? turn : null;
}

/**
 * Noelle is off (business-map.json), so her GitHub lane only proves the runner can start her: claude, the seq-bin
 * launcher and the sandbox are present. It claims nothing and does no work.
 */
export function dryRun({ home = homedir(), probe = (cmd) => execFileSync(cmd, ["--version"], { stdio: "ignore" }) } = {}) {
  for (const cmd of ["claude", "bwrap"]) {
    try { probe(cmd); } catch { return { state: "retry", code: `DRY_RUN_NO_${cmd.toUpperCase()}` }; }
  }
  // Presence only: the run itself is started by simone.mjs runAgent, which locks it.
  return existsSync(aiRunBin({ HOME: home })) ? { state: "dry-run", code: "LANE_READY" } : { state: "retry", code: "DRY_RUN_NO_AI_RUN" };
}

async function simoneTurn(env) {
  const turn = dispatchedTurn(env);
  if (!turn) return { state: "retry", code: "AGENT_TURN_INPUTS" };
  if (!env.CLAUDE_CODE_OAUTH_TOKEN) return { state: "retry", code: "NO_SEAT_TOKEN" };
  const api = dispatchedApi(bossMachine(fetch, env, "/simone"), turn);
  const runAsImpl = (key, opts) => runAs(key, { ...opts, env: { ...(opts?.env ?? env), CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN } });
  // Her Claude seat only: the other seats are logins on her Mac.
  const lanes = simoneLanes((lane, model) => (call, prompt) => runAgent(call, prompt + GITHUB_NOTE, api, lane, model, { runAsImpl }))
    .filter(({ lane }) => lane === "claude_seat");
  if (!lanes.length) return { state: "retry", code: "NO_CLAUDE_LANE" };
  return runSimone({ api, lanes, limits: laneLimits(join(homedir(), "Work", "simone", "lane-limits.json")), hasCredential: (text) => containsCredential(text, env) });
}

async function main(env = process.env) {
  let result = { state: "retry", code: "AGENT_TURN_UNAVAILABLE" };
  try {
    if (env.AGENT_NAME === "noelle") result = dryRun();
    else if (env.AGENT_NAME === "simone") result = await simoneTurn(env);
    else result = { state: "retry", code: "AGENT_UNKNOWN" };
  } catch {
    // The error's text may carry the turn; the fixed code above is all the public log gets.
  }
  if (env.AGENT_TURN_RESULT) writeFileSync(env.AGENT_TURN_RESULT, `${publicLine(result.state, result.code)}\n`);
  if (result.state === "retry") process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
