#!/usr/bin/env node
/**
 * The GitHub lane for one Simone or Noelle turn (her ask 25 Dec 2026: "simone and noelle should also work on maca nd github
 * with failover"). The Worker takes the lease and dispatches `.github/workflows/agent-turn.yml` only while her Mac
 * is not seen; this takes that exact lease (`/claimed`), never claims a second call, and runs the same runner, the
 * same walls and the same tools her Mac runs, on her Claude seat only. Noelle's GitHub turn is narrower: her own rules,
 * persona, call and playbooks in the prompt, web search and nothing else, and the same reply or release routes.
 *
 * THE LOG OF A PUBLIC REPOSITORY IS PUBLIC. The workflow throws this process's output away; all that is printed is the
 * one line in AGENT_TURN_RESULT: a state, a stop name the runner's own public source already carries, the lane, the
 * kind of credential and one capped count. No other word from a session or a message can reach it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { cooldownEnv, scratchDir } from "./lib/private-dir.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { containsCredential } from "../../src/shared/boss/service/secretLines.mjs";
import { aiRunBin, runAs } from "./lib/ai-run.mjs";
import { runResult } from "./lib/noelle-session-limit.mjs";
import { CHARTER_FILE, REPLIES_FILE, STANDING_FILE, bossMachine, personaText } from "./noelle.mjs";
import { laneStore } from "./lib/lane-store.mjs";
import { laneOut } from "../../src/shared/boss/laneState.mjs";
import { MAC_ONLY, launcherStop, runAgent, runSimone, simoneLanes } from "./simone.mjs";

export { MAC_ONLY };

/** Where an off-Mac turn is running: GitHub's runner, or the private container behind it (AGENT_PLACE). */
const placeOf = (env) => (env.AGENT_PLACE === "container" ? "in a private Cloudflare container" : "on GitHub");
/** Lanes that need her own sign-in on the machine: the container has none of them yet, and GitHub never gets them. */
const SIGN_IN_LANES = ["codex_seat", "agy_claude", "agy_gemini"];
const offMacNote = (place, saved) => `

This run is ${place}, not her Mac. If the work needs her Mac (Chrome, keychain, Mac files, Mac-only commands), say what is left and close with NAMED STOP [${MAC_ONLY}] followed by a short reason.${saved ? "\n\nGitHub cannot be reached from this run: you cannot read a repository, push, land or ship. Say which part of the ask was not done for that reason." : ""}`;

/** Added to her answer by code when the run could not reach GitHub, whatever the model wrote. */
const savedCodeNote = (saved) => `\n\n(This run could not reach GitHub, so it used the backup's saved code, commit ${saved}. Nothing was pushed or landed, and anything that needs GitHub is not done.)`;

/**
 * The runner's view of the Boss API for one dispatched turn: its claim is the lease the Worker already holds, and a
 * reply that says the work needs her Mac is put back for the Mac, keeping the finished steps, instead of being sent as
 * the answer.
 */
export function dispatchedApi(api, turn, saved = "") {
  return async (method, path, body) => {
    if (path === "/claim") return api("POST", "/claimed", { id: turn.id, lease: turn.lease, turn: turn.turn });
    if (path === "/reply" && typeof body?.text === "string" && body.text.split("\n").some((l) => l.trim() === MAC_ONLY)) {
      const text = body.text.split("\n").filter((l) => l.trim() !== MAC_ONLY).join("\n").trim().slice(0, 4000);
      const work = (Array.isArray(body.work) ? body.work : []).filter((w) => typeof w === "string" && w.trim()).map((w) => w.slice(0, 200)).slice(0, 100);
      const result = await api("POST", "/release", { id: body.id, lease: body.lease, turn: turn.turn, code: MAC_ONLY, ...(work.length ? { partial: { text, work } } : {}) });
      return { replied: result?.released === true };
    }
    if (saved && path === "/reply" && typeof body?.text === "string") {
      const note = savedCodeNote(saved);
      body = { ...body, text: `${body.text.slice(0, 20_000 - note.length)}${note}` };
    }
    return api(method, path, ["/release", "/reply", "/handoff"].includes(path) ? { ...body, turn: turn.turn } : body);
  };
}

const PUBLIC_LANES = ["claude_seat", "codex_seat", "agy_claude", "agy_gemini", "claude_api"];

