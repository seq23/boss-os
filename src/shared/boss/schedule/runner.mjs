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
 * Pure: no I/O. Tests: tests/boss/jobsRunner.test.ts.
 */

/** Every container job needs these: the slot report and the duty record both unlock Boss OS. */
export const RUNNER_BASE_SECRETS = Object.freeze(["BOSS_PASSCODE"]);

export const CONTAINER_EVENT_PREFIX = "container-";

/** Longest run the runner allows; the container is destroyed at this, whatever the row says. */
export const RUNNER_MAX_TIMEOUT_MIN = 30;

const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const JOB_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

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

/** Every reason a container row cannot be run, by name. Pure. */
export function runnerRowProblems(manifest) {
  const out = [];
  for (const r of containerRows(manifest)) {
    const t = r.trigger;
    if (!JOB_ID_RE.test(r.id ?? "")) out.push(`${r.id}: a container job id must be lower-case letters, digits and dashes`);
    if (t.event !== `${CONTAINER_EVENT_PREFIX}${r.id}`) out.push(`${r.id}: trigger.event must be "${CONTAINER_EVENT_PREFIX}${r.id}"`);
    if (typeof t.command !== "string" || !t.command.trim()) out.push(`${r.id}: a container row needs trigger.command, the same command launchd ran`);
    if (/\/Users\/|~\/|\$HOME|Library\//.test(t.command ?? "")) out.push(`${r.id}: trigger.command names a Mac path; the container has none`);
    if (t.state) out.push(`${r.id}: trigger.state is not supported by the container runner yet (no state store); keep this job on the Mac`);
    if (!Array.isArray(t.secrets)) out.push(`${r.id}: a container row needs trigger.secrets (may be empty), the only secrets it is given`);
    for (const s of t.secrets ?? []) if (!SECRET_NAME_RE.test(s)) out.push(`${r.id}: "${s}" is not a secret name`);
    const to = t.timeout ?? 15;
    if (!(Number.isInteger(to) && to >= 1 && to <= RUNNER_MAX_TIMEOUT_MIN)) out.push(`${r.id}: trigger.timeout must be 1-${RUNNER_MAX_TIMEOUT_MIN} minutes`);
    if ((r.output?.floor ?? null) === null) out.push(`${r.id}: a container row needs output.floor (Rule 0: what counts as done)`);
  }
  return out;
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
  const env = {};
  const missing = [];
  for (const name of [...RUNNER_BASE_SECRETS, ...row.trigger.secrets]) {
    const v = held?.[name];
    if (typeof v === "string" && v.length) env[name] = v; else missing.push(name);
  }
  if (missing.length) return { stop: `NAMED STOP [RUNNER_SECRET_MISSING] the runner does not hold ${missing.join(", ")}; run npm run vault:sync:runner` };
  Object.assign(env, {
    BOSS_OS_CLOUD_RUN: "1",
    BOSS_OS_RUNNER: "container",
    JOB: job,
    SLOT_KEY: key,
    COMMAND: row.trigger.command,
    OUTPUT_FLOOR: String(row.output.floor),
  });
  return { env, timeoutMin: row.trigger.timeout ?? 15 };
}
