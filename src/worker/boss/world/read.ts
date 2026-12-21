/**
 * THE WORLD PAGE'S READER. Read only: every statement here is a SELECT, and every source is read on its own,
 * so one that fails is "not read" with its reason (shared/boss/world/world.mjs) and the others still show.
 * Which table each number comes from is listed in docs/boss/FEATURE_RULES.md, "World".
 */
import type { Env } from "../env";
import { buildTodayList } from "../today/list";
import { measuredSeats } from "../agents/measured";
import { latestReadings } from "../routes/growth";
import { dayIdInZone } from "../../../shared/boss/timezone";
import manifest from "../../../shared/boss/scorecard/manifest.json";
import { summarize } from "../../../shared/boss/growth/scoreboard.mjs";
import { heldDutyIds } from "../../../shared/boss/schedule/heldDuties.mjs";
import { BUSINESS_MAP } from "../../../shared/boss/businessMap.mjs";
import { plainFault, plainVerdict, withoutCodes } from "../../../shared/boss/world/plainWords.mjs";
import { buildWorld, DAY, ageWords, type Read } from "../../../shared/boss/world/world.mjs";

const HELD = heldDutyIds();

async function read<T>(fn: () => Promise<{ at: number; data: T }>): Promise<Read<T>> {
  try { const r = await fn(); return { ok: true, at: r.at, data: r.data }; }
  catch (e) { return { ok: false, reason: String((e as Error)?.message ?? e).slice(0, 160) }; }
}

export async function readWorld(env: Env, now = Date.now()) {
  const today = dayIdInZone(now);
  const db = env.DB;

  const lastHere = await read(async () => {
    const r = await db.prepare(`SELECT MAX(last_at) AS at FROM practice_engagement WHERE kind = 'app_open' AND day_id < ?`).bind(today).first<{ at: number | null }>();
    return { at: now, data: { at: r?.at ?? null } };
  });
  const since = lastHere.ok ? lastHere.data.at : null;

  const todayR = await read(async () => {
    const l = await buildTodayList(env, now);
    return { at: now, data: { needs_you: l.needs_you, // Every item the count counts: today's rows, then what is carried over, newest first.
      items: [...l.rows.filter((r) => r.needs_you).map((r) => ({ title: r.title, href: r.open?.href ?? null })), ...[...l.waiting].sort((a, b) => a.days - b.days).map((x) => ({ title: x.title, href: x.href }))] } };
  });

  const runs = await read(async () => {
    const [recent, sinceRuns, failed] = await db.batch([
      db.prepare(
        `SELECT d.employee_id AS emp, r.duty_id AS duty, r.outcome AS outcome, COUNT(*) AS n, MAX(r.finished_at) AS newest
           FROM duty_runs r JOIN standing_duties d ON d.id = r.duty_id
          WHERE r.finished_at >= ? AND d.removed_at IS NULL GROUP BY d.employee_id, r.duty_id, r.outcome`,
      ).bind(now - DAY),
      db.prepare(`SELECT r.duty_id AS duty, r.outcome AS outcome, COUNT(*) AS n FROM duty_runs r WHERE r.finished_at >= ? GROUP BY r.duty_id, r.outcome`).bind(since ?? now),
      db.prepare(
        `SELECT id, name, employee_id, last_failure_reason, last_outcome_at FROM standing_duties
          WHERE last_outcome = 'failed' AND suspended = 0 AND removed_at IS NULL ORDER BY last_outcome_at DESC LIMIT 40`,
      ),
    ]);
    const by: Record<string, { ok: number; failed: number }> = {};
    let ok = 0, bad = 0, newest = 0;
    for (const r of (recent?.results ?? []) as any[]) {
      if (HELD.has(r.duty)) continue;
      const e = (by[r.emp] ??= { ok: 0, failed: 0 });
      if (r.outcome === "ok") { e.ok += r.n; ok += r.n; } else { e.failed += r.n; bad += r.n; }
      newest = Math.max(newest, Number(r.newest ?? 0));
    }
    let sOk = 0, sBad = 0;
    for (const r of (sinceRuns?.results ?? []) as any[]) {
      if (HELD.has(r.duty)) continue;
      if (r.outcome === "ok") sOk += r.n; else sBad += r.n;
    }
    // A duty the business map holds is paused, not failing; its last red run is not a fault.
    const failedDuties = ((failed?.results ?? []) as any[]).filter((d) => !HELD.has(d.id)).slice(0, 12)
      .map((d) => ({ duty: d.id, name: d.name, employee_id: d.employee_id ?? null, reason: d.last_failure_reason ? String(d.last_failure_reason).slice(0, 160) : null, at: d.last_outcome_at ?? null }));
    // The source is as old as its newest run; with no run at all it is as old as nothing could be said, so "not read".
    if (!newest) {
      const any = await db.prepare(`SELECT MAX(finished_at) AS at FROM duty_runs`).first<{ at: number | null }>();
      if (!any?.at) throw new Error("no job run has been reported yet");
      newest = Number(any.at);
    }
    return { at: newest, data: { ok, failed: bad, since_ok: since === null ? undefined : sOk, since_failed: since === null ? undefined : sBad, by_employee: by, failed_duties: failedDuties } };
  });

  const seats = await read(async () => ({ at: now, data: await measuredSeats(env, now) }));

  const growth = await read(async () => {
    const { latest, before, day } = await latestReadings(db);
    if (!day) throw new Error("no growth reading has been recorded yet");
    const board = summarize(manifest, latest, before, today) as any[];
    const brain = new Map(((manifest as any).scoreboard.businesses as any[]).map((b) => [b.key, b.brain]));
    return { at: Date.parse(`${day}T12:00:00Z`), data: { newest_day: day, businesses: board.map((b) => ({ key: b.key, brain: brain.get(b.key) ?? null, state: b.state })) } };
  });

  const health = await read(async () => {
    const rows = (await db.prepare(
      `SELECT state, read_at FROM property_health_readings r
        WHERE read_at = (SELECT MAX(read_at) FROM property_health_readings x WHERE x.property_key = r.property_key AND x.reader = r.reader AND x.target = r.target)`,
    ).all<{ state: string; read_at: number }>()).results ?? [];
    if (!rows.length) throw new Error("no site check has been recorded yet");
    return { at: Math.max(...rows.map((r) => Number(r.read_at))), data: { blocked: rows.filter((r) => r.state === "blocked").length, warn: rows.filter((r) => r.state === "warn").length } };
  });

  const owned = await read(async () => {
    const rows = (await db.prepare(`SELECT id, employee_id FROM standing_duties WHERE removed_at IS NULL`).all<{ id: string; employee_id: string }>()).results ?? [];
    const out: Record<string, { duties: number; held: number }> = {};
    for (const d of rows) { const e = (out[d.employee_id] ??= { duties: 0, held: 0 }); e.duties++; if (HELD.has(d.id)) e.held++; }
    return { at: now, data: out };
  });

  return buildWorld({ now, today: todayR, runs, seats, growth, health, last_here: lastHere, owned } as any, BUSINESS_MAP);
}

