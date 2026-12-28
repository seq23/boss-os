/**
 * Noelle's `ship`: Simone's ship (simone/land.mjs and simone/ship.mjs) for Noelle's own pull requests. Her words
 * are read by the Worker from the call Noelle holds, never from an argument or anything her run writes. The same
 * gate, protected paths, class reader and detached run. Her broker starts this under the vault.
 *
 * `land` is the other door (27 Dec 2026: "she should be a full agent like simone and walker and wren"): no
 * words of hers, so only a head noelle-judge.mjs clears. It alone writes the receipt that tells `land` this
 * noelle/ head was judged (guard/judged/<repo>/<pr>, outside her sandbox, which cannot write there).
 *
 *   node noelle-ship.mjs ship <repo> <pr> <head sha>
 *   node noelle-ship.mjs status <repo> <pr>
 *   node noelle-ship.mjs land <repo> <pr> <task>
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { containsCredential } from "../../src/shared/boss/service/secretLines.mjs";
import { HELPER_MARKER, HELPER_REFUSAL } from "./lib/helper-guard.mjs";
import { checkLand } from "./noelle-github.mjs";
import { HER_REPOS } from "./noelle-guard.mjs";
import { judgeInClone, noelleStop } from "./noelle-judge.mjs";
import { bossMachine } from "./noelle.mjs";
import { simoneProtectedPath } from "./simone/chief-signoff.mjs";
import { declaredClass, MAX_CLASS_DIFF, readClass } from "./lib/agent-land-judge.mjs";
import { runOf, writeSheet } from "./simone/ship-run.mjs";
import { shipGate } from "./simone/ship.mjs";

export const NOELLE = { name: "Noelle", role: "her growth director" };
const SHA = /^[a-f0-9]{40}$/;
/** A ship whose sheet has no ending after this long died with its process: it may be started again. */
const RUN_MAX_MS = 3 * 60 * 60_000;
const failure = (code, why) => ({ ok: false, code, ...(why ? { why } : {}) });

const defaultTasksDir = () => join(homedir(), "Work", "tasks");

/** The words of the call she is answering, or "" when this is not a call run or they cannot be read. */
export async function herWords({ env = process.env, call } = {}) {
  try {
    const { task_id } = JSON.parse(readFileSync(join(env.NOELLE_CALL_DIR, "call.json"), "utf8"));
    const got = await (call ?? bossMachine(fetch, env))("POST", "/call/words", { task_id });
    return typeof got?.words === "string" ? got.words.trim() : "";
  } catch { return ""; }
}

function sheet(tasksDir, repo, pr) {
  try { return readFileSync(join(tasksDir, `${runOf(pr, repo).slug}.md`), "utf8").split("\n")[0].slice(0, 500); }
  catch { return null; }
}

/** The ship run, detached from the broker so a land outlives this tool call, and without the vault's secrets. */
export function startShip(argv, env = process.env, run = spawn) {
  const { PATH, HOME, USER, TMPDIR } = env;
  run(process.execPath, [fileURLToPath(new URL("./simone/ship-run.mjs", import.meta.url)), ...argv],
    { detached: true, stdio: "ignore", env: { PATH, HOME, USER, TMPDIR } }).unref();
}

export function shipStatus(repo, pr, { tasksDir = defaultTasksDir() } = {}) {
  // The repo names a file: only one of hers.
  if (!HER_REPOS.includes(repo) || !Number.isInteger(pr) || pr < 1) return failure("LAND_SHAPE", "give the repository and pull request number");
  const line = sheet(tasksDir, repo, pr);
  return line ? { ok: true, status: line } : failure("LAND_NOT_STARTED");
}

