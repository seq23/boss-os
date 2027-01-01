/**
 * ALERT CARDS: every Boss OS alert becomes a card for its owner first, then Simone is rung.
 *
 * Routing is one table (src/shared/boss/alertRing.mjs). This file keeps the cards and rings the boss:
 * a card of Simone's own is in her next turn at once, anyone else's once its deadline passes, and both again
 * once a day until it is closed. A sender over the cap has further alerts folded into its newest open card.
 *
 * A card is DATA, never a task. The turn it rings is a stopped-work turn (limited tools, no mail and no
 * sending tool), and it is given ids, kinds, the table's own words and the record id the sender gave as its key:
 * never a subject or a body.
 */
import { clearAlarm } from "./kendra";
import type { Env } from "../env";
import { newId } from "../lib/id";
import { logEvent } from "../lib/log";
import { fileSimoneMessage, simoneDayStart } from "../agents/simone";
import { STUCK_SOURCE } from "../../../shared/boss/simoneStuck.mjs";
import { ALERT_KINDS, BOSS_SEAT, NOT_ALERTS, SENDER_CAP, alertKind, alertOwner } from "../../../shared/boss/alertRing.mjs";
import { SEAT_ADDRESSES } from "../../../shared/boss/seats/office.mjs";
import { dayIdInZone, zonedTime } from "../../../shared/boss/timezone";

export const URGENT_MS = 60 * 60_000;
const BATCH = 20;
const HOUR = 60 * 60_000;
/** A card whose list is this long takes no more: the next alert opens a new card, which then takes the rest. */
const LINES_MAX = 200_000;

/** Two hours of Monday to Friday, 09:00 to 17:00 Central, counted from `now`. */
function twoBusinessHours(now: number): number {
  let left = 2 * HOUR;
  let from = now;
  for (;;) {
    const [y, m, d] = dayIdInZone(from).split("-").map(Number) as [number, number, number];
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const open = zonedTime(y, m, d, 9);
    const close = zonedTime(y, m, d, 17);
    if (weekday > 0 && weekday < 6 && from < close) {
      const start = Math.max(from, open);
      if (close - start >= left) return start + left;
      left -= close - start;
    }
    from = zonedTime(y, m, d + 1, 9);
  }
}

/** When a card is due: never for a record, an hour if urgent, two business hours for a site check, else the next 06:30 Central. */
export function deadlineFor(urgency: "urgent" | "site" | "normal" | "record", now: number): number | null {
  if (urgency === "record") return null;
  if (urgency === "urgent") return now + URGENT_MS;
  if (urgency === "site") return twoBusinessHours(now);
  const [y, m, d] = dayIdInZone(now).split("-").map(Number) as [number, number, number];
  const today = zonedTime(y, m, d, 6, undefined, 30);
  // Day d+1 past the month's end rolls into the next month, and the zone is read again for that day.
  return today > now ? today : zonedTime(y, m, d + 1, 6, undefined, 30);
}

/** The seat a mail sender's name belongs to ("Noelle" is emp_growth). An unknown name is the boss's card. */
function seatOf(sender: string | null): string | null {
  const name = (sender ?? "").trim().toLowerCase();
  return Object.entries(SEAT_ADDRESSES as Record<string, string>).find(([, address]) => address.split("@")[0] === name)?.[0] ?? null;
}

export interface AlertInput {
  kind?: string | null;
  subject: string;
  sender?: string | null;
  /** What makes two raises the same alert. Without one, the subject does. */
  key?: string | null;
  /** A marked test: its card says TEST and never joins a real one. */
  test?: boolean;
}

/** One line of text from an untrusted caller: no control characters, cut to size. */
const line = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, max) : "";

interface Card { id: string; owner: string; boss: string; opened_at: number; deadline_at: number }
const RETURNED = "id, owner, boss, opened_at, deadline_at";

