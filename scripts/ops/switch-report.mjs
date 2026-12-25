#!/usr/bin/env node
/**
 * WHAT HER MAC CAN SEE, TOLD TO "ON AND OFF" (23 Dec 2026), AND WHAT IT WAS ASKED TO DO (24 Dec 2026). Every 5 minutes:
 *
 *   - which of the Schedule's Mac jobs are loaded (`launchctl list`), which the paused list holds, and which
 *     would come back after a restart (file still in LaunchAgents and not disabled);
 *   - which Workers each Wrangler file on the Schedule has really deployed (its own name and every
 *     environment's, https://developers.cloudflare.com/workers/wrangler/environments/) and their timers
 *     (GET .../workers/scripts and .../scripts/{name}/schedules, https://developers.cloudflare.com/api/resources/workers/subresources/scripts/).
 *     A Worker the account does not list is "not deployed", not a failed read. Each Wrangler file is read from
 *     its repo's origin (originReader below), never from the files a checkout under ~/GitHub happens to hold.
 *
 * It then does only what the page asked, and only through ~/bin/pause-job (applyPlan below). What it cannot read it does not report, and says so: the page then shows
 * "Not checked", never "off".
 *
 *   npm run vault:run -- node scripts/ops/switch-report.mjs [--dry-run]
 *   node scripts/ops/switch-report.mjs --self-test   (throwaway repos: no key, no network)
 *
 * Exit 0 = everything read and recorded. Exit 1 = NAMED STOP (some or all not read).
 */
import { execFileSync } from "node:child_process";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import schedule from "../../src/shared/boss/schedule/manifest.json" with { type: "json" };
import { bossApi } from "./lib/duty-kit.mjs";
import { MAC_WHY_PREFIX, NEVER_PAUSE, SELF_LABEL, targetsOf } from "../../src/shared/boss/switches/flip.mjs";
import { makerIds } from "../../src/shared/boss/switches/pages.mjs";

/** The GitHub workflows the Schedule names: the only ones this Mac ever switches. */
export const scheduleWorkflows = (rows) => new Set(rows.flatMap((r) => targetsOf(r).reach.filter((t) => t.kind === "workflow").map((t) => t.id)));
/** The only workflows her Mac will switch: the Schedule's own, and the jobs that add pages to her sites. */
export const knownWorkflows = (rows) => new Set([...scheduleWorkflows(rows), ...makerIds()]);

/**
 * GitHub posting jobs, switched with this Mac's `gh` sign-in (the Boss OS key may not: it answered 403).
 * `record` is what THIS Mac switched off: only those are ever turned back on, so a job that was off before
 * stays off. Recorded before disabling, so a crash can never leave one off with nothing to put it back.
 * A queued or running run of a job being stopped is cancelled.
 * https://docs.github.com/en/rest/actions/workflows https://cli.github.com/manual/gh_run_cancel
 */
export async function applyWorkflows({ work, known, gh, record }) {
  const done = { changed: 0, failed: [] };
  const each = async (id, run) => {
    if (!known.has(id)) return;
    try {
      await run(id);
    } catch (err) {
      done.failed.push(`${id} (${String(err.message).split("\n")[0].slice(0, 80)})`);
    }
  };
  for (const id of work?.off ?? []) {
    await each(id, async () => {
      if ((await gh.state(id)) === "active") {
        record.add(id);
        await gh.disable(id);
        done.changed++;
      }
      if (record.has(id)) for (const run of await gh.liveRuns(id)) await gh.cancel(id, run);
    });
  }
  for (const id of work?.restore ?? []) {
    await each(id, async () => {
      if (!record.has(id)) return;
      if ((await gh.state(id)) === "disabled_manually") {
        await gh.enable(id);
        done.changed++;
      }
      record.remove(id);
    });
  }
  return done;
}

