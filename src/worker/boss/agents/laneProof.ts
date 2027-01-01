/**
 * THE WEEKLY PROOF OF THE SLEEPING-MAC LANE (27 Dec 2026). agent-turn.yml only starts when the Mac has gone unseen,
 * so it can break with nobody noticing (it ran twice in its first days, the second time failing).
 *
 * Proof is a reply on Boss OS's own record from a GitHub run in the last 7 days, never a green workflow run (an idle
 * run is green too). With no such reply, one check turn is made and handed to GitHub alone. A turn that gets no run,
 * or no reply in one lease, is named to Simone as a turn of its own; nothing here emails anyone. A record that cannot
 * be read is "not_checked", never a pass.
 */
import type { Env } from "../env";
import { statusOf } from "../../../shared/boss/businessMap.mjs";
import { operatingStopped } from "../lib/operatingStop";
import { canDispatch, startFailoverTurn } from "./agentTurn";
import { claimSimone, fileSimoneMessage, githubTurnRunning, SIMONE_LEASE_MS, undoDispatchClaim } from "./simone";

export const PROOF_EVERY_MS = 7 * 86_400_000;
export const PROOF_KEY = "agent_lane_proof";

export type LaneProof = "off" | "proven" | "waiting" | "busy" | "started" | "named" | "already_named" | "not_checked";

/** `at`: when the last check turn was made; `task`: its id while unanswered. */
type State = { at?: number; task?: string | null };

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

const save = (env: Env, state: State, now: number) => env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
  .bind(PROOF_KEY, JSON.stringify(state), now).run();

/** The miss, on Simone's list. The turn is filed first: a failed write is tried again, never forgotten. */
async function name(env: Env, at: number, task: string, why: string, now: number): Promise<LaneProof> {
  await env.DB.prepare(`UPDATE tasks SET status = 'cancelled', error = 'NAMED STOP [LANE_PROOF_MISSED]', finished_at = ?
    WHERE id = ? AND status IN ('queued', 'running', 'failed')`).bind(now, task).run();
  await fileSimoneMessage(env, {
    source: "simone_daily",
    lane_missed: 1,
    agent_mac_only: 1, // a text-only cloud answer would close the miss with nothing looked at
    subject: "The GitHub lane for a sleeping Mac did not run",
    body: `NAMED STOP [LANE_PROOF_MISSED]: the weekly check of the GitHub lane (.github/workflows/agent-turn.yml in boss-os) got no answer: ${why}. ` +
      "While this stands, work waits whenever the Mac is asleep or off. Find the cause from the last runs of that workflow and fix what your authority allows. It is checked again in a week. Only write to the owner if nobody but the owner can act.",
  }, `lane-missed:${task}`, now);
  await save(env, { at, task: null }, now);
  console.warn(`NAMED STOP [LANE_PROOF_MISSED] ${why}`);
  return "named";
}

async function check(env: Env, now: number, fetchImpl: typeof fetch): Promise<LaneProof> {
  if (statusOf("Simone") === "off" || await operatingStopped(env.DB)) return "off";
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(PROOF_KEY).first<{ value: string }>();
  const state: State = row ? JSON.parse(row.value) as State : {};
  // Her Mac and the text-only cloud claim take the dispatch mark off, so only a GitHub run's reply carries it.
  const proof = await env.DB.prepare(`SELECT id FROM tasks WHERE employee_id = 'emp_chief' AND status = 'done' AND finished_at > ?
    AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_dispatch') END IS NOT NULL LIMIT 1`)
    .bind(now - PROOF_EVERY_MS).first();
  if (proof) {
    // A check turn still waiting when real work proved the lane is nobody's to do.
    if (state.task) {
      await env.DB.prepare("UPDATE tasks SET status = 'cancelled', error = 'LANE_ALREADY_PROVEN', finished_at = ? WHERE id = ? AND status IN ('queued', 'failed')")
        .bind(now, state.task).run();
      await save(env, { at: state.at, task: null }, now);
    }
    return "proven";
  }

  if (state.task) {
    const turn = await env.DB.prepare("SELECT status, error FROM tasks WHERE id = ?").bind(state.task)
      .first<{ status: string; error: string | null }>();
    if (turn?.status !== "done") {
      const open = turn?.status === "queued" || turn?.status === "running";
      if (open && now - (state.at ?? 0) < SIMONE_LEASE_MS) return "waiting";
      const why = !turn ? "the check turn is gone" : `the check turn was ${turn.status}${turn.error ? ` (${turn.error})` : ""} with no reply`;
      return name(env, state.at ?? now, state.task, why, now);
    }
  }
  if (state.at && now - state.at < PROOF_EVERY_MS) return "already_named";

  if (await githubTurnRunning(env, now)) return "busy";
  const id = await fileSimoneMessage(env, {
    source: "simone_daily",
    lane_proof: 1,
    subject: "Weekly check of the GitHub lane",
    body: "This turn only proves that a GitHub run can do work while the Mac sleeps. Call the duties tool once, then reply with one short line.",
  }, `lane-proof:${day(now)}`, now);
  await save(env, { at: now, task: id }, now);
  if (!canDispatch(env)) return name(env, now, id, "there is no credential to start a run with", now);
  const started = await startFailoverTurn(env, {
    agent: "simone",
    busy: async () => false,
    claim: (turn) => claimSimone(env, now, false, turn, false, false, id),
    undo: (taskId, lease) => undoDispatchClaim(env, taskId, lease),
    whenFailed: "the weekly lane check is named to Simone",
  }, now, fetchImpl);
  return started === "dispatched" ? "started" : name(env, now, id, "GitHub did not start the run", now);
}

export async function checkGithubLane(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<LaneProof> {
  try {
    return await check(env, now, fetchImpl);
  } catch (e) {
    console.error(`NAMED STOP [LANE_PROOF_NOT_CHECKED] ${e instanceof Error ? e.message : String(e)}`);
    return "not_checked";
  }
}