/** One employee's office: the live facts the page strip shows. Every list is capped; every read is its own. */
export async function readOffice(env: Env, id: string, now = Date.now()) {
  const db = env.DB;
  const seats = await read(async () => ({ at: now, data: await measuredSeats(env, now) }));
  const seat = seats.ok ? seats.data.find((s: any) => s.id === id) ?? null : null;

  const tasks = await read(async () => {
    const rows = (await db.prepare(
      `SELECT id, title, status, started_at, finished_at, created_at FROM tasks WHERE employee_id = ? ORDER BY COALESCE(finished_at, started_at, created_at) DESC LIMIT 30`,
    ).bind(id).all<any>()).results ?? [];
    return { at: now, data: rows };
  });
  const runs = await read(async () => {
    const rows = (await db.prepare(
      `SELECT d.id AS duty, d.name AS name, r.outcome AS outcome, r.reason AS reason, r.finished_at AS at
         FROM duty_runs r JOIN standing_duties d ON d.id = r.duty_id WHERE d.employee_id = ? ORDER BY r.finished_at DESC LIMIT 3`,
    ).bind(id).all<any>()).results ?? [];
    return { at: now, data: rows };
  });
  const duties = await read(async () => {
    const rows = (await db.prepare(
      `SELECT id, name, last_outcome, last_failure_reason, last_outcome_at FROM standing_duties WHERE employee_id = ? AND removed_at IS NULL AND suspended = 0`,
    ).bind(id).all<any>()).results ?? [];
    return { at: now, data: rows };
  });

  const t = tasks.ok ? tasks.data : null;
  const results = [
    ...(t ?? []).filter((x: any) => x.status === "done" || x.status === "failed").map((x: any) => ({ what: x.title, outcome: x.status === "done" ? "ok" : "failed", at: x.finished_at ?? x.created_at })),
    ...(runs.ok ? runs.data : []).map((x: any) => ({ what: x.name, outcome: x.outcome, at: x.at, reason: x.reason ?? null })),
  ].filter((x) => Number.isFinite(Number(x.at))).sort((a, b) => Number(b.at) - Number(a.at)).slice(0, 3).map((x) => ({ ...x, what: withoutCodes(x.what), age: ageWords(now - Number(x.at)) }));

  const blocked = [
    ...(t ?? []).filter((x: any) => x.status === "awaiting_approval").map((x: any) => ({ what: x.title, why: "Waiting for your approval", unblocks: "you" })),
    ...(duties.ok ? duties.data : []).filter((d: any) => d.last_outcome === "failed" && !HELD.has(d.id)).map((d: any) => ({ what: d.name, why: plainFault(d.last_failure_reason), unblocks: seat?.status === "off" ? "you" : (seat?.name ?? "the owner") })),
  ].slice(0, 6);

  const doing = t ? (t as any[]).filter((x) => x.status === "running").map((x) => ({ what: withoutCodes(x.title), since: ageWords(now - Number(x.started_at ?? x.created_at)) })).slice(0, 3) : null;
  return {
    id, generated_at: now, found: !!seat, seats_read: seats.ok,
    health: seat ? { color: seat.verdict?.color ?? "not read", why: plainVerdict(seat.verdict?.why), source: "Team seats", read_at: now, age: "just now" } : { color: "not read", why: seats.ok ? "this seat is not on the roster" : `not read (${seats.reason})`, source: "Team seats", read_at: null, age: null },
    doing_now: doing === null ? { state: "not read", reason: tasks.ok ? "" : tasks.reason, items: [] } : { state: "read", items: doing },
    last_results: t === null && !runs.ok ? { state: "not read", reason: !tasks.ok ? tasks.reason : "", items: [] } : { state: "read", items: results },
    blocked: !tasks.ok && !duties.ok ? { state: "not read", reason: !tasks.ok ? tasks.reason : "", items: [] } : { state: "read", items: blocked },
    can_change: seat?.status === "off" ? [`Switch ${seat.name} on, the day you pick.`] : [],
  };
}
