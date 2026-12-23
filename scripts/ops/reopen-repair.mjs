#!/usr/bin/env node
/**
 * RE-ADMIT ONE DEAD REPAIR THROUGH THE ONE INTAKE DOOR (28 Nov 2026, rc_m8h2rysrzn99vt65).
 *
 * `POST /tasks/:id/requeue` keeps the stored classification (routes/tasks.ts), so a repair that died
 * on a wrong classification dies the same way when requeued. tsk_m8h0f3jhht7v3s7w (the invitations
 * duty's fix job) was classified restricted on the words "West Peek inbox" and refused by every
 * model. Once the classifier fix is live, this admits the same repair again through POST /tasks — so
 * it is re-classified, re-enveloped and re-owned, and picks up the repo-change door — and cancels the
 * dead row with the reason. The new row is read back before exit 0.
 *
 * Optional `--loop-title "…" --loop-finish "…" --loop-date YYYY-MM-DD [--loop-owner emp_repo]
 * [--loop-business personal]` posts this repair's follow-up as an Open Loops row at runtime (the repo
 * never seeds rows: docs/boss/FEATURE_RULES.md, Open Loops 3). The same open title is one row, so a re-run is safe.
 *
 * NAMED STOPS, EACH ITS OWN EXIT CODE, SO THIS CANNOT EXIT 0 HAVING DONE NOTHING:
 *   4  NO_PASSCODE        — not run through the vault.
 *   5  UNLOCK_FAILED      — the passcode the vault holds was refused.
 *   7  TASK_UNKNOWN       — no task with that id (or none given).
 *   9  NOT_A_REPAIR       — the task is her own work, not a repair Boss OS opened (requeue-task.mjs is hers).
 *   10 READMIT_REFUSED    — the intake refused the new task, created nothing, or it came back restricted.
 *   11 OLD_NOT_CANCELLED  — the new task exists but the dead row could not be cancelled.
 *   12 LOOP_NOT_RECORDED  — the follow-up Open Loops row was asked for and refused.
 *
 *   npm run -s vault:run -- node scripts/ops/reopen-repair.mjs tsk_m8h0f3jhht7v3s7w
 */
import { REPAIR_KINDS, REPO_CHANGE_SEAT, repairOriginOf } from "../../src/shared/boss/repoChange/lane.mjs";

const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
const say = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const stop = (code, tag, why) => { console.error(`NAMED STOP [${tag}] ${why}`); process.exit(code); };

/** Fields a dead row carries that the intake writes itself; never copied onto the new task. */
const INTAKE_OWNED = ["repo_change", "taken_over", "reopened_from"];

/**
 * The POST /tasks body that admits `task` again, or `{ refused }` when it is not a repair. Pure.
 * The repair's own input is kept (its origin, kind and prompt), the intake-owned fields are dropped,
 * and a repair on Danielle's seat declares `repository`, as every opener now does.
 */
export function reopenBody(task) {
  let input = task?.input ?? {};
  if (typeof input === "string") { try { input = JSON.parse(input) ?? {}; } catch { input = {}; } }
  if (!input || typeof input !== "object") input = {};
  if (typeof input.mail_id === "string" || repairOriginOf(input).origin !== "repair") {
    return { refused: `${task?.id ?? "the task"} is not a repair Boss OS opened (origin ${input.origin ?? "none"}, kind ${input.repair_kind ?? "none"}; known kinds: ${REPAIR_KINDS.join(", ")})` };
  }
  const kept = Object.fromEntries(Object.entries(input).filter(([k]) => !INTAKE_OWNED.includes(k)));
  return {
    body: {
      title: String(task.title ?? ""),
      lane: task.lane ?? "ops",
      employee_id: task.employee_id ?? null,
      ...(task.employee_id === REPO_CHANGE_SEAT ? { intake_kind: "repository" } : {}),
      input: { ...kept, reopened_from: task.id },
    },
  };
}

