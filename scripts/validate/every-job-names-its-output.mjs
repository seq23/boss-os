#!/usr/bin/env node
/**
 * EVERY JOB NAMES WHAT IT PRODUCES (owner, 5 Nov 2026: stop "green but did nothing").
 *
 * P&P corporate outreach ran green 2-5 Nov 2026 and sent 0. Nothing could have said so: no job
 * declared what it was for, and no run recorded what it made. This fails CI when:
 *   1. a Schedule row (src/shared/boss/schedule/manifest.json) names no `output`: a producing job
 *      needs a metric, a floor above 0 and its runs; a job that only checks declares floor 0 with a
 *      reason (`outputProblems`);
 *   2. a duty's row and the floor its migration wrote disagree (`dutyFloorProblems`);
 *   3. a producing Mac or cloud duty's script prints no `OUTPUT <n> <metric>` line, except the named
 *      PENDING scripts below — each must still lack it, so the list can only shrink.
 * Kendra's alarm (src/worker/boss/alarms/kendra.ts) is what reads the floors; this keeps them declared.
 *
 * AND EVERY NEW JOB SHOWS THE WORK IT OWED (23 Dec 2026, the owner: "simone is their boss so she is responsible bc she
 * should also make sure they are doing their jobs"). An output floor of 0 lets a run that left work undone read as fine.
 * So a job whose code is here fails CI unless Simone can read what it owed (`coverageProblems`): a Worker job with a
 * source and handled count, or a duty whose script prints an `OWED <n> <metric>` line. The jobs that could not on the
 * day this started are named in work-owed-uncovered.json.
 *
 * A Mac job whose plist and script live in seq23/seq-bin is read there: `SEQ_BIN_DIR`, else ~/bin. CI clones it. A
 * seq-bin that cannot be read refuses. A Mac job whose script lives in another public repo is named in OTHER_REPOS and
 * read there as merged (origin/main), under `OTHER_REPOS_DIR`, else ~/GitHub; a repo that cannot be read refuses.
 * A duty row marked `run_record: "mac"` sends the Mac's run record, so it is read from its launchd job the same way.
 *
 * That list only shrinks, and it is compared with the one on origin/main (no count typed here: two PRs that each take a
 * job off both merge clean). The one addition allowed is a job with no duty, which has no script to print OWED from, and
 * it is written {"id": …, "why": …}. A main that cannot be read refuses.
 *
 *   node scripts/validate/every-job-names-its-output.mjs [--self-test | --refresh-list]
 *   --refresh-list writes the list from the Schedule as it stands (keeping reasons); the check still judges additions.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { outputProblems, migrationFloors, dutyFloorProblems } from "../ops/lib/schedule.mjs";
import { isPausedRow } from "../../src/shared/boss/businessMap.mjs";
import { reportsAsMacRun } from "../../src/shared/boss/supervision/macRun.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(readFileSync(join(ROOT, "src/shared/boss/schedule/manifest.json"), "utf8"));
const migrationSql = readdirSync(join(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort()
  .map((f) => readFileSync(join(ROOT, "migrations", f), "utf8")).join("\n");

/**
 * Producing duties whose script does not print its OUTPUT line yet, each with why it is not done here.
 * Until it prints one, Kendra's check counts its runs as unknown (below the floor) and says so.
 */
export const PENDING = {
  "pnp-listings.sh": "lives in ~/bin, not this repo; one line, echo \"OUTPUT <n> listings checked\"",
};

