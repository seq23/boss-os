import type { Env } from "../env";
import repos from "../../../shared/boss/maps/repos.json";
import { categoriesFromMap, isParkedRepo } from "../../../shared/boss/repos/categories.mjs";
import { isPausedBusiness, mapEntries } from "../../../shared/boss/businessMap.mjs";
import { retryRow, type RepoChangeRow } from "./answer";

/**
 * AN AGENT'S RESTART OF A STOPPED REPO CHANGE (owner, 27 Dec 2026: "it should only reach me if simone
 * cant fixi t"). Simone and Noelle may run a stopped change again once its cause is fixed. It is the
 * owner's own retry (`retryRow`), behind walls: it approves nothing, supplies no words of hers, lifts
 * no hold, and changes no schedule, daily build cap or build try, which are enforced where the Mac
 * claims the work.
 */

/**
 * The stops that may be run again: the ones the lane's OWN CODE names for a fault of its own (the Mac,
 * the repo, a run that did not finish, red or missing checks). An allow-list, so a stop a model worded
 * (money, legal, a secret, the wrong repository, anything new) is never restarted and nobody has to
 * read meaning to know it. Left out on purpose: NO_DRIVE_CREDENTIAL and DRIVE_EMPTY (hers),
 * BUILD_ATTEMPTS_EXCEEDED (the two-try cap), NOT_HER_REPO, and everything after a merge
 * (NO_MERGE_COMMIT, a post-land step that failed, differed or did not run).
 */
export const RESTARTABLE_STOPS: readonly string[] = Object.freeze([
  "WORKTREE_NOT_MADE", "REPO_UNREACHABLE", "PACKAGE_UNREADABLE", "PHASE_DID_NOT_COMPLETE", "PHASE_STUCK", "BUILT_TODAY_UNANSWERED",
  "POST_LAND_STEP_UNRESOLVED", "POST_LAND_STEP_UNNAMED", "NO_PULL_REQUEST", "CHECKS_RED", "NO_CHECKS",
]);

/**
 * Two agent restarts for one change, ever: one for the fault that was fixed and one for a second fault.
 * A third stop means the fix is not real, and it is hers. Her own retries are not counted.
 */
export const MAX_AGENT_RESTARTS = 2;

const AGENTS = ["Simone", "Noelle"] as const;
export type Restarter = (typeof AGENTS)[number];

export type Restart =
  | { ok: true; receipt: string; status: "queued"; phase: string; note?: undefined }
  | { ok: false; code: string };

const refuse = (code: string): Restart => ({ ok: false, code });

/** The card's own walls, the same ones an ordinary card has. */
const CARD_FREE = `tasks.status = 'failed' AND tasks.approval_id IS NULL
  AND COALESCE(tasks.execution_assignment, '') NOT IN ('USER_ONLY', 'DEFER', 'DELETE')
  AND (tasks.input IS NULL OR CASE WHEN json_valid(tasks.input)
    THEN NOT COALESCE(json_extract(tasks.input, '$.held_by_her'), 0) AND NOT COALESCE(json_extract(tasks.input, '$.taken_over'), 0)
    ELSE 0 END)`;

/** Her "hold" or note on the stopped change, said since it was last retried. */
const HELD_SINCE_STOP = `EXISTS (SELECT 1 FROM task_events n WHERE n.task_id = ? AND n.event = 'repo_change_note'
  AND json_extract(n.detail, '$.phase') = 'failed'
  AND n.ts >= COALESCE((SELECT MAX(r.ts) FROM task_events r WHERE r.task_id = n.task_id AND r.event = 'repo_change_retried'), 0))`;

/** Parked or retired on the Repos map, or named by a business that is not live on the business map. */
function parked(row: RepoChangeRow): boolean {
  const cats = categoriesFromMap(repos as { rows: { repo: string; category: string }[] });
  if (cats.problem !== undefined) return true; // an unreadable map never reads as "not parked"
  const name = String(row.repo ?? "").replace(/\/+$/, "").split("/").pop()?.toLowerCase() ?? "";
  if (!name) return isPausedBusiness(row.property_key);
  return isParkedRepo(name, cats) || isPausedBusiness(name) || isPausedBusiness(row.property_key)
    || mapEntries().some((e: { status?: string; repos?: string[] }) => e.status !== "live" && (e.repos ?? []).some((r) => r.split("/").pop()?.toLowerCase() === name));
}

