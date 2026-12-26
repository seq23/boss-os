#!/usr/bin/env node
// THE HELPER NEVER LANDS OR DEPLOYS (25 Dec 2026). Simone's `ship` reads her own words for a yes before a money,
// private-data, store or launch PR; a helper that could run `land --owner=…` itself went round that reading. This is
// a PreToolUse hook on the helper's shell, for both seats (Claude: --settings; Codex: -c hooks.PreToolUse): it reads
// the hook's JSON on stdin and refuses (exit 2, the reason on stderr) a command that lands, merges or deploys.
//
// It reads the command's text, so it stops the ordinary ways, not every way: a script the helper writes and then
// runs, or `node -e` code that spawns land, is not seen. ship-run and the deploy scripts also refuse under
// HELPER_MARKER, which the helper's whole process tree carries.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Set in the helper's environment; ship-run and the deploy scripts refuse to run while it is there. */
export const HELPER_MARKER = "BOSS_HELPER_RUN";

export const HELPER_REFUSAL = "the helper never lands, merges or deploys: push your branch, open the pull request and give its number and head in your answer; only Simone's ship lands it, after it reads her yes";

/** The command line as argv lists, one per command, quotes honoured and command substitutions included. */
export function commands(line) {
  const out = [];
  let words = [];
  let word = null;
  const push = (c) => { word = (word ?? "") + c; };
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const endCommand = () => { endWord(); if (words.length) { out.push(words); words = []; } };
  /** The text of a `$(…)` or backtick substitution starting at `i`, and where it ends. */
  const substitution = (s, i) => {
    if (s[i] === "`") {
      const j = s.indexOf("`", i + 1);
      return { body: s.slice(i + 1, j < 0 ? s.length : j), end: j < 0 ? s.length : j };
    }
    let depth = 1;
    let j = i + 2;
    for (; j < s.length; j += 1) {
      if (s[j] === "(") depth += 1;
      else if (s[j] === ")" && (depth -= 1) === 0) break;
    }
    return { body: s.slice(i + 2, j), end: j };
  };
  const s = String(line);
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === "\\") {
      if (s[i + 1] !== "\n") push(s[i + 1] ?? "");
      i += 1;
    } else if (c === "'") {
      const j = s.indexOf("'", i + 1);
      push(s.slice(i + 1, j < 0 ? s.length : j));
      i = j < 0 ? s.length : j;
    } else if (c === '"') {
      push("");
      for (i += 1; i < s.length && s[i] !== '"'; i += 1) {
        if (s[i] === "\\" && '"\\$`\n'.includes(s[i + 1])) { push(s[i + 1] === "\n" ? "" : s[i + 1]); i += 1; continue; }
        if (s[i] === "`" || (s[i] === "$" && s[i + 1] === "(")) {
          const sub = substitution(s, i);
          out.push(...commands(sub.body));
          push(s.slice(i, sub.end + 1));
          i = sub.end;
          continue;
        }
        push(s[i]);
      }
    } else if (c === "#" && word === null) {
      const j = s.indexOf("\n", i);
      i = j < 0 ? s.length : j - 1;
    } else if (c === " " || c === "\t" || c === "<" || c === ">") endWord();
    else if ("\n;&|()`".includes(c)) endCommand();
    else push(c);
  }
  endCommand();
  return out;
}

const base = (w) => String(w).split("/").pop();
const isFlag = (w) => w.startsWith("-");
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
/** Words that only run what follows them, with the flags of theirs that take a value. */
const WRAPPERS = {
  sudo: ["-u", "-g"], env: ["-u", "-C"], xargs: ["-I", "-n", "-P", "-L", "-d", "-E", "-s"], nice: ["-n"], timeout: ["-s", "-k"],
  gtimeout: ["-s", "-k"], caffeinate: ["-t", "-w"], npx: ["-p", "--package"], bunx: ["-p", "--package"], command: [], builtin: [], exec: ["-a"],
  time: [], then: [], do: [], else: [], elif: [], if: [], while: [], until: [], "!": [], "{": [], "}": [], nohup: [], setsid: [],
  heavy: [], stdbuf: [], arch: [], eval: [],
};
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
const RUNTIMES = new Set(["node", "tsx", "bun"]);
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
/** The programs that land or merge a pull request. */
const LANDERS = new Set(["land", "land-after", "device-gate-merge", "ship-run.mjs", "ship.mjs", "noelle-ship.mjs"]);
const MAIN = new Set(["main", "master"]);