const PRINTS = /outputLine\(|^\s*(console\.log\(|echo\s+)["'`]OUTPUT /m;
// A printed count, not a constant: a script whose only OWED line is a literal 0 or "unknown" shows nothing.
const OWED_LINE = /^\s*(?:(?:(?:console\.)?log|say|owe)\(\s*owedLines\(\s*(?!0\s*[,)])|(?:console\.log\(|echo\s+)["'`]OWED (?!0 |unknown ))/m;
// The helper counts only when it comes from the module that exports it: a wrong import stops the job before it
// does anything, and the call further down would still read as covered (24 Dec 2026, nine scripts).
const OWED_IMPORT = /^import\s*\{[^}]*\bowedLines\b[^}]*\}\s*from\s*["'][^"']*supervision\/owed\.mjs["']/m;
const OWES = { test: (text) => {
  const said = OWED_LINE.exec(text)?.[0];
  return Boolean(said) && (!said.includes("owedLines(") || OWED_IMPORT.test(text));
} };
// A seq-bin script says its work in many shapes (echo, printf, print, console.log, a printer of its own): a quoted
// OWED with a real count, on a line that is not a comment. A literal 0 or "unknown" alone shows nothing.
const SEQ_OWES = /^(?!\s*(?:#|\/\/|\*))[^#\n]*["'`]OWED (?=[1-9$%{])/m;
/** Where the Mac's own scripts and their launchd plists are (seq23/seq-bin). */
const SEQ_BIN = process.env.SEQ_BIN_DIR || join(homedir(), "bin");

/** Jobs whose script is in another public repo: the launchd label, the plist that names it, the script that counts. */
export const OTHER_REPOS = {
  "com.seq.pnp-fb-groups": { repo: "p-n-p", plist: "scripts/fb-groups/com.seq.pnp-fb-groups.plist", script: "scripts/fb-groups/run.sh" },
  "xyz.topbarz.backup-songs": { repo: "topbarz-voting", plist: "scripts/launchd/xyz.topbarz.backup-songs.plist", script: "scripts/backup-songs.mjs" },
  "com.seq.pbs-made-for-you": { repo: "peace-be-still", plist: "audio/launchd/com.seq.pbs-made-for-you.plist", script: "audio/made_for_you.py" },
};
const REPOS_DIR = process.env.OTHER_REPOS_DIR || join(homedir(), "GitHub");

/** Git in another repo's checkout: the merged copy, whatever branch is checked out there. null = could not be read. */
function otherGit(repo, args) {
  try {
    return execFileSync("git", ["-C", join(REPOS_DIR, repo), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return null;
  }
}

/** That job's plist names this label and its script writes a real count. */
function otherSays(label, { repo, plist, script }, read) {
  const named = (read(repo, plist) ?? "").replace(/>\s+</g, "><").includes(`<key>Label</key><string>${label}</string>`);
  return named && SEQ_OWES.test(read(repo, script) ?? "");
}

/** The script a seq-bin plist starts: the last bin/ file in its arguments, the mac-window wrapper aside. */
export function seqScript(plist) {
  const args = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist ?? "")?.[1] ?? "";
  return [...args.matchAll(/(?:~|\$HOME|\/Users\/[^/\s<]+)\/bin\/([A-Za-z0-9_.-]+)/g)]
    .map((m) => m[1]).filter((name) => name !== "mac-window").pop() ?? null;
}

/** x.sh may only be the wrapper of its own x.mjs, run with node on a line that is not a comment: then x.mjs speaks. */
function seqSays(script, read) {
  const text = read(script) ?? "";
  if (SEQ_OWES.test(text)) return true;
  if (!script.endsWith(".sh")) return false;
  const own = `${script.slice(0, -3)}.mjs`;
  const runs = new RegExp(`^(?!\\s*#)[^#\\n]*\\bnode\\s+"?[^\\s"]*/${own.replaceAll(".", "\\.")}(?![A-Za-z0-9_.-])`, "m");
  return runs.test(text) && SEQ_OWES.test(read(own) ?? "");
}

const LIST = "scripts/validate/work-owed-uncovered.json";
export const UNCOVERED = JSON.parse(readFileSync(join(ROOT, LIST), "utf8"));
/** An entry is a job's id (there on the day this started) or {id, why} (added since, with its reason). */
export const idOf = (entry) => (typeof entry === "string" ? entry : entry?.id);

const git = (args) => execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The list as main has it: `ids`, `first` (main has no list yet) or `unread` (main could not be read, which refuses). */
export function readBase(run = git, ref = "origin/main") {
  try {
    run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  } catch {
    return { unread: `there is no ${ref} here; run "git fetch origin main"` };
  }
  try {
    if (!run(["ls-tree", "--name-only", ref, "--", LIST]).trim()) return { first: true };
    return { ids: JSON.parse(run(["show", `${ref}:${LIST}`])).map(idOf) };
  } catch {
    return { unread: `the list on ${ref} could not be read` };
  }
}

/**
 * duty id → its local job, from the migrations in order (a later one wins: a rename). Each
 * `'local_job', '<script>'` belongs to the duty its own statement names: the `('duty_…'` tuple it sits
 * in, or the `WHERE id = 'duty_…'` of a json_set. Pure.
 */
export function dutyScripts(sql) {
  const jobs = new Map();
  for (const stmt of String(sql).split(/;\s*\n/)) {
    for (const mm of stmt.matchAll(/'local_job',\s*'([a-z0-9.-]+\.(?:mjs|sh))'/g)) {
      const before = stmt.slice(0, mm.index);
      const tuple = [...before.matchAll(/\(\s*'(duty_[a-z0-9_]+)'/g)].pop()?.[1];
      const where = /WHERE id = '(duty_[a-z0-9_]+)'/.exec(stmt.slice(mm.index))?.[1];
      const id = /^\s*UPDATE/i.test(stmt.replace(/^(\s*--[^\n]*\n)*/, "")) ? where : tuple ?? where;
      if (id) jobs.set(id, mm[1]);
    }
  }
  return jobs;
}

/** Prints the line itself, or through a sibling script it imports (seller-hunt runs buyer-hunt's code). */
// A shell job's count is printed by the ops script it runs: `node "$REPO/scripts/ops/x.mjs" …`.
const SHELL_RUNS = /\bnode\s+"?\$\{?[A-Z_]+\}?\/scripts\/ops\/([a-z0-9.-]+\.mjs)/g;

function printsOutput(text, readScript, line = PRINTS) {
  if (text === null) return false;
  const says = (t) => Boolean(t) && line.test(t);
  if (says(text)) return true;
  const ran = line === OWES ? [...text.matchAll(SHELL_RUNS)] : [];
  return [...text.matchAll(/import\(?\s*["']\.\/([a-z0-9.-]+\.mjs)["']/g), ...ran].some((m) => says(readScript(m[1])));
}

/** Its code is in this repo, so it can be made to report. Another repo's job cannot from here; West Peek OS's are Wren's. */
const ours = (r) => r.system !== "west-peek-os" && (!r.trigger?.repo || r.trigger.repo === "boss-os");

/** The Worker counts this row's source and handled items itself. */
function workerCounted(m, row) {
  return Object.entries(m.workerJobs ?? {}).some(([id, job]) => (job.schedule ?? id) === row.id && !job.oneShot
    && [job.source, job.handled].every((side) => side?.count && !["unavailable", "existing"].includes(side.count)));
}

/**
 * The ops scripts a cloud-clock row's run starts: its container command, or the `command:` of its workflow that
 * calls cloud-job.yml (the two paths that tell Boss OS how the slot ended). Anything else is none.
 */
function slotCommand(row, { readFile } = REPO) {
  if (row.trigger?.clock !== "worker") return "";
  if (row.trigger.command) return row.trigger.command;
  const workflow = readFile(row.trigger.file ?? "") ?? "";
  return workflow.includes("/cloud-job.yml") ? /^\s*command:\s*(.+)$/m.exec(workflow)?.[1] ?? "" : "";
}

export function slotScripts(row, repo = REPO) {
  const { pkg } = repo;
  const command = slotCommand(row, repo);
  const run = command.replace(/npm run (?:--silent )?([a-z0-9:_-]+)/g, (_, name) => pkg.scripts?.[name] ?? "");
  return [...new Set([...run.matchAll(/scripts\/ops\/([a-z0-9.-]+\.(?:mjs|sh))/g)].map((found) => found[1]))];
}

/** `sum-counts.mjs "<metric>" a b` runs the npm scripts a and b and prints their sum: every part has to say its own. */
function summedScripts(command, pkg) {
  const names = /sum-counts\.mjs\s+"[^"]*"\s+([a-z0-9:_ -]+)$/.exec(command)?.[1].trim().split(/\s+/) ?? [];
  return names.map((name) => /scripts\/ops\/([a-z0-9.-]+\.mjs)/.exec(pkg.scripts?.[name] ?? "")?.[1]);
}

/** The jobs the Worker records the work of: the job name written at each recordRun (or writeRun, its throwing form) or recordDutyRun call. */
export function workerRecords(sources) {
  const names = new Set();
  for (const text of sources) {
    for (const call of [/\b(?:recordRun|writeRun)\([^\n]*?,\s*"([a-z0-9-]+)",\s*\{/g, /\brecordDutyRun\([^\n]*?\bjob:\s*"([a-z0-9-]+)"/g]) {
      for (const found of text.matchAll(call)) names.add(found[1]);
    }
    const job = /^const JOB = "([a-z0-9-]+)";/m.exec(text)?.[1];
    if (job && /\brecordRun\(\s*[\w.]+,\s*JOB\b/.test(text)) names.add(job);
  }
  return names;
}

/** The command each launchd job an installer writes runs: `{ label: command }`. Pure over the installers' text. */
export function launchdCommands(installers) {
  const out = {};
  for (const sh of installers) {
    const vars = Object.fromEntries([...sh.matchAll(/^([A-Z0-9_]*LABEL)="([^"]+)"/gm)].map((m) => [m[1], m[2]]));
    for (const m of sh.matchAll(/<key>Label<\/key><string>\$([A-Z0-9_]*LABEL)<\/string>([\s\S]*?)<\/plist>/g)) {
      const program = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(m[2])?.[1];
      if (vars[m[1]] && program) out[vars[m[1]]] = [...program.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((s) => s[1]).join(" ");
    }
    // install_l_job <label> "<script in scripts/ops>" '<when>' …
    for (const m of sh.matchAll(/^install_l_job (\S+) "([^"]*)"/gm)) out[m[1]] = `bash $REPO/scripts/ops/${m[2]}`;
  }
  return out;
}

/**
 * The script whose count is the job's: the last one its command starts (npm aliases opened, and a shell that only
 * execs the script beside it followed). One run has one OWED line, so the last script says it for the whole run.
 */
export function lastScript(command, { pkg, readFile }) {
  let run = String(command);
  for (let i = 0; i < 3; i++) run = run.replace(/npm run (?:--silent )?([a-z0-9:_-]+)/g, (all, name) => pkg.scripts?.[name] ?? all);
  const last = [...run.matchAll(/scripts\/[a-z0-9_./-]+\.(?:mjs|sh)/g)].pop()?.[0] ?? null;
  const beside = /^exec node "\$\(dirname "\$0"\)\/([a-z0-9.-]+\.mjs)"/m.exec(readFile(last ?? "") ?? "")?.[1];
  return beside ? join(dirname(last), beside) : last;
}

/**
 * The Schedule rows with code here, and whether Simone can read what each owed. A paused or retired row (its own
 * `paused`/`retired` words, or the business map) owes nothing and is off on the owner's page by the same
 * isPausedRow rule, so it is neither required nor listed; resume it and it has to show its work.
 */
function owedRows(m, sql, readScript, repo = REPO) {
  const jobs = dutyScripts(sql);
  const recorded = workerRecords(repo.workerSources);
  const says = (script) => Boolean(script) && printsOutput(readScript(script), readScript, OWES);
  // A Mac job with no duty sends its own run record (mac-run-record.mjs): what each of its launchd jobs prints.
  const commands = launchdCommands(repo.installers ?? []);
  const launched = (row) => {
    const byMac = row.system === "mac" && reportsAsMacRun(row);
    const labels = byMac ? [].concat(row.trigger?.launchd ?? []) : [];
    return labels.length > 0 && labels.every((label) => {
      // No installer here writes it: its script is another repo's, or its plist and script are seq-bin's.
      if (!commands[label] && OTHER_REPOS[label]) return otherSays(label, OTHER_REPOS[label], repo.otherFile);
      if (!commands[label]) {
        const script = seqScript(repo.seqFile(`launchd/${label}.plist`));
        return Boolean(script) && seqSays(script, repo.seqFile);
      }
      const path = lastScript(commands[label], repo);
      if (!path) return false;
      return path.startsWith("scripts/ops/") ? says(path.slice("scripts/ops/".length)) : OWES.test(repo.readFile(path) ?? "");
    });
  };
  const covered = (row) => {
    // A job with a duty is read from the duty's runs; one without, from its cloud-clock slot (migration 0440),
    // which keeps one count per run, so a run of two scripts is covered only through sum-counts.mjs.
    const scripts = row.trigger?.duty ? [jobs.get(row.trigger.duty)] : slotScripts(row, repo);
    const parts = scripts[0] === "sum-counts.mjs" ? summedScripts(slotCommand(row, repo), repo.pkg) : scripts;
    return workerCounted(m, row) || recorded.has(row.id) || launched(row)
      || (parts.length > 0 && (scripts[0] === "sum-counts.mjs" || parts.length === 1) && parts.every(says));
  };
  const all = (m.rows ?? []).filter(ours);
  return { rows: new Map(all.filter((r) => !isPausedRow(r)).map((r) => [r.id, r])), covered,
    off: new Set(all.filter((r) => isPausedRow(r)).map((r) => r.id)) };
}

/** Every job whose code is here shows the work it owed, or is on the list, which only shrinks. Pure over its inputs. */
export function coverageProblems(m, sql, readScript, listed, base, repo = REPO) {
  const { rows, covered, off } = owedRows(m, sql, readScript, repo);
  const ids = listed.map(idOf);
  const named = new Set(ids);
  const countIt = "give its workerJobs entry a source and handled count";
  const out = [];
  if (!repo.seqRead) out.push(`seq-bin could not be read, so no job that lives there is checked: clone seq23/seq-bin and set SEQ_BIN_DIR to it`);
  for (const name of repo.otherUnread) out.push(`${name} could not be read, so its job is not checked: clone seq23/${name} beside the others and set OTHER_REPOS_DIR to that folder`);
  for (const [id, row] of rows) {
    if (named.has(id) || covered(row)) continue;
    out.push(row.trigger?.duty
      ? `${id}: Simone cannot read what it owed. Print "OWED <n> <metric>" from its duty's script, or ${countIt}`
      : `${id}: Simone cannot read what it owed. It has no duty to print OWED from: print it from the last script its launchd job starts (a seq-bin job is read from SEQ_BIN_DIR, else ~/bin: pull it if it is behind), ${countIt}, or add {"id": "${id}", "why": "<why nothing can count it>"} to work-owed-uncovered.json`);
  }
  for (const id of named) {
    const row = rows.get(id);
    if (off.has(id)) out.push(`${id}: paused or retired, so it owes nothing: take it off work-owed-uncovered.json`);
    else if (!row) out.push(`${id}: on work-owed-uncovered.json but no such job is here: take it off`);
    else if (covered(row)) out.push(`${id}: shows the work it owed now: take it off work-owed-uncovered.json`);
  }
  if (base.unread) out.push(`work-owed-uncovered.json cannot be compared with main: ${base.unread}`);
  const onMain = new Set(base.ids ?? []);
  for (const entry of base.ids ? listed.filter((e) => !onMain.has(idOf(e))) : []) {
    const id = idOf(entry);
    const row = rows.get(id);
    if (!row || covered(row)) continue; // already said above
    if (row.trigger?.duty) out.push(`${id}: added to work-owed-uncovered.json, which only shrinks, and it has a duty: print "OWED <n> <metric>" from its script, or ${countIt} (if main took it off the list, merge origin/main)`);
    else if (!String(entry.why ?? "").trim()) out.push(`${id}: added to work-owed-uncovered.json with no reason: write it {"id": "${id}", "why": "<why nothing can count it>"} (if main took it off the list, merge origin/main)`);
  }
  if (named.size !== ids.length) out.push("work-owed-uncovered.json names a job twice");
  if (rows.size === 0) out.push("no job was examined, so the work-owed check saw nothing");
  return out;
}

/** The list as the Schedule stands now: every job with code here that cannot show the work, its reason kept. */
export function refreshedList(m, sql, readScript, listed, repo = REPO) {
  const { rows, covered } = owedRows(m, sql, readScript, repo);
  const kept = new Map(listed.map((e) => [idOf(e), e]));
  return [...rows].filter(([, row]) => !covered(row)).map(([id]) => id).sort().map((id) => kept.get(id) ?? id);
}

/** Producing local-job duties (from the migrations) whose script prints no OUTPUT line. Pure over its inputs. */
export function scriptProblems(m, floors, readScript, pending = PENDING) {
  const out = [];
  const producing = new Map();
  for (const r of m.rows ?? []) {
    const d = r.trigger?.duty;
    if (d && floors.get(d)?.floor > 0) producing.set(d, r);
  }
  const jobs = dutyScripts(migrationSql);
  let examined = 0;
  for (const [d] of producing) {
    const script = jobs.get(d);
    if (!script) continue; // an agent or Worker duty: the Worker counts its output
    examined += 1;
    const text = readScript(script);
    const prints = printsOutput(text, readScript);
    if (pending[script] !== undefined) {
      if (prints) out.push(`${script} prints its OUTPUT line now: take it off PENDING`);
      continue;
    }
    if (text === null) out.push(`${d}: its script ${script} is not in scripts/ops (add it to PENDING with where it lives)`);
    else if (!prints) out.push(`${d}: ${script} produces "${floors.get(d).metric}" and prints no OUTPUT line (outputLine(n, metric) from src/shared/boss/alarms/rules.mjs)`);
  }
  if (examined === 0) out.push("no producing local-job duty was examined, so the OUTPUT check saw nothing");
  return out;
}

const readScript = (s) => { const p = join(ROOT, "scripts/ops", s); return existsSync(p) ? readFileSync(p, "utf8") : null; };
const seqFile = (f) => { const p = join(SEQ_BIN, f ?? ""); return f && existsSync(p) ? readFileSync(p, "utf8") : null; };
const REPO = {
  seqFile,
  seqRead: existsSync(join(SEQ_BIN, "launchd")),
  otherFile: (repo, file) => otherGit(repo, ["show", `origin/main:${file}`]),
  otherUnread: [...new Set(Object.values(OTHER_REPOS).map((o) => o.repo))]
    .filter((repo) => otherGit(repo, ["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]) === null),
  pkg: JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")),
  readFile: (f) => { const p = join(ROOT, f); return f && existsSync(p) ? readFileSync(p, "utf8") : null; },
  workerSources: readdirSync(join(ROOT, "src/worker"), { recursive: true }).filter((f) => f.endsWith(".ts"))
    .map((f) => readFileSync(join(ROOT, "src/worker", f), "utf8")),
  installers: readdirSync(join(ROOT, "scripts/ops")).filter((f) => /^install-[a-z0-9-]+\.sh$/.test(f))
    .map((f) => readFileSync(join(ROOT, "scripts/ops", f), "utf8")),
};

function check(m = manifest, sql = migrationSql, read = readScript) {
  const floors = migrationFloors(sql);
  return [...outputProblems(m), ...dutyFloorProblems(m, floors), ...scriptProblems(m, floors, read)];
}

function selfTest() {
  const clone = () => JSON.parse(JSON.stringify(manifest));
  const at = (id, f) => { const m = clone(); const r = m.rows.find((x) => x.trigger?.duty === id || x.id === id); f(r); return m; };
  const BROKEN = [
    ["a row with no output", () => check(at("duty_pnp_corporate_outreach", (r) => delete r.output))],
    ["a producing row with no metric", () => check(at("duty_pnp_corporate_outreach", (r) => delete r.output.metric))],
    ["a check with no reason", () => check(at("duty_mac_cleanup", (r) => delete r.output.reason))],
    ["schedule and duty floors disagree", () => check(at("duty_pnp_corporate_outreach", (r) => { r.output.floor = 5; }))],
    ["the migration's floor is gone", () => check(manifest, migrationSql.replace(/WHERE id = 'duty_pnp_corporate_outreach';/, "WHERE id = 'duty_gone';"))],
    ["a producing script stopped printing", () => check(manifest, migrationSql, (s) => (s === "pnp-corporate-outreach.mjs" ? readScript(s).replace(/outputLine\(/g, "line(") : readScript(s)))],
    ["a clock run of two scripts, which one record cannot hold", () => slot("node scripts/ops/new-job.mjs; node scripts/ops/other.mjs")],
    ["a job not on the cloud clock, which has no slot record", () => slot("node scripts/ops/new-job.mjs", "mac")],
    // your-day.mjs prints its line (13 Nov 2026): listed as pending again, it must be caught.
    ["a pending script that prints now", () => scriptProblems(manifest, migrationFloors(migrationSql), readScript, { ...PENDING, "your-day.mjs": "listed, but it prints" })],
    ["no rows at all", () => check({ rows: [] })],
  ];
  // A new job, added the ways one is added, and the list's own guards. Each must say why by name.
  const onMain = { ids: UNCOVERED.map(idOf) };
  const owes = (m = manifest, sql = migrationSql, read = readScript, list = UNCOVERED, base = onMain, repo = REPO) => coverageProblems(m, sql, read, list, base, repo);
  // Only what is said about the new job counts, so another row's problem cannot pass a case for the wrong reason.
  const forNew = (...a) => owes(...a).filter((p) => p.startsWith("new-job:"));
  const added = (row, extra = {}) => { const m = clone(); m.rows.push({ id: "new-job", system: "boss-os", ...row }); Object.assign(m.workerJobs, extra); return m; };
  const newSql = `${migrationSql};\nINSERT INTO standing_duties (id, spec) VALUES ('duty_new_job', json_object('local_job', 'new-job.mjs'));\n`;
  const prints = (line) => (s) => (s === "new-job.mjs" ? line : readScript(s));
  const duty = added({ trigger: { duty: "duty_new_job" } });
  const counted = (source) => added({ trigger: {} }, { "new-job": { source, handled: { count: "sites" } } });
  const onList = (entry) => [...UNCOVERED, entry];
  const bare = added({ trigger: {} });
  // Two jobs gone from the Schedule and the list, as two PRs merged one after the other leave it.
  const gone = new Set(UNCOVERED.slice(0, 2).map(idOf));
  const without = () => { const m = clone(); m.rows = m.rows.filter((r) => !gone.has(r.id)); return m; };
  // git as readBase calls it: the ref, the list on it, its text.
  const fake = ({ ref = true, tree = "x", show = '["a",{"id":"b","why":"w"}]' }) => (args) => {
    if (args[0] === "rev-parse" && !ref) throw new Error("no ref");
    if (args[0] === "show" && show === null) throw new Error("unreadable");
    return args[0] === "ls-tree" ? tree : args[0] === "show" ? show : "sha";
  };
  const is = (value, want) => (JSON.stringify(value) === JSON.stringify(want) ? [] : [JSON.stringify(value)]);
  const refusedUnread = (spec) => Object.keys(readBase(fake(spec))).filter((k) => k === "unread");
  const shipped = () => added({ paused: "not now", trigger: { duty: "duty_new_job" } });
  // A clock job with no duty, covered by its slot record: one script that prints OWED.
  const owing = prints('import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";\nconsole.log(owedLines(read, "sites"));');
  const slot = (command, clock = "worker") => forNew(added({ trigger: { clock, command } }), migrationSql,
    (name) => (name === "other.mjs" ? owing("new-job.mjs") : owing(name)));
  // The covered jobs this repo really has, each with the thing that covers it taken away.
  const named = (problems, id) => problems.filter((p) => p.startsWith(`${id}:`));
  const without1 = (id, repo, read = readScript) => named(owes(manifest, migrationSql, read, UNCOVERED, onMain, repo), id);
  // A Mac job with no duty, read from what its launchd job runs: one installer, the scripts beside it.
  const HELPER = 'import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";\n';
  const speaks = `${HELPER}console.log(owedLines(n, "sites"));`;
  const plist = (label, command) => `${label}_LABEL="com.seq.${label}"\n<dict><key>Label</key><string>$${label}_LABEL</string>\n  <key>ProgramArguments</key>\n  <array><string>/bin/bash</string><string>${command}</string></array>\n</dict></plist>\n`;
  const macRepo = (installer, files) => ({ ...REPO, installers: [installer], pkg: { scripts: { "new:run": "node scripts/ops/b.mjs" } },
    readFile: (f) => files[f] ?? REPO.readFile(f) });
  const mac = (installer, says, files = {}, labels = ["com.seq.A"]) => forNew(added({ system: "mac", trigger: { launchd: labels } }), migrationSql,
    (name) => (name in says ? says[name] : readScript(name)), UNCOVERED, onMain, macRepo(installer, files));
  const BOTH = plist("A", "cd $REPO &amp;&amp; node scripts/ops/a.mjs; node scripts/ops/b.mjs");
  // A Mac job whose plist and script are in seq-bin, read from a made-up one.
  const seqPlist = (command) => `<dict><key>ProgramArguments</key>\n<array><string>/bin/zsh</string><string>-lc</string><string>${command}</string></array></dict>`;
  const seq = (command, files, seqRead = true) => forNew(added({ system: "mac", trigger: { launchd: ["com.seq.A"] } }), migrationSql, readScript, UNCOVERED, onMain,
    { ...macRepo("", {}), seqRead, seqFile: (f) => (f === "launchd/com.seq.A.plist" && command ? seqPlist(command) : files[f] ?? null) });
  const ECHO = 'echo "OWED $n things"\n';
  BROKEN.push(
    ["a seq-bin job whose script says nothing", () => seq("/Users/someone/bin/a.sh", { "a.sh": "# none\n" })],
    ["a seq-bin job that only says it in a comment", () => seq("~/bin/a.sh", { "a.sh": `# ${ECHO}` })],
    ["a seq-bin job that only ever says unknown or 0", () => seq("~/bin/a.sh", { "a.sh": 'echo "OWED unknown things"\necho "OWED 0 things"\n' })],
    ["a seq-bin job whose script is not there", () => seq("~/bin/a.sh", {})],
    ["a seq-bin job with no plist", () => seq(null, { "a.sh": ECHO })],
    ["a seq-bin job whose only bin file is the wrapper", () => seq("~/bin/mac-window run ANY com.seq.A -- node /elsewhere/x.mjs", { "mac-window": ECHO })],
    ["a seq-bin job whose last script says nothing", () => seq("~/bin/a.sh; ~/bin/b.sh", { "a.sh": ECHO, "b.sh": "" })],
    ["a seq-bin wrapper that runs another tool which says it", () => seq("~/bin/a.sh", { "a.sh": 'node "$BIN/b.mjs"\n', "b.mjs": ECHO })],
    ["a seq-bin wrapper that only names its own program in a comment", () => seq("~/bin/a.sh", { "a.sh": '# node "$BIN/a.mjs"\n', "a.mjs": ECHO })],
    ["a seq-bin wrapper whose own program says nothing", () => seq("~/bin/a.sh", { "a.sh": 'node "$BIN/a.mjs"\n', "a.mjs": "" })],
    ["a p-n-p job whose script says nothing", () => without1("pnp-fb-groups", { ...REPO, otherFile: (r, f) => (f.endsWith("run.sh") ? "# none\n" : REPO.otherFile(r, f)) })],
    ["a topbarz job whose plist names another job", () => without1("topbarz-backup-songs", { ...REPO, otherFile: (r, f) => (f.endsWith(".plist") ? "<key>Label</key><string>x</string>" : REPO.otherFile(r, f)) })],
    ["another repo that cannot be read", () => owes(manifest, migrationSql, readScript, UNCOVERED, onMain, { ...REPO, otherUnread: ["p-n-p"] }).filter((p) => p.startsWith("p-n-p could not be read"))],
    ["the marketplace row with no Mac run record", () => named(owes({ ...manifest, rows: manifest.rows.map((r) => (r.id === "pnp-marketplace" ? { ...r, run_record: undefined } : r)) }), "pnp-marketplace")],
    ["a seq-bin that cannot be read", () => owes(manifest, migrationSql, readScript, UNCOVERED, onMain, { ...REPO, seqRead: false }).filter((p) => p.startsWith("seq-bin could not be read"))],
    ["a Mac job whose last script says nothing, though an earlier one does", () => mac(BOTH, { "a.mjs": speaks, "b.mjs": "// none" })],
    ["a Mac job no installer here writes", () => mac(plist("B", "node scripts/ops/a.mjs"), { "a.mjs": speaks })],
    ["a Mac job with a second launchd job that says nothing", () => mac(plist("A", "node scripts/ops/a.mjs") + plist("B", "node scripts/ops/b.mjs"),
      { "a.mjs": speaks, "b.mjs": "// none" }, {}, ["com.seq.A", "com.seq.B"])],
    ["a Worker job whose record call is gone", () => without1("gov-digest", { ...REPO, workerSources: [] })],
    ["a Worker duty whose record call is gone", () => without1("invitations", { ...REPO, workerSources: REPO.workerSources.map((t) => t.replace(/\brecordDutyRun\(/g, "skip(")) })],
    ["a summed run with a part that says nothing", () => without1("properties", REPO, (s) => (s === "property-performance.mjs" ? "// none" : readScript(s)))],
    ["a shell duty whose script stopped saying what it owed", () => without1("site-audit-repair", REPO, (s) => (s === "site-audit-lib.mjs" ? "// none" : readScript(s)))],
    ["a paused job left on the list", () => forNew(shipped(), newSql, prints("// none"), onList("new-job"))],
    ["a resumed job that still shows nothing", () => forNew(duty, newSql, prints("// none"))],
    ["a duty whose only OWED line is a constant 0", () => forNew(duty, newSql, prints('console.log("OWED 0 things");'))],
    ["a duty whose only OWED line is a constant 0 through the helper", () => forNew(duty, newSql, prints('console.log(owedLines(0, "things", "none"));'))],
    ["a duty whose only OWED line says unknown", () => forNew(duty, newSql, prints('console.log("OWED unknown things");'))],
    ["a shell duty whose only OWED line is a constant 0", () => forNew(duty, newSql, prints('echo "OWED 0 things"'))],
    ["a duty that calls the helper from a module that has none", () => forNew(duty, newSql, prints('import { owedLines } from "../../src/shared/boss/alarms/rules.mjs";\n  log(owedLines(due.length, "emails due", "none is due"));'))],
    ["a list of paused jobs only, nothing examined", () => owes({ rows: [{ id: "x", paused: "yes" }] }, migrationSql, readScript, [], { ids: [] })],
    ["a new launchd job with no way to report", () => forNew(added({ trigger: { launchd: ["com.seq.new-job"] } }))],
    ["a new duty that only says what it made", () => forNew(duty, newSql, prints('console.log("OUTPUT 3 things");'))],
    ["a new duty that only mentions OWED in a comment", () => forNew(duty, newSql, prints("// prints OWED one day"))],
    ["a new Worker job whose count is unavailable", () => forNew(counted({ count: "unavailable" }))],
    ["a covered job left on the list", () => owes(manifest, migrationSql, readScript, [...UNCOVERED, manifest.rows.find((r) => ours(r) && !UNCOVERED.includes(r.id)).id])],
    ["a listed job that is gone", () => owes(manifest, migrationSql, readScript, [...UNCOVERED, "no-such-job"])],
    ["a new job slipped onto the list with no reason", () => forNew(bare, migrationSql, readScript, onList("new-job"))],
    ["a new job on the list with a blank reason", () => forNew(bare, migrationSql, readScript, onList({ id: "new-job", why: " " }))],
    ["a new job with a duty put on the list, reason or not", () => forNew(duty, newSql, prints("// none"), onList({ id: "new-job", why: "later" }))],
    ["a main that cannot be read", () => owes(manifest, migrationSql, readScript, UNCOVERED, { unread: "no ref" })],
    ["a job named twice", () => owes(manifest, migrationSql, readScript, onList(UNCOVERED[0]))],
    ["a checkout with no origin/main", () => refusedUnread({ ref: false })],
    ["a list on main that cannot be read", () => refusedUnread({ show: null })],
    ["no job examined", () => owes({ rows: [] }, migrationSql, readScript, [], { ids: [] })],
  );
  const WORKING = [
    ["a seq-bin wrapper whose own program says it", () => seq("~/bin/a.sh", { "a.sh": '(cd x && npm run vault -- node "$BIN/a.mjs"); rc=$?\n', "a.mjs": ECHO })],
    ["a seq-bin job that echoes what it owed", () => seq("/Users/someone/bin/a.sh", { "a.sh": ECHO })],
    ["a seq-bin job under mac-window, with an argument", () => seq("/Users/someone/bin/mac-window run ANY com.seq.A -- /bin/zsh -lc python3 /Users/someone/bin/a report", { a: 'print("OWED 1 reports")\n' })],
    ["a seq-bin job that prints through its own helper", () => seq("node ~/bin/a.mjs --nightly", { "a.mjs": "console.log(`OWED ${n} things`);\n" })],
    ["a Mac job whose last script says what it owed", () => mac(BOTH, { "a.mjs": "// none", "b.mjs": speaks })],
    ["a Mac job run through an npm alias", () => mac(plist("A", "npm run --silent new:run"), { "b.mjs": speaks })],
    ["a Mac job installed as a shell that execs the script beside it", () => mac('install_l_job com.seq.A "c.sh" x', { "b.mjs": speaks },
      { "scripts/ops/c.sh": '#!/bin/bash\nexec node "$(dirname "$0")/b.mjs"\n' })],
    ["a Mac job whose script lives outside scripts/ops", () => mac(plist("A", "node scripts/brains/new.mjs"), {}, { "scripts/brains/new.mjs": speaks })],
    ["a new duty that says what it owed", () => forNew(duty, newSql, prints('console.log(`OWED ${n} things`);'))],
    ["a new duty that counts through the helper", () => forNew(duty, newSql, prints('import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";\n  log(owedLines(due.length, "emails due", "none is due"));'))],
    ["a shell duty that says what it owed", () => forNew(duty, newSql, prints('echo "OWED $N things"'))],
    ["a paused job with no way to report", () => forNew(shipped(), newSql, prints("// none"))],
    ["a new Worker job that is counted", () => forNew(counted({ count: "sites" }))],
    ["a clock job with no duty whose one script prints what it owed", () => slot("node scripts/ops/new-job.mjs")],
    ["a new job in another repo, which cannot report from here", () => forNew(added({ trigger: { repo: "another" } }))],
    ["a job with no duty, named with its reason", () => forNew(bare, migrationSql, readScript, onList({ id: "new-job", why: "a workflow with nothing to count" }))],
    ["two removals merged together", () => owes(without(), migrationSql, readScript, UNCOVERED.filter((e) => !gone.has(idOf(e))))],
    ["the first list, when main has none", () => forNew(bare, migrationSql, readScript, onList("new-job"), readBase(fake({ tree: "" })))],
    ["main's list read with both kinds of entry", () => is(readBase(fake({})), { ids: ["a", "b"] })],
    ["a refresh, which keeps reasons and drops what is covered or gone", () => is(
      refreshedList(manifest, migrationSql, readScript, [...UNCOVERED, "no-such-job"]).map(idOf), UNCOVERED.map(idOf).sort())],
    ["a refresh, which keeps a new entry's reason", () => is(
      refreshedList(added({ trigger: {} }), migrationSql, readScript, onList({ id: "new-job", why: "w" })).filter((e) => idOf(e) === "new-job"), [{ id: "new-job", why: "w" }])],
    ["doing what the refusal says, for a job with no duty", () => {
      const said = forNew(bare)[0]?.match(/\{.*\}/)?.[0];
      return said ? forNew(bare, migrationSql, readScript, onList(JSON.parse(said))) : ["the refusal gives no entry to add"];
    }],
  ];
  const wrong = WORKING.filter(([, f]) => f().length > 0).map(([n]) => n);
  if (wrong.length) { console.error(`NAMED STOP [SELF_TEST_TOO_WIDE] refused: ${wrong.join(", ")}`); process.exit(1); }
  const missed = BROKEN.filter(([, f]) => f().length === 0).map(([n]) => n);
  if (missed.length) { console.error(`NAMED STOP [SELF_TEST_BLIND] not caught: ${missed.join(", ")}`); process.exit(1); }
  console.log(`SELF-TEST OK — ${BROKEN.length} broken shapes caught, ${WORKING.length} working shapes passed`);
}

if (process.argv.includes("--self-test")) selfTest();
else if (process.argv.includes("--refresh-list")) {
  if (!REPO.seqRead) { console.error("NAMED STOP [SEQ_BIN_UNREAD] set SEQ_BIN_DIR to a clone of seq23/seq-bin: without it the list would take back every job that lives there"); process.exit(1); }
  const next = refreshedList(manifest, migrationSql, readScript, UNCOVERED);
  writeFileSync(join(ROOT, LIST), `${JSON.stringify(next, null, 2)}\n`);
  const before = new Set(UNCOVERED.map(idOf));
  const after = new Set(next.map(idOf));
  console.log(`${LIST}: ${after.size} jobs; added ${[...after].filter((id) => !before.has(id)).join(", ") || "none"}; removed ${[...before].filter((id) => !after.has(id)).join(", ") || "none"}`);
} else {
  const problems = check();
  const base = readBase();
  const unproven = coverageProblems(manifest, migrationSql, readScript, UNCOVERED, base);
  for (const p of [...problems, ...unproven]) console.error(`  ${p}`);
  if (problems.length) console.error(`NAMED STOP [OUTPUT_UNDECLARED] ${problems.length} problem(s)`);
  if (unproven.length) console.error(`NAMED STOP [WORK_OWED_MISSING] ${unproven.length} problem(s)`);
  if (problems.length || unproven.length) process.exit(1);
  const n = manifest.rows.filter((r) => r.output?.floor > 0).length;
  console.log(`every job names its output: ${manifest.rows.length} rows (${n} producing, ${manifest.rows.length - n} checks); ${Object.keys(PENDING).length} scripts pending an OUTPUT line; ${manifest.rows.filter((r) => ours(r) && !isPausedRow(r)).length} jobs with code here that are not paused, ${UNCOVERED.length} of them still cannot show the work owed${base.first ? " (the first list: main has none to compare with)" : ""}`);
}
