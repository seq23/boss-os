#!/usr/bin/env node
/**
 * NOELLE'S BROKER, BEHIND ONE SOCKET (29 Nov 2026; the owner's approved plan, https://claude.ai/artifact/4yRqaqGbr5nLr445r1kwtJ,
 * step 4, from the hostile review's F2 and F9: ~/Work/tasks/noelle-limitless-plan.review.md).
 *
 * Before: her two wrappers (noelle-tool, land-after) were sandbox `excludedCommands`, so the WHOLE Bash command she
 * typed ran outside the sandbox: a `$(…)` in an argument was expanded by an unsandboxed shell with the owner's
 * Keychain and gh login in reach. Now nothing she types ever runs outside the box:
 *
 *   inside her sandbox   ~/.boss-os/noelle/bin/noelle-tool (and land-after, the same file) is a client: it reads the
 *                        files a verb takes (her PR body, her backlink list) itself, under the sandbox's own read
 *                        rules, and sends {argv, files} as one JSON line over one Unix socket.
 *   outside it           this daemon, started by noelle.sh for her run and stopped when it ends. Arguments arrive as
 *                        bytes and are passed to node as an argv array (execFile, never a shell). A file arrives as
 *                        its content, written into ~/.boss-os/noelle/inbox/<id>/ (hers neither to read nor write),
 *                        so a path she swaps for a link after a check reaches nothing (the old TOCTOU, F9).
 *
 * Every request is checked against the verb table (exactly these verbs, exactly these argument counts), then against
 * Simone's control row (noelle.mjs `control`, read at most once a minute, fail closed: unreadable = stopped; her caps
 * only lower the 300 requests a run and the 3 PRs a run).
 * The verbs themselves keep every check they had (noelle.mjs, noelle-github.mjs; land-after's shape below).
 *
 *   node noelle-broker.mjs serve <socket>   the daemon (noelle.sh)
 *   scripts/ops/noelle-broker-client.mjs     the client, copied to ~/.boss-os/noelle/bin by lib/noelle-sandbox.sh
 *                                            (her sandbox cannot read this repo, so it imports nothing from it)
 */
import { execFile } from "node:child_process";
import { NOELLE_MODE } from "../../src/shared/boss/growth/weekly.mjs";
import { createServer } from "node:net";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sourceLane } from "./lib/noelle-tasks.mjs";
import { VERSION_RE } from "../../src/shared/boss/growth/bets.mjs";
import { REPO_BUSINESS } from "./noelle-guard.mjs";
import { JOB_ACTIONS, NOELLE_JOBS } from "./lib/noelle-jobs.mjs";
import { PNP_STUDIO_ORIGIN, PNP_STUDIO_HOST, pnpStudioProblem, callPnpStudio } from "./noelle-pnp-studio.mjs";
export { PNP_STUDIO_ORIGIN, PNP_STUDIO_HOST, pnpStudioProblem, callPnpStudio };

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** The runaway stop on one run's requests. No verb has a cap of its own (27 Dec 2026): Simone, Wren and Walker have none. */
export const MAX_REQUESTS = 300;
/** A helper task (lib/helper.mjs) runs up to 40 minutes. */
export const HELPER_VERB_TIMEOUT_MS = 45 * 60_000;
export const FILE_MAX = 200_000;
export const LINE_MAX = 2_000_000; // a request with two 200 KB files in base64 fits

/**
 * The verbs: `n` is how many arguments follow the verb, `files` the argument positions (0-based, after the verb)
 * that name a file the client reads and sends as content. `via`: noelle (noelle.mjs under vault:run), github
 * (noelle-github.mjs under vault:run, for the machine account's token), land (land-after's own path), browse
 * (noelle-browse.mjs as plain node, NO vault: a public page read in a throwaway browser never has a key in reach).
 */