/** Every alert is kept: as its own card, as one more sight of the same open card, or as a line on the sender's newest. */
export async function raiseAlertCard(env: Env, input: AlertInput, now: number) {
  if (NOT_ALERTS.includes(input.kind ?? "")) return null;
  const kind = alertKind(input.kind) as keyof typeof ALERT_KINDS;
  const test = input.test === true;
  const subject = `${test ? "TEST " : ""}${line(input.subject, 160)}`;
  // A night-shift ref holds two slugs of up to 80 each, so a key has room for both.
  const key = line(input.key, 200) || line(input.subject, 160);
  const dedupe = `${test ? "test:" : ""}${key}`;
  const sender = line(input.sender, 40) || null;
  const owner = alertOwner(kind, { senderSeat: seatOf(sender) });
  const { urgency, uncapped } = ALERT_KINDS[kind]!;
  const deadline = deadlineFor(urgency, now);
  const closed = deadline === null ? now : null;
  const heard = (card: Card) => ({ id: card.id, kind, owner: card.owner, boss: card.boss, openedAt: card.opened_at, deadlineAt: card.deadline_at, again: true });
  if (closed === null) {
    const same = await env.DB.prepare(`UPDATE alert_cards SET seen = seen + 1, last_at = ? WHERE kind = ? AND dedupe = ? AND closed_at IS NULL
      RETURNING ${RETURNED}`).bind(now, kind, dedupe).first<Card>();
    if (same) return heard(same);
    if (!uncapped) {
      const mine = `kind = ? AND sender IS ? AND closed_at IS NULL AND (dedupe LIKE 'test:%') = ?`;
      const folded = await env.DB.prepare(`UPDATE alert_cards SET seen = seen + 1, last_at = ?, lines = lines || ?
        WHERE id = (SELECT id FROM alert_cards WHERE ${mine} AND length(lines) < ${LINES_MAX} ORDER BY opened_at DESC, rowid DESC LIMIT 1)
          AND (SELECT COUNT(*) FROM alert_cards WHERE ${mine}) >= ${SENDER_CAP}
        RETURNING ${RETURNED}`)
        .bind(now, `${new Date(now).toISOString()} · ${key}\n`, kind, sender, test ? 1 : 0, kind, sender, test ? 1 : 0).first<Card>();
      if (folded) return heard(folded);
    }
  }
  const id = newId("alc");
  // The same alert arriving twice at once is still one card: the open-key index decides, not the read above.
  const card = (await env.DB.prepare(`INSERT INTO alert_cards (id, kind, dedupe, owner, boss, sender, subject, opened_at, last_at, deadline_at, closed_at, closed_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (kind, dedupe) WHERE closed_at IS NULL DO UPDATE SET seen = seen + 1, last_at = excluded.last_at
    RETURNING ${RETURNED}`)
    .bind(id, kind, dedupe, owner, BOSS_SEAT, sender, subject, now, now, deadline, closed, closed === null ? null : "record").first<Card>())!;
  if (card.id !== id) return heard(card);
  await logEvent(env.DB, { level: "info", scope: "queue", event: "alert_card", lane: "ops", entityId: id, detail: { kind, owner, deadline } });
  return { id, kind, owner, boss: BOSS_SEAT, openedAt: now, deadlineAt: deadline, again: false };
}

/**
 * The record a card is about, for Simone to look up: only a key the caller gave (never the subject), and only one
 * shaped like an id (no spaces and no "@", so it cannot carry a sentence or an address).
 */