/** Which kind of credential the run held, told by its published prefix. No part of the value is ever returned. */
export function credentialType(env) {
  const token = env.CLAUDE_CODE_OAUTH_TOKEN ?? "";
  if (!token) return "none";
  return token.startsWith("sk-ant-oat") ? "oauth" : token.startsWith("sk-ant-api") ? "api_key" : "unknown";
}

/** The n of the last "OUTPUT: <n> done" line in a session's answer, or null when it wrote none. */
export function outputCount(log) {
  const found = [...runResult(log).text.matchAll(/^OUTPUT:[ \t]*(\d{1,6})[ \t]+done\b/gm)].at(-1);
  return found ? Number(found[1]) : null;
}

const RUNNER_SOURCES = ["./agent-turn.mjs", "./simone.mjs", "./noelle.mjs", "./lib/ai-run.mjs", "./lib/noelle-session-limit.mjs"];
const NUMBERED_STOP = /^(?:AGY_EXIT|CLAUDE_API|RUN_EXIT)_(?:\d{1,3}|UNKNOWN)$/;

// A session can end with any `NAMED STOP [...]` it likes, a person's name included, and the runner passes the name on.
// So a name is printed only when the runner or the launcher already writes that word in its own public source; a name
// they build from an exit status is held to its shape. A source that cannot be read vouches for nothing.
function runnerWrote(code, env) {
  if (NUMBERED_STOP.test(code)) return true;
  const word = new RegExp(`(?<![A-Z0-9_])${code}(?![A-Z0-9_])`);
  return [...RUNNER_SOURCES.map((file) => new URL(file, import.meta.url)), aiRunBin(env)].some((file) => {
    try {
      return word.test(readFileSync(file, "utf8"));
    } catch {
      return false;
    }
  });
}

/**
 * The one line the public log may carry: closed words and one capped count, nothing else from the turn itself. A failed
 * turn printed "retry NO_OUTPUT_LINE" for days with nothing to tell a dead seat from a session that wrote no closing
 * line (30 Dec 2026), so the line also says which lane ran, which kind of credential it held and what it counted.
 */
export function publicLine(state, code, facts, env = process.env) {
  const word = ["done", "refused", "idle", "retry"].includes(state) ? state : "retry";
  if (word === "refused" && code === MAC_ONLY) return "NAMED STOP [MAC_ONLY] The turn was handed back to her Mac";
  const line = /^[A-Z0-9_]{1,50}$/.test(code ?? "") ? `${word} ${runnerWrote(code, env) ? code : "OTHER_STOP"}` : word;
  if (!facts) return line;
  const lane = PUBLIC_LANES.includes(facts.lane) ? facts.lane : "none";
  const cred = ["oauth", "api_key", "none"].includes(facts.cred) ? facts.cred : "unknown";
  if (facts.output === undefined) return `${line} lane=${lane} cred=${cred}`;
  const output = Number.isSafeInteger(facts.output) && facts.output >= 0 ? Math.min(facts.output, 999) : "none";
  return `${line} lane=${lane} cred=${cred} output=${output}`;
}

/** The turn the Worker dispatched, or null when the inputs are not one. */
export function dispatchedTurn(env) {
  const lease = Number(env.AGENT_TURN_LEASE);
  const turn = { id: env.AGENT_TURN_ID ?? "", lease, turn: env.AGENT_TURN_TOKEN ?? "" };
  return turn.id && Number.isSafeInteger(lease) && lease > 0 && turn.turn ? turn : null;
}

const noelleNote = (place) => `

## This run is ${place}, not her Mac
You have web search and nothing else: no noelle-tool, no files, no browser, no mail, and no other agent. Ignore every instruction above that needs one of those; her playbooks and rulings are below, so read nothing from disk. Answer her from what is written here. Nothing is sent, posted or changed in this run. If her call needs the Mac or any of those tools, say what is left and end your reply with a final line ${MAC_ONLY}`;

const RULES_FILE = fileURLToPath(new URL("../../docs/WORKING_RULES.md", import.meta.url));

/** Her playbooks and rulings from the Worker's screened context; a held business is left out. */
function playbookText(context) {
  const books = Object.values(context?.playbooks ?? {}).filter((b) => b && !b.held && b.text)
    .map((b) => `### ${b.label}\n${String(b.text).slice(0, 12_000)}`);
  const rulings = (context?.businesses ?? []).filter((b) => b && !b.held && b.rulings)
    .map((b) => `### ${b.label}: her rulings\n${(typeof b.rulings === "string" ? b.rulings : JSON.stringify(b.rulings)).slice(0, 4_000)}`);
  return `## Today ${context?.today ?? ""}: her playbooks and rulings\n${[...books, ...rulings].join("\n\n")}`.slice(0, 80_000);
}

