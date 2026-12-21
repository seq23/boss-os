#!/usr/bin/env node
/**
 * A STANDING DUTY MUST DELIVER SOMEWHERE, AND THE PLACE MUST EXIST.
 *
 * ─── The defect this is the guard for ───────────────────────────────────────
 *
 * `duty_practice_week` declared `delivers: 'practice_week'` in migration 0192. `deliverReport.ts`
 * handled four keys and that was not one of them. No table of that name existed — only a
 * `data_policy` row classifying one. So Imani's duty fired every Sunday at 17:00 Central, cost its
 * ~$0.15 of the owner's Claude Max plan, wrote its `delivers.json`, and the Worker matched the key
 * against four handlers, missed all four, and dropped the payload. Eleven Sundays.
 *
 * NOTHING FAILED. `last_run_at` advanced, the task closed, an approval was raised, the tests passed.
 * That is the defect class this codebase produces most and it has a name: runs but inert.
 *
 * ─── Why the existing validators could not see it ───────────────────────────
 *
 * `validate:reachable` asks whether a TABLE that is read has a writer. `practice_week` had no
 * table at all, so there was nothing for it to ask about. `validate:classification` did catch it —
 * on the orphan policy row — and that validator was not wired into `npm run validate`, so it caught
 * it into a terminal nobody was reading. Two guards and a gap between them.
 *
 * This asks the question neither of them asks: for every duty, is there a path from what it
 * PRODUCES to somewhere a person can read it?
 *
 * ─── The five things it checks, and why each is separate ────────────────────
 *
 * A delivery is a chain, and any one link breaking produces the same silent nothing:
 *
 *   1. Every duty declares how it delivers — a `delivers` key, or a `local_job` script for work an
 *      agent cannot do. A duty declaring neither runs into nothing by construction.
 *   2. Every `delivers` key has a handler in `deliverReport.ts` that guards on it.
 *   3. That handler is actually CALLED from `routes/backends.ts`. A handler nobody invokes is the
 *      same defect one layer down, and this repo has shipped exactly that before.
 *   4. The key names a real table, created by a migration.
 *   5. The handler WRITES to that table. A handler that guards on the key and inserts nowhere is
 *      the shape of a fix that was started and abandoned.
 *
 * And for local jobs — work with an employee's name on it that executes from launchd, because the
 * Claude Code runner strips every credential and cannot read her accounts:
 *
 *   6. The named script exists in `scripts/ops/`.
 *   7. `install-agent-launchd.sh` names it, so it is installed and repairable rather than a file
 *      someone once put in `~/bin`. Two components each keeping their own list with no link is the
 *      named defect this closes.
 *   8. If the duty names a model, the script names the SAME model. A duty row saying Haiku while
 *      the shell script silently runs the default is how one briefing cost $3.88.
 *
 * And for a local job that ALSO declares a `delivers` key — 0204's mailbox sweep, which reads her
 * mail on her Mac and posts code-named findings — the chain runs through a route rather than
 * `deliverReport.ts`, because a local job never produces a `/backends/report` evidence packet:
 *
 *   9. A route writes to the table, a route is registered at the matching path, and a script in
 *      `scripts/ops` actually POSTS to it. That last one is the link that broke for Simone: the KDP
 *      watcher ran correctly for five days and reported into a log file nobody opens.
 *
 * And for an ON-DEMAND LANE — work with no duty row, because it happens only when she sends it
 * (Plan B, 20 Sep 2026: `#danielle <repo> <package>` becomes a `repo_change` task her Mac runs):
 *
 *  10. `src/shared/boss/repoChange/lane.mjs` is the one record of the lane. The shell executor it
 *      names exists, NAMES THE KIND, and is named by the installer; the runner it names exists and
 *      names the kind; the prompt exists with a section per runnable phase; a route file mounts the
 *      route it names; the queue consumer parks the kind instead of sending it to a cloud rung. Any
 *      one of those missing is a task that is opened, queued, and never picked up — the executive
 *      report's original defect, one lane over.
 *
 * And for the floor Kendra judges (8 Nov 2026, alarm output:duty_exec_intel):
 *
 *  11. An AGENT duty (no local job, no Worker reader) with an output floor above 0 declares a
 *      `delivers` key that `DELIVERY_CENSUS` in `src/worker/boss/alarms/kendra.ts` can count. Kendra
 *      scores an agent run by the rows it delivered into that table; a key the census lacks falls
 *      back to `tasks.output`, which the seat path never writes — every delivered report scored 0
 *      and the morning briefing raised a false alarm two days running.
 *
 * And for the acceptance that closes the run (15 Nov 2026, the monthly quality read):
 *
 *  12. An AGENT duty's `delivers` key is in `DELIVERY_KINDS` (`src/worker/boss/backends/needsDecision.ts`).
 *      A key missing there is filed by its handler and then FAILED as "landed nowhere" under
 *      NAMED STOP [DELIVERY_UNHANDLED]: `quality_reads` had a handler and a table and was not listed.
 *
 * RULE 0: examining zero duties is a failure, not a pass. A loop over an empty set is how a
 * validator ends up green for ever while the thing it guards rots.
 *
 *   node scripts/validate/duties-deliver-somewhere.mjs
 *   node scripts/validate/duties-deliver-somewhere.mjs --self-test
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { usesFixedFreeReader } from "../../src/shared/boss/duties/lane.mjs";
import { containerRows } from "../../src/shared/boss/schedule/runner.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

const DELIVER = "src/worker/boss/duties/deliverReport.ts";
/** A handler may live in its own file beside the code only it uses (the weekly briefing, 21 Dec 2026). */
const DELIVER_MORE = ["src/worker/boss/duties/deliverWeekly.ts"];
const CALLER = "src/worker/boss/routes/backends.ts";
const INSTALLER = "scripts/ops/install-agent-launchd.sh";
const READERS = "src/worker/boss/health/readers.ts";
const MATERIALISE = "src/worker/boss/duties/materialise.ts";
/*
 * Jobs whose code says "claude" only as text, never as a call: succession-book.mjs searches HANDOFF for the phrase
 * "run Claude" and files a stop with Open Loops owner "claude"; no model reads the book (19 Nov 2026 ruling).
 */
