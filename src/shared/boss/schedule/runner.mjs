/**
 * THE CLOUD RUNNER'S JOB TABLE (4 Dec 2026, her yes to "move Mac jobs to the cloud").
 *
 * Mac jobs that read private mail, deals or LP data cannot run on GitHub (every repo is public, and so
 * are its Actions logs). They run instead in a private Cloudflare Container (workers/jobs-runner),
 * started by Boss OS's own clock (src/worker/boss/cron/dispatch.ts) exactly as its GitHub jobs are:
 * same Schedule row, same Central-time crons, same D1 claim, same late-slot notice. The only
 * difference is the row's `trigger.event`, which starts with `container-`.
 *
 * ONE TABLE, READ BY BOTH SIDES. The runner Worker never takes a command, a secret name or a state
 * folder from its caller: it is given a job id and a slot key and looks the rest up here, in the
 * reviewed manifest it was built from. A forged call can at worst start an allowlisted job early.
 *
 * ONLY THE SECRETS THAT JOB NAMES. Each container row lists `trigger.secrets`; the container is
 * started with those names plus RUNNER_BASE_SECRETS and nothing else, so a mailbox job never holds
 * the LP sender's key. A named secret the runner does not hold is a NAMED STOP before start, never a
 * run that discovers it half way.
 *
 * R2 STATE FOR `--state` JOBS. A row that keeps files under `~/.boss-os/<dir>` between runs declares
 * `trigger.state: ["<dir>", ...]`. The runner passes `STATE_DIRS` and `STATE_BUCKET` (read from
 * workers/jobs-runner/wrangler.toml `[vars]`, never hardcoded) into the container; `container-job.sh`
 * pulls each tarball before the command and pushes it back after through Boss OS's existing R2 binding
 * (`/api/boss/duties/state/:dir`), with no new account-wide keys.
 *
 * CLOUD FIRST, MAC AS BACKUP (16 Dec 2026, her decision on Simone's cloud runner: "cloud first, with the Mac job
 * kept as backup. No Mac job is switched off until it has a week of passing cloud runs and she says yes."). The one
 * exception to "one runner per job": a container row may keep its Mac plist installed as `trigger.backup_launchd`
 * (and in `trigger.launchd`, so every Mac check still covers it), but only when BOTH invocations claim each errand
 * first: the row's command carries `--claim cloud` and the installer's line `--claim mac`, both with
 * `--only-if-due`. The claim (POST /api/boss/duties/claim, migration 0416) lets exactly one of them run each due
 * period. Every other row keeps the strict rule: no `trigger.launchd`, and its plist retired in launchd/retired.txt.
 *
 * Pure: no I/O. Tests: tests/jobsRunner.test.ts.
 */

/** Every container job needs these: the slot report and the duty record both unlock Boss OS. */
export const RUNNER_BASE_SECRETS = Object.freeze(["BOSS_PASSCODE"]);
/** Passed to a container when the runner holds it, and never required: a job without it signs in with the passcode. */
export const RUNNER_OPTIONAL_SECRETS = Object.freeze(["BOSS_JOB_KEY"]);

export const CONTAINER_EVENT_PREFIX = "container-";

/** Longest run the runner allows; the container is destroyed at this, whatever the row says. */
export const RUNNER_MAX_TIMEOUT_MIN = 30;

const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const JOB_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const STATE_DIR_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const LAUNCHD_LABEL_RE = /^com\.seq\.[a-z0-9.-]+$/;

/** The two runners that may share one errand, each claiming it first (duty-run.sh --claim <runner>). */
export const CLAIM_RUNNERS = Object.freeze(["mac", "cloud"]);

/** Minutes past a claim's start after which another runner may retake it: the job's own time limit plus this. */
export const CLAIM_MARGIN_MIN = 15;

/**
 * Every `duty-run.sh <script> [flags] --` invocation in a text, with the flags it carries: `{ token, claim, onlyIfDue }`.
 * `claim` is the word after `--claim` (null when absent). Flags come after the script name in any order. Pure.
 */
export function dutyRunInvocations(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/duty-run\.sh\s+([A-Za-z0-9_.-]+\.(?:sh|mjs))\b((?:\s+--(?:only-if-due|claim(?:\s+[A-Za-z0-9_-]+)?))*)/g)) {
    const flags = m[2] ?? "";
    const claim = /--claim(?:\s+([A-Za-z0-9_-]+))?/.exec(flags);
    out.push({ token: m[1], claim: claim ? (claim[1] ?? "") : null, onlyIfDue: /--only-if-due/.test(flags) });
  }
  return out;
}