/** Her charter, standing rules and reply rules as one persona, with this machine's home filled in. */
export function noellePersona(home) {
  return [CHARTER_FILE, STANDING_FILE, REPLIES_FILE].map((file) => readFileSync(file, "utf8")).join("\n\n").replaceAll("__HOME__", home);
}

/** The whole prompt of one turn on GitHub. The agent eval fingerprints this, so it is built in one place. */
export function noellePrompt({ rules, persona, call, context, place = "on GitHub" }) {
  return `${personaText({ rules, persona, call })}\n\n${playbookText(context)}${noelleNote(place)}`;
}

/**
 * One dispatched Noelle call: takes the lease the Worker already holds, answers on her Claude seat behind walls (web
 * search only, no files, no Mac), and replies through the same route her Mac uses. Every end without a sent reply puts
 * the call back; the public log gets a fixed code.
 */
export async function noelleTurn(env, { api, runAsImpl = runAs, facts = {}, store = null } = {}) {
  const turn = dispatchedTurn(env);
  if (!turn) return { state: "retry", code: "AGENT_TURN_INPUTS" };
  api ??= bossMachine(fetch, env, "/growth/noelle");
  const { call } = await api("POST", "/call/claimed", { id: turn.id, lease: turn.lease, turn: turn.turn });
  if (!call) return { state: "idle", code: "NOELLE_CALL_GONE" };
  const release = async (state, code, why) => {
    try {
      const put = await api("POST", "/call/release", { task_id: call.task_id, stop: `NAMED STOP [${code}] ${why}`, turn: turn.turn });
      return { state: put?.released ? state : "retry", code };
    } catch {
      return { state: "retry", code };
    }
  };
  // Claimed first, so a missing secret reaches Boss OS's alarm and not only this log.
  if (!env.CLAUDE_CODE_OAUTH_TOKEN) return await release("retry", "NO_SEAT_TOKEN", `the run ${placeOf(env)} has no Claude plan token`);
  try {
    const context = await api("GET", "/context");
    const prompt = noellePrompt({ rules: readFileSync(RULES_FILE, "utf8"), persona: noellePersona(env.HOME ?? homedir()), call, context, place: placeOf(env) });
    if (containsCredential(prompt, env)) return await release("refused", "SECRET_INPUT", "a credential was found in her input");
    const work = mkdtempSync(join(tmpdir(), "noelle-turn-"));
    // In the cloud her settings sit in the runner's own folder, not shared /tmp; her jail is shown this one, read-only.
    const walls = scratchDir("noelle-walls-", env.HOME ?? homedir());
    const settings = join(walls, "settings.json");
    writeFileSync(settings, JSON.stringify({ permissions: { allow: ["WebSearch"] } }), { mode: 0o600 });
    const lockedArgs = `--permission-mode dontAsk --setting-sources= --settings ${settings} --strict-mcp-config --tools WebSearch --max-turns 20`;
    facts.lane = "claude_seat";
    const run = await runAsImpl("growth.noelle", {
      prompt, cwd: work, network: true, timeoutMin: 30,
      env: {
        HOME: env.HOME ?? homedir(), USER: env.USER ?? "runner", PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", TMPDIR: "/tmp",
        GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
        AI_RUN_NO_CREDIT: "1", AI_RUN_NO_CLAUDE_FALLBACK: "1", AI_RUN_CLAUDE_ARGS: lockedArgs,
        CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN,
        ...cooldownEnv(env.HOME ?? homedir()), AGENT_TOOLS_TURN: basename(walls),
      },
    });
    const text = String(run?.out ?? "").trim();
    const stop = launcherStop({ ...run, log: run?.out });
    // A refused sign-in or a met limit is written down, so the next turn here and on her Mac reads it.
    if (stop) await store?.mark("claude_seat", stop);
    if (stop === "CLAUDE_LIMIT") await store?.rateEvent?.(run?.out);
    if (stop === "SEAT_TOKEN_REFUSED") return await release("retry", "SEAT_TOKEN_REFUSED", "Claude refused the plan token");
    if (run?.code !== 0 || run.timedOut || run.unavailable || !text) return await release("retry", "NOELLE_LANE_FAILED", "her Claude seat gave no answer");
    // An answer that ended on her limit is still sent, but the seat is not healthy.
    if (!laneOut(stop)) await store?.clear("claude_seat");
    if (text.split("\n").some((line) => line.trim() === MAC_ONLY)) return await release("refused", "MAC_ONLY", "her call needs her Mac");
    if (containsCredential(text, env)) return await release("refused", "SECRET_OUTPUT", "a credential was found in her answer");
    const sent = await api("POST", "/call/reply", { task_id: call.task_id, text, turn: turn.turn });
    if (!sent?.replied) return await release("retry", "REPLY_REFUSED", "the reply was not taken");
    return { state: "done", code: "REPLY_SENT" };
  } catch {
    return await release("retry", "GITHUB_TURN_ERROR", `the run ${placeOf(env)} failed before her reply`);
  }
}