// where-map.mjs says "claude" only in the ~/.claude/skills path it counts; it reads no model (0411).
// mac-cleanup.mjs says "claude" only as the ~/.claude folder it must never move; it reads no model.
const NO_MODEL_LOCAL_JOBS = new Set(["succession-book.mjs", "where-map.mjs", "mac-cleanup.mjs"]);
const FIXED_FREE_LOCAL_READERS = new Map([
  ["cohesion-check.mjs", /\breadAnyModel\b/], // Zora's duty_cohesion: skills read by the free reader (0410)
  ["open-loops-owners.mjs", /\breadAnyModel\b/], // Zora's duty_open_loops_owners: rows read on the any-model ladder, private rows on private lanes (0411)
  ["interest-extract.mjs", /\b(?:readAnyModel|readWorkerSource)\(/],
  ["interest-grid.mjs", /\bresolveIssuers\(/],
  ["interest-match.mjs", /\bresolveIssuers\(/],
  ["ledger-hunt.mjs", /\bresolveIssuers\(/],
  ["buyer-hunt.mjs", /\bresolveIssuers\(/],
  ["seller-hunt.mjs", /\brunHunt\(/],
  ["filing-hunt.mjs", /\breadDealObject\(/],
]);

// ─── Parsing ──────────────────────────────────────────────────────────────────

/**
 * Every duty an INSERT into `standing_duties` defines, with the text of its own tuple.
 *
 * SPLIT ON THE DUTY ID rather than trying to parse SQL. A duty's tuple always opens `('duty_...'`
 * and every duty in this repo is defined in one statement, so slicing from one id to the next gives
 * each duty its own text — including its `task_input`, which is where `delivers` lives. A real SQL
 * parser would be more correct and would also be a dependency in a file whose whole job is to be
 * obviously right.
 */
export function dutiesIn(sql) {
  const out = [];
  const inserts = [...sql.matchAll(/INSERT\s+(?:OR\s+\w+\s+)?INTO\s+standing_duties\b/gi)];
  for (const ins of inserts) {
    const block = sql.slice(ins.index);
    const ids = [...block.matchAll(/\(\s*'(duty_[a-z0-9_]+)'/gi)];
    for (let i = 0; i < ids.length; i += 1) {
      const from = ids[i].index;
      const to = i + 1 < ids.length ? ids[i + 1].index : block.length;
      out.push({ id: ids[i][1], text: block.slice(from, to) });
    }
  }
  return out;
}

/**
 * Does anything in the migration history name a model for this duty?
 *
 * ─── WHY THIS CANNOT JUST READ THE CREATING INSERT ─────────────────────────
 *
 * The first version of this check did, and it reported five false positives immediately —
 * `duty_exec_intel`, `duty_brokerage_sourcing` and three others were all created BEFORE 0196 and
 * given their models by an UPDATE in it. Their creating statements are silent and their live rows
 * are correct.
 *
 * A FALSE ALARM FROM A VALIDATOR IS WORSE THAN NO VALIDATOR: it sends someone chasing a problem that
 * does not exist and teaches them to ignore the next one, which is the same lesson the launchd
 * installer's verifier learned. So this asks the question the live database would answer — does any
 * statement anywhere both name this duty and set a model — rather than the question that happened to
 * be easy.
 */
let ALL_MIGRATION_STATEMENTS = [];

function namesAModel(dutyId, ownText) {
  /*
   * THREE SHAPES, BECAUSE THIS REPOSITORY WRITES ALL THREE. `json_object('model', '…')` in a
   * creating INSERT, `json_set(…, '$.requested.model', '…')` in a later UPDATE — which is how 0196
   * fixed five duties at once — and the raw JSON form. A pattern that knew only the first reported
   * those five as silent while their live rows were correct.
   */
  const MODEL = /('model'\s*,\s*'[a-z0-9.\-]+'|'\$\.requested\.model'\s*,\s*'[a-z0-9.\-]+'|"model"\s*:\s*"[a-z0-9.\-]+")/i;
  if (MODEL.test(ownText)) return true;
  return ALL_MIGRATION_STATEMENTS.some((st) => st.includes(dutyId) && MODEL.test(st));
}

/** The `delivers` key a duty's text declares, in either shape this repo writes. */
export function deliversKey(text) {
  // json_object('delivers', 'practice_week', …)
  const jsonObject = /'delivers'\s*,\s*'([a-z_][a-z0-9_]*)'/.exec(text);
  if (jsonObject) return jsonObject[1];
  // '{"delivers":"executive_reports"}'
  const raw = /"delivers"\s*:\s*"([a-z_][a-z0-9_]*)"/.exec(text);
  if (raw) return raw[1];
  return null;
}

/**
 * The ops script a locally-executed duty names, if it is one.
 *
 * THE VALUE MUST LOOK LIKE A SCRIPT, and that is not decoration. `executor` is itself the literal
 * `'local_job'`, so a naive match on `'local_job', '...'` reads the NEXT COLUMN — it returned
 * `ops`, the task kind, and the validator then reported that `scripts/ops/ops` did not exist.
 * Requiring a `.sh` or `.mjs` filename distinguishes the json_object key from the column value
 * without the parser having to know the column order.
 */
export function localJobScript(text) {
  const m = /'local_job'\s*,\s*'([A-Za-z0-9_.-]+\.(?:sh|mjs))'/.exec(text)
    ?? /"local_job"\s*:\s*"([A-Za-z0-9_.-]+\.(?:sh|mjs))"/.exec(text);
  return m ? m[1] : null;
}

/**
 * The Worker-side reader a `worker` duty names, if it is one (0263).
 *
 * A third executor beside `agent` and `local_job`: the duty runs INSIDE `materialiseDueDuties` on
 * the tick it comes due, and its chain is reader module → invoked by materialise → writes INTO
 * the delivered table → a route reads it. Same shape rule as `localJobScript`: the value must look
 * like a reader name, so the json_object key cannot be confused with a column.
 */
/** The Worker job a `worker` duty names (`worker_job`, 0359), if it is one. */
export function workerJob(text) {
  const m = /'worker_job'\s*,\s*'([a-z][a-z0-9_]*)'/.exec(text) ?? /"worker_job"\s*:\s*"([a-z][a-z0-9_]*)"/.exec(text);
  return m ? m[1] : null;
}
/** A worker job's code, comments dropped: every .ts file in src/worker/boss/<job>/. Null when none. */
function workerJobCode(job) {
  const dir = join(ROOT, "src/worker/boss", job);
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  if (!files.length) return null;
  return files.map((f) => read(`src/worker/boss/${job}/${f}`)).join("\n").split("\n").filter((line) => !/^\s*(#|\/\/|\*|\/\*)/.test(line)).join("\n");
}

/*
 * A table with ONE writer (22 Nov 2026): Simone's morning sections are written only by
 * `putMorningSection` (src/worker/boss/mail/morningSection.ts), so a job that calls it writes that
 * table. The writer's own file must still hold the INSERT, so a writer that stops writing is caught.
 */
const SHARED_WRITERS = [{ fn: "putMorningSection", file: "src/worker/boss/mail/morningSection.ts" }];
export function writesInto(code, key, readFile = (f) => (existsSync(join(ROOT, f)) ? read(f) : "")) {
  const into = new RegExp(`INTO\\s+${key}\\b`, "i");
  if (into.test(code)) return true;
  return SHARED_WRITERS.some((w) => new RegExp(`\\b${w.fn}\\(`).test(code) && into.test(readFile(w.file)));
}

export function workerReader(text) {
  const m = /'worker_reader'\s*,\s*'([a-z][a-z0-9_]*)'/.exec(text)
    ?? /"worker_reader"\s*:\s*"([a-z][a-z0-9_]*)"/.exec(text);
  return m ? m[1] : null;
}

/**
 * The model a duty asks for after EVERY migration: the last statement that names both this duty and
 * a model wins (`json_set(task_input, '$.model', …)` in a later UPDATE included), else its own text.
 */
export function effectiveModel(dutyId, ownText, statements = ALL_MIGRATION_STATEMENTS) {
  let model = requestedModel(ownText);
  for (const st of statements) {
    if (!st.includes(`'${dutyId}'`)) continue;
    // A later migration can also take the model AWAY (0289: the archive audit stopped calling one).
    if (/json_remove\([^;]*'\$\.requested(?:\.model)?'/.test(st)) model = null;
    const m = /'\$\.(?:requested\.)?model'\s*,\s*'([A-Za-z0-9._-]+)'/.exec(st);
    if (m) model = m[1];
  }
  return model;
}

/** The model a duty asks for, if it names one. */
export function requestedModel(text) {
  const m = /'\$\.requested\.model'\s*,\s*'([A-Za-z0-9._-]+)'/.exec(text)
    ?? /'model'\s*,\s*'([A-Za-z0-9._-]+)'/.exec(text);
  return m ? m[1] : null;
}

/**
 * Each exported handler in `deliverReport.ts`, with its body.
 *
 * The body is what carries both the guard (`input.delivers !== "key"`) and the writer
 * (`INTO key`), and keeping them together is the point: a handler that guards on a key and writes
 * to a different table would otherwise pass two checks that were really one.
 */
export function handlersIn(source) {
  const out = [];
  const marks = [...source.matchAll(/export\s+async\s+function\s+([A-Za-z0-9_]+)/g)];
  for (let i = 0; i < marks.length; i += 1) {
    const from = marks[i].index;
    const to = i + 1 < marks.length ? marks[i + 1].index : source.length;
    out.push({ name: marks[i][1], body: source.slice(from, to) });
  }
  return out;
}

/** Tables any migration creates. Drops are not tracked here; `validate:classification` owns that. */
function createdTables(allSql) {
  return new Set(
    [...allSql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][A-Za-z0-9_]*)/gi)]
      .map((m) => m[1]),
  );
}

// ─── The scan ─────────────────────────────────────────────────────────────────

function scan() {
  const files = readdirSync(join(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  const allSql = files.map((f) => read(`migrations/${f}`)).join("\n");
  // Statement-by-statement, so "this duty" and "a model" have to appear in the SAME statement — a
  // whole-file search would let an unrelated UPDATE three hundred lines away vouch for a silent row.
  ALL_MIGRATION_STATEMENTS = allSql.split(";");

  /*
   * A DUTY A LATER MIGRATION RETIRES IS NOT EXAMINED. Its script may stay in the repo as history
   * and its installer block may go; demanding a delivery path for work that has ended is how a
   * finished job keeps its schedule. Same parser as `a-launchd-run-reaches-its-duty.mjs`.
   */
  const retired = new Set();
  for (const m of allSql.matchAll(/DELETE\s+FROM\s+standing_duties\s+WHERE\s+id\s*(?:=\s*'(duty_[a-z0-9_]+)'|IN\s*\(([^)]*)\))/gi)) {
    if (m[1]) retired.add(m[1]);
    if (m[2]) for (const id of m[2].matchAll(/'(duty_[a-z0-9_]+)'/g)) retired.add(id[1]);
  }
  const duties = [];
  for (const f of files) {
    for (const d of dutiesIn(read(`migrations/${f}`))) {
      if (retired.has(d.id)) continue;
      duties.push({ ...d, file: f });
    }
  }

  const tables = createdTables(allSql);
  const deliverSrc = [DELIVER, ...DELIVER_MORE].map((f) => read(f)).join("\n");
  const callerSrc = read(CALLER);
  // A local job is installed on her Mac (the installer), runs on GitHub Actions (a job-*.yml, 1 Nov 2026),
  // or runs in the private container runner (manifest.json container-* rows).
  const wfDir = join(ROOT, ".github", "workflows");
  const cloudJobs = existsSync(wfDir) ? readdirSync(wfDir).filter((f) => /^job-.+\.ya?ml$/.test(f)).map((f) => read(`.github/workflows/${f}`)).join("\n") : "";
  const schedulePath = join(ROOT, "src/shared/boss/schedule/manifest.json");
  const containerJobs = existsSync(schedulePath)
    ? containerRows(JSON.parse(readFileSync(schedulePath, "utf8"))).map((r) => String(r?.trigger?.command ?? "")).join("\n")
    : "";
  const installerSrc = (existsSync(join(ROOT, INSTALLER)) ? read(INSTALLER) : "") + "\n" + cloudJobs + "\n" + containerJobs;
  const handlers = handlersIn(deliverSrc);

  const problems = [];

  for (const duty of duties) {
    /*
     * ── EVERY DUTY NAMES ITS MODEL ────────────────────────────────────────
     *
     * `claude -p` and the agent envelope both fall back to the DEFAULT model when none is named, and
     * the default is the most expensive one available. That is what made a single executive briefing
     * cost $3.88; 0196 fixed every duty that existed at the time and `duty_mailbox_sweep` was
     * written afterwards, in 0204, without one — a fixed defect coming back through a new row.
     *
     * IT WAS FOUND BY A SCREEN, NOT BY THIS SCAN, which is the argument for adding it here: the
     * roster rendered "NO MODEL NAMED" the first time anyone looked at all nine duties together, and
     * until that screen existed nothing in the system would ever have said so.
     */
    /*
     * ── AND A DUTY WITH NO MODEL IN IT MUST NOT NAME ONE ──────────────────
     *
     * The rule above assumed every duty reaches a model, which was true of all nine when it was
     * written. `duty_people_worth_a_call` (0223) does not: it runs `people-worth-a-call.mjs`, plain
     * node, arithmetic over her own mailbox — who wrote last, how often two people exchange mail,
     * how long it has been. There is no `claude` in it and no provider call anywhere.
     *
     * NAMING A MODEL FOR SUCH A DUTY WOULD BE A LIE ON THE ROW, and a lie the roster screen would
     * repeat: it would read "Haiku" beside a job that never spends a token, which is the same class
     * of defect as a meter that cannot move. So the test is not "does it name a model" but "does the
     * row agree with the script" — and it is checked in BOTH directions, which is strictly more than
     * the original asked.
     */
    const jobScript = localJobScript(duty.text);
    const jobSrc = jobScript ? read(`scripts/ops/${jobScript}`) : null;
    /*
     * ── THE QUESTION IS WHAT THE SCRIPT RUNS, NOT WHAT IT TALKS ABOUT ────────
     *
     * This used to test the whole file, comments included, and `kdp-publish.sh` broke it: that job
     * runs no model at all — it reads her recorded verdict, fetches approved bytes and drives a
     * browser — and its header explains WHY, in a sentence containing the words "claude -p". So a
     * comment saying "this deliberately uses no model" was read as evidence that it used one, and
     * the validator demanded a model be named for a job that has nothing to spend.
     *
     * A validator that is confused by an explanation of itself teaches people to delete the
     * explanation. So comment lines are stripped and the test runs against code.
     */
    const jobCode = (jobSrc ?? "")
      .split("\n")
      .filter((line) => !/^\s*(#|\/\/|\*|\/\*)/.test(line))
      .join("\n");
    /*
     * A WORKER READER REACHES NO MODEL BY CONSTRUCTION: it is a GET to a domain or a Search Console
     * query, and `health/readers.ts` holds no router call. Its code is checked the same way a local
     * job's is, rather than assumed, so a reader that grows a `run_ai` call would be asked to name
     * its model like everyone else.
     */
    const readerName = workerReader(duty.text);
    const jobName = workerJob(duty.text);
    const readerCode = readerName && existsSync(join(ROOT, READERS))
      ? read(READERS).split("\n").filter((line) => !/^\s*(#|\/\/|\*|\/\*)/.test(line)).join("\n")
      : jobName ? workerJobCode(jobName) : null;
    const fixedFreeReader = FIXED_FREE_LOCAL_READERS.get(jobScript)
      ?? (usesFixedFreeReader(duty.id) ? /\b(?:readAnyModel|readWorkerSource|readToniMail)\(/ : null);
    if (fixedFreeReader && !fixedFreeReader.test(jobCode)) {
      problems.push(`${duty.id}: ${jobScript} lost its required call into the fixed free reading route.`);
    }
    const reachesAModel = readerCode !== null
      ? /\bclaude\b|run_ai|routeCompletion|readLadder|api\.anthropic|CLAUDE_/.test(readerCode)
      : jobScript === null || (!NO_MODEL_LOCAL_JOBS.has(jobScript) && /\bclaude\b|run_ai|api\.anthropic|CLAUDE_/.test(jobCode));

    if (!fixedFreeReader && reachesAModel && !namesAModel(duty.id, duty.text)) {
      problems.push(
        `${duty.id} (${duty.file}): names no model in $.requested.model, so it inherits the default —\n` +
        `      which is the most expensive one available. That is the $3.88 briefing, and it is\n` +
        `      invisible until a bill or a screen says so.`,
      );
    }
    if (!fixedFreeReader && !reachesAModel && namesAModel(duty.id, duty.text)) {
      problems.push(
        `${duty.id} (${duty.file}): names a model, but scripts/ops/${jobScript} never reaches one.\n` +
        `      The roster would print a model beside a job that cannot spend a token — a number\n` +
        `      nobody computed, shown as though measured.`,
      );
    }

    const key = deliversKey(duty.text);
    const job = localJobScript(duty.text);
    const reader = workerReader(duty.text);

    /*
     * A WORKER DUTY'S CHAIN (0263): the reader is registered in `health/readers.ts`
     * (`WORKER_READERS`), materialise actually invokes `runWorkerReader`, the module writes INTO
     * the delivered table, and a route reads that table. Each link is its own named failure — a
     * duty naming a reader that the registry lacks would "run", record ok, and write nothing.
     */
    /*
     * A WORKER JOB (0359, Simone's invitations): the duty runs `worker_job` inside materialise, from the
     * module directory `src/worker/boss/<job>/`. Same chain as a reader: materialise dispatches it by
     * name, the module writes INTO the delivered table, a migration creates that table, a route reads it.
     */
    if (jobName) {
      const materialiseSrc = read(MATERIALISE);
      const code = workerJobCode(jobName);
      if (!new RegExp(`job === "${jobName}"`).test(materialiseSrc)) problems.push(`${duty.id} (${duty.file}): names worker job '${jobName}' and ${MATERIALISE} never dispatches it.`);
      if (!code) { problems.push(`${duty.id} (${duty.file}): names worker job '${jobName}' and src/worker/boss/${jobName}/ holds no module.`); continue; }
      if (!key) { problems.push(`${duty.id} (${duty.file}): is a worker job and declares no \`delivers\` table.`); continue; }
      if (!writesInto(code, key)) problems.push(`${duty.id} (${duty.file}): delivers '${key}' and src/worker/boss/${jobName}/ writes to no table of that name.`);
      if (!tables.has(key)) problems.push(`${duty.id} (${duty.file}): delivers '${key}' and no migration creates a table called '${key}'.`);
      const routeFiles = readdirSync(join(ROOT, "src/worker/boss/routes")).filter((f) => f.endsWith(".ts"));
      const routeSrc = routeFiles.map((f) => read(`src/worker/boss/routes/${f}`)).join("\n");
      if (!new RegExp(`FROM\\s+${key}\\b`, "i").test(routeSrc)) problems.push(`${duty.id} (${duty.file}): delivers '${key}' and no route reads it, so the reading lands where no screen can see it.`);
      continue;
    }

    if (reader) {
      const readersSrc = existsSync(join(ROOT, READERS)) ? read(READERS) : "";
      const materialiseSrc = read(MATERIALISE);
      if (!readersSrc) {
        problems.push(`${duty.id} (${duty.file}): names worker reader '${reader}' and ${READERS} does not exist.`);
        continue;
      }
      if (!new RegExp(`^\\s*${reader}\\s*:`, "m").test(readersSrc)) {
        problems.push(
          `${duty.id} (${duty.file}): names worker reader '${reader}' and WORKER_READERS in ${READERS} does not register it.\n` +
          `      materialise would call runWorkerReader("${reader}"), which throws by name — a duty that fails every morning.`,
        );
      }
      if (!/runWorkerReader\s*\(/.test(materialiseSrc) || !/executor === "worker"/.test(materialiseSrc)) {
        problems.push(`${duty.id} (${duty.file}): is a worker duty and ${MATERIALISE} never runs a worker reader. It would be admitted as a task nobody can claim.`);
      }
      if (!key) {
        problems.push(`${duty.id} (${duty.file}): is a worker duty and declares no \`delivers\` table.`);
        continue;
      }
      if (!new RegExp(`INTO\\s+${key}\\b`, "i").test(readersSrc)) {
        problems.push(`${duty.id} (${duty.file}): delivers '${key}' and ${READERS} writes to no table of that name.`);
      }
      if (!tables.has(key)) {
        problems.push(`${duty.id} (${duty.file}): delivers '${key}' and no migration creates a table called '${key}'.`);
      }
      const routeFiles = readdirSync(join(ROOT, "src/worker/boss/routes")).filter((f) => f.endsWith(".ts"));
      const routeSrc = routeFiles.map((f) => read(`src/worker/boss/routes/${f}`)).join("\n");
      if (!new RegExp(`FROM\\s+${key}\\b`, "i").test(routeSrc)) {
        problems.push(`${duty.id} (${duty.file}): delivers '${key}' and no route reads it, so the reading lands where no screen can see it.`);
      }
      continue;
    }

    if (!key && !job) {
      problems.push(
        `${duty.id} (${duty.file}): declares neither a \`delivers\` key nor a \`local_job\` script.\n` +
        `      It will fire on its cadence, spend its budget, and its output will land nowhere.`,
      );
      continue;
    }

    /*
     * A LOCAL JOB'S DELIVERY IS AN ENDPOINT, NOT A `deliverReport.ts` HANDLER — and until 0204 this
     * validator could not express that, so it demanded the wrong link in the chain.
     *
     * `deliverReport.ts` handles the payload of a `/backends/report` evidence packet. A `local_job`
     * duty never produces one: it runs from launchd on her Mac and posts its own findings to its own
     * route, because the thing it read (her mail) may not cross the machine boundary at all. So for
     * these the chain is: the reporter posts → the route writes → the table exists → a screen reads.
     *
     * THE CHECK IS NOT WEAKENED, IT IS REDIRECTED. Every link is still required, and one more is
     * added that the agent path does not have: the local reporter must actually name the endpoint.
     * A job whose reporter posts nowhere is the same silence as a handler nobody calls, and this
     * repository has shipped that shape twice.
     */
    if (key && job) {
      const routeFiles = readdirSync(join(ROOT, "src/worker/boss/routes")).filter((f) => f.endsWith(".ts"));
      const routeSrc = routeFiles.map((f) => read(`src/worker/boss/routes/${f}`)).join("\n");
      const reporters = readdirSync(join(ROOT, "scripts/ops")).filter((f) => /\.(mjs|sh)$/.test(f));
      const reporterSrc = reporters.map((f) => read(`scripts/ops/${f}`)).join("\n");

      if (!new RegExp(`INSERT INTO\\s+${key}\\b`, "i").test(routeSrc)) {
        problems.push(
          `${duty.id} (${duty.file}): is a local job delivering '${key}' and no route in src/worker/boss/routes writes to that table.\n` +
          `      The job runs on her Mac, posts its result, and the result lands nowhere.`,
        );
      }
      // The endpoint's path, as the route file spells it. `mailbox_findings` → `mailbox-findings`.
      const path = key.replace(/_/g, "-");
      if (!new RegExp(`["'\`]/${path}["'\`]|/${path}\\b`).test(routeSrc)) {
        problems.push(
          `${duty.id} (${duty.file}): no route is registered at a path matching '${path}', so nothing can receive this job's output.`,
        );
      }
      if (!new RegExp(`/${path}\\b`).test(reporterSrc)) {
        problems.push(
          `${duty.id} (${duty.file}): no script in scripts/ops posts to /${path}.\n` +
          `      The job would read, decide, write a file, and tell Boss OS nothing — which is where\n` +
          `      Simone's KDP determinations sat for five days.`,
        );
      }
      if (!tables.has(key)) {
        problems.push(
          `${duty.id} (${duty.file}): delivers '${key}' and no migration creates a table called '${key}'.\n` +
          `      Create it, and classify it — an unclassified table is refused at runtime.`,
        );
      }
    } else if (key) {
      const handler = handlers.find((h) => h.body.includes(`input.delivers !== "${key}"`));
      if (!handler) {
        problems.push(
          `${duty.id} (${duty.file}): delivers '${key}', and no handler in ${DELIVER} guards on it.\n` +
          `      The payload arrives, matches no handler, and is dropped with no error anywhere.`,
        );
      } else {
        if (!new RegExp(`\\b${handler.name}\\s*\\(`).test(callerSrc)) {
          problems.push(
            `${duty.id} (${duty.file}): '${key}' has handler ${handler.name}() and ${CALLER} never calls it.\n` +
            `      A handler nobody invokes is the same silence one layer down.`,
          );
        }
        if (!new RegExp(`INTO\\s+${key}\\b`, "i").test(handler.body)) {
          problems.push(
            `${duty.id} (${duty.file}): ${handler.name}() guards on '${key}' and writes to no table of that name.\n` +
            `      A handler that receives a payload and stores nothing is a fix that was started and left.`,
          );
        }
      }
      if (!tables.has(key)) {
        problems.push(
          `${duty.id} (${duty.file}): delivers '${key}' and no migration creates a table called '${key}'.\n` +
          `      Create it, and classify it — an unclassified table is refused at runtime.`,
        );
      }
    }

    if (job) {
      if (!existsSync(join(ROOT, "scripts/ops", job))) {
        problems.push(
          `${duty.id} (${duty.file}): names local job scripts/ops/${job}, which does not exist.`,
        );
      } else if (!installerSrc.includes(job)) {
        problems.push(
          `${duty.id} (${duty.file}): local job ${job} is not named by ${INSTALLER} or a .github/workflows/job-*.yml.\n` +
          `      Nothing installs or repairs it, so the duty has an owner and no executor.`,
        );
      } else {
        /*
         * THE MODEL THE DUTY ENDS UP WITH, NOT THE ONE IT WAS BORN WITH. A later migration can move a
         * duty's model (0287 moved duty_site_audit_repair from Sonnet to Opus, her rule since 6 Oct);
         * reading only the creating INSERT would pin the script to a model the row no longer asks for.
         */
        const model = effectiveModel(duty.id, duty.text);
        if (!fixedFreeReader && model && !read(`scripts/ops/${job}`).includes(model)) {
          problems.push(
            `${duty.id} (${duty.file}): asks for model '${model}' and scripts/ops/${job} does not name it.\n` +
            `      A duty row that says Haiku while the script runs the default is how one run cost $3.88.`,
          );
        }
      }
    }
  }

  // ── 11. Every floored agent duty's delivery is one Kendra can count ───────────────────────
  const censusKeys = censusKeysIn(read(KENDRA));
  if (!censusKeys || censusKeys.size === 0) {
    problems.push(`${KENDRA}: DELIVERY_CENSUS was not found or holds no key, so no agent duty's floor can be judged.`);
  } else {
    problems.push(...censusProblems(duties.map((d) => ({ ...d, floor: effectiveFloor(d.id, ALL_MIGRATION_STATEMENTS) })), censusKeys));
  }

  // ── 12. Every agent duty's delivery is one the run's acceptance knows ─────────────────────
  const kinds = deliveryKindsIn(read(NEEDS_DECISION));
  if (!kinds || kinds.size === 0) {
    problems.push(`${NEEDS_DECISION}: DELIVERY_KINDS was not found or holds no key, so no agent duty's delivery can be accepted.`);
  } else {
    problems.push(...deliveryKindProblems(duties, kinds));
  }

  return { duties, problems };
}

// ─── The run's acceptance (check 12) ─────────────────────────────────────────

const NEEDS_DECISION = "src/worker/boss/backends/needsDecision.ts";

/** The keys DELIVERY_KINDS holds, read from needsDecision.ts's source (comments skipped). */
export function deliveryKindsIn(source) {
  const m = /export const DELIVERY_KINDS\s*=\s*\[([\s\S]*?)\]\s*as const/.exec(source);
  if (!m) return null;
  const body = m[1].split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
  return new Set([...body.matchAll(/"([a-z_][a-z0-9_]*)"/g)].map((x) => x[1]));
}

/** Check 12. `duties` carry { id, file, text }. Pure. */
export function deliveryKindProblems(duties, kinds) {
  const problems = [];
  for (const d of duties) {
    // A local job, a Worker reader and a Worker job deliver without a seat's run: no acceptance reads them.
    if (localJobScript(d.text) || workerReader(d.text) || workerJob(d.text)) continue;
    const key = deliversKey(d.text);
    if (key && !kinds.has(key)) {
      problems.push(
        `${d.id} (${d.file}): an agent duty delivers '${key}', which DELIVERY_KINDS in ${NEEDS_DECISION} does not hold.\n` +
        `      The run is filed and then failed as "landed nowhere" (NAMED STOP [DELIVERY_UNHANDLED]). Add the key.`,
      );
    }
  }
  return problems;
}

// ─── Kendra's census (check 11) ──────────────────────────────────────────────

const KENDRA = "src/worker/boss/alarms/kendra.ts";

/** The keys DELIVERY_CENSUS holds, read from kendra.ts's source. */
export function censusKeysIn(source) {
  const m = /export const DELIVERY_CENSUS\s*=\s*\{([\s\S]*?)\}\s*as const/.exec(source);
  if (!m) return null;
  return new Set([...m[1].matchAll(/^\s*([a-z_][a-z0-9_]*)\s*:/gm)].map((x) => x[1]));
}

/** The output floor the migration history leaves on a duty: the last statement naming both. */
export function effectiveFloor(dutyId, statements) {
  let floor = null;
  for (const st of statements) {
    if (!st.includes(`'${dutyId}'`)) continue;
    const f = /output_floor\s*=\s*(\d+)/i.exec(st);
    if (f) floor = Number(f[1]);
  }
  return floor;
}

/** Check 11. `duties` carry { id, file, text, floor }. Pure. */
export function censusProblems(duties, censusKeys) {
  const problems = [];
  for (const d of duties) {
    // A Worker job is scored like a Worker reader: Kendra reads its `ran_in_worker` audit row's
    // `written` (alarms/kendra.ts), never tasks.output, so the census is not its business.
    if (localJobScript(d.text) || workerReader(d.text) || workerJob(d.text)) continue;
    if (!(Number(d.floor) > 0)) continue;
    const key = deliversKey(d.text);
    if (!key || !censusKeys.has(key)) {
      problems.push(
        `${d.id} (${d.file}): an agent duty with output floor ${d.floor} delivers ${key ? `'${key}'` : "nothing declared"}, ` +
        `which DELIVERY_CENSUS in ${KENDRA} cannot count.\n` +
        `      Kendra would score every delivered run 0 from tasks.output and raise a false alarm. Add a static census statement.`,
      );
    }
  }
  return problems;
}

// ─── The on-demand lane (check 10) ────────────────────────────────────────────

const LANE_MODULE = "src/shared/boss/repoChange/lane.mjs";
const CONSUMER = "src/worker/boss/queue/consumer.ts";

/**
 * The lane's chain, link by link. Reads the shared record rather than a copy of it, so the
 * validator asks about the lane the code actually runs.
 */
export function laneProblems(lane, files) {
  const problems = [];
  const code = (src) => src.split("\n").filter((line) => !/^\s*(#|\/\/|\*|\/\*)/.test(line)).join("\n");
  if (!lane?.kind || !lane?.executor || !lane?.runner || !lane?.route) {
    problems.push(`${LANE_MODULE}: MAC_LANE must name kind, executor, runner and route.`);
    return problems;
  }
  const exec = files[`scripts/ops/${lane.executor}`];
  if (exec === undefined) problems.push(`${lane.kind}: executor scripts/ops/${lane.executor} does not exist.`);
  else {
    if (!code(exec).includes(lane.kind)) problems.push(`${lane.kind}: scripts/ops/${lane.executor} never names the task kind '${lane.kind}' in code — the script and the kind must name each other.`);
    if (!code(exec).includes(lane.runner)) problems.push(`${lane.kind}: scripts/ops/${lane.executor} never runs ${lane.runner}.`);
  }
  const runner = files[`scripts/ops/${lane.runner}`];
  if (runner === undefined) problems.push(`${lane.kind}: runner scripts/ops/${lane.runner} does not exist.`);
  else {
    if (!code(runner).includes(`TASK_KIND`) && !code(runner).includes(lane.kind)) problems.push(`${lane.kind}: scripts/ops/${lane.runner} never names the task kind.`);
    if (!code(runner).includes(lane.route.replace(/^\/api/, "/api/boss"))) problems.push(`${lane.kind}: scripts/ops/${lane.runner} never posts to ${lane.route} — the run would report to nobody.`);
  }
  const installer = files[INSTALLER] ?? "";
  if (!installer.includes(lane.executor)) problems.push(`${lane.kind}: ${INSTALLER} does not name ${lane.executor}; nothing installs the lane.`);
  const prompt = files[`scripts/ops/${lane.prompt}`];
  if (prompt === undefined) problems.push(`${lane.kind}: prompt scripts/ops/${lane.prompt} does not exist.`);
  else for (const phase of ["PLAN", "BUILD", "LAND"]) {
    if (!prompt.includes(`## PHASE: ${phase}`)) problems.push(`${lane.kind}: ${lane.prompt} has no "## PHASE: ${phase}" section.`);
  }
  const routes = files.__routes ?? "";
  const mountPath = lane.route;
  if (!routes.includes(`app.route("${mountPath}"`)) problems.push(`${lane.kind}: no route is mounted at ${mountPath} in src/worker/boss/index.ts.`);
  const consumer = files[CONSUMER] ?? "";
  if (!/parked_for_mac/.test(consumer) || !/input\.repo_change/.test(consumer)) problems.push(`${lane.kind}: ${CONSUMER} does not park '${lane.kind}' tasks; the queue would hand them to a cloud rung.`);
  return problems;
}

async function laneScan() {
  const lane = (await import(join(ROOT, LANE_MODULE))).MAC_LANE;
  const files = {};
  for (const f of [`scripts/ops/${lane.executor}`, `scripts/ops/${lane.runner}`, `scripts/ops/${lane.prompt}`, INSTALLER, CONSUMER]) {
    if (existsSync(join(ROOT, f))) files[f] = read(f);
  }
  files.__routes = read("src/worker/boss/index.ts");
  return { lane, problems: laneProblems(lane, files) };
}

// ─── Self-test ────────────────────────────────────────────────────────────────

const FIXTURES = [
  {
    name: "a json_object duty's delivers key is found",
    sql: `INSERT OR IGNORE INTO standing_duties (id, name) VALUES\n  ('duty_x', json_object('delivers', 'widgets'));`,
    ids: ["duty_x"], key: "widgets",
  },
  {
    name: "a raw-JSON duty's delivers key is found",
    sql: `INSERT INTO standing_duties (id, input) VALUES ('duty_y', '{"spec":"a.md","delivers":"reports"}');`,
    ids: ["duty_y"], key: "reports",
  },
  {
    name: "two duties in one statement do not share a tuple",
    sql: `INSERT INTO standing_duties (id, input) VALUES\n ('duty_a', json_object('delivers','one')),\n ('duty_b', json_object('delivers','two'));`,
    ids: ["duty_a", "duty_b"], key: "one",
  },
  {
    name: "a duty declaring nothing yields no key",
    sql: `INSERT INTO standing_duties (id, input) VALUES ('duty_z', '{}');`,
    ids: ["duty_z"], key: null,
  },
];

function selfTest() {
  // A job that writes through the one morning-section writer delivers that table; a job that only
  // mentions it, or a writer whose file lost its INSERT, does not.
  const writerFile = () => "INSERT INTO morning_sections (section, day) VALUES (?, ?)";
  if (!writesInto("await putMorningSection(db, { section: 'x' })", "morning_sections", writerFile)) { console.error("self-test: a call to the one writer was not counted"); process.exit(1); }
  if (writesInto("// putMorningSection is elsewhere", "morning_sections", writerFile)) { console.error("self-test: a mention without a call was counted"); process.exit(1); }
  if (writesInto("await putMorningSection(db, {})", "morning_sections", () => "SELECT 1")) { console.error("self-test: a writer with no INSERT vouched"); process.exit(1); }
  if (writesInto("await putMorningSection(db, {})", "open_loops", writerFile)) { console.error("self-test: the writer vouched for a table it does not write"); process.exit(1); }
  let failed = 0;
  for (const f of FIXTURES) {
    const got = dutiesIn(f.sql);
    const ids = got.map((d) => d.id);
    if (JSON.stringify(ids) !== JSON.stringify(f.ids)) {
      console.error(`  ✗ ${f.name}: expected ids ${JSON.stringify(f.ids)}, got ${JSON.stringify(ids)}`);
      failed += 1;
      continue;
    }
    const key = deliversKey(got[0].text);
    if (key !== f.key) {
      console.error(`  ✗ ${f.name}: expected key ${JSON.stringify(f.key)}, got ${JSON.stringify(key)}`);
      failed += 1;
    }
  }

  // A later UPDATE moving a duty's model wins over the creating INSERT; an unrelated duty's does not.
  const born = `json_object('model', 'claude-sonnet-4-5-20250929')`;
  const moved = effectiveModel("duty_x", born, [
    `INSERT ... 'duty_x' ... ${born}`,
    `UPDATE standing_duties SET task_input = json_set(task_input, '$.model', 'claude-opus-5') WHERE id = 'duty_y'`,
    `UPDATE standing_duties SET task_input = json_set(task_input, '$.model', 'claude-opus-5') WHERE id = 'duty_x'`,
  ]);
  const unmoved = effectiveModel("duty_x", born, [
    `UPDATE standing_duties SET task_input = json_set(task_input, '$.model', 'claude-opus-5') WHERE id = 'duty_y'`,
  ]);
  if (moved !== "claude-opus-5" || unmoved !== "claude-sonnet-4-5-20250929") {
    console.error(`  ✗ effectiveModel: expected opus after the move and sonnet without it, got ${moved} / ${unmoved}`);
    failed += 1;
  }

  // A later UPDATE that removes the model leaves the duty with none; another duty's removal does not.
  const removed = effectiveModel("duty_x", born, [`UPDATE standing_duties SET task_input = json_set(json_remove(task_input, '$.requested'), '$.why_no_model', 'x') WHERE id = 'duty_x'`]);
  const notRemoved = effectiveModel("duty_x", born, [`UPDATE standing_duties SET task_input = json_remove(task_input, '$.requested') WHERE id = 'duty_y'`]);
  if (removed !== null || notRemoved !== "claude-sonnet-4-5-20250929") {
    console.error(`  ✗ effectiveModel: expected no model after json_remove and sonnet for another duty's, got ${removed} / ${notRemoved}`);
    failed += 1;
  }

  // The handler splitter must not let one function's guard vouch for its neighbour's writer.
  const handlers = handlersIn(
    `export async function a(){ if (input.delivers !== "one") return null; await q("INSERT INTO one"); }\n` +
    `export async function b(){ if (input.delivers !== "two") return null; }`,
  );
  if (handlers.length !== 2 || handlers[1].body.includes("INTO one")) {
    console.error("  ✗ handler bodies bleed into each other");
    failed += 1;
  }

  // A local job's script name is read in both shapes.
  if (localJobScript(`json_object('local_job', 'kdp-watch.sh')`) !== "kdp-watch.sh") {
    console.error("  ✗ local_job script not parsed");
    failed += 1;
  }

  // A worker duty's reader is read in both shapes, and the executor literal is never mistaken for it.
  if (workerReader(`'worker', 'ops', json_object('worker_reader', 'uptime', 'delivers', 'x')`) !== "uptime"
    || workerReader(`'{"worker_reader":"gsc"}'`) !== "gsc"
    || workerReader(`'worker', 'ops', json_object('delivers', 'x')`) !== null) {
    console.error("  ✗ worker_reader not parsed");
    failed += 1;
  }
  // And a reader the registry lacks is a named failure, not a pass: the shape check the scan uses.
  const registry = read(READERS);
  if (!/^\s*uptime\s*:/m.test(registry) || /^\s*moon_phase\s*:/m.test(registry)) {
    console.error("  ✗ WORKER_READERS shape check would not distinguish a registered reader from an unregistered one");
    failed += 1;
  }

  // The on-demand lane: a whole chain passes; a script that forgets the kind fails; a missing
  // installer line fails; a consumer that stopped parking fails.
  const good = {
    "scripts/ops/x.sh": "node x.mjs # repo_change\nKIND=repo_change\nnode scripts/ops/x.mjs",
    "scripts/ops/x.mjs": "import { TASK_KIND } from '../../src/shared/boss/repoChange/lane.mjs';\nfetch('/api/boss/repo-changes/claimable')",
    "scripts/ops/x.md": "## PHASE: PLAN\n## PHASE: BUILD\n## PHASE: LAND",
    [INSTALLER]: "bash $REPO/scripts/ops/x.sh",
    [CONSUMER]: "if (input.repo_change) { 'parked_for_mac' }",
    __routes: 'app.route("/api/repo-changes", repoChanges);',
  };
  const lane = { kind: "repo_change", executor: "x.sh", runner: "x.mjs", prompt: "x.md", route: "/api/repo-changes" };
  if (laneProblems(lane, good).length !== 0) { console.error(`  ✗ a complete lane chain reports problems: ${laneProblems(lane, good).join(" | ")}`); failed += 1; }
  if (laneProblems(lane, { ...good, "scripts/ops/x.sh": "# repo_change only in a comment\nnode scripts/ops/x.mjs" }).length === 0) { console.error("  ✗ an executor that names the kind only in a comment passes"); failed += 1; }
  if (laneProblems(lane, { ...good, [INSTALLER]: "nothing" }).length === 0) { console.error("  ✗ a lane the installer does not name passes"); failed += 1; }
  if (laneProblems(lane, { ...good, [CONSUMER]: "routeCompletion(everything)" }).length === 0) { console.error("  ✗ a consumer that no longer parks the kind passes"); failed += 1; }

  // Check 11: a floored agent duty the census counts passes; one it cannot count fails; a local job,
  // a Worker reader and a floor of 0 are not its business; the census and the floor are read as written.
  const census = new Set(["executive_reports"]);
  const agent = (key, floor) => ({ id: "duty_q", file: "x.sql", floor, text: `json_object('delivers', '${key}')` });
  if (censusProblems([agent("executive_reports", 1)], census).length !== 0) { console.error("  ✗ check 11: a counted agent duty fails"); failed += 1; }
  if (censusProblems([agent("widgets", 1)], census).length !== 1) { console.error("  ✗ check 11: an agent duty the census cannot count passes"); failed += 1; }
  if (censusProblems([agent("widgets", 0)], census).length !== 0) { console.error("  ✗ check 11: a floor of 0 is judged"); failed += 1; }
  if (censusProblems([{ ...agent("widgets", 1), text: `json_object('local_job', 'a.mjs', 'delivers', 'widgets')` }], census).length !== 0) { console.error("  ✗ check 11: a local job is judged as an agent duty"); failed += 1; }
  if (censusProblems([{ ...agent("widgets", 1), text: `json_object('worker_job', 'growth', 'delivers', 'widgets')` }], census).length !== 0) { console.error("  ✗ check 11: a Worker job (scored by its audit row) is judged as an agent duty"); failed += 1; }
  const keys = censusKeysIn("export const DELIVERY_CENSUS = {\n  a_b:\n    `SELECT 1`,\n  c: `x`,\n} as const;");
  if (!keys || keys.size !== 2 || !keys.has("a_b") || !keys.has("c")) { console.error("  ✗ check 11: census keys not read"); failed += 1; }
  if (effectiveFloor("duty_q", ["UPDATE s SET output_floor = 0 WHERE id = 'duty_q'", "UPDATE s SET output_floor = 1 WHERE id = 'duty_qq'", "UPDATE s SET output_floor = 2 WHERE id = 'duty_q'"]) !== 2) { console.error("  ✗ check 11: the last floor is not the one read"); failed += 1; }

  // Check 12: an agent duty whose key DELIVERY_KINDS lacks fails (the quality read, 15 Nov 2026);
  // a listed key, a local job and a commented-out key are read as written.
  const kindsRead = deliveryKindsIn(`export const DELIVERY_KINDS = [\n  "executive_reports",\n  // "quality_reads" was here\n  "research_page",\n] as const;`);
  if (!kindsRead || kindsRead.size !== 2 || kindsRead.has("quality_reads")) { console.error("  ✗ check 12: DELIVERY_KINDS not read as written"); failed += 1; }
  if (deliveryKindProblems([agent("quality_reads", 1)], kindsRead ?? new Set()).length !== 1) { console.error("  ✗ check 12: an agent duty whose delivery the acceptance lacks passes"); failed += 1; }
  if (deliveryKindProblems([agent("executive_reports", 1), { ...agent("quality_reads", 1), text: `json_object('local_job', 'a.mjs', 'delivers', 'quality_reads')` }, { ...agent("morning_sections", 0), text: `json_object('worker_job', 'invitations', 'delivers', 'morning_sections')` }], kindsRead ?? new Set()).length !== 0) { console.error("  ✗ check 12: a listed key, a local job or a Worker job fails"); failed += 1; }

  if (failed) {
    console.error(`\nSELF-TEST FAILED: ${failed} case(s)`);
    process.exit(1);
  }
  console.log(`SELF-TEST PASSED: ${FIXTURES.length + 17}/${FIXTURES.length + 17} cases.`);
}

// ─── Run ──────────────────────────────────────────────────────────────────────

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

const { duties, problems } = scan();
const laneResult = await laneScan();
problems.push(...laneResult.problems);

/*
 * RULE 0. A scan that found no duties has not proved anything about this repo — it has proved that
 * the way duties are written changed and this file did not keep up. Exiting 0 there is exactly how
 * a validator becomes decoration.
 */
if (duties.length === 0) {
  console.error(
    "DUTY DELIVERY SCAN EXAMINED NO DUTIES. `standing_duties` inserts are no longer shaped the way\n" +
    "this scan reads them. That is a broken scan, not a clean repo.",
  );
  process.exit(2);
}

if (problems.length > 0) {
  console.error("DUTY DELIVERY SCAN FAILED:\n");
  for (const p of problems) console.error(`  ✗ ${p}\n`);
  console.error(
    "A duty whose output has nowhere to land still fires, still costs her Claude Max capacity, and\n" +
    "still reports success. Give it a handler and a table, or a local job that is actually installed.",
  );
  process.exit(1);
}

const worker = duties.filter((d) => workerReader(d.text)).length;
const delivering = duties.filter((d) => deliversKey(d.text) && !workerReader(d.text)).length;
const local = duties.filter((d) => localJobScript(d.text)).length;
console.log(
  `DUTY DELIVERY SCAN PASSED: ${duties.length} standing duties — ${delivering} deliver to a handled ` +
  `table, ${local} to an installed local job, ${worker} run a Worker reader into a read table, and none into nothing; ` +
  `1 on-demand lane (${laneResult.lane.kind} ↔ ${laneResult.lane.executor}) with every link present.`,
);
selfTest();