export const VERBS = Object.freeze({
  brain: { n: [1, 2], via: "noelle" },
  // Her brain write (Open Loops 790zyz): brain-write <slug> <section> <text file>; the rules are noelleBrainWrite.mjs.
  "brain-write": { n: [3], files: [2], via: "noelle" },
  notice: { n: [4], via: "noelle" },
  ledger: { n: [4, 5], via: "noelle" },
  backlinks: { n: [2], files: [1], via: "noelle" },
  bet: { n: [1], files: [0], via: "noelle" },
  // Card verbs on her own growth cards (loop f71t6a): card <tool> <json file>; the rules and caps are the Worker (noelleCards.ts).
  card: { n: [2], files: [1], via: "noelle" },
  data: { n: [2], files: [1], via: "noelle" },
  // One business email through the gated path (send <json file>; noelleSend.ts holds every rule). slow: the send gates run inside it.
  send: { n: [1], files: [0], via: "noelle", slow: true },
  // One post through the path Simone's publish_post takes (publish <json file>; noellePublish.ts holds every rule). slow: the post gates run inside it.
  publish: { n: [1], files: [0], via: "noelle", slow: true },
  "search-console": { n: [2], via: "noelle" },
  "post-results": { n: [2], via: "noelle" },
  "reply-draft": { n: [1], files: [0], via: "noelle" },
  // The Agent Bridge (design 10): delegate <agent> <task file> and bridge <tool> <input file>. Who may call what is the Worker (noelleRun.ts).
  delegate: { n: [2], files: [1], via: "noelle" },
  bridge: { n: [2], files: [1], via: "noelle" },
  "threads-post": { n: [0], via: "noelle" },
  // Her model tasks (lib/noelle-tasks.mjs): read <task> <business> <instruction> <source file>, draft the same.
  read: { n: [4], files: [3], via: "noelle", lane: true },
  draft: { n: [4], files: [3], via: "noelle", lane: true },
  "push-branch": { n: [2], via: "github" },
  "open-pr": { n: [4], files: [3], via: "github" },
  "land-after": { n: [5], via: "land" },
  // Her ship on the owner's words (25 Dec 2026, rule full-agents): ship <repo> <pr> <head sha>, then ship-status <repo>
  // <pr>. noelle-ship.mjs reads her words from the call she holds and runs the same gate as Simone's ship.
  ship: { n: [3], via: "ship" },
  "ship-status": { n: [2], via: "ship" },
  // Rendered public pages (5 Dec 2026): browse <business> <url> [--screenshot] [--scroll N]; read-only.
  browse: { n: [2, 3, 4, 5], via: "browse" },
  // Full P&P Studio ownership (8 Dec 2026): pnp-studio <GET|POST|PATCH|DELETE> </api/...> [json-body]; hardcoded to pnpstudio.spryexecutiveos.com.
  "pnp-studio": { n: [2, 3], via: "pnp-studio" },
  // Her signed-in accounts (9 Dec 2026): web <account> <steps file>; noelle-web.mjs, her own profile, every hard stop.
  web: { n: [2], files: [1], via: "web" },
  // The full-powered helper (14 Dec 2026, "go build the full-powered helpers now"): helper <task file>, her own task words
  // only; lib/helper.mjs runs a guarded seat with a shell, code, gh, any page and a Playwright browser. Plain node:
  // the helper reaches keys only through vault:run itself.
  helper: { n: [1], files: [0], via: "helper" },
  // Her own Mac jobs (27 Dec 2026, rule full-agents): job <status|log|on|off|test> <label> ["why"]; lib/noelle-jobs.mjs
  // holds the exact job names and refuses every other label. Plain node: no key, and never a free launchctl.
  job: { n: [2, 3], via: "job" },
});

export const USAGE = `usage: noelle-tool ${Object.keys(VERBS).filter((v) => v !== "land-after").join("|")} …  ·  job <${JOB_ACTIONS.join("|")}> <${Object.keys(NOELLE_JOBS).join("|")}> ["why"]  ·  land-after <pr> --task noelle-<job> --repo seq23/<repo>`;