/** The claim a container row's own command makes, or null. Pure. */
const commandClaim = (command) => dutyRunInvocations(command)[0]?.claim ?? null;

/** Does this container row keep its Mac plist as a claimed backup? Pure. */
export const hasBackup = (row) => row?.trigger?.backup_launchd !== undefined;

/**
 * How long a claim on this duty's errand holds before another runner may retake it, in minutes: the longest time
 * limit of the container row doing the duty (the runner's maximum when there is none) plus CLAIM_MARGIN_MIN. Pure.
 */
export function claimTtlMinutes(manifest, dutyId) {
  const row = containerRows(manifest).find((r) => r.trigger.duty === dutyId);
  const to = Number.isInteger(row?.trigger?.timeout) ? row.trigger.timeout : RUNNER_MAX_TIMEOUT_MIN;
  return Math.min(to, RUNNER_MAX_TIMEOUT_MIN) + CLAIM_MARGIN_MIN;
}

/** Is this row (or slot event) one the container runner starts? Pure. */
export const isContainerEvent = (event) => typeof event === "string" && event.startsWith(CONTAINER_EVENT_PREFIX);

/** The Schedule rows the container runner starts. Pure. */
export const containerRows = (manifest) =>
  (manifest?.rows ?? []).filter((r) => r?.trigger?.clock === "worker" && isContainerEvent(r.trigger.event));

/** The secret names the runner Worker must hold: every container row's list plus the base. Pure. */
export function runnerSecretNames(manifest) {
  const names = new Set(RUNNER_BASE_SECRETS);
  for (const r of containerRows(manifest)) for (const s of r.trigger.secrets ?? []) names.add(s);
  return [...names].sort();
}

/** Every R2 state directory name declared by any container row in the Schedule. Pure. */
export function runnerStateDirs(manifest) {
  const dirs = new Set();
  for (const r of containerRows(manifest)) {
    for (const d of Array.isArray(r.trigger.state) ? r.trigger.state : []) {
      if (typeof d === "string" && STATE_DIR_RE.test(d)) dirs.add(d);
    }
  }
  return [...dirs].sort();
}

