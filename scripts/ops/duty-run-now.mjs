#!/usr/bin/env node
/**
 * RUN ONE DUTY NOW, AS TEAM → DUTIES DOES, AND SAY WHAT HAPPENED (29 Nov 2026).
 *
 * A repair that ends "then run the duty again from Team → Duties" is a recorded command, not a
 * sentence. This posts to the same /api/boss/duties/:id/run-now the button posts to, then reads the
 * duty's recorded outcome back from /api/boss/duties/runs and prints it.
 *
 *   npm run duty:run-now -- duty_invitations             (the vault injects BOSS_PASSCODE)
 *   npm run duty:run-now -- duty_brokerage_sourcing --parked
 *
 * With `--parked` (5 Dec 2026): for an agent duty the honest outcome right after firing is "parked
 * for her Mac" rather than a synchronous `last_outcome_at`. It reads the parked run back (or the run
 * already in flight) and exits 0 naming the run and its seat; a recorded failure still exits 3.
 *
 * Exits: 0 the duty ran ok (or with `--parked`, parked / already in flight) · 3 NAMED STOP
 * [DUTY_FAILED_WITH_REASON] it failed and the record names Google's (or the duty's) own reason ·
 * 2 NAMED STOP [DUTY_CAUSE_NOT_NAMED] it failed with a bare status, or no outcome was recorded ·
 * 4 no passcode · 5 refused by the API.
 * RULE 0: never exit 0 without a fresh "ok" outcome on the duty row (or with `--parked`, a parked or
 * in-flight run read back from the cloud).
 */
const ORIGIN = process.env.BOSS_ORIGIN ?? "https://boss.sequoiataylor.com";

/** A failure line that is a bare status ("Gmail answered 400") names no cause. */
export function namesCause(reason) {
  const r = String(reason ?? "");
  if (!r.trim()) return false;
  return !/answered \d{3}\)?(?:\s*[;—)]|$)/.test(r) || /answered \d{3}: \S/.test(r);
}

/** Parse CLI arguments: `<duty id>` and optional `--parked` in either order. Pure. */
export function parseArgs(argv) {
  let id = null;
  let parked = false;
  for (const arg of argv ?? []) {
    if (arg === "--parked") parked = true;
    else if (!id && /^duty_[a-z0-9_]+$/.test(arg)) id = arg;
  }
  return { id, parked };
}

function failureResult(reason, fallback) {
  const text = String(reason ?? "").trim();
  if (namesCause(text)) {
    return { code: 3, stderr: `NAMED STOP [DUTY_FAILED_WITH_REASON] ${text}` };
  }
  return { code: 2, stderr: `NAMED STOP [DUTY_CAUSE_NOT_NAMED] ${text ? `the failure carries no reason: ${text}` : fallback}` };
}

/**
 * Run one duty now and verify its recorded outcome. Pure over injected `fetchImpl` / `sleepImpl`.
 * Returns `{ code, stdout: string[], stderr: string[] }`.
 */
