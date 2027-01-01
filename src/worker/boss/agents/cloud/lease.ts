/**
 * One shared lease per agent, so her Mac and the cloud runner never work the same agent at once.
 * No new table: one row per agent in duty_claims (0416), taken by one statement. A read or write that
 * fails throws, and every caller treats that as "no lease", so nothing runs unleased.
 */
import type { Env } from "../../env";
import { getSetting } from "../../lib/settings";
import { SIMONE, SIMONE_LEASE_MS } from "../simone";

export type Agent = "simone" | "noelle";
export type Runner = "mac" | "cloud";
export const isAgent = (a: unknown): a is Agent => a === "simone" || a === "noelle";

export const LEASE_MS = 10 * 60_000;
export const RENEW_EVERY_MS = 2 * 60_000;

/** `agents_first_place`: cloud only when it says so; absent or anything else is the Mac. */
export const PLACE_KEY = "agents_first_place";
export async function firstPlace(db: D1Database): Promise<Runner> {
  return (await getSetting(db, PLACE_KEY)) === "cloud" ? "cloud" : "mac";
}

export const leaseKey = (agent: Agent) => `agent-lease@${agent}`;

/** A Simone turn already running anywhere (a Mac run holds no row here) keeps the cloud out. */
const SIMONE_RUNNING = `SELECT 1 FROM tasks WHERE employee_id = ?6 AND status = 'running' AND started_at > ?7
  AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent') END = 'simone'`;

/**
 * Take the agent's lease for `holder`, or false. An expired cloud lease is not taken over here: it is
 * given back first (reapCloud), so its item is never left behind.
 */
export async function takeLease(env: Env, agent: Agent, holder: string, runner: Runner, now: number, ttl = LEASE_MS): Promise<boolean> {
  const guarded = agent === "simone" && runner === "cloud";
  const taken = await env.DB.prepare(
    `INSERT INTO duty_claims (claim_key, duty_id, local_job, period, runner, state, claimed_at, expires_at, attempts)
     SELECT ?1, 'agent-lease', ?2, 0, ?3, 'claimed', ?4, ?5, 1
      WHERE ${guarded ? `NOT EXISTS (${SIMONE_RUNNING})` : "1 = 1"}
     ON CONFLICT(claim_key) DO UPDATE SET local_job = excluded.local_job, runner = excluded.runner, state = 'claimed',
       claimed_at = excluded.claimed_at, expires_at = excluded.expires_at, settled_at = NULL, attempts = duty_claims.attempts + 1
      WHERE duty_claims.state != 'claimed' OR (duty_claims.runner = 'mac' AND duty_claims.expires_at <= ?4)`,
  ).bind(leaseKey(agent), holder, runner, now, now + ttl, ...(guarded ? [SIMONE, now - SIMONE_LEASE_MS] : [])).run();
  return taken.meta.changes > 0;
}

/** Keep a lease this holder still has. False means it is lost: stop work. */
export async function renewLease(db: D1Database, agent: Agent, holder: string, now: number): Promise<boolean> {
  const kept = await db.prepare(
    `UPDATE duty_claims SET expires_at = ? WHERE claim_key = ? AND local_job = ? AND state = 'claimed' AND expires_at > ?`,
  ).bind(now + LEASE_MS, leaseKey(agent), holder, now).run();
  return kept.meta.changes > 0;
}

/** Let go of a lease this holder has; another holder's row is never touched. */
export async function releaseLease(db: D1Database, agent: Agent, holder: string, now: number): Promise<boolean> {
  const done = await db.prepare(
    `UPDATE duty_claims SET state = 'released', settled_at = ? WHERE claim_key = ? AND local_job = ? AND state = 'claimed'`,
  ).bind(now, leaseKey(agent), holder).run();
  return done.meta.changes > 0;
}

export async function leaseRow(db: D1Database, agent: Agent) {
  return db.prepare(`SELECT local_job AS holder, runner, state, expires_at FROM duty_claims WHERE claim_key = ?`)
    .bind(leaseKey(agent)).first<{ holder: string; runner: Runner; state: string; expires_at: number }>();
}