export async function noelleShip({ repo, pr, head }, { env = process.env, tasksDir = defaultTasksDir(),
  own = checkLand, words = herWords, gh, git, readClassOf = readClass, readAskOf, detach = startShip } = {}) {
  if (env[HELPER_MARKER]) return failure("HELPER_NEVER_SHIPS", HELPER_REFUSAL);
  if (!HER_REPOS.includes(repo) || !/^[1-9][0-9]{0,5}$/.test(String(pr)) || !SHA.test(head ?? "")) return failure("LAND_SHAPE", "give one of her repositories, the pull request number and its head sha");
  const number = Number(pr);
  // Her broker's opening receipt and GitHub both say this pull request is Noelle's own; it throws otherwise.
  try { own(repo, String(pr), { env }); }
  catch (error) { return failure("LAND_NOT_HER_PR", String(error?.message ?? error).slice(0, 300)); }
  const said = await words({ env });
  if (!said) return failure("SHIP_NEEDS_HER_WORDS", "only a call that holds her own words can ship; nothing shipped");
  const project = runOf(number, repo).project;
  const run = (command) => (args) => execFileSync(command, args, { encoding: "utf8", timeout: 5 * 60_000,
    maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  gh ??= run("gh");
  let pull, paths, diff, clone;
  try { pull = JSON.parse(await gh(["api", `repos/${project}/pulls/${number}`, "--method=GET"])); }
  catch { return failure("GITHUB_COULD_NOT_CHECK"); }
  if (pull?.state !== "open" || pull.base?.ref !== "main" || !Array.isArray(pull.labels)) return failure("GITHUB_COULD_NOT_CHECK");
  if (pull.head?.sha !== head) return failure("GITHUB_HEAD_CHANGED", `its head is ${pull.head?.sha}`);
  const declared = declaredClass(pull.body);
  if (!declared) return failure("LAND_CLASS_UNDECLARED", "its body has no Review class line");
  try {
    if (!git) {
      clone = mkdtempSync(join(tmpdir(), "noelle-ship-"));
      const inClone = run("git");
      git = (args) => inClone(["-C", clone, ...args]).trim();
    }
    await git(["init", "--bare", "--quiet"]);
    await git(["fetch", "--no-tags", `https://github.com/${project}.git`, "refs/heads/main:refs/heads/main", `refs/pull/${number}/head:refs/heads/pr`]);
    if (await git(["rev-parse", "refs/heads/pr"]) !== head) return failure("GITHUB_HEAD_CHANGED");
    const base = await git(["merge-base", "refs/heads/main", head]);
    if (!SHA.test(base)) return failure("GITHUB_COULD_NOT_CHECK");
    const commits = (await git(["rev-list", `${base}..${head}`])).split("\n").filter(Boolean);
    if (!commits.length || commits.length > 20) return failure("GITHUB_REFUSED");
    paths = (await git(["diff", "--no-renames", "--name-only", "-z", base, head])).split("\0").filter(Boolean);
    if (!paths.length) return failure("GITHUB_PATCH_EMPTY");
    if (paths.some((path) => simoneProtectedPath(path, repo))) return failure("PROTECTED_PATH");
    diff = await git(["diff", "--no-renames", base, head]);
  } catch { return failure("GITHUB_COULD_NOT_CHECK"); }
  finally { if (clone) rmSync(clone, { recursive: true, force: true }); }
  if (diff.length > MAX_CLASS_DIFF) return failure("LAND_NEEDS_REVIEW", "its diff is too large to read whole");
  let judged;
  try { judged = await readClassOf({ title: pull.title ?? "", body: pull.body ?? "", diff }); } catch { judged = null; }
  if (judged === null) return failure("LAND_CLASS_UNCHECKED");
  const labelled = pull.labels.some((label) => label?.name === "review-required");
  const gate = await shipGate({ words: said, pr: number, title: pull.title ?? "", body: pull.body ?? "", diff,
    classes: [declared, judged, ...(labelled ? ["review-required"] : [])], agent: NOELLE },
  { readAskOf, hasCredential: (text) => containsCredential(text, env) });
  if (!gate.ok) return failure(gate.code, gate.why);

  const line = sheet(tasksDir, repo, number);
  if (/^STATUS:\s*landing\b/.test(line ?? "") &&
      Date.now() - Date.parse(/started (\S+)/.exec(line)?.[1] ?? "") < RUN_MAX_MS) return failure("LAND_IN_PROGRESS");
  const mark = (state, step) => writeSheet(tasksDir, number, head, state, step, new Date(), repo);
  try {
    mark("landing", `shipping on her words, started ${new Date().toISOString()}`);
    await detach([String(number), head, tasksDir, gate.quote, repo], env);
  } catch {
    mark("FAIL", "the ship run could not be started");
    return failure("LAND_REFUSED", "the ship run could not be started");
  }
  return { ok: true, receipt: `https://github.com/${project}/pull/${number}`, head, state: "landing", paths: paths.length };
}

/** ~/bin/land-after from her home, without the vault's secrets: it waits for CI and runs `land`. */
function startLandAfter(args, env) {
  const { PATH, HOME, USER, TMPDIR } = env;
  const done = spawnSync(join(homedir(), "bin", "land-after"), args, { cwd: homedir(), env: { PATH, HOME, USER, TMPDIR }, encoding: "utf8", timeout: 2 * 60_000 });
  return { status: done.status, out: `${done.stdout ?? ""}${done.stderr ?? ""}`.trim() };
}

/** Land her own pull request with nobody's words: only a head the judge clears, on land's own gates. */
export async function noelleLand({ repo, pr, task }, { env = process.env, own = checkLand, gh, map, verdictOf, judge = judgeInClone,
  landAfter = startLandAfter, guardDir } = {}) {
  if (env[HELPER_MARKER]) return failure("HELPER_NEVER_SHIPS", HELPER_REFUSAL);
  if (!HER_REPOS.includes(repo) || !/^[1-9][0-9]{0,5}$/.test(String(pr)) || !/^noelle-[a-z0-9-]{1,60}$/.test(task ?? "")) {
    return failure("LAND_SHAPE", "give one of her repositories, the pull request number and a noelle-<job> task name");
  }
  const number = Number(pr);
  const project = runOf(number, repo).project;
  const receipt = join(guardDir ?? env.NOELLE_GUARD_DIR ?? join(homedir(), ".boss-os", "noelle", "guard"), "judged", repo, String(number));
  // An earlier yes never outlives a new question.
  rmSync(receipt, { force: true });
  const stopped = noelleStop(repo, map);
  if (stopped) return stopped;
  try { own(repo, String(pr), { env }); }
  catch (error) { return failure("LAND_NOT_HER_PR", String(error?.message ?? error).slice(0, 300)); }
  gh ??= (args) => execFileSync("gh", args, { encoding: "utf8", timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const read = async () => JSON.parse(await gh(["api", `repos/${project}/pulls/${number}`, "--method=GET"]));
  let pull;
  try { pull = await read(); } catch { return failure("GITHUB_COULD_NOT_CHECK", "the pull request could not be read"); }
  if (pull?.state !== "open" || pull.base?.ref !== "main" || !Array.isArray(pull.labels)) return failure("GITHUB_COULD_NOT_CHECK", "not an open pull request into main");
  const head = pull.head?.sha;
  let judged;
  try {
    judged = await judge({ repo, number, head, title: pull.title ?? "", body: pull.body ?? "", labels: pull.labels },
      { ...(map ? { map } : {}), ...(verdictOf ? { verdictOf } : {}) });
  } catch { judged = failure("LAND_CLASS_UNCHECKED", "the judge could not answer"); }
  if (!judged?.ok) {
    // What she may not land alone asks for a review, on the pull request itself.
    if (["LAND_NEEDS_REVIEW", "PROTECTED_PATH"].includes(judged?.code) && !pull.labels.some((label) => label?.name === "review-required")) {
      try { await gh(["pr", "edit", String(number), `--repo=${project}`, "--add-label=review-required"]); } catch { /* the refusal below stands */ }
    }
    return failure(judged?.code ?? "LAND_CLASS_UNCHECKED", judged?.why);
  }
  let after;
  try { after = (await read())?.head?.sha; } catch { after = null; }
  if (after !== head) return failure("GITHUB_HEAD_CHANGED", "its head moved while it was judged");
  let started;
  try {
    mkdirSync(dirname(receipt), { recursive: true, mode: 0o700 });
    writeFileSync(receipt, JSON.stringify({ repo: project, pr: number, head, at: Math.floor(Date.now() / 1000) }), { flag: "wx", mode: 0o600 });
    started = await landAfter([String(number), "--task", task, "--repo", project, "--reads", judged.reads], env);
  } catch { started = null; }
  if (started?.status !== 0) {
    rmSync(receipt, { force: true });
    return failure(started?.status === 4 ? "LAND_NEEDS_REVIEW" : "LAND_REFUSED", started?.out?.slice(0, 300) || "land-after could not be started");
  }
  return { ok: true, receipt: `https://github.com/${project}/pull/${number}`, head, state: "landing", out: started.out };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [verb, repo, pr, last] = process.argv.slice(2);
  const done = verb === "ship" ? await noelleShip({ repo, pr, head: last })
    : verb === "status" ? shipStatus(repo, Number(pr))
      : verb === "land" ? await noelleLand({ repo, pr, task: last })
        : failure("USAGE", "noelle-ship ship <repo> <pr> <head sha> | status <repo> <pr> | land <repo> <pr> <task>");
  console.log(done.ok ? JSON.stringify(done) : `NAMED STOP [${done.code}] ${done.why ?? "nothing shipped"}`);
  if (!done.ok) console.log("OUTPUT 0");
  process.exit(done.ok ? 0 : 2);
}