const stopLine = (code, why) => `NAMED STOP [${code}] ${why}\nOUTPUT 0`;

/**
 * A BRIDGE RUN'S VERBS (Agent Bridge design 10, the only run that reads what an outside agent wrote). Exact names from
 * VERBS; anything not listed is refused, so a new verb is refused until it is added here. Her model tasks (read, draft)
 * take only the private lanes in such a run, and browse only reaches her own public domains.
 */
export const BRIDGE_VERBS = Object.freeze(["brain", "read", "draft", "search-console", "post-results", "browse", "delegate", "bridge"]);

/** The run's source as noelle_prepare recorded it on the guard side. Missing or unread counts as a bridge run. */
export function readSource(guardDir) {
  try { return JSON.parse(readFileSync(join(guardDir, "run.json"), "utf8")).source === "ordinary" ? "ordinary" : "agent_bridge"; } catch { return "agent_bridge"; }
}

/**
 * VERSION RECEIPTS (Noelle phase 3, step 4): every outward verb carries the playbook version her session was handed,
 * as its last two arguments `--playbook pb:<business>:<12 hex>`. The broker checks it against the versions issued at
 * this wake (guard/playbooks.json, written outside her sandbox by noelle.mjs plan): missing, malformed, not issued,
 * held on the map, or for another business than the one acted on (open-pr: the repo is that business's in
 * REPO_BUSINESS, noelle-guard.mjs) is refused, and nothing runs. An unreadable issue
 * file refuses too (fail closed). The receipt reaches the verb as NOELLE_PLAYBOOK, so the act is stored with it.
 */
export const RECEIPT_VERBS = Object.freeze(["notice", "ledger", "bet", "backlinks", "open-pr", "threads-post"]);
const RECEIPT_RE = VERSION_RE;

/** { argv (receipt stripped), version } or { refusal }. `issued` is guard/playbooks.json parsed, or null when unread. */
export function checkReceipt(req, issued, mode = NOELLE_MODE) {
  const [verb, ...args] = req.argv;
  if (!RECEIPT_VERBS.includes(verb)) return { argv: req.argv, version: null };
  // Switched off with the daily sessions (her ruling 5 Dec 2026; a flag, kept): a receipt given is passed on, none is asked.
  if (!mode.receipts) return args.at(-2) === "--playbook" ? { argv: [verb, ...args.slice(0, -2)], version: VERSION_RE.test(String(args.at(-1))) ? args.at(-1) : null } : { argv: req.argv, version: null };
  const refuse = (why) => ({ refusal: stopLine("PLAYBOOK_RECEIPT", `${verb}: ${why}`) });
  if (args.length < 2 || args.at(-2) !== "--playbook") return refuse("add --playbook <the version your session was handed> as the last two arguments");
  const version = args.at(-1);
  const m = RECEIPT_RE.exec(version);
  if (!m) return refuse("the version is pb:<business>:<12 hex>, as your session was handed it");
  const book = issued?.playbooks;
  if (!book || typeof book !== "object") return refuse("this wake's playbook versions could not be read, so nothing outward runs (fail closed)");
  const mine = Object.hasOwn(book, m[1]) ? book[m[1]] : null;
  if (!mine || mine.version !== version) return refuse(`${version} was not issued at this wake; use the version in your session's playbook`);
  if (mine.held) return { refusal: stopLine("PLAYBOOK_HELD", `${verb}: ${m[1]} is held on the business map; nothing is acted on for it`) };
  const rest = args.slice(0, -2);
  if (["notice", "ledger", "backlinks"].includes(verb) && rest[0] !== m[1]) return refuse(`the receipt is ${m[1]}'s, but this acts for "${String(rest[0] ?? "").slice(0, 60)}"`);
  if (verb === "open-pr") {
    const owners = Object.hasOwn(REPO_BUSINESS, rest[0]) ? REPO_BUSINESS[rest[0]] : [];
    if (!owners.includes("*") && !owners.includes(m[1])) return refuse(`the receipt is ${m[1]}'s, but ${String(rest[0] ?? "").slice(0, 60)} is ${owners.length ? owners.join(" or ") : "no business"}'s repo`);
  }
  if (verb === "bet") {
    let body = null;
    try { body = JSON.parse(Buffer.from(String(req.files?.["0"] ?? ""), "base64").toString("utf8")); } catch { body = null; }
    if (!body || body.playbook !== version) return refuse("the bet file's \"playbook\" is the same version as --playbook");
    if (body.action === "open" && body.business !== m[1]) return refuse(`the receipt is ${m[1]}'s, but the bet opens for "${String(body.business ?? "").slice(0, 60)}"`);
  }
  return { argv: [verb, ...rest], version };
}

