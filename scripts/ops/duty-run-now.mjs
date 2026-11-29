#!/usr/bin/env node
/**
 * RUN ONE DUTY NOW, AS TEAM → DUTIES DOES, AND SAY WHAT HAPPENED (29 Nov 2026).
 *
 * A repair that ends "then run the duty again from Team → Duties" is a recorded command, not a
 * sentence. This posts to the same /api/boss/duties/:id/run-now the button posts to, then reads the
 * duty's recorded outcome back from /api/boss/duties/runs and prints it.
 *
 *   npm run duty:run-now -- duty_invitations          (the vault injects BOSS_PASSCODE)
 *
 * Exits: 0 the duty ran ok · 3 NAMED STOP [DUTY_FAILED_WITH_REASON] it failed and the record names
 * Google's (or the duty's) own reason · 2 NAMED STOP [DUTY_CAUSE_NOT_NAMED] it failed with a bare
 * status, or no outcome was recorded · 4 no passcode · 5 refused by the API.
 * RULE 0: never exit 0 without a fresh "ok" outcome on the duty row.
 */
const ORIGIN = process.env.BOSS_ORIGIN ?? "https://boss.sequoiataylor.com";

/** A failure line that is a bare status ("Gmail answered 400") names no cause. */
export function namesCause(reason) {
  const r = String(reason ?? "");
  if (!r.trim()) return false;
  return !/answered \d{3}\)?(?:\s*[;—)]|$)/.test(r) || /answered \d{3}: \S/.test(r);
}

async function main() {
  const id = process.argv[2];
  if (!id || !/^duty_[a-z0-9_]+$/.test(id)) { console.error("usage: duty-run-now.mjs <duty id>"); process.exit(1); }
  if (!process.env.BOSS_PASSCODE) { console.error("NAMED STOP [NO_PASSCODE] run through the vault: npm run duty:run-now -- <duty id>"); process.exit(4); }
  const unlock = await fetch(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE }) });
  if (!unlock.ok) { console.error(`NAMED STOP [UNLOCK_REFUSED] Boss OS refused the passcode (${unlock.status})`); process.exit(5); }
  const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];
  const started = Date.now();
  const res = await fetch(`${ORIGIN}/api/boss/duties/${encodeURIComponent(id)}/run-now`, { method: "POST", headers: { cookie } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { console.error(`NAMED STOP [RUN_NOW_REFUSED] ${res.status}: ${JSON.stringify(body).slice(0, 300)}`); process.exit(5); }
  const data = body.data ?? body;
  console.log(`run-now: fired=${data.fired} ${data.reason ? `reason=${String(data.reason).slice(0, 400)}` : ""}`);
  const runs = await fetch(`${ORIGIN}/api/boss/duties/runs`, { headers: { cookie } }).then((r) => r.json()).catch(() => ({}));
  const row = ((runs.data ?? runs).duties ?? []).find((d) => d.id === id);
  if (!row || !row.last_outcome_at || row.last_outcome_at < started - 1000) {
    console.error(`NAMED STOP [DUTY_CAUSE_NOT_NAMED] ${id} recorded no outcome for this run`);
    process.exit(2);
  }
  console.log(`${id}: ${row.last_outcome} at ${new Date(row.last_outcome_at).toISOString()}${row.last_failure_reason ? ` — ${row.last_failure_reason}` : ""}`);
  if (row.last_outcome === "ok") return;
  if (namesCause(row.last_failure_reason)) { console.error(`NAMED STOP [DUTY_FAILED_WITH_REASON] ${row.last_failure_reason}`); process.exit(3); }
  console.error(`NAMED STOP [DUTY_CAUSE_NOT_NAMED] the failure carries no reason: ${row.last_failure_reason}`);
  process.exit(2);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e?.stack ?? e); process.exit(1); });
