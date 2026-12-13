import { AppError, badRequest, notFound } from "../lib/http";
import { dayIdInZone } from "../../../shared/boss/timezone";
import { BUSINESS_MAP } from "../../../shared/boss/businessMap.mjs";
import { FOCUS } from "../../../shared/boss/growth/roster.mjs";
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";
import { getSetting } from "../lib/settings";
import { operatingStopped } from "../lib/operatingStop";

export const PRUNE_DAYS = 56;
const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_KINDS = new Set(["order", "test", "strategy"]);
const MACHINE_STATES = new Set(["running", "done", "refused"]);
const OWNER_STATES = new Set(["stopped", "planned"]);
const MAX_ITEMS = 200;

export interface NoellePlanItem {
  id: string;
  week: string;
  business: string;
  label: string;
  is_focus: boolean;
  kind: "order" | "test" | "strategy";
  channel: string | null;
  engine: string | null;
  what: string;
  count: number;
  scheduled_day: string | null;
  meta: Record<string, unknown>;
  status: "planned" | "running" | "done" | "stopped" | "refused";
  status_why: string | null;
  owner_note: string | null;
  owner_at: number | null;
  created_at: number;
  updated_at: number;
}

/** The Monday (YYYY-MM-DD) of a Central day's week. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Cutoff week (YYYY-MM-DD): rows older than 8 weeks (56 days) are auto-pruned on publish. */
export function pruneCutoff(now = Date.now()): string {
  return dayIdInZone(now - PRUNE_DAYS * DAY_MS);
}

function parseMeta(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch { /* fallback */ }
  }
  return {};
}

function toItem(row: any): NoellePlanItem {
  return {
    id: String(row.id),
    week: String(row.week),
    business: String(row.business),
    label: String(row.label),
    is_focus: Boolean(row.is_focus),
    kind: row.kind,
    channel: row.channel ?? null,
    engine: row.engine ?? null,
    what: String(row.what),
    count: Number(row.count ?? 1),
    scheduled_day: row.scheduled_day ?? null,
    meta: parseMeta(row.meta),
    status: row.status,
    status_why: row.status_why ?? null,
    owner_note: row.owner_note ?? null,
    owner_at: row.owner_at != null ? Number(row.owner_at) : null,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

function growthBusinesses(): { focusKeys: string[]; autopilotKeys: string[]; labels: Record<string, string> } {
  const focusSet = new Set<string>(FOCUS);
  const labels: Record<string, string> = {};
  const autopilotKeys: string[] = [];
  const add = (key: string, label: string, status?: string) => {
    if (!key) return;
    const clean = String(label || key).replace(/\s*\(.*$/, "").trim();
    labels[key] = clean;
    if (!focusSet.has(key) && status === "live" && !autopilotKeys.includes(key)) {
      autopilotKeys.push(key);
    }
  };
  for (const b of (BUSINESS_MAP as any)?.businesses ?? []) {
    if (b.playbook || b.lead === "Noelle") add(b.key, b.label, b.status);
    for (const u of b.units ?? []) {
      if (u.playbook || u.lead === "Noelle") add(u.key, u.label, u.status ?? b.status);
    }
  }
  return { focusKeys: [...FOCUS], autopilotKeys, labels };
}

/**
 * POST /noelle/plan (machine token):
 * Upserts a week's planned orders/tests/strategy idempotently on `id`.
 * NEVER overwrites `status = 'stopped'` or any existing `owner_note` / `owner_at`.
 * Auto-prunes rows older than 56 days (8 weeks) on every publish.
 */
export async function publishPlan(db: D1Database, body: any, now = Date.now()) {
  const week = typeof body?.week === "string" && DAY_RE.test(body.week) ? body.week : null;
  if (!week) throw badRequest("Send a valid week (YYYY-MM-DD)");
  if (!Array.isArray(body?.items)) throw badRequest("Send { week, items: [...] }");
  if (body.items.length > MAX_ITEMS) throw badRequest("Too many plan items", `At most ${MAX_ITEMS}.`);

  const focusSet = new Set<string>(FOCUS);
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < body.items.length; i++) {
    const raw = body.items[i];
    if (!raw || typeof raw !== "object") throw badRequest(`Item ${i} is not an object`);
    const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 120) : "";
    if (!id) throw badRequest(`Item ${i} needs a non-empty id`);
    const business = typeof raw.business === "string" ? raw.business.trim().slice(0, 80) : "";
    if (!business) throw badRequest(`Item ${id} needs a business key`);
    const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 120) : business;
    const isFocus = raw.is_focus === undefined ? (focusSet.has(business) ? 1 : 0) : (raw.is_focus ? 1 : 0);
    const kind = String(raw.kind ?? "");
    if (!VALID_KINDS.has(kind)) throw badRequest(`Item ${id} has invalid kind "${kind}"`, "Use order, test, or strategy.");
    const what = typeof raw.what === "string" ? raw.what.trim().slice(0, 1000) : "";
    if (!what) throw badRequest(`Item ${id} needs a non-empty what`);
    const channel = typeof raw.channel === "string" && raw.channel.trim() ? raw.channel.trim().slice(0, 80) : null;
    const engine = typeof raw.engine === "string" && raw.engine.trim() ? raw.engine.trim().slice(0, 80) : null;
    const count = Number.isInteger(raw.count) && raw.count >= 1 ? Math.min(raw.count, 500) : 1;
    const scheduledDay = typeof raw.scheduled_day === "string" && DAY_RE.test(raw.scheduled_day) ? raw.scheduled_day : null;
    const meta = JSON.stringify(parseMeta(raw.meta)).slice(0, 4000);
    const statusWhy = typeof raw.status_why === "string" && raw.status_why.trim() ? raw.status_why.trim().slice(0, 400) : null;

    stmts.push(
      db.prepare(
        `INSERT INTO noelle_plan_items (
           id, week, business, label, is_focus, kind, channel, engine, what, count, scheduled_day, meta, status, status_why, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           week = excluded.week,
           business = excluded.business,
           label = excluded.label,
           is_focus = excluded.is_focus,
           kind = excluded.kind,
           channel = excluded.channel,
           engine = excluded.engine,
           what = excluded.what,
           count = excluded.count,
           scheduled_day = excluded.scheduled_day,
           meta = excluded.meta,
           status = CASE WHEN noelle_plan_items.status = 'stopped' THEN 'stopped' ELSE noelle_plan_items.status END,
           status_why = CASE WHEN noelle_plan_items.status = 'stopped' THEN noelle_plan_items.status_why ELSE excluded.status_why END,
           updated_at = excluded.updated_at`,
      ).bind(id, week, business, label, isFocus, kind, channel, engine, what, count, scheduledDay, meta, statusWhy, now, now),
    );
  }

  if (stmts.length) await db.batch(stmts);
  const cutoff = pruneCutoff(now);
  const prune = await db.prepare(`DELETE FROM noelle_plan_items WHERE week < ?`).bind(cutoff).run();
  return { week, saved: stmts.length, pruned: Number(prune.meta?.changes ?? 0), cutoff };
}