/** guard/playbooks.json, or null when it cannot be read. */
export function readIssued(guardDir) {
  try { return JSON.parse(readFileSync(join(guardDir, "playbooks.json"), "utf8")); } catch { return null; }
}

/** The request's shape, before anything runs. Returns null when it is fine, else the refusal text. */
export function shapeProblem(req) {
  if (!req || typeof req !== "object" || !Array.isArray(req.argv)) return stopLine("BROKER_SHAPE", "the request was not {argv, files}");
  const [verb, ...args] = req.argv;
  const spec = Object.hasOwn(VERBS, verb) ? VERBS[verb] : null;
  if (!spec) return `${USAGE}\nOUTPUT 0`;
  if (!spec.n.includes(args.length)) return stopLine("BROKER_ARGS", `${verb} takes ${spec.n.join(" or ")} arguments, not ${args.length}`);
  if (!req.argv.every((a) => typeof a === "string" && a.length <= 20_000 && !a.includes("\0"))) return stopLine("BROKER_ARGS", "every argument is a string without a NUL, at most 20,000 characters");
  for (const i of spec.files ?? []) {
    const f = req.files?.[String(i)];
    if (typeof f !== "string") return stopLine("BROKER_FILE", `${verb}: the file in argument ${i + 1} could not be read inside your sandbox`);
    if (Buffer.byteLength(f, "base64") > FILE_MAX) return stopLine("BROKER_FILE", `${verb}: the file is over ${FILE_MAX} bytes`);
  }
  if (verb === "land-after") {
    const [pr, t, task, r, repo] = args;
    if (!(/^[0-9]{1,6}$/.test(pr) && t === "--task" && /^noelle-[a-z0-9-]{1,60}$/.test(task) && r === "--repo" && /^seq23\/[A-Za-z0-9_.-]+$/.test(repo))) {
      return stopLine("LAND_SHAPE", "land-after <pr> --task noelle-<job> --repo seq23/<your repo>");
    }
  }
  if (verb === "pnp-studio") {
    const badStudio = pnpStudioProblem(args[0], args[1], args[2]);
    if (badStudio) return stopLine("PNP_STUDIO_REFUSED", badStudio);
  }
  return null;
}

export const cleanEnv = (env, extra = {}) => ({
  HOME: env.HOME ?? homedir(), USER: env.USER ?? "", PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", TMPDIR: env.TMPDIR ?? "/tmp",
  ...(env.NOELLE_HOME ? { NOELLE_HOME: env.NOELLE_HOME } : {}), ...(env.NOELLE_RUNS ? { NOELLE_RUNS: env.NOELLE_RUNS } : {}),
  ...(env.NOELLE_RUN_ID ? { NOELLE_RUN_ID: env.NOELLE_RUN_ID } : {}), ...(env.NOELLE_GUARD_DIR ? { NOELLE_GUARD_DIR: env.NOELLE_GUARD_DIR } : {}),
  // The call she is answering, when she is answering one: noelle-ship reads the task id there.
  ...(env.NOELLE_CALL_DIR ? { NOELLE_CALL_DIR: env.NOELLE_CALL_DIR } : {}),
  // The bridge run she is in, filed by the Worker for the launcher; she never names it.
  ...(env.NOELLE_BRIDGE_RUN ? { NOELLE_BRIDGE_RUN: env.NOELLE_BRIDGE_RUN } : {}),
  ...extra,
});

