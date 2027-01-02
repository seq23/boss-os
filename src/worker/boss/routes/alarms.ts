/**
 * KENDRA'S ALARMS over HTTP (alarms/kendra.ts holds the store; rules in src/shared/boss/alarms/rules.mjs).
 *
 *   GET  /          open alarms, and those closed in the last 7 days
 *   POST /raise     { key, kind, text, subject_id?, hers? } — her Mac's owner-mail watch raises here
 *   POST /clear     { key, reason } — the same watch clears a series whose newest send went
 *   POST /alert     { kind, subject, sender?, key?, test? } — every Mac sender raises its card here (alertCards.ts)
 *   GET  /cards     open alert cards and the last 7 days: owner, boss, opened, deadline
 *   POST /close     { id, reason, by? } — settles an alert card
 *   POST /tiktok-warning { business, note } — a TikTok notice from the login mailbox or the daily look; pauses that app
 *
 * Behind the normal session gate: the Mac's jobs unlock with the passcode through the vault.
 * The Worker's own checks call the store directly on the hourly tick.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";
import { raiseAlarm, clearAlarm, isAlarmKey, type AlarmKind } from "../alarms/kendra";
import { raiseAlertCard, ringForAlerts, closeAlertCard, listAlertCards } from "../alarms/alertCards";

export const alarms = new Hono<{ Bindings: Env; Variables: Vars }>();

const KINDS: AlarmKind[] = ["output_floor", "stale_task", "owner_mail"];

alarms.get("/", async (c) => {
  const since = Date.now() - 7 * 86_400_000;
  const { results } = await c.env.DB.prepare(
    `SELECT id, alarm_key, kind, owner, subject_id, text, hers, status, first_at, last_at, seen, task_id, closed_at, closed_reason
       FROM system_alarms WHERE status = 'open' OR closed_at >= ? ORDER BY status DESC, last_at DESC`,
  ).bind(since).all();
  return ok(c, { alarms: results ?? [] });
});

alarms.post("/raise", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, any> | null;
  if (!isAlarmKey(b?.key)) throw badRequest("Send { key, kind, text }", "key is output:…, task:… or mail:…");
  if (!KINDS.includes(b!.kind)) throw badRequest(`"${b!.kind}" is not an alarm kind`, KINDS.join(", "));
  const text = typeof b!.text === "string" ? b!.text.trim() : "";
  if (!text) throw badRequest("An alarm says what happened", "text is the sentence Kendra reads.");
  const r = await raiseAlarm(c.env, { key: b!.key, kind: b!.kind, text, subject_id: b!.subject_id ?? null, hers: b!.hers === true });
  return ok(c, r, r.action === "kept" ? 200 : 201);
});

alarms.post("/clear", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, any> | null;
  if (!isAlarmKey(b?.key)) throw badRequest("Send { key, reason }");
  const reason = typeof b!.reason === "string" && b!.reason.trim() ? b!.reason.trim() : "condition cleared";
  return ok(c, { cleared: await clearAlarm(c.env, b!.key, reason) });
});

alarms.post("/tiktok-warning", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const { recordWarning } = await import("../growth/tiktokWatch");
  if (typeof b?.business !== "string" || typeof b.note !== "string" || !(await recordWarning(c.env, b.business, b.note))) {
    throw badRequest("A warning names the app and says what TikTok said", "Send { business, note }.");
  }
  return ok(c, { recorded: true }, 201);
});

alarms.post("/alert", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  if (!b || !text(b.subject)) throw badRequest("An alert says what happened", "Send { kind, subject }.");
  const now = Date.now();
  const card = await raiseAlertCard(c.env, { kind: text(b.kind), subject: b.subject as string, sender: text(b.sender), key: text(b.key), test: b.test === "email" ? "email" : b.test === true }, now);
  // The card is kept whatever the ring does; the hourly pass rings again.
  const rung = await ringForAlerts(c.env, now).catch((e: unknown) => {
    console.error(`alarms: Simone was not rung for an alert (${e instanceof Error ? e.message : String(e)})`);
    return null;
  });
  return ok(c, { card, rung: rung?.rung ?? null });
});

alarms.get("/cards", async (c) => ok(c, { cards: await listAlertCards(c.env, Date.now()) }));

alarms.post("/close", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (typeof b?.id !== "string" || typeof b.reason !== "string" || !b.reason.trim()) throw badRequest("Send { id, reason }", "The reason says what settled it.");
  const closed = await closeAlertCard(c.env, b.id, typeof b.by === "string" && b.by.trim() ? b.by : "session", b.reason.trim(), Date.now());
  return ok(c, { closed });
});