type Input = { by: Restarter; reason: string; now: number; live?: { sql: string; binds: unknown[] } };

/**
 * The one door both assistants use. null = this card is no repo change, so the card's own tools decide.
 * A read that fails is refused, never a guess and never "restarted". `live` is the caller's run lease.
 */
export async function restartRepoCard(env: Env, taskId: string, input: Input): Promise<Restart | null> {
  try {
    const row = await env.DB.prepare(`SELECT * FROM repo_changes WHERE task_id = ? ORDER BY created_at DESC LIMIT 1`)
      .bind(taskId).first<RepoChangeRow>();
    return row ? await restart(env, row, input) : null;
  } catch (error) {
    console.error(`NAMED STOP [RESTART_UNREAD] ${taskId}: ${String(error).slice(0, 200)}`);
    return refuse("RESTART_UNREAD");
  }
}

async function restart(env: Env, row: RepoChangeRow, input: Input): Promise<Restart> {
  if (row.phase !== "failed") return refuse("RESTART_NOT_STOPPED");
  const card = await env.DB.prepare(
    `SELECT CASE WHEN ${CARD_FREE} THEN 1 ELSE 0 END AS free,
            CASE WHEN ${HELD_SINCE_STOP} THEN 1 ELSE 0 END AS held,
            (SELECT COUNT(*) FROM task_events r WHERE r.task_id = tasks.id AND r.event = 'repo_change_retried'
               AND json_extract(r.detail, '$.repo_change_id') = ? AND json_extract(r.detail, '$.by') IN (${AGENTS.map(() => "?").join(",")})) AS restarts,
            (SELECT COUNT(*) FROM boss_secret_wait w WHERE w.change_id = ? AND w.resumed_at IS NULL) AS secret
       FROM tasks WHERE tasks.id = ?`,
  ).bind(row.task_id, row.id, ...AGENTS, row.id, row.task_id).first<{ free: number; held: number; restarts: number; secret: number }>();
  if (!card) return refuse("RESTART_NOT_STOPPED");
  // A hold is live until she has approved something after it.
  const heldOnRow = Number(row.held_at ?? 0) > Math.max(Number(row.answered_at ?? 0), Number(row.land_approved_at ?? 0), Number(row.forced_at ?? 0));
  if (heldOnRow || card.held) return refuse("RESTART_OWNER_HOLD");
  if (!card.free) return refuse("RESTART_CARD_NOT_FREE");
  if (parked(row)) return refuse("RESTART_REPO_PARKED");
  if (card.secret) return refuse("RESTART_WAITS_ON_SECRET");
  const code = /^NAMED STOP \[([A-Z0-9_]+)\]/.exec(String(row.failure ?? ""))?.[1] ?? "";
  if (!RESTARTABLE_STOPS.includes(code)) return refuse("RESTART_STOP_IS_HERS");
  if (Number(card.restarts) >= MAX_AGENT_RESTARTS) return refuse("RESTART_LIMIT");

  const moved = await retryRow(env, row, {
    now: input.now, reason: input.reason.slice(0, 500), by: input.by,
    guard: {
      sql: `EXISTS (SELECT 1 FROM tasks WHERE tasks.id = repo_changes.task_id AND ${CARD_FREE}) AND NOT ${HELD_SINCE_STOP}`
        + (input.live ? ` AND EXISTS (SELECT 1 FROM tasks WHERE ${input.live.sql})` : ""),
      binds: [row.task_id, ...(input.live?.binds ?? [])],
    },
  });
  if (!moved) return refuse("RESTART_MOVED");
  const when = row.origin === "repair" ? " (a repair builds Monday or Thursday, 3 a day)" : "";
  return { ok: true, receipt: `repo change ${row.id} queued from ${moved.phase}; not built yet${when}`, status: "queued", phase: moved.phase };
}