/** Every reason a container row cannot be run, by name. Pure. */
export function runnerRowProblems(manifest) {
  const out = [];
  for (const r of containerRows(manifest)) {
    const t = r.trigger;
    if (!JOB_ID_RE.test(r.id ?? "")) out.push(`${r.id}: a container job id must be lower-case letters, digits and dashes`);
    if (t.event !== `${CONTAINER_EVENT_PREFIX}${r.id}`) out.push(`${r.id}: trigger.event must be "${CONTAINER_EVENT_PREFIX}${r.id}"`);
    if (typeof t.command !== "string" || !t.command.trim()) out.push(`${r.id}: a container row needs trigger.command, the same command launchd ran`);
    if (/\/Users\/|~\/|\$HOME|Library\//.test(t.command ?? "")) out.push(`${r.id}: trigger.command names a Mac path; the container has none`);
    if (t.state !== undefined) {
      if (!Array.isArray(t.state) || t.state.length === 0) {
        out.push(`${r.id}: trigger.state must be a non-empty array of ~/.boss-os/<dir> names`);
      } else {
        for (const d of t.state) {
          if (typeof d !== "string" || !STATE_DIR_RE.test(d)) {
            out.push(`${r.id}: trigger.state "${d}" is not a valid state directory name`);
          }
        }
      }
    }
    if (!Array.isArray(t.secrets)) out.push(`${r.id}: a container row needs trigger.secrets (may be empty), the only secrets it is given`);
    for (const s of t.secrets ?? []) if (!SECRET_NAME_RE.test(s)) out.push(`${r.id}: "${s}" is not a secret name`);
    const to = t.timeout ?? 15;
    if (!(Number.isInteger(to) && to >= 1 && to <= RUNNER_MAX_TIMEOUT_MIN)) out.push(`${r.id}: trigger.timeout must be 1-${RUNNER_MAX_TIMEOUT_MIN} minutes`);
    if ((r.output?.floor ?? null) === null) out.push(`${r.id}: a container row needs output.floor (Rule 0: what counts as done)`);
    if (hasBackup(r)) out.push(...backupRowProblems(r));
    else if (t.launchd?.length) out.push(`${r.id}: a container row must not keep trigger.launchd (one runner per job; retire the plist in launchd/retired.txt)`);
  }
  return out;
}

/**
 * The one allowed second runner, held to its whole contract (the row's half; the installer's half is
 * `backupPairProblems`). Pure.
 */
function backupRowProblems(r) {
  const t = r.trigger;
  const out = [];
  const lbl = t.backup_launchd;
  if (typeof lbl !== "string" || !LAUNCHD_LABEL_RE.test(lbl)) out.push(`${r.id}: trigger.backup_launchd "${lbl}" is not a launchd label`);
  if (t.retired_launchd !== undefined) out.push(`${r.id}: a row names its Mac plist as retired_launchd or as backup_launchd, never both`);
  if (!t.duty) out.push(`${r.id}: a row with a backup Mac plist needs trigger.duty (each errand is the duty's due period)`);
  const launchd = [].concat(t.launchd ?? []);
  if (launchd.length !== 1 || launchd[0] !== lbl) out.push(`${r.id}: a row with a backup Mac plist keeps exactly that plist in trigger.launchd (so the Mac checks still cover it)`);
  const inv = dutyRunInvocations(t.command)[0];
  if (!inv) out.push(`${r.id}: a row with a backup Mac plist runs through duty-run.sh, the only place an errand is claimed`);
  else {
    if (inv.claim === null) out.push(`${r.id}: two runners without a claim: the cloud command needs --claim cloud (both runners would run the same errand)`);
    else if (inv.claim !== "cloud") out.push(`${r.id}: the cloud command claims as "${inv.claim}"; it must claim as cloud (the Mac claims as mac)`);
    if (!inv.onlyIfDue) out.push(`${r.id}: a claimed cloud command needs --only-if-due (otherwise it runs again after the period is done)`);
  }
  return out;
}

/**
 * THE INSTALLER'S HALF OF A BACKUP PAIR. For every container row with `trigger.backup_launchd`, the Mac installer
 * must run the same script exactly once, with `--claim mac` and `--only-if-due`, from that plist; and no `--claim`
 * may appear on a job that has only one runner. `installerText` is install-agent-launchd.sh (and anything else that
 * writes plists). Pure.
 */
export function backupPairProblems(manifest, installerText) {
  const out = [];
  const rows = containerRows(manifest);
  const mac = dutyRunInvocations(installerText);
  const pairedTokens = new Set();
  // install_l_job <label> "duty-run.sh <script> ..." : which script each such plist runs.
  const labelCmd = new Map([...String(installerText ?? "").matchAll(/^install_l_job (\S+) "([^"]*)"/gm)].map((m) => [m[1], m[2]]));
  for (const r of rows.filter(hasBackup)) {
    const token = dutyRunInvocations(r.trigger.command)[0]?.token;
    if (!token) continue; // backupRowProblems names it
    pairedTokens.add(token);
    const lbl = r.trigger.backup_launchd;
    const mine = mac.filter((i) => i.token === token);
    if (mine.length === 0) { out.push(`${r.id}: its backup ${lbl} runs nothing: install-agent-launchd.sh has no duty-run.sh ${token} line`); continue; }
    if (mine.length > 1) out.push(`${r.id}: install-agent-launchd.sh runs ${token} ${mine.length} times; a backup is one plist`);
    for (const i of mine) {
      if (i.claim === null) out.push(`${r.id}: two runners without a claim: the Mac's duty-run.sh ${token} line needs --claim mac (both runners would run the same errand)`);
      else if (i.claim === commandClaim(r.trigger.command)) out.push(`${r.id}: both sides claim as "${i.claim}"; the Mac claims as mac and the cloud as cloud`);
      else if (i.claim !== "mac") out.push(`${r.id}: the Mac's line claims as "${i.claim}"; it must claim as mac`);
      if (!i.onlyIfDue) out.push(`${r.id}: the Mac's claimed line needs --only-if-due (otherwise it runs again after the period is done)`);
    }
    const cmd = labelCmd.get(lbl);
    if (cmd !== undefined && !dutyRunInvocations(cmd).some((i) => i.token === token)) out.push(`${r.id}: its backup plist ${lbl} does not run ${token}`);
  }
  for (const i of mac) {
    if (i.claim !== null && !pairedTokens.has(i.token)) out.push(`install-agent-launchd.sh: duty-run.sh ${i.token} claims as "${i.claim}" but has no cloud row naming its plist as backup_launchd (a claim needs two runners)`);
  }
  for (const r of rows.filter((x) => !hasBackup(x))) {
    const c = commandClaim(r.trigger.command);
    if (c !== null) out.push(`${r.id}: its command claims as "${c}" but the row names no backup_launchd (a claim needs two runners)`);
  }
  return out;
}

/**
 * Parse `launchd/retired.txt` (`<label>\t<schedule-id>\t<reason>`). Pure.
 */
export function parseRetiredLaunchd(text) {
  const entries = [];
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [label = "", jobId = "", ...rest] = line.split("\t");
    // One Mac plist could run several Schedule rows (com.seq.boss-business-loops ran five): ids comma-separated.
    const jobIds = jobId.split(",").map((s) => s.trim()).filter(Boolean);
    entries.push({ label: label.trim(), jobId: jobId.trim(), jobIds, reason: rest.join("\t").trim() });
  }
  return entries;
}

/**
 * One runner per job: a retired Mac plist is listed in `launchd/retired.txt` IFF its cloud container
 * row is present in the Schedule, and the Mac installer does not install it. Pure.
 */
export function retiredSyncProblems(manifest, retiredText, installedLabels = []) {
  const out = [];
  const rows = containerRows(manifest);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const entries = parseRetiredLaunchd(retiredText);
  const byLabel = new Map();
  const byJob = new Map();
  const installed = new Set(installedLabels);

  for (const e of entries) {
    if (!LAUNCHD_LABEL_RE.test(e.label)) out.push(`launchd/retired.txt: "${e.label}" is not a launchd label`);
    if (byLabel.has(e.label)) out.push(`launchd/retired.txt: duplicate label ${e.label}`);
    byLabel.set(e.label, e);
    if (!e.jobIds.length) { out.push(`launchd/retired.txt: ${e.label} has no Schedule row id`); continue; }
    for (const id of e.jobIds) {
      if (byJob.has(id)) out.push(`launchd/retired.txt: duplicate Schedule row id ${id}`);
      byJob.set(id, e);
      const row = byId.get(id);
      if (!row) out.push(`launchd/retired.txt: ${e.label} names "${id}", which has no container row in the Schedule`);
      else if (hasBackup(row)) out.push(`launchd/retired.txt: ${e.label} names "${id}", whose row keeps its Mac plist as backup_launchd; a backup is installed, never retired`);
      else if (row.trigger.retired_launchd !== e.label) out.push(`launchd/retired.txt: ${e.label} names "${id}", whose row says retired_launchd "${row.trigger.retired_launchd ?? "(none)"}"`);
    }
    if (installed.has(e.label)) out.push(`${e.label}: retired in launchd/retired.txt but still installed by install-agent-launchd.sh (two runners)`);
  }

  for (const r of rows) {
    if (hasBackup(r)) {
      // CLOUD FIRST, MAC AS BACKUP: the plist stays installed and stays out of retired.txt.
      const b = r.trigger.backup_launchd;
      if (byLabel.has(b)) out.push(`${r.id}: its backup ${b} is listed in launchd/retired.txt; a backup is installed, never retired`);
      if (!installed.has(b)) out.push(`${r.id}: its backup ${b} is not installed by install-agent-launchd.sh (a backup that is not installed is no backup)`);
      continue;
    }
    const lbl = r.trigger.retired_launchd;
    if (!lbl || !LAUNCHD_LABEL_RE.test(lbl)) {
      out.push(`${r.id}: container row needs trigger.retired_launchd naming the Mac plist retired in launchd/retired.txt`);
      continue;
    }
    const e = byLabel.get(lbl);
    if (!e || !e.jobIds.includes(r.id)) out.push(`${r.id}: container row retires ${lbl}, which is missing from launchd/retired.txt for ${r.id}`);
    if (installed.has(lbl)) out.push(`${r.id}: container row retires ${lbl}, which is still installed by install-agent-launchd.sh (two runners)`);
  }
  return out;
}

/**
 * Does root `wrangler.toml` bind `JOBS_RUNNER` to the jobs-runner Worker under `[env.production]`?
 * Wrangler does NOT inherit bindings into named environments, so a top-level `[[services]]` block
 * does not reach production — `[[env.production.services]]` must declare it explicitly. Pure.
 */
export function hasJobsRunnerBinding(rootWranglerToml, expectedService = "boss-jobs-runner") {
  let inProdServices = false;
  let binding = null;
  let service = null;
  const check = () => binding === "JOBS_RUNNER" && service === expectedService;
  for (const raw of String(rootWranglerToml ?? "").split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const hdr = /^\[+([^\]]+)\]+$/.exec(line);
    if (hdr) {
      if (inProdServices && check()) return true;
      inProdServices = /^\[\[env\.production\.services\]\]$/.test(line);
      binding = null;
      service = null;
      continue;
    }
    if (!inProdServices) continue;
    const kv = /^([a-zA-Z0-9_]+)\s*=\s*(?:"([^"]*)"|'([^']*)')$/.exec(line);
    if (!kv) continue;
    const val = kv[2] ?? kv[3] ?? "";
    if (kv[1] === "binding") binding = val;
    if (kv[1] === "service") service = val;
  }
  return inProdServices && check();
}

