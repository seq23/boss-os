/**
 * The add-only write to live data: Simone's (audit F4, 25 Dec 2026), and Noelle's since 26 Dec 2026.
 *
 * THE LIST IS THE BOUNDARY. `ADDABLE` names every table and every column she may fill; a record or a
 * column that is not on it is refused by name. The only SQL here is INSERT: nothing is updated or
 * deleted, so a wrong row is pulled back through Decided for you, never overwritten. Every row and its
 * audit line (actor: whoever added it) are one batch, and the INSERT only lands while that agent may still act.
 * A person is always `private`; no LP, deal, money or outreach table is on the list.
 */
import type { Env } from "../env";
import { newId } from "../lib/id";
import { auditOfPrevious } from "../lib/audit";
import { readJsonObject } from "../router/types";
import { ORG_KINDS } from "../routes/relationships";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { dayOf } from "../../../shared/boss/schedule/clock.mjs";


/** record → the table it lands in, the fields it must have and the fields it may have. */
export const ADDABLE = Object.freeze({
  organization: { table: "organizations", needs: ["name"], may: ["kind", "domain", "notes"] },
  person: { table: "people", needs: ["full_name"], may: ["role", "organization_id", "email"] },
  follow_up: { table: "follow_ups", needs: ["person_id", "title", "due"], may: ["owner"] },
} as const);
type Kind = keyof typeof ADDABLE;

const BOUNDS: Record<string, number> = { name: 200, kind: 40, domain: 200, notes: 2000, full_name: 200, role: 200,
  organization_id: 80, email: 320, person_id: 80, title: 300, due: 10, owner: 8, reason: 500 };

const refuse = (code: string, extra: Record<string, unknown> = {}) => ({ ok: false as const, code, ...extra });