/** One child, argv only, never a shell. Resolves {code, out}. */
export function spawnVerb(cmd, args, { cwd, env, timeout = 15 * 60_000 }) {
  return new Promise((done) => {
    execFile(cmd, args, { cwd, env, timeout, maxBuffer: 4_000_000, encoding: "utf8" }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 3) : 0;
      done({ code, out: `${stdout ?? ""}${code && stderr ? String(stderr).trim().split("\n").slice(-3).join("\n") : ""}` });
    });
  });
}

/** What a noelle or github verb runs, as [cmd, argv, cwd]: node under the vault, argv only. Pure, so the tests read it. */
export function plan(verb, args, { repo = REPO } = {}) {
  if (VERBS[verb].via === "ship") return ["npm", ["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-ship.mjs", verb === "ship" ? "ship" : "status", ...args], repo];
  if (VERBS[verb].via === "browse") return ["node", ["scripts/ops/noelle-browse.mjs", ...args], repo];
  if (VERBS[verb].via === "helper") return ["node", ["scripts/ops/lib/helper.mjs", "run", ...args, "Noelle"], repo];
  if (VERBS[verb].via === "web") return ["node", ["scripts/ops/noelle-web.mjs", ...args], repo];
  if (VERBS[verb].via === "job") return ["node", ["scripts/ops/lib/noelle-jobs.mjs", ...args], repo];
  if (VERBS[verb].via === "pnp-studio") return ["npm", ["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-pnp-studio.mjs", ...args], repo];
  const file = VERBS[verb].via === "github" ? "scripts/ops/noelle-github.mjs" : "scripts/ops/noelle.mjs";
  return ["npm", ["run", "--silent", "vault:run", "--", "node", file, verb, ...args], repo];
}

/**
 * The daemon's handler: shape → Simone's control → the verb. deps (tests): run(cmd, args, opts), control(), inbox, log.
 * Returns {code, out}.
 */