/** Flags skipped with their values: the words left are the program's own subjects. */
function subjects(args, valued = []) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    if (valued.includes(args[i])) i += 1;
    else if (!isFlag(args[i])) out.push(args[i]);
  }
  return out;
}

function pushReason(args, dir, branchOf) {
  if (args.some((a) => a === "--all" || a === "--mirror")) return HELPER_REFUSAL;
  const [, ...refs] = subjects(args, ["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
  let current = refs.length === 0 && !args.includes("--tags");
  for (const ref of refs) {
    const dest = ref.replace(/^\+/, "").split(":").pop().replace(/^refs\/heads\//, "");
    if (MAIN.has(dest)) return HELPER_REFUSAL;
    if (dest === "HEAD" || dest === "@") current = true;
  }
  if (!current) return null;
  const branch = dir ? branchOf(dir) : null;
  if (!branch) return "which branch this pushes could not be read: name it, git push -u origin <branch>";
  return MAIN.has(branch) ? HELPER_REFUSAL : null;
}

function ghReason(args) {
  const words = subjects(args, ["-R", "--repo", "--hostname"]);
  if (words[0] === "pr" && words[1] === "merge") return HELPER_REFUSAL;
  if (words[0] === "workflow" && words[1] === "run") {
    const [, , target] = subjects(args, ["-R", "--repo", "--hostname", "-r", "--ref", "-f", "-F", "--field", "--raw-field"]);
    // Both deploy workflows carry the word in their file and display names; a bare id cannot be told apart.
    if (!target || /^\d+$/.test(target) || target.toLowerCase().includes("deploy")) return HELPER_REFUSAL;
  }
  if (words[0] === "api" && args.some((a) => /\/(merge|merges|dispatches)(\?|$)|mergePullRequest|enablePullRequestAutoMerge|mergeBranch/.test(a))) return HELPER_REFUSAL;
  return null;
}

/** Why one command is refused, or null. `ctx.dir` is where it runs, null when it cannot be read. */
function judge(argv, ctx) {
  let a = [...argv];
  for (;;) {
    while (a.length && ASSIGNMENT.test(a[0])) a.shift();
    if (!a.length) return null;
    const name = base(a[0]);
    if (name in WRAPPERS) {
      a.shift();
      if (name === "eval") return refusal(a.join(" "), ctx);
      while (a.length && isFlag(a[0])) {
        const flag = a.shift();
        if ((flag === "-c" && (name === "npx" || name === "bunx")) || (flag === "-S" && name === "env")) return refusal(a.join(" "), ctx);
        if (WRAPPERS[name].includes(flag)) a.shift();
      }
      if (name === "timeout" || name === "gtimeout") a.shift();
      continue;
    }
    if (name === "source" || name === ".") { a.shift(); continue; }
    if (SHELLS.has(name)) {
      a.shift();
      while (a.length && isFlag(a[0])) {
        const flag = a.shift();
        if (/^-[a-z]*c$/.test(flag)) return refusal(a[0] ?? "", ctx);
      }
      continue;
    }
    const script = RUNTIMES.has(name) ? subjects(a.slice(1), ["-r", "--require", "--import", "--loader", "-e", "--eval", "-p", "--print"])[0] : null;
    if (script && (name !== "bun" || script.includes("/") || script.includes("."))) { a = a.slice(a.indexOf(script)); continue; }
    break;
  }
  const name = base(a[0]).replace(/(.)@[^@]*$/, "$1");
  const args = a.slice(1);
  // Whatever follows `--` or `-exec` is a command of its own (vault:run -- …, find -exec …).
  for (const mark of ["--", "-exec", "-execdir"]) {
    const at = args.indexOf(mark);
    if (at >= 0 && at + 1 < args.length) {
      const why = judge(args.slice(at + 1), ctx);
      if (why) return why;
    }
  }
  if (LANDERS.has(name)) return HELPER_REFUSAL;
  if (name.endsWith(".mjs") && path.resolve(ctx.dir ?? "/", a[0]).includes("/scripts/deploy/")) return HELPER_REFUSAL;
  if (PACKAGE_MANAGERS.has(name)) {
    const words = subjects(args, ["--prefix", "-C", "--cwd", "--dir", "-w", "--workspace", "--filter"]);
    const run = words.findIndex((w) => w === "run" || w === "run-script");
    const script = run >= 0 ? words[run + 1] : name === "npm" ? null : words[0];
    if (script?.startsWith("deploy")) return HELPER_REFUSAL;
    const through = words.findIndex((w) => w === "exec" || w === "x" || w === "dlx");
    const tail = through >= 0 ? words[through + 1] : name !== "npm" && words[0] === "wrangler" ? "wrangler" : null;
    if (tail) return judge(args.slice(args.indexOf(tail)).filter((w) => w !== "--"), ctx);
  }
  if (name === "wrangler" && !args.includes("--dry-run") && args.some((w) => w === "deploy" || w === "publish" || w === "rollback")) return HELPER_REFUSAL;
  if (name === "gh") return ghReason(args);
  if (name === "git") {
    let dir = ctx.dir;
    let i = 0;
    for (; i < args.length && isFlag(args[i]); i += 1) {
      if (args[i] === "-C") dir = moved(dir, args[i + 1], ctx.home);
      if (args[i] === "-C" || args[i] === "-c") i += 1;
    }
    if (args[i] === "push") return pushReason(args.slice(i + 1), dir, ctx.branchOf);
  }
  return null;
}

/** Where `cd target` lands from `dir`; null when a variable or substitution makes it unreadable. */
function moved(dir, target, home) {
  const t = String(target ?? "~").replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  if (t.includes("$") || t.includes("`") || t === "-") return null;
  if (path.isAbsolute(t)) return t;
  return dir ? path.resolve(dir, t) : null;
}

function branchOfGit(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

/** Why this shell command line is the helper's to refuse, or null. */
export function refusal(line, { dir = process.cwd(), home = homedir(), branchOf = branchOfGit } = {}) {
  const ctx = { dir, home, branchOf };
  for (const argv of commands(line)) {
    if (base(argv[0]) === "cd" || base(argv[0]) === "pushd") { ctx.dir = moved(ctx.dir, argv[1], home); continue; }
    const why = judge(argv, ctx);
    if (why) return why;
  }
  return null;
}

/** The hook's verdict on its raw stdin: a command it cannot read is refused, never let through. */
export function hookRefusal(stdin, deps = {}) {
  let input;
  try { input = JSON.parse(stdin); } catch { return "the helper guard could not read this command, so it is refused"; }
  const raw = input?.tool_input?.command ?? input?.tool_input?.cmd;
  const line = Array.isArray(raw) ? raw.map((w) => `'${String(w).replaceAll("'", "'\\''")}'`).join(" ") : raw;
  if (typeof line !== "string") return "the helper guard could not read this command, so it is refused";
  return refusal(line, { ...deps, dir: typeof input.cwd === "string" ? input.cwd : null });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let why;
  try { why = hookRefusal(readFileSync(0, "utf8")); } catch (e) { why = `the helper guard failed (${e.message}), so the command is refused`; }
  if (why) {
    process.stderr.write(`REFUSED: ${why}\n`);
    process.exit(2);
  }
}
