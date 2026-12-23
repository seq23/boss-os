/**
 * h5 — HOW LONG A PULL REQUEST'S CHECKS TAKE, without the wait for a free machine (owner, 23 Dec 2026).
 *
 * A run's wall clock (createdAt to updatedAt) counts the queue: on 23 Dec a validate job that ran 85
 * seconds read as 8 minutes because it waited 7 for a runner. No change to a repo's checks can fix
 * that, so the gate is judged on running time and the wait is reported beside it, never dropped.
 *
 * Running time of a run = its longest chain of jobs, each counted from start to finish. GitHub creates
 * a job that `needs` another only when that one has finished, so a job created after the run began
 * follows the jobs finished by then; jobs created together run side by side and count once.
 */
const SLACK_MS = 2000;
// A cancelled run (a newer push) never finished its checks, and a skipped one ran none.
const FINISHED = new Set(["success", "failure", "timed_out"]);

/** { runMs, waitMs }, { nothing: true } when no job ran, or null when a time is missing. */
export function timeRun(jobs) {
  const ran = jobs
    .filter((j) => j.conclusion !== "skipped")
    .map((j) => ({ created: Date.parse(j.created_at), started: Date.parse(j.started_at), completed: Date.parse(j.completed_at) }));
  if (!ran.length) return { nothing: true };
  if (ran.some((j) => ![j.created, j.started, j.completed].every(Number.isFinite))) return null;
  ran.sort((a, b) => a.created - b.created || a.completed - b.completed);
  const first = ran[0].created;
  const chain = [];
  ran.forEach((job, i) => {
    const before = job.created > first + SLACK_MS ? chain.filter((_, k) => k < i && ran[k].completed <= job.created + SLACK_MS) : [];
    chain.push(Math.max(0, job.completed - job.started) + Math.max(0, ...before));
  });
  const runMs = Math.max(...chain);
  return { runMs, waitMs: Math.max(0, Math.max(...ran.map((j) => j.completed)) - first - runMs) };
}

// GitHub lists runs newest first; 100 is about 25 to 50 pushes.
const LIMIT = 100;

/**
 * Whether a head commit's checks all got to run: nothing still going, and the newest run of each
 * workflow finished (or had nothing to run). A run cancelled by a newer push never did its work, and
 * the short run beside it would stand in for the slow one.
 */
function ranItsChecks(runs) {
  if (runs.some((r) => r.status !== "completed")) return false;
  const newest = new Map();
  for (const r of runs) if (!newest.has(r.workflowDatabaseId)) newest.set(r.workflowDatabaseId, r.conclusion);
  return [...newest.values()].every((c) => FINISHED.has(c) || c === "skipped" || c === "neutral");
}

/**
 * The newest `want` pull-request pushes of a repo, each timed by its longest run: one push starts
 * several workflows side by side, and the person waits for the slowest. `gh(args)` answers
 * { status, stdout }. Anything unread leaves both lists null (the row is not_checked), never a
 * shorter list that passes.
 */
export function timePrRuns(gh, repo, want = 5) {
  const json = (args) => {
    const r = gh(args);
    if (r.status !== 0) return null;
    try { return JSON.parse(r.stdout); } catch { return null; }
  };
  const unread = (why) => ({ prRunMinutes: null, prWaitMinutes: null, prRunWhy: why });
  const runs = json(["run", "list", "-R", repo, "--event", "pull_request", "--limit", String(LIMIT), "--json", "databaseId,conclusion,status,headSha,workflowDatabaseId"]);
  if (!Array.isArray(runs)) return unread("pull-request runs not listed");
  const heads = new Map();
  for (const r of runs) heads.set(r.headSha, [...(heads.get(r.headSha) ?? []), r]);
  // The list came back full, so the oldest push on it may have runs past its end.
  if (runs.length >= LIMIT) heads.delete(runs.at(-1).headSha);
  const prRunMinutes = [], prWaitMinutes = [];
  for (const head of heads.values()) {
    if (prRunMinutes.length === want) break;
    if (!ranItsChecks(head)) continue;
    const times = [];
    for (const run of head.filter((r) => FINISHED.has(r.conclusion))) {
      const answer = json(["api", `repos/${repo}/actions/runs/${run.databaseId}/jobs?per_page=100`]);
      const timed = Array.isArray(answer?.jobs) && !(answer.total_count > answer.jobs.length) ? timeRun(answer.jobs) : null;
      if (!timed) return unread(`jobs of run ${run.databaseId} not read`);
      if (!timed.nothing) times.push(timed);
    }
    if (!times.length) continue;
    prRunMinutes.push(Math.max(...times.map((t) => t.runMs)) / 60_000);
    prWaitMinutes.push(Math.max(...times.map((t) => t.waitMs)) / 60_000);
  }
  return { prRunMinutes, prWaitMinutes, prRunWhy: null };
}