/**
 * Never land a container Schedule row without the production `JOBS_RUNNER` service binding wired
 * in root `wrangler.toml`: otherwise the Mac plist is retired while the cloud clock returns
 * `no_token` on every slot. Pure.
 */
export function runnerBindingProblems(manifest, rootWranglerToml, runnerWranglerToml = "") {
  const rows = containerRows(manifest);
  if (rows.length === 0) return [];
  const nameMatch = /^\s*name\s*=\s*"([^"]+)"/m.exec(String(runnerWranglerToml ?? ""));
  const expectedService = nameMatch?.[1]?.trim() || "boss-jobs-runner";
  if (!hasJobsRunnerBinding(rootWranglerToml, expectedService)) {
    return [
      `wrangler.toml: ${rows.length} container row(s) (${rows.map((r) => r.id).join(", ")}) exist in the Schedule, `
      + `but [env.production] has no [[env.production.services]] binding = "JOBS_RUNNER" pointing to "${expectedService}"`,
    ];
  }
  return [];
}

/**
 * What to start for one slot: the command, the time limit and the env, built only from the row and
 * the secrets the runner holds. `{ stop }` when it must not start. Pure.
 */
export function runnerSpec(manifest, job, key, held) {
  if (typeof job !== "string" || !JOB_ID_RE.test(job)) return { stop: "NAMED STOP [RUNNER_BAD_JOB] not a job id" };
  if (typeof key !== "string" || !key.startsWith(`${job}:`) || key.length > 120) return { stop: `NAMED STOP [RUNNER_BAD_KEY] the slot key is not one of ${job}'s` };
  const row = containerRows(manifest).find((r) => r.id === job);
  if (!row) return { stop: `NAMED STOP [RUNNER_UNKNOWN_JOB] ${job} is not a container job in the Schedule` };
  const problems = runnerRowProblems({ rows: [row] });
  if (problems.length) return { stop: `NAMED STOP [RUNNER_ROW_INVALID] ${problems[0]}` };
  const vars = {};
  const missing = [];
  for (const name of [...RUNNER_BASE_SECRETS, ...row.trigger.secrets]) {
    const v = held?.[name];
    if (typeof v === "string" && v.length) vars[name] = v; else missing.push(name);
  }
  if (missing.length) return { stop: `NAMED STOP [RUNNER_SECRET_MISSING] the runner does not hold ${missing.join(", ")}; run npm run vault:sync:runner` };
  for (const name of RUNNER_OPTIONAL_SECRETS) if (typeof held?.[name] === "string" && held[name]) vars[name] = held[name];
  const stateDirs = Array.isArray(row.trigger.state) ? row.trigger.state : [];
  if (stateDirs.length) {
    const bucket = typeof held?.STATE_BUCKET === "string" ? held.STATE_BUCKET.trim() : "";
    if (!bucket) return { stop: `NAMED STOP [RUNNER_STATE_NO_BUCKET] ${job} needs R2 state (${stateDirs.join(",")}) and STATE_BUCKET is not set in workers/jobs-runner/wrangler.toml` };
    vars.STATE_DIRS = stateDirs.join(",");
    vars.STATE_BUCKET = bucket;
    vars.STATE_PREFIX = typeof held?.STATE_PREFIX === "string" && held.STATE_PREFIX.trim() ? held.STATE_PREFIX.trim() : "job-state/dirs";
  }
  Object.assign(vars, {
    BOSS_OS_CLOUD_RUN: "1",
    BOSS_OS_RUNNER: "container",
    JOB: job,
    SLOT_KEY: key,
    COMMAND: row.trigger.command,
    OUTPUT_FLOOR: String(row.output.floor),
  });
  return { env: vars, timeoutMin: row.trigger.timeout ?? 15 };
}