/** One dispatched Simone call on her Claude seat. `facts` collects what the public line says about the launch. */
export async function simoneTurn(env, facts = {}, { api, lanes, store = null } = {}) {
  facts.output = null;
  const turn = dispatchedTurn(env);
  if (!turn) return { state: "retry", code: "AGENT_TURN_INPUTS" };
  api ??= dispatchedApi(bossMachine(fetch, env, "/simone"), turn, env.AGENT_CODE_SAVED);
  if (!env.CLAUDE_CODE_OAUTH_TOKEN) {
    const { call } = await api("POST", "/claim", {});
    if (call) await api("POST", "/release", { id: call.id, lease: call.lease, code: "NO_SEAT_TOKEN" });
    return { state: "retry", code: "NO_SEAT_TOKEN" };
  }
  const runAsImpl = (key, opts) => runAs(key, { ...opts, env: { ...(opts?.env ?? env), CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN } });
  // Her Claude seat only: the other seats are logins on her Mac.
  if (!lanes) {
    const note = offMacNote(placeOf(env), env.AGENT_CODE_SAVED);
    const all = simoneLanes((lane, model) => (call, prompt) => runAgent(call, prompt + note, api, lane, model, { runAsImpl }));
    lanes = all.filter(({ lane }) => lane === "claude_seat");
    // The container takes these once each is signed in there; until then it says so and moves on to Claude.
    if (env.AGENT_PLACE === "container") {
      facts.notSignedIn = all.map(({ lane }) => lane).filter((lane) => SIGN_IN_LANES.includes(lane));
      for (const lane of facts.notSignedIn) console.error(`[simone] NAMED EVENT [AGENT_LANE_SKIPPED] ${lane}: not signed in here`);
    }
  }
  if (!lanes.length) return { state: "retry", code: "NO_CLAUDE_LANE" };
  const watched = lanes.map(({ lane, run }) => ({ lane, run: async (call, prompt) => {
    facts.lane = lane;
    const tried = await run(call, prompt);
    facts.output = outputCount(tried?.log);
    return tried;
  } }));
  return runSimone({ api, lanes: watched, github: true, limits: store, hasCredential: (text) => containsCredential(text, env) });
}

async function main(env = process.env) {
  let result = { state: "retry", code: "AGENT_TURN_UNAVAILABLE" };
  const facts = { cred: credentialType(env) };
  // A stop ends the whole process group: Claude dies of it, and this process lives the few seconds it needs to put
  // the item back with the steps already done. Without this the part-done work is lost with the turn.
  process.on("SIGTERM", () => {});
  let store = null;
  try {
    // A GitHub runner keeps nothing between runs: which sign-ins are dead is read from Boss OS.
    if (env.BOSS_OPEN_LOOPS_TOKEN) store = laneStore({ api: bossMachine(fetch, env, "/agent-lanes"), place: "cloud" });
    if (env.AGENT_NAME === "noelle") result = await noelleTurn(env, { facts, store });
    else if (env.AGENT_NAME === "simone") result = await simoneTurn(env, facts, { store });
    else result = { state: "retry", code: "AGENT_UNKNOWN" };
  } catch {
    // The error's text may carry the turn; the fixed code above is all the public log gets.
  }
  const line = publicLine(result.state, result.code, facts, env);
  const skipped = facts.notSignedIn?.length ? `not signed in: ${facts.notSignedIn.join(", ")}\n` : "";
  if (env.AGENT_TURN_RESULT) writeFileSync(env.AGENT_TURN_RESULT, `${line}\n${skipped}`);
  // The same line, kept in Boss OS (r3-d1). The door refuses anything but the redacted words; a lost write costs the
  // record, never the turn.
  await store?.turn(env.AGENT_NAME, line, env.GITHUB_RUN_ID);
  if (result.state === "retry") process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