/** `gh` for one `repo/file.yml` of hers. */
export function ghFor(run) {
  const split = (id) => { const [repo, file] = id.split("/"); return { repo: `seq23/${repo}`, file }; };
  const workflow = (id) => { const { repo, file } = split(id); return `repos/${repo}/actions/workflows/${file}`; };
  return {
    state: (id) => run(["api", workflow(id), "--jq", ".state"]).trim(),
    disable: (id) => run(["api", "-X", "PUT", `${workflow(id)}/disable`]),
    enable: (id) => run(["api", "-X", "PUT", `${workflow(id)}/enable`]),
    liveRuns: (id) => {
      const { repo, file } = split(id);
      return JSON.parse(run(["run", "list", "-R", repo, "--workflow", file, "--limit", "20", "--json", "databaseId,status"]))
        .filter((r) => r.status !== "completed").map((r) => r.databaseId);
    },
    cancel: (id, runId) => run(["run", "cancel", String(runId), "-R", split(id).repo]),
  };
}

/** The list of workflows this Mac switched off. A file that cannot be read throws: nothing is turned on by a guess. */
export function workflowRecord(path) {
  const read = () => new Set(existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : []);
  const write = (set) => { writeFileSync(`${path}.tmp`, JSON.stringify([...set].sort())); renameSync(`${path}.tmp`, path); };
  return {
    has: (id) => read().has(id),
    add: (id) => write(read().add(id)),
    remove: (id) => { const s = read(); s.delete(id); write(s); },
  };
}

/** The labels `launchctl list` names (third column). */
export const loadedLabels = (out) => new Set(String(out).split("\n").slice(1).map((l) => l.split("\t")[2]?.trim()).filter(Boolean));