export function recordRef(dedupe: string, subject: string): string | null {
  const test = dedupe.startsWith("test:");
  const key = test ? dedupe.slice(5) : dedupe;
  if (key.slice(0, 160) === (test ? subject.slice(5) : subject)) return null;
  return /^(?=.*[0-9_:])[A-Za-z0-9_:./#-]{1,200}$/.test(key) ? key : null;
}

/** Give Simone one turn holding every card that is due her. One turn at a time. */
export async function ringForAlerts(env: Env, now: number): Promise<{ rung: string[] }> {
  const dayStart = simoneDayStart(now);
  const { results } = await env.DB.prepare(`SELECT id, kind, owner, seen, dedupe, subject, deadline_at FROM alert_cards
    WHERE closed_at IS NULL AND (
      (rung_at IS NULL AND (owner = boss OR deadline_at <= ?))
      OR (deadline_at <= ? AND rung_at < MAX(deadline_at, ?)))
    ORDER BY rung_at IS NOT NULL, deadline_at LIMIT ${BATCH}`)
    .bind(now, now, dayStart).all<{ id: string; kind: string; owner: string; seen: number; dedupe: string; subject: string; deadline_at: number }>();
  const due = results ?? [];
  if (!due.length) return { rung: [] };
  const busy = await env.DB.prepare(`SELECT 1 AS x FROM tasks WHERE employee_id = ? AND status IN ('queued','running') AND created_at >= ?
    AND CASE WHEN json_valid(input) THEN json_extract(input, '$.unit') END = 'alerts' LIMIT 1`).bind(BOSS_SEAT, dayStart).first();
  if (busy) return { rung: [] };
  const ids = due.map((c) => c.id);
  const body = [
    "Alerts that are yours now. Each line is a record made by code: an id, a kind, its owner, whether it is past its deadline and, when the sender gave one, the ref of the record it is about.",
    "For each: look at what the records say. If it needs a fix, file_repair with its id. When it is settled, mark_cleared with its id and what you saw. If only she can act, cannot_clear. A card you cannot settle stays open and comes back to you tomorrow.",
    "",
    ...due.map((c) => `${c.id}${recordRef(c.dedupe, c.subject) ? ` · ref ${recordRef(c.dedupe, c.subject)}` : ""} · ${c.kind} · owner ${c.owner} · ${c.deadline_at <= now ? "past its deadline" : "open"}${c.seen > 1 ? ` · raised ${c.seen} times` : ""}${c.dedupe.startsWith("test:") ? " · TEST alert, nothing is broken: close it" : ""} · ${ALERT_KINDS[alertKind(c.kind)]!.what}`),
  ].join("\n");
  await fileSimoneMessage(env, { source: STUCK_SOURCE as "simone_stuck", unit: "alerts", stuck: ids, subject: "Alerts to clear", body },
    `simone-alerts:${now}`, now);
  await env.DB.prepare(`UPDATE alert_cards SET rung_at = ? WHERE id IN (${ids.map(() => "?").join(",")})`).bind(now, ...ids).run();
  await logEvent(env.DB, { level: "info", scope: "queue", event: "simone_rung_alerts", lane: "ops", entityId: ids[0]!, detail: { ids } });
  return { rung: ids };
}

/** Closed once, by whoever settled it. */
export async function closeAlertCard(env: Env, id: string, by: string, reason: string, now: number): Promise<boolean> {
  const done = await env.DB.prepare(`UPDATE alert_cards SET closed_at = ?, closed_by = ?, reason = ? WHERE id = ? AND closed_at IS NULL`)
    .bind(now, by.slice(0, 40), reason.slice(0, 500), id).run();
  if ((done.meta?.changes ?? 0) === 0) return false;
  await clearAlarm(env, `task:alert:${id}`, "The alert was cleared.", now);
  return true;
}

export async function listAlertCards(env: Env, now: number) {
  const { results } = await env.DB.prepare(`SELECT id, kind, owner, boss, sender, subject, opened_at, last_at, seen, lines, deadline_at, rung_at, closed_at, closed_by, reason
    FROM alert_cards WHERE closed_at IS NULL OR opened_at >= ? ORDER BY closed_at IS NOT NULL, opened_at DESC LIMIT 200`)
    .bind(now - 7 * 86_400_000).all();
  return results ?? [];
}
