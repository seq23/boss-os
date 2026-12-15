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
 * Pure: no I/O. Tests: tests/jobsRunner.test.ts.
 */

/** Every container job needs these: the slot report and the duty record both unlock Boss OS. */
export const RUNNER_BASE_SECRETS = Object.freeze(["BOSS_PASSCODE"]);

export const CONTAINER_EVENT_PREFIX = "container-";

/** Longest run the runner allows; the container is destroyed at this, whatever the row says. */
export const RUNNER_MAX_TIMEOUT_MIN = 30;

const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const JOB_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const STATE_DIR_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const LAUNCHD_LABEL_RE = /^com\.seq\.[a-z0-9.-]+$/;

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
    if (t.launchd?.length) out.push(`${r.id}: a container row must not keep trigger.launchd (one runner per job; retire the plist in launchd/retired.txt)`);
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
      else if (row.trigger.retired_launchd !== e.label) out.push(`launchd/retired.txt: ${e.label} names "${id}", whose row says retired_launchd "${row.trigger.retired_launchd ?? "(none)"}"`);
    }
    if (installed.has(e.label)) out.push(`${e.label}: retired in launchd/retired.txt but still installed by install-agent-launchd.sh (two runners)`);
  }

  for (const r of rows) {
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