/**
 * GET /noelle/plan?week=YYYY-MM-DD[&business=...] (machine token):
 * Returns the week's plan items (including `status` and `owner_note`) for Noelle's pre-execution check.
 */
export async function listPlanForNoelle(db: D1Database, opts: { week?: string; business?: string }, now = Date.now()) {
  let week = opts.week && DAY_RE.test(opts.week) ? opts.week : null;
  if (!week) {
    const top = await db.prepare(`SELECT MAX(week) AS week FROM noelle_plan_items`).first<{ week: string | null }>();
    week = top?.week ?? mondayOf(dayIdInZone(now));
  }
  const business = opts.business?.trim() || null;
  const rows = business
    ? (await db.prepare(`SELECT * FROM noelle_plan_items WHERE week = ? AND business = ? ORDER BY is_focus DESC, kind ASC, scheduled_day ASC, id ASC`).bind(week, business).all<any>()).results ?? []
    : (await db.prepare(`SELECT * FROM noelle_plan_items WHERE week = ? ORDER BY is_focus DESC, business ASC, kind ASC, scheduled_day ASC, id ASC`).bind(week).all<any>()).results ?? [];
  return { week, items: rows.map(toItem) };
}

/**
 * PATCH /noelle/plan/:id/state (machine token):
 * Transitions planned -> running -> done | refused.
 * Atomic fail-closed guard: WHERE id = ? AND status != 'stopped'.
 * Returns HTTP 409 { error: "ITEM_STOPPED" } if stopped by the owner.
 */