/** The labels `launchctl print-disabled` marks disabled. */
export const disabledLabels = (out) => new Set([...String(out).matchAll(/"([^"]+)"\s*=>\s*(?:disabled|true)/g)].map((m) => m[1]));

/** The one paused list: label, until, why, TAB separated; `#` starts a comment. */
export function pausedList(text) {
  const out = new Map();
  for (const line of String(text).split("\n")) {
    if (line.startsWith("#")) continue;
    const [label, until, why] = line.split("\t");
    if (label?.trim() && until && why) out.set(label.trim(), { until: until.trim(), why: why.trim() });
  }
  return out;
}


/** Every Worker name a Wrangler file can deploy: its own, and each environment's (name, else name-environment). */
export function workerNames(raw) {
  const top = raw?.name;
  const envs = Object.entries(raw?.env ?? {}).map(([env, c]) => c?.name ?? (top ? `${top}-${env}` : null));
  return [...new Set([top, ...envs].filter(Boolean))];
}

const ORIGIN_REF = "refs/boss/switch-report";
const gitSaid = (err) => (String(err.stderr ?? "").trim() || err.message).split("\n")[0].slice(0, 90);

/**
 * A Wrangler file as it is on GitHub now, never as a checkout under ~/GitHub happens to hold it (25 Dec 2026:
 * behind and feature-branch checkouts left this report reading old files, then failed it). Each repo's origin is
 * fetched once a run into a private ref, so no branch, file or FETCH_HEAD of the checkout changes. A fetch that
 * fails is a failed read, never the copy of an earlier run.
 * https://git-scm.com/docs/git-fetch https://git-scm.com/docs/git-cat-file
 */
export function originReader({ root, parse, timeout = 30_000 }) {
  const fetched = new Map();
  const git = (repo, args) => execFileSync("git", ["-C", join(root, repo), ...args], { timeout, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return (repo, file) => {
    if (!fetched.has(repo)) {
      try {
        git(repo, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "origin", `+HEAD:${ORIGIN_REF}`]);
        fetched.set(repo, null);
      } catch (err) {
        fetched.set(repo, `origin not fetched (${gitSaid(err)})`);
      }
    }
    if (fetched.get(repo)) throw new Error(fetched.get(repo));
    let text;
    try {
      text = git(repo, ["cat-file", "blob", `${ORIGIN_REF}:${file}`]);
    } catch (err) {
      throw new Error(`not read from origin (${gitSaid(err)})`);
    }
    // Wrangler reads a path and picks its format by the name, so it gets a throwaway copy of the same name.
    const dir = mkdtempSync(join(tmpdir(), "switch-report-"));
    try {
      writeFileSync(join(dir, basename(file)), text);
      return parse(join(dir, basename(file)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

/** `--self-test`: a throwaway origin (default branch not `main`) and a stale clone of it. */
export function selfTest(parse) {
  const dir = mkdtempSync(join(tmpdir(), "switch-report-selftest-"));
  const failed = [];
  let ran = 0;
  const check = (name, fn) => {
    ran += 1;
    try {
      if (!fn()) failed.push(name);
    } catch (err) {
      failed.push(`${name}: ${err.message}`);
    }
  };
  const git = (at, ...args) => execFileSync("git", ["-C", at, "-c", "user.name=selftest", "-c", "user.email=selftest@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const commit = (at, file, name) => {
    writeFileSync(join(at, file), JSON.stringify({ name }));
    git(at, "add", file);
    git(at, "commit", "-qm", name);
  };
  try {
    const origin = join(dir, "origin");
    const checkout = join(dir, "site");
    git(dir, "init", "-q", "-b", "trunk", origin);
    commit(origin, "wrangler.jsonc", "as-cloned");
    git(dir, "clone", "-q", origin, checkout);
    git(checkout, "checkout", "-qb", "feature");
    commit(checkout, "wrangler.jsonc", "local-branch");
    writeFileSync(join(checkout, "unsaved.txt"), "unsaved");
    commit(origin, "wrangler.jsonc", "on-origin");
    commit(origin, "added.jsonc", "added-later");
    const state = () => [git(checkout, "rev-parse", "--abbrev-ref", "HEAD"), git(checkout, "rev-parse", "HEAD"), git(checkout, "status", "--porcelain")].join("");
    const before = state();
    const read = originReader({ root: dir, parse });
    const next = () => originReader({ root: dir, parse });
    const refused = (reader, repo, file, why) => {
      try {
        reader(repo, file);
        return false;
      } catch (err) {
        return err.message.startsWith(why);
      }
    };
    check("a file the checkout lacks is read from origin", () => read("site", "added.jsonc").name === "added-later");
    check("the checkout's own branch is not what is read", () => read("site", "wrangler.jsonc").name === "on-origin");
    check("a file origin lacks is refused", () => refused(read, "site", "gone.jsonc", "not read from origin"));
    check("a repo with no checkout is refused", () => refused(read, "no-such-repo", "wrangler.jsonc", "origin not fetched"));
    commit(origin, "wrangler.jsonc", "newer");
    check("one fetch a repo a run", () => read("site", "wrangler.jsonc").name === "on-origin");
    check("the next run fetches again", () => next()("site", "wrangler.jsonc").name === "newer");
    check("the checkout is untouched", () => state() === before);
    git(checkout, "remote", "set-url", "origin", join(dir, "nowhere"));
    check("an unreachable origin is refused, not read from an earlier run's copy", () => refused(next(), "site", "wrangler.jsonc", "origin not fetched"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { ran, failed };
}

const clip = (problems) => (problems.length ? problems.join("; ").slice(0, 200) : null);

/**
 * The report, from injected reads so a test can fail each one. `{ launchd, cloudflare, error, cloudflare_error }`:
 * her Mac and Cloudflare are two places, and a source that could not be read contributes no job and is named.
 */
export async function buildReport({ manifest, launchctlList, launchctlDisabled, readPaused, plistExists, readWrangler, workers, cloudflare }) {
  const problems = [];
  const launchd = [];
  try {
    const loaded = loadedLabels(launchctlList());
    // Her Mac always has jobs loaded: an empty list is a read that failed, not a Mac with everything off.
    if (!loaded.size) throw new Error("launchctl listed nothing");
    const disabled = disabledLabels(launchctlDisabled());
    const paused = pausedList(readPaused());
    for (const label of new Set(manifest.rows.flatMap((r) => r.trigger?.launchd ?? []))) {
      const on = loaded.has(label);
      launchd.push({ label, loaded: on, ...(paused.has(label) ? { paused: paused.get(label) } : {}), ...(!on && plistExists(label) && !disabled.has(label) ? { returns: true } : {}) });
    }
  } catch (err) {
    problems.push(`Mac jobs not read: ${err.message}`);
  }

  const files = new Map(manifest.rows.filter((r) => r.system === "cloudflare").map((r) => [`${r.trigger.repo}/${r.trigger.file}`, r.trigger]));
  let cf = [];
  const cfProblems = [];
  try {
    const deployed = new Set(await workers());
    // Her account runs Workers: an empty list is a read that failed, never an account with none.
    if (!deployed.size) throw new Error("Cloudflare listed no Worker");
    for (const [id, t] of files) {
      try {
        const names = workerNames(readWrangler(t.repo, t.file));
        if (!names.length) throw new Error("no Worker name in its file");
        const live = names.filter((n) => deployed.has(n));
        if (!live.length) {
          cf.push({ repo: t.repo, file: t.file, crons: [], missing: true });
          continue;
        }
        const crons = new Set();
        for (const name of live) for (const cron of await cloudflare(name)) crons.add(cron);
        cf.push({ repo: t.repo, file: t.file, crons: [...crons] });
      } catch (err) {
        cfProblems.push(`${id}: ${err.message}`);
      }
    }
    // Not one of the Schedule's Workers there means the wrong account was read, not that all were taken down.
    if (cf.length && cf.every((w) => w.missing)) throw new Error("none of the Schedule's Workers is in this account");
  } catch (err) {
    cf = [];
    cfProblems.push(`Cloudflare not read: ${err.message}`);
  }
  return { launchd, cloudflare: cf, error: clip(problems), cloudflare_error: clip(cfProblems) };
}

/**
 * What to run on her Mac for the page's wants (24 Dec step 2). PURE: it reads a plan and the Mac's own state and
 * returns the `pause-job` commands, so a test can fail each case. The one sanctioned door is `~/bin/pause-job`
 * (it unloads the job, moves its file out of LaunchAgents and writes the paused list; resume undoes that).
 *   - off: only a label on the Schedule, never a safety job or this job itself, only if it is loaded now, and never
 *     one a person or another tool already paused (it is already off, and not ours to put back).
 *   - restore: only a pause that THIS page made (the paused list's why starts with "Boss OS switch").
 */
export function applyPlan({ work, paused, loaded, manifestLabels, today = new Date().toISOString().slice(0, 10) }) {
  const known = new Set(manifestLabels);
  const never = new Set([...NEVER_PAUSE, SELF_LABEL]);
  const commands = [];
  const skipped = [];
  for (const { label, holders } of work.off ?? []) {
    if (!known.has(label) || never.has(label)) skipped.push({ label, why: "not ours to switch off" });
    else if (paused.has(label)) skipped.push({ label, why: "already paused" });
    else if (!loaded.has(label)) skipped.push({ label, why: "not loaded, already off" });
    else commands.push({ label, args: [label, "manual", `${MAC_WHY_PREFIX} (${(holders ?? []).join(", ").replace(/[^\w:, -]/g, "") || "owner"}) ${today}`] });
  }
  for (const label of work.restore ?? []) {
    const p = paused.get(label);
    if (!known.has(label) || never.has(label)) skipped.push({ label, why: "not ours to switch on" });
    else if (!p || !p.why.startsWith(MAC_WHY_PREFIX)) skipped.push({ label, why: p ? "paused by someone else, left paused" : "not paused" });
    else commands.push({ label, args: ["--resume", label] });
  }
  return { commands, skipped };
}

/** Wrangler reads its own config files; loaded on demand so a test of this module needs no Wrangler. */
export async function wranglerParse() {
  const { experimental_readRawConfig } = await import("wrangler");
  return (path) => experimental_readRawConfig({ config: path }).rawConfig;
}

/** Every Mac job and Worker file the Schedule names is one switch to read. Pure. */
export function switchesOwed(manifest) {
  return new Set(manifest.rows.flatMap((r) => r.trigger?.launchd ?? [])).size
    + new Set(manifest.rows.filter((r) => r.system === "cloudflare").map((r) => `${r.trigger.repo}/${r.trigger.file}`)).size;
}

let counted = false;

export async function main({ argv = process.argv, reads: given } = {}) {
  if (argv.includes("--self-test")) {
    const { ran, failed } = selfTest(await wranglerParse());
    if (failed.length) {
      console.error(`NAMED STOP [SWITCH_REPORT_SELF_TEST] ${failed.length} of ${ran} failed: ${failed.join("; ")}`);
      process.exit(1);
    }
    console.log(`self-test: ${ran} of ${ran} passed`);
    return;
  }
  const home = homedir();
  const uid = process.getuid();
  const run = (args) => execFileSync("/bin/launchctl", args, { encoding: "utf8", timeout: 30_000 });
  // A dry run prints the report as JSON on stdout, so its owed line goes to stderr.
  const owe = argv.includes("--dry-run") ? console.error : console.log;
  owe(owedLines(switchesOwed(given?.manifest ?? schedule), "switch_reads"));
  counted = true;
  const parse = given ? null : await wranglerParse();
  const api = async (path) => {
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!account || !token) throw new Error("no Cloudflare key (run through the vault)");
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/workers/scripts${path}`, {
      headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.result) throw new Error(`Cloudflare answered ${r.status}`);
    return j.result;
  };
  const reads = given ?? {
    manifest: schedule,
    launchctlList: () => run(["list"]),
    launchctlDisabled: () => run(["print-disabled", `gui/${uid}`]),
    // A list that is not there holds nothing; one that cannot be opened is a failed read.
    readPaused: () => (existsSync(join(home, ".config/paused-jobs.tsv")) ? readFileSync(join(home, ".config/paused-jobs.tsv"), "utf8") : ""),
    plistExists: (label) => existsSync(join(home, "Library/LaunchAgents", `${label}.plist`)),
    readWrangler: originReader({ root: join(home, "GitHub"), parse }),
    workers: async () => (await api("")).map((w) => w.id),
    cloudflare: async (name) => {
      const { schedules } = await api(`/${encodeURIComponent(name)}/schedules`);
      if (!Array.isArray(schedules)) throw new Error("Cloudflare sent no timer list");
      return schedules.map((s) => s.cron);
    },
  };
  let report = await buildReport(reads);
  // Apply what the page asked for, then read again so the page shows the real state at once. If the asks cannot be
  // fetched, or the Mac cannot be read, nothing is changed.
  let applied = 0;
  let unswitched = [];
  if (!argv.includes("--dry-run")) {
    try {
      const door = await bossApi();
      const work = (await door.get("/switches/wants")) ?? {};
      // GitHub first, and whether or not launchctl could be read.
      const bin = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"].find((p) => existsSync(p)) ?? "gh";
      const switched = await applyWorkflows({
        work: work.workflows,
        known: knownWorkflows(schedule.rows),
        gh: ghFor((args) => execFileSync(bin, args, { encoding: "utf8", timeout: 60_000 })),
        record: workflowRecord(join(home, ".config/boss-switch-workflows.json")),
      });
      unswitched = switched.failed;
      if (!report.error) {
      const plan = applyPlan({
        work,
        paused: pausedList(reads.readPaused()),
        loaded: loadedLabels(reads.launchctlList()),
        manifestLabels: [...new Set(schedule.rows.flatMap((r) => r.trigger?.launchd ?? []))],
      });
      for (const c of plan.commands) {
        try {
          execFileSync(join(home, "bin/pause-job"), c.args, { encoding: "utf8", timeout: 60_000 });
          applied += 1;
        } catch (err) {
          console.error(`switch apply failed for ${c.label}: ${String(err.message).slice(0, 160)}`);
        }
      }
      if (applied) report = await buildReport(reads);
      }
    } catch (err) {
      console.error(`switch asks not applied: ${String(err.message).slice(0, 160)}`);
    }
  }
  const summary = `${makerIds().length} page jobs switchable, ${report.launchd.filter((j) => j.loaded).length} of ${report.launchd.length} Mac jobs loaded, ${report.cloudflare.filter((w) => !w.missing).length} Worker files read from origin, ${report.cloudflare.filter((w) => w.missing).length} not deployed`;
  if (argv.includes("--dry-run")) console.log(JSON.stringify(report, null, 1));
  else await (await bossApi()).post("/switches/report", report);
  console.log(`OUTPUT ${report.launchd.length + report.cloudflare.length} switch_reads (${summary})`);
  const unread = [report.error, report.cloudflare_error, unswitched.length ? `GitHub jobs not switched: ${unswitched.join(", ")}` : null].filter(Boolean).join("; ");
  if (unread) {
    console.error(`NAMED STOP [SWITCH_REPORT_PARTIAL] ${unread}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    if (!counted) console.log(owedLines(null, "switch_reads"));
    console.error(`NAMED STOP [SWITCH_REPORT_FAILED] ${err.message}`);
    process.exit(1);
  });
}