export async function runDutyNow({
  id,
  parked = false,
  origin = ORIGIN,
  passcode = process.env.BOSS_PASSCODE,
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
  maxAttempts = 10,
  pollMs = 2000,
  now = () => Date.now(),
} = {}) {
  const stdout = [];
  const stderr = [];
  if (!id || !/^duty_[a-z0-9_]+$/.test(id)) {
    stderr.push("usage: duty-run-now.mjs <duty id> [--parked]");
    return { code: 1, stdout, stderr };
  }
  if (!passcode) {
    stderr.push("NAMED STOP [NO_PASSCODE] run through the vault: npm run duty:run-now -- <duty id>");
    return { code: 4, stdout, stderr };
  }
  const unlock = await fetchImpl(`${origin}/api/boss/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode, jobKey: process.env.BOSS_JOB_KEY }),
  });
  if (!unlock.ok) {
    stderr.push(`NAMED STOP [UNLOCK_REFUSED] Boss OS refused the passcode (${unlock.status})`);
    return { code: 5, stdout, stderr };
  }
  const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];
  const started = now();
  const res = await fetchImpl(`${origin}/api/boss/duties/${encodeURIComponent(id)}/run-now`, { method: "POST", headers: { cookie } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    stderr.push(`NAMED STOP [RUN_NOW_REFUSED] ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return { code: 5, stdout, stderr };
  }
  const data = body.data ?? body;
  stdout.push(`run-now: fired=${data.fired}${data.reason ? ` reason=${String(data.reason).slice(0, 400)}` : ""}`);

  if (parked) {
    if (!data.fired && data.reason !== "already_in_flight") {
      const f = failureResult(data.note || data.reason, `${id} did not fire`);
      stderr.push(f.stderr);
      return { code: f.code, stdout, stderr };
    }
    const taskId = typeof data.task_id === "string" && data.task_id ? data.task_id : null;
    if (!taskId) {
      if (data.reason === "already_in_flight") {
        stdout.push(`${id}: already in flight (${data.note ?? "in progress"})`);
        return { code: 0, stdout, stderr };
      }
      stderr.push(`NAMED STOP [DUTY_CAUSE_NOT_NAMED] ${id} fired with no task_id`);
      return { code: 2, stdout, stderr };
    }

    const attempts = Math.max(1, maxAttempts);
    let lastTask = null;
    for (let i = 0; i < attempts; i += 1) {
      const runsRes = await fetchImpl(`${origin}/api/boss/backends/runs`, { headers: { cookie } });
      const runsBody = await runsRes.json().catch(() => ({}));
      const runs = (runsBody.data ?? runsBody).runs ?? [];
      const run = runs.find((r) => r.task_id === taskId) ?? null;
      if (run) {
        if (run.status === "failed" || run.status === "refused") {
          const reason = run.error || (typeof run.refusal_reason === "string" ? run.refusal_reason : run.refusal_reason?.sentence) || "";
          const f = failureResult(reason, `${id} run ${run.id} ended ${run.status} with no reason`);
          stdout.push(`${id}: run ${run.id} on ${run.backend_id} ${run.status}${reason ? ` — ${reason}` : ""}`);
          stderr.push(f.stderr);
          return { code: f.code, stdout, stderr };
        }
        const state = data.reason === "already_in_flight" ? "already in flight" : "parked";
        const claimNote = run.claimed_at ? `claimed by ${run.claimed_by ?? "a device"}` : "unclaimed, waiting for her Mac";
        stdout.push(`${id}: ${state} run ${run.id} on ${run.backend_id} (task ${taskId}, status=${run.status}, ${claimNote})`);
        return { code: 0, stdout, stderr };
      }
      const taskRes = await fetchImpl(`${origin}/api/boss/tasks/${encodeURIComponent(taskId)}`, { headers: { cookie } });
      const taskBody = await taskRes.json().catch(() => ({}));
      const task = (taskBody.data ?? taskBody).task ?? null;
      if (task) {
        lastTask = task;
        if (task.status === "failed" || task.status === "cancelled") {
          const f = failureResult(task.error, `${id} task ${taskId} ended ${task.status} with no reason`);
          stdout.push(`${id}: task ${taskId} ${task.status}${task.error ? ` — ${task.error}` : ""}`);
          stderr.push(f.stderr);
          return { code: f.code, stdout, stderr };
        }
        if (task.status === "done") {
          stdout.push(`${id}: ok (task ${taskId} finished)`);
          return { code: 0, stdout, stderr };
        }
      }
      if (i + 1 < attempts && pollMs > 0) await sleepImpl(pollMs);
    }

    if (data.reason === "already_in_flight") {
      stdout.push(`${id}: already in flight (task ${taskId}, status=${lastTask?.status ?? "in_flight"})`);
      return { code: 0, stdout, stderr };
    }
    stderr.push(`NAMED STOP [DUTY_CAUSE_NOT_NAMED] ${id} queued task ${taskId} (${lastTask?.status ?? "unknown"}) but no backend run was parked`);
    return { code: 2, stdout, stderr };
  }

  const runs = await fetchImpl(`${origin}/api/boss/duties/runs`, { headers: { cookie } }).then((r) => r.json()).catch(() => ({}));
  const row = ((runs.data ?? runs).duties ?? []).find((d) => d.id === id);
  if (!row || !row.last_outcome_at || row.last_outcome_at < started - 1000) {
    stderr.push(`NAMED STOP [DUTY_CAUSE_NOT_NAMED] ${id} recorded no outcome for this run`);
    return { code: 2, stdout, stderr };
  }
  stdout.push(`${id}: ${row.last_outcome} at ${new Date(row.last_outcome_at).toISOString()}${row.last_failure_reason ? ` — ${row.last_failure_reason}` : ""}`);
  if (row.last_outcome === "ok") return { code: 0, stdout, stderr };
  const f = failureResult(row.last_failure_reason, `${id} failed with no reason`);
  stderr.push(f.stderr);
  return { code: f.code, stdout, stderr };
}

async function main() {
  const { id, parked } = parseArgs(process.argv.slice(2));
  const out = await runDutyNow({ id, parked });
  for (const line of out.stdout) console.log(line);
  for (const line of out.stderr) console.error(line);
  if (out.code !== 0) process.exit(out.code);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e?.stack ?? e); process.exit(1); });