/** What the new task must show before this may exit 0; an empty list is a pass. Pure. */
export function reopenedProblems(row) {
  if (!row) return ["the new task could not be read back"];
  const p = [];
  if (row.sensitivity === "restricted") p.push("it came back restricted again");
  if (["failed", "cancelled"].includes(row.status)) p.push(`it is ${row.status}: ${row.error ?? "no reason recorded"}`);
  return p;
}

/** `--name value` pairs from argv. Pure. */
export function flags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--") && i + 1 < argv.length) { out[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return out;
}

let cookie = "";
async function unlock() {
  if (!process.env.BOSS_PASSCODE) stop(4, "NO_PASSCODE", "this runs through the vault: npm run -s vault:run -- node scripts/ops/reopen-repair.mjs <task_id>");
  const res = await fetch(`${ORIGIN}/api/boss/auth/unlock`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }),
  });
  if (!res.ok) stop(5, "UNLOCK_FAILED", `Boss OS refused the passcode (${res.status}).`);
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
}
const api = async (method, path, body) => {
  const res = await fetch(`${ORIGIN}/api/boss${path}`, {
    method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data: json?.data ?? null, error: json?.error ?? null };
};

async function main() {
  const taskId = process.argv[2];
  if (!taskId || taskId.startsWith("--")) stop(7, "TASK_UNKNOWN", "usage: reopen-repair.mjs <task_id> — no task id was given.");
  const f = flags(process.argv.slice(3));
  await unlock();

  const before = await api("GET", `/tasks/${encodeURIComponent(taskId)}`);
  if (before.status === 404 || !before.data?.task) stop(7, "TASK_UNKNOWN", `no task exists with id ${taskId}.`);
  const old = before.data.task;
  const plan = reopenBody(old);
  if (plan.refused) stop(9, "NOT_A_REPAIR", plan.refused);

  const made = await api("POST", "/tasks", plan.body);
  if (!made.ok || !made.data?.created || !made.data?.task?.id) {
    stop(10, "READMIT_REFUSED", `the intake did not create it (${made.status}): ${made.error?.message ?? made.data?.reason ?? JSON.stringify(made.error ?? made.data)}`);
  }
  const newId = made.data.task.id;
  const back = await api("GET", `/tasks/${encodeURIComponent(newId)}`);
  const problems = reopenedProblems(back.data?.task ?? null);
  if (problems.length) stop(10, "READMIT_REFUSED", `${newId}: ${problems.join("; ")}`);
  const t = back.data.task;
  say(`re-admitted as ${newId} on ${t.employee_id}: status ${t.status}, kind ${t.intake_kind}, sensitivity ${t.sensitivity}, risk ${t.risk}`);

  if (!["cancelled", "done"].includes(old.status)) {
    const reason = `its cause was fixed at source (a keyword guess made this repair restricted); re-admitted through intake as ${newId}`;
    const c = await api("POST", `/tasks/${encodeURIComponent(taskId)}/cancel`, { reason });
    if (!c.ok) stop(11, "OLD_NOT_CANCELLED", `${newId} was created, but ${taskId} could not be cancelled (${c.status}): ${c.error?.message ?? "no reason given"}`);
    say(`cancelled ${taskId}: ${reason}`);
  }

  if (f["loop-title"]) {
    const loop = await api("POST", "/open-loops", {
      title: f["loop-title"], finish_line: f["loop-finish"] ?? "", owner: f["loop-owner"] ?? REPO_CHANGE_SEAT,
      next_date: f["loop-date"] ?? null, business: f["loop-business"] ?? "personal", source: "agent_report",
    });
    if (!loop.ok || !loop.data?.loop?.id) stop(12, "LOOP_NOT_RECORDED", `the follow-up row was refused (${loop.status}): ${loop.error?.message ?? loop.error?.hint ?? "no reason given"}`);
    say(`open loop ${loop.data.loop.id}${loop.data.deduped ? " (already on the list)" : ""}: ${loop.data.loop.title}, next ${loop.data.loop.next_date ?? "none"}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(`reopen-repair failed: ${err?.message ?? err}`); process.exitCode = 1; });
}
