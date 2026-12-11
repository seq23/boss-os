/**
 * THE AI KEYS MAP'S PRIVATE HALF (her ask, 11 Dec 2026: a page beside Accounts, checked once a quarter).
 *
 * The public map (src/shared/boss/maps/ai-keys.json) says which key each business uses. What only a
 * live read can know (each key's last 4 characters and what the quarterly probe saw) is written here
 * by the quarterly check (npm run ai-keys:check) on her Mac and read back by the Maps page, both behind the Boss OS
 * sign-in (requireSession, index.ts). Never a key value: a last4 longer than 4 is refused.
 *
 * A REPORT IS WHOLE OR REFUSED (rule 0): every mapped key must have a result, so a run that dropped a
 * key cannot read as "checked". A mismatch (a paid key reading free, a dead key, a mapped key missing
 * from the vault, an AI key in the vault not on the map) writes ONE notice for her per check.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";
import { newId } from "../lib/id";
import map from "../../../shared/boss/maps/ai-keys.json";
import { mismatches, reportProblems, type KeyResult } from "../../../shared/boss/maps/aiKeys.mjs";
import { needsHer } from "../../../shared/boss/mail/noticeGate.mjs";

export const aiKeys = new Hono<{ Bindings: Env; Variables: Vars }>();
const MAP = map as any;

/** The newest check, one row per key, with what it raised. Empty before the first check. */
aiKeys.get("/", async (c) => {
  const last = await c.env.DB
    .prepare(`SELECT check_id, checked_at FROM ai_key_checks ORDER BY checked_at DESC, check_id DESC LIMIT 1`)
    .first<{ check_id: string; checked_at: number }>();
  if (!last) return ok(c, { check_id: null, checked_at: null, rows: [], mismatches: [] });
  const { results } = await c.env.DB
    .prepare(`SELECT name, probe, last4, observed_tier, detail FROM ai_key_checks WHERE check_id = ? ORDER BY name`)
    .bind(last.check_id)
    .all<KeyResult>();
  const rows = results ?? [];
  return ok(c, { check_id: last.check_id, checked_at: last.checked_at, rows, mismatches: mismatches(MAP, rows) });
});

/** The quarterly check reporting what it saw. Whole or refused; one notice when anything is off. */
aiKeys.post("/check", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  const results = body?.results;
  const problems = reportProblems(MAP, results);
  if (problems.length) throw badRequest("The AI keys check was refused", problems.slice(0, 8).join("; "));

  const now = Date.now();
  const checkId = newId("akc");
  const rows = (results as KeyResult[]).map((r) => ({
    name: r.name, probe: r.probe, last4: r.last4 ?? null, observed_tier: r.observed_tier ?? null,
    detail: r.detail == null ? null : String(r.detail).trim().slice(0, 300),
  }));
  await c.env.DB.batch(rows.map((r) => c.env.DB
    .prepare(`INSERT INTO ai_key_checks (check_id, name, checked_at, probe, last4, observed_tier, detail) VALUES (?,?,?,?,?,?,?)`)
    .bind(checkId, r.name, now, r.probe, r.last4, r.observed_tier, r.detail)));

  const off = mismatches(MAP, rows);
  if (off.length) {
    // Names only: the notice may be emailed, so no last 4 characters ride in it.
    const body = [
      `What changed: ${off.length === 1 ? "one AI key" : `${off.length} AI keys`} no longer match the AI keys map.`,
      ...off.map((m) => `${m.name}: ${m.why}.`),
      "Where to look: Boss OS, More, AI keys (beside Accounts).",
    ].join("\n");
    await c.env.DB.prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Toni','ai_key_mismatch',?,?,?,?)`,
    ).bind(newId("tnt"), `ai-keys-${checkId}`, `AI keys: ${off.length} to look at`, body, now, needsHer({ kind: "ai_key_mismatch" }) ? 1 : 0).run();
  }
  return ok(c, { check_id: checkId, checked_at: now, rows: rows.length, mismatches: off });
});