export async function transitionPlanItemState(db: D1Database, id: string, body: any, now = Date.now()) {
  const status = String(body?.status ?? "");
  if (!MACHINE_STATES.has(status)) {
    throw badRequest("Invalid state transition", "Send { status: 'running' | 'done' | 'refused', status_why? }.");
  }
  const why = typeof body?.status_why === "string" && body.status_why.trim() ? body.status_why.trim().slice(0, 400) : null;

  const res = await db.prepare(
    `UPDATE noelle_plan_items
        SET status = ?, status_why = COALESCE(?, status_why), updated_at = ?
      WHERE id = ? AND status != 'stopped'`,
  ).bind(status, why, now, id).run();

  if (!res.meta?.changes) {
    const existing = await db.prepare(`SELECT id, status, owner_note FROM noelle_plan_items WHERE id = ?`).bind(id).first<any>();
    if (!existing) throw notFound("Plan item not found");
    if (existing.status === "stopped") {
      throw new AppError(409, "ITEM_STOPPED", existing.owner_note ? `Owner note: ${existing.owner_note}` : "Stopped by the owner.");
    }
    throw new AppError(409, "ITEM_NOT_UPDATED");
  }

  const updated = await db.prepare(`SELECT * FROM noelle_plan_items WHERE id = ?`).bind(id).first<any>();
  return toItem(updated);
}

/**
 * GET /plan?week=YYYY-MM-DD (owner session):
 * Returns { week, weeks, control, items, focusKeys, autopilotKeys, labels }.
 */
export async function getOwnerPlanView(db: D1Database, opts: { week?: string }, now = Date.now()) {
  const weeksRows = (await db.prepare(`SELECT DISTINCT week FROM noelle_plan_items ORDER BY week DESC LIMIT 12`).all<{ week: string }>()).results ?? [];
  const weeks = weeksRows.map((r) => r.week);
  const requested = opts.week && DAY_RE.test(opts.week) ? opts.week : null;
  const week = requested ?? weeks[0] ?? mondayOf(dayIdInZone(now));

  const rows = (await db.prepare(
    `SELECT * FROM noelle_plan_items WHERE week = ? ORDER BY is_focus DESC, business ASC, kind ASC, scheduled_day ASC, id ASC`,
  ).bind(week).all<any>()).results ?? [];
  const items = rows.map(toItem);

  const rawControl = await getSetting(db, NOELLE_CONTROL_KEY);
  const control = (await operatingStopped(db))
    ? { ...readControl(rawControl), state: "stopped", why: "Boss OS operations are paused by the owner" }
    : readControl(rawControl);

  const { focusKeys, autopilotKeys, labels } = growthBusinesses();
  for (const item of items) {
    if (!labels[item.business]) labels[item.business] = item.label;
    if (!focusKeys.includes(item.business) && !autopilotKeys.includes(item.business)) {
      autopilotKeys.push(item.business);
    }
  }

  return { week, weeks, control, items, focusKeys, autopilotKeys, labels };
}

/**
 * PATCH /plan/:id (owner session):
 * Updates status ("stopped" | "planned") and/or owner_note.
 */
export async function updateOwnerPlanItem(db: D1Database, id: string, body: any, now = Date.now()) {
  if (!body || typeof body !== "object") throw badRequest("Send { status?, owner_note? }");
  const hasStatus = body.status !== undefined;
  const hasNote = body.owner_note !== undefined;
  if (!hasStatus && !hasNote) throw badRequest("Send status or owner_note");

  let nextStatus: string | undefined;
  if (hasStatus) {
    const s = String(body.status);
    if (!OWNER_STATES.has(s)) throw badRequest("Invalid owner status", "Use 'stopped' or 'planned'.");
    nextStatus = s;
  }

  let nextNote: string | null | undefined;
  if (hasNote) {
    if (body.owner_note === null) nextNote = null;
    else if (typeof body.owner_note === "string") nextNote = body.owner_note.trim().slice(0, 2000) || null;
    else throw badRequest("owner_note must be a string or null");
  }

  const existing = await db.prepare(`SELECT * FROM noelle_plan_items WHERE id = ?`).bind(id).first<any>();
  if (!existing) throw notFound("Plan item not found");
  if (nextStatus && existing.status === "done") {
    throw new AppError(409, "Completed items cannot be stopped or resumed");
  }

  const finalStatus = nextStatus ?? existing.status;
  const finalNote = hasNote ? nextNote : existing.owner_note;
  await db.prepare(
    `UPDATE noelle_plan_items
        SET status = ?, owner_note = ?, owner_at = ?, updated_at = ?
      WHERE id = ?`,
  ).bind(finalStatus, finalNote, now, now, id).run();

  const updated = await db.prepare(`SELECT * FROM noelle_plan_items WHERE id = ?`).bind(id).first<any>();
  return toItem(updated);
}