export async function handle(raw, deps) {
  // Before anything: a request without this run's secret is not from this run.
  if (deps.key !== undefined && !sameKey(raw?.key, deps.key)) return { code: 2, out: stopLine("BROKER_KEY", "this request does not carry this run's secret, so it is not from this run; nothing was done") };
  // First, before any other look at the request: in a bridge run a verb off the list is refused whatever its arguments.
  const bridge = deps.source?.() !== "ordinary";
  if (bridge && Array.isArray(raw?.argv) && !BRIDGE_VERBS.includes(raw.argv[0])) {
    return { code: 2, out: stopLine("BRIDGE_VERB", `${String(raw.argv[0]).slice(0, 60)} is not allowed while you work on bridge items; only ${BRIDGE_VERBS.join(", ")}. Leave it for your own run.`) };
  }
  const receipt = raw && Array.isArray(raw.argv) && raw.argv.every((a) => typeof a === "string") ? checkReceipt(raw, (deps.issued ?? (() => null))(), deps.mode ?? NOELLE_MODE) : { argv: raw?.argv, version: null };
  if (receipt.refusal) return { code: 2, out: receipt.refusal };
  const req = receipt.version ? { ...raw, argv: receipt.argv } : raw;
  const bad = shapeProblem(req);
  if (bad) return { code: 2, out: bad };
  const { state, caps } = await deps.control();
  if (state !== "run") return { code: 2, out: stopLine(state === "unread" ? "NOELLE_CONTROL_UNREAD" : "NOELLE_PAUSED", state === "unread" ? "Simone's control for you could not be read, so nothing outward runs (fail closed)" : `Simone has you ${state}; nothing outward runs until she sets you back to run`) };
  // Simone's caps only ever lower the broker's own (noelleControl.mjs refuses a cap above them).
  const most = Math.min(MAX_REQUESTS, Number.isInteger(caps?.requestsPerRun) ? caps.requestsPerRun : MAX_REQUESTS);
  if (deps.count() >= most) return { code: 2, out: stopLine("BROKER_CAP", `${most} broker requests is the most in this run; write the rest into your handoff`) };
  const [verb, ...given] = req.argv;
  if (verb === "open-pr" && Number.isInteger(caps?.prsPerRun) && deps.count("open-pr") >= caps.prsPerRun) {
    return { code: 2, out: stopLine("PR_CAP", `Simone set ${caps.prsPerRun} PRs as your most this run; write the rest into your handoff`) };
  }
  deps.bump(verb);
  const spec = VERBS[verb];
  const args = [...given];
  let box = null;
  if (spec.files?.length) {
    box = join(deps.inbox, randomUUID());
    mkdirSync(box, { recursive: true, mode: 0o700 });
    for (const i of spec.files) {
      const p = join(box, `f${i}`);
      writeFileSync(p, Buffer.from(req.files[String(i)], "base64"), { mode: 0o600 });
      args[i] = p;
    }
  }
  try {
    if (spec.via === "land") {
      // Outside her sandbox: her own open PR, a head the judge clears, the judged receipt, then ~/bin/land-after
      // (noelle-ship.mjs land). Under the vault for the machine account's token.
      return await deps.run("npm", ["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-ship.mjs", "land", given[4].slice("seq23/".length), given[0], given[2]], { cwd: deps.repo ?? REPO, fileRoots: null });
    }
    const [cmd, argv, cwd] = plan(verb, bridge && spec.via === "browse" ? [...args, "--own-only"] : args, deps);
    // Where her source sits decides whether a free lane may read it, proven here (outside her sandbox) from the path
    // she named and the bytes she sent; noelle.mjs reads anything but "open" as private (fail closed). After a
    // calendar read in this run, every later source is private: calendar details never reach a free lane.
    if (verb === "data" && given[0] === "calendar_agenda") deps.calendarRead = true;
    const lane = !spec.lane ? null : bridge || deps.calendarRead ? { lane: "private" } : (deps.sourceLane ?? sourceLane)({ business: given[1], path: given[3], content: Buffer.from(req.files["3"], "base64") });
    return await deps.run(cmd, argv, { cwd, fileRoots: box, ...(spec.via === "helper" || spec.slow ? { timeout: HELPER_VERB_TIMEOUT_MS } : {}), ...(lane ? { sourceLane: lane.lane } : {}), ...(receipt.version ? { playbook: receipt.version } : {}) });
  } finally {
    if (box) rmSync(box, { recursive: true, force: true });
  }
}

/** Simone's control, read through noelle.mjs under the vault; anything but a clean answer is "unread". */
export async function readControl(run) {
  const r = await run("npm", ["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle.mjs", "control"], { cwd: REPO });
  return parseControl(r.code === 0 ? r.out : "");
}

/** `CONTROL <state> caps=<json> [reason=<CODE>]` → { state, caps }; anything else is { state: "unread" } (fail closed). */
export function parseControl(out) {
  const m = /^CONTROL (run|paused|stopped)(?: caps=(\{.*\}))?(?: reason=[A-Z_]+)?\s*$/m.exec(String(out ?? ""));
  if (!m) return { state: "unread", caps: {} };
  let caps = {};
  try { caps = m[2] ? JSON.parse(m[2]) : {}; } catch { return { state: "unread", caps: {} }; }
  return { state: m[1], caps };
}

const sameKey = (given, key) => typeof given === "string" && Buffer.byteLength(given) === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));

/**
 * This run's secret (Agent Bridge review 2), written into the run's own folder, which only this run's sandbox reads. A
 * process an earlier run left behind holds another run's secret, or none.
 */
