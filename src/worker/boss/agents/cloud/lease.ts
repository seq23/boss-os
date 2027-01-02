/**
 * One lease per agent for the container, the third place an agent can run: her Mac is first, GitHub second.
 * No new table: one row per agent in duty_claims (0416), taken by one statement. While it is live every
 * other claim door reads it inside its own claim statement (held.ts). A read or write that fails throws,
 * and every caller treats that as "no lease", so nothing runs unleased.
 */
import type { Env } from "../../env";
import { CALL_RUNNING_SQL, CALL_STALE_MS } from "../../growth/noelle";
import { SIMONE, SIMONE_LEASE_MS } from "../simone";
import { leaseKey, NOT_HELD_SQL, notHeld, type Agent } from "./held";

export { leaseKey, type Agent } from "./held";
export const isAgent = (a: unknown): a is Agent => a === "simone" || a === "noelle";

export const LEASE_MS = 10 * 60_000;
export const RENEW_EVERY_MS = 2 * 60_000;
/** A container turn holds an ask this long at most: its later asks wait behind it. */
export const ASK_TURN_MS = 20 * 60_000;

/** A Simone turn already running on her Mac or GitHub (neither holds a row here) keeps the container out. */
const SIMONE_RUNNING = `SELECT 1 FROM tasks WHERE employee_id = ? AND status = 'running' AND started_at > ?
  AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent') END = 'simone'`;

const working = (agent: Agent, now: number): [string, unknown[]] => agent === "simone"
  ? [SIMONE_RUNNING, [SIMONE, now - SIMONE_LEASE_MS]]
  : [CALL_RUNNING_SQL, [now - CALL_STALE_MS]];

/** Nothing is working for this agent and no turn holds its lease, so a container turn could take it now. */
export async function leaseFree(env: Env, agent: Agent, now: number): Promise<boolean> {
  const [running, binds] = working(agent, now);
  return !!(await env.DB.prepare(
    `SELECT 1 AS free WHERE NOT EXISTS (${running}) AND NOT EXISTS (SELECT 1 FROM duty_claims WHERE claim_key = ? AND state = 'claimed')`,
  ).bind(...binds, leaseKey(agent)).first());
}

/**
 * Take the agent's lease for this container turn, or false. An expired lease is not taken over here: it is
 * given back first (reapCloud), so its item is never left behind.
 */
export async function takeLease(env: Env, agent: Agent, turn: string, now: number): Promise<boolean> {
  const [running, binds] = working(agent, now);
  const taken = await env.DB.prepare(
    `INSERT INTO duty_claims (claim_key, duty_id, local_job, period, runner, state, claimed_at, expires_at, attempts)
     SELECT ?, 'agent-lease', ?, 0, 'cloud', 'claimed', ?, ?, 1 WHERE NOT EXISTS (${running})
     ON CONFLICT(claim_key) DO UPDATE SET local_job = excluded.local_job, runner = excluded.runner, state = 'claimed',
       claimed_at = excluded.claimed_at, expires_at = excluded.expires_at, settled_at = NULL, attempts = duty_claims.attempts + 1
      WHERE duty_claims.state != 'claimed'`,
  ).bind(leaseKey(agent), turn, now, now + LEASE_MS, ...binds).run();
  return taken.meta.changes > 0;
}

/**
 * Keep a lease this turn still has. False means it is lost: stop work. Also false once the next check would fall
 * past the turn's 20 minutes, so a working container stops by then and its ask is given back. An ask stopped
 * that way is marked `agent_capped`: her next try at it is the text answer's, not another container's (simone.ts).
 */
export async function renewLease(db: D1Database, agent: Agent, turn: string, now: number): Promise<boolean> {
  const oldest = now + RENEW_EVERY_MS - ASK_TURN_MS;
  const kept = await db.prepare(
    `UPDATE duty_claims SET expires_at = ? WHERE claim_key = ? AND local_job = ? AND state = 'claimed' AND expires_at > ? AND claimed_at >= ?`,
  ).bind(now + LEASE_MS, leaseKey(agent), turn, now, oldest).run();
  if (kept.meta.changes > 0) return true;
  // Only a live lease refused for its age: a lost lease marks nothing. A mark that cannot be written still stops.
  await db.prepare(
    `UPDATE tasks SET input = json_set(input, '$.agent_capped', ?) WHERE status = 'running'
       AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_dispatch') END = ?
       AND EXISTS (SELECT 1 FROM duty_claims WHERE claim_key = ? AND local_job = ? AND state = 'claimed' AND expires_at > ? AND claimed_at < ?)`,
  ).bind(now, turn, leaseKey(agent), turn, now, oldest).run().catch(() => {});
  return false;
}

/** Let go of a lease this turn has; another turn's row is never touched. */
export async function releaseLease(db: D1Database, agent: Agent, turn: string, now: number): Promise<boolean> {
  const done = await db.prepare(
    `UPDATE duty_claims SET state = 'released', settled_at = ? WHERE claim_key = ? AND local_job = ? AND state = 'claimed'`,
  ).bind(now, leaseKey(agent), turn).run();
  return done.meta.changes > 0;
}

/** A live container turn has this agent, so her Mac is told she is busy. */
export async function containerHolds(db: D1Database, agent: Agent, now = Date.now()): Promise<boolean> {
  return !(await db.prepare(`SELECT 1 AS free WHERE ${NOT_HELD_SQL}`).bind(...notHeld(agent, now, null)).first());
}

export async function leaseRow(db: D1Database, agent: Agent) {
  return db.prepare(`SELECT local_job AS holder, runner, state, expires_at FROM duty_claims WHERE claim_key = ?`)
    .bind(leaseKey(agent)).first<{ holder: string; runner: string; state: string; expires_at: number }>();
}