export async function addRecord(env: Env, request: { task?: unknown },
  // `run` is the SQL that must still be true when the row lands; `from` is its table and `actor` signs the audit line.
  live: { run: string; lease: unknown[]; from?: "tasks" | "(SELECT 1)"; actor?: "Simone" | "Noelle" }, now: number) {
  const args = typeof request.task === "string" && request.task.length <= 8000 ? readJsonObject(request.task) : null;
  if (!args) return refuse("RECORD_ARGUMENTS_REQUIRED");
  const kind = args.record;
  if (typeof kind !== "string" || !Object.hasOwn(ADDABLE, kind)) return refuse("RECORD_NOT_LISTED", { listed: Object.keys(ADDABLE) });
  const shape = ADDABLE[kind as Kind];
  const needs: string[] = [...shape.needs, "reason"];
  const allowed: string[] = [...needs, ...shape.may];
  const unlisted = Object.keys(args).filter((k) => k !== "record" && !allowed.includes(k));
  if (unlisted.length) return refuse("RECORD_FIELD_NOT_LISTED", { listed: allowed });

  const f: Record<string, string> = {};
  for (const field of allowed) {
    const value = args[field];
    if (value === undefined && !needs.includes(field)) continue;
    if (typeof value !== "string" || !value.trim() || value.trim().length > BOUNDS[field]!) return refuse(`RECORD_${field.toUpperCase()}_REQUIRED`);
    if (containsCredential(value, env)) return refuse("RECORD_HOLDS_A_SECRET");
    f[field] = value.trim();
  }

  const db = env.DB;
  const stillLive = `EXISTS (SELECT 1 FROM ${live.from ?? "tasks"} WHERE ${live.run})`;
  let id: string, label: string, insert: D1PreparedStatement;
  let already: () => Promise<{ id: string } | null>;

  if (kind === "organization") {
    if (f.kind && !ORG_KINDS.has(f.kind)) return refuse("RECORD_KIND_NOT_LISTED", { listed: [...ORG_KINDS] });
    id = newId("org");
    label = f.name!;
    insert = db.prepare(`INSERT INTO organizations (id, lane, name, kind, domain, notes, status, created_at, updated_at)
      SELECT ?, 'ops', ?, ?, ?, ?, 'active', ?, ?
       WHERE ${stillLive} AND NOT EXISTS (SELECT 1 FROM organizations WHERE lower(name) = lower(?))`)
      .bind(id, f.name, f.kind ?? null, f.domain ?? null, f.notes ?? null, now, now, ...live.lease, f.name);
    already = () => db.prepare(`SELECT id FROM organizations WHERE lower(name) = lower(?)`).bind(f.name).first<{ id: string }>();
  } else if (kind === "person") {
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return refuse("RECORD_EMAIL_REQUIRED");
    const org = f.organization_id ?? null;
    if (org && !await db.prepare(`SELECT 1 FROM organizations WHERE id = ?`).bind(org).first()) return refuse("RECORD_ORGANIZATION_NOT_FOUND");
    id = newId("per");
    label = f.full_name!;
    // The same person is the same address, or the same name at the same place.
    const same = `(lower(email) = lower(?) OR (lower(full_name) = lower(?) AND COALESCE(organization_id, '') = COALESCE(?, '')))`;
    const who = [f.email ?? null, f.full_name, org];
    insert = db.prepare(`INSERT INTO people (id, lane, full_name, role, organization_id, email, privacy_class, status, created_at, updated_at)
      SELECT ?, 'ops', ?, ?, ?, ?, 'private', 'active', ?, ?
       WHERE ${stillLive} AND NOT EXISTS (SELECT 1 FROM people WHERE ${same})`)
      .bind(id, f.full_name, f.role ?? null, org, f.email ?? null, now, now, ...live.lease, ...who);
    already = () => db.prepare(`SELECT id FROM people WHERE ${same}`).bind(...who).first<{ id: string }>();
  } else {
    const due = /^\d{4}-\d{2}-\d{2}$/.test(f.due!) ? Date.parse(`${f.due}T17:00:00Z`) : NaN;
    if (!Number.isFinite(due) || dayOf(due, "UTC") !== f.due) return refuse("RECORD_DUE_REQUIRED");
    if (f.due! < dayOf(now, "America/Chicago")) return refuse("RECORD_DUE_IN_THE_PAST");
    const owner = f.owner ?? "boss";
    if (owner !== "boss" && owner !== "them") return refuse("RECORD_OWNER_REQUIRED", { listed: ["boss", "them"] });
    const person = await db.prepare(`SELECT id, lane FROM people WHERE id = ?`).bind(f.person_id).first<{ id: string; lane: string }>();
    if (!person) return refuse("RECORD_PERSON_NOT_FOUND");
    id = newId("fup");
    label = f.title!;
    const same = `person_id = ? AND lower(title) = lower(?) AND due_at = ? AND status = 'open'`;
    insert = db.prepare(`INSERT INTO follow_ups (id, lane, person_id, relationship_id, owner, title, due_at, status, created_at, updated_at)
      SELECT ?, ?, ?, (SELECT id FROM relationships WHERE person_id = ?), ?, ?, ?, 'open', ?, ?
       WHERE ${stillLive} AND NOT EXISTS (SELECT 1 FROM follow_ups WHERE ${same})`)
      .bind(id, person.lane, person.id, person.id, owner, f.title, due, now, now, ...live.lease, person.id, f.title, due);
    already = () => db.prepare(`SELECT id FROM follow_ups WHERE ${same}`).bind(person.id, f.title, due).first<{ id: string }>();
  }

  const [added] = await db.batch([insert, auditOfPrevious(db, { actor: live.actor ?? "Simone", lane: "ops", entityType: kind, entityId: id,
    action: "record.added", detail: { table: shape.table, fields: Object.keys(f).filter((k) => k !== "reason"), reason: f.reason } },
    "rows", { onlyIfChanged: true })]);
  if (added!.meta.changes !== 1) {
    const there = await already();
    return there ? refuse("RECORD_ALREADY_ON_FILE", { id: there.id }) : refuse(`STALE_${(live.actor ?? "Simone").toUpperCase()}_RUN`);
  }
  return { ok: true as const, receipt: id, record: kind, name: label.slice(0, 120) };
}