function newKey(file) {
  if (!file) throw new Error(stopLine("BROKER_KEY", "no file was named for this run's secret, so the broker does not start"));
  const key = randomBytes(32).toString("hex");
  rmSync(file, { force: true });
  writeFileSync(file, key, { flag: "wx", mode: 0o600 });
  return key;
}

export function serve(sock, env = process.env) {
  const keyFile = env.NOELLE_BROKER_KEY_FILE;
  const key = newKey(keyFile);
  const inbox = join(dirname(sock), "inbox");
  mkdirSync(inbox, { recursive: true, mode: 0o700 });
  const logFile = env.NOELLE_BROKER_LOG ?? join(homedir(), "Library", "Logs", "noelle", "broker.log");
  const counts = new Map();
  let cached = null;
  const run = (cmd, args, { cwd, fileRoots, sourceLane: lane, playbook, timeout }) => spawnVerb(cmd, args, { cwd, ...(timeout ? { timeout } : {}), env: cleanEnv(env, { ...(fileRoots ? { NOELLE_FILE_ROOTS: fileRoots } : {}), ...(lane ? { NOELLE_SOURCE_LANE: lane } : {}), ...(playbook ? { NOELLE_PLAYBOOK: playbook } : {}) }) });
  const guardDir = env.NOELLE_GUARD_DIR ?? join(homedir(), ".boss-os", "noelle", "guard");
  const source = readSource(guardDir); // read once, as this run starts: another run's record never widens it
  const deps = {
    key, keyFile,
    source: () => source,
    inbox, repo: REPO, home: env.HOME ?? homedir(), run, issued: () => readIssued(guardDir),
    count: (verb) => verb ? (counts.get(verb) ?? 0) : [...counts.values()].reduce((a, b) => a + b, 0),
    bump: (verb) => { counts.set(verb, (counts.get(verb) ?? 0) + 1); },
    control: async () => {
      if (cached && Date.now() - cached.at < 60_000) return cached.v;
      const v = await readControl(run);
      cached = { v, at: Date.now() };
      return v;
    },
  };
  return listen(sock, deps, (req, res) => {
    try { appendFileSync(logFile, `${new Date().toISOString()} ${env.NOELLE_RUN_ID ?? "-"} ${Array.isArray(req?.argv) ? String(req.argv[0]).slice(0, 40) : "?"} argc=${Array.isArray(req?.argv) ? req.argv.length - 1 : "?"} code=${res.code}\n`); } catch { /* the log is best effort */ }
  });
}

/** The socket server: one JSON line in, one JSON line out, per connection. deps as handle(). */
export function listen(sock, deps, onDone = () => {}) {
  try { unlinkSync(sock); } catch { /* none left over */ }
  const server = createServer((c) => {
    let buf = "";
    c.setEncoding("utf8");
    c.on("data", async (d) => {
      buf += d;
      if (buf.length > LINE_MAX) { c.end(JSON.stringify({ code: 2, out: stopLine("BROKER_SHAPE", "the request is too large") }) + "\n"); return; }
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      let req = null;
      try { req = JSON.parse(buf.slice(0, nl)); } catch { req = null; }
      buf = "";
      const res = await handle(req, deps).catch((e) => ({ code: 3, out: stopLine("BROKER_FAILED", String(e?.message ?? e).slice(0, 300)) }));
      onDone(req, res);
      c.end(JSON.stringify(res) + "\n");
    });
    c.on("error", () => {});
  });
  server.listen(sock, () => { chmodSync(sock, 0o600); console.log(`BROKER listening ${sock}`); });
  if (deps.exitOnSignal !== false) {
    const stop = () => { server.close(); if (deps.keyFile) rmSync(deps.keyFile, { force: true }); try { unlinkSync(sock); } catch { /* gone */ } process.exit(0); };
    process.on("SIGTERM", stop); process.on("SIGINT", stop);
  }
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [mode, sock] = process.argv.slice(2);
  if (mode === "serve" && sock) serve(sock);
  else { console.error("usage: noelle-broker.mjs serve <socket>"); process.exit(2); }
}
