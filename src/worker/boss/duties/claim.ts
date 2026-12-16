/**
 * ONE ERRAND, ONE RUNNER (16 Dec 2026, her decision on Simone's cloud runner: "cloud first, with the Mac job kept
 * as backup ... a per-errand claim, so the Mac and the cloud never both run the same errand").
 *
 * A duty that has two runners (a cloud container row whose Schedule row names its kept Mac plist as
 * `trigger.backup_launchd`) asks here, through `duty-run.sh --claim <mac|cloud>`, before it runs. The errand is the
 * duty and the period it owes right now: its `next_due_at`, read through the one clock door (`effectiveNextDue`).
 * A run that works moves `next_due_at`, so the next period is a new key and nothing ever has to be cleared.
 *
 * ONE STATEMENT DECIDES. The claim is a single `INSERT ... ON CONFLICT DO UPDATE ... WHERE`: a new key is taken; an
 * existing key is taken again only when it was released (the other runner failed or said NAMED WAIT) or its claim
 * has expired (the claimant died without saying). Two claimants at the same instant: SQLite runs one statement at a
 * time, so exactly one sees a change.
 *
 * HOW IT ENDS. ok → done (the period is over). failed or NAMED WAIT → released, so the backup can take it. A claim
 * whose runner no longer holds it (it expired and the other side took it) is left as it is: the late report still
 * records the run against the duty, it just no longer decides the claim.
 *
 * Tests: tests/boss/dutyClaim.test.ts (the SQL over the real migration), tests/dutyClaimWrapper.test.ts (duty-run.sh).
 */
import type { Env } from "../env";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { claimTtlMinutes, CLAIM_RUNNERS } from "../../../shared/boss/schedule/runner.mjs";
import { badRequest } from "../lib/http";
import { effectiveNextDue } from "./clock";

export type ClaimRunner = "mac" | "cloud";
export const isClaimRunner = (v: unknown): v is ClaimRunner => typeof v === "string" && (CLAIM_RUNNERS as readonly string[]).includes(v);

/** The errand's key: the duty and the period it owes. A duty with no clock yet owes period 0. Pure. */
export const claimKey = (dutyId: string, period: number | null) => `${dutyId}@${period ?? 0}`;

export type ClaimResult =
  | { claimed: true; key: string; duty_id: string; runner: ClaimRunner; period: number; expires_at: number; attempts: number }
  | { claimed: false; key: string; duty_id: string; runner: ClaimRunner; held_by: ClaimRunner; state: "claimed" | "done"; since: number; expires_at: number };

/** The one duty a script names, or a refusal by name (the same join /ran and /brief make). */
async function dutyFor(env: Env, localJob: string) {
  const rows = (await env.DB.prepare(
    `SELECT id, local_hour, local_minute, timezone, cadence, weekday, weekdays, next_due_at, last_run_at, created_at, suspended, removed_at
       FROM standing_duties WHERE json_extract(task_input, '$.local_job') = ?`,
  ).bind(localJob).all<any>()).results ?? [];
  if (rows.length === 0) throw badRequest(`No standing duty names "${localJob}" as its local job`, "Refused rather than guessed at.");
  if (rows.length > 1) throw badRequest(`${rows.length} duties name "${localJob}" as their local job`, `They are: ${rows.map((r: any) => r.id).join(", ")}.`);
  return rows[0];
}

/** Take this period of the duty for `runner`, or say who holds it. Exactly one statement decides. */
export async function claimErrand(env: Env, localJob: string, runner: ClaimRunner, now = Date.now(), manifest: unknown = schedule): Promise<ClaimResult> {
  if (!isClaimRunner(runner)) throw badRequest(`"${String(runner)}" is not a runner`, "One of: mac, cloud.");
  const duty = await dutyFor(env, localJob);
  const period = Number((await effectiveNextDue(env, duty, now)) ?? 0);
  const key = claimKey(duty.id, period);
  const expiresAt = now + claimTtlMinutes(manifest, duty.id) * 60_000;
  const r = await env.DB.prepare(
    `INSERT INTO duty_claims (claim_key, duty_id, local_job, period, runner, state, claimed_at, expires_at, attempts)
     VALUES (?1, ?2, ?3, ?4, ?5, 'claimed', ?6, ?7, 1)
     ON CONFLICT(claim_key) DO UPDATE SET runner = excluded.runner, state = 'claimed', claimed_at = excluded.claimed_at,
       expires_at = excluded.expires_at, settled_at = NULL, outcome = NULL, attempts = duty_claims.attempts + 1
      WHERE duty_claims.state = 'released' OR (duty_claims.state = 'claimed' AND duty_claims.expires_at <= ?6)`,
  ).bind(key, duty.id, localJob, period, runner, now, expiresAt).run();
  const row = await env.DB.prepare(`SELECT runner, state, claimed_at, expires_at, attempts FROM duty_claims WHERE claim_key = ?`).bind(key).first<any>();
  if ((r.meta?.changes ?? 0) > 0) {
    return { claimed: true, key, duty_id: duty.id, runner, period, expires_at: expiresAt, attempts: Number(row?.attempts ?? 1) };
  }
  return {
    claimed: false, key, duty_id: duty.id, runner, held_by: row?.runner, state: row?.state === "done" ? "done" : "claimed",
    since: Number(row?.claimed_at ?? 0), expires_at: Number(row?.expires_at ?? 0),
  };
}

/**
 * End a claim: ok → done; failed or wait → released (the other runner may take the period). Only the runner that
 * holds a live claim can end it. Returns whether a claim was changed.
 */
export async function settleErrand(env: Env, key: string, runner: ClaimRunner, outcome: "ok" | "failed" | "wait", now = Date.now()): Promise<boolean> {
  if (!isClaimRunner(runner)) throw badRequest(`"${String(runner)}" is not a runner`, "One of: mac, cloud.");
  const state = outcome === "ok" ? "done" : "released";
  const r = await env.DB.prepare(
    `UPDATE duty_claims SET state = ?1, outcome = ?2, settled_at = ?3 WHERE claim_key = ?4 AND runner = ?5 AND state = 'claimed'`,
  ).bind(state, outcome, now, key, runner).run();
  return (r.meta?.changes ?? 0) > 0;
}
