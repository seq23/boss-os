import { Hono } from "hono";
import { waitingSendsOf } from "../agents/waitingSend";
import type { Env, Vars } from "../env";
import { AppError, ok, badRequest } from "../lib/http";
import { operatingStopped } from "../lib/operatingStop";
import { dayIdInZone } from "../../../shared/boss/timezone";
import manifest from "../../../shared/boss/scorecard/manifest.json";
import { readingProblems, summarize } from "../../../shared/boss/growth/scoreboard.mjs";
import { BUSINESS_MAP, findEntry, pausedReason } from "../../../shared/boss/businessMap.mjs";
import { loadRoster } from "../growth/run";
import { AI_SITES, aiCard } from "../../../shared/boss/growth/aiAnswers.mjs";
import { backlinkOrders } from "../../../shared/boss/growth/director.mjs";
import { machineTokenOk } from "./openLoops";
import { noelleContext, queueView, recordDone, recordNotice, writeLedger, claimCall, claimedNoelle, noelleOnGithub, undoGithubClaim, callWords, replyCall, releaseCall, recordBacklinks } from "../growth/noelle";
import { containerHolds } from "../agents/cloud/lease";
import { claimBridgeRun, endBridgeRun, noelleBridgeTool } from "../agentBridge/noelleRun";
import { BridgeError } from "../agentBridge/core";
import { noelleDigest } from "../agentBridge/digest";
import { noelleCardTool } from "../agents/noelleCards";
import { noelleDataTool } from "../agents/noelleData";
import { noelleSendTool } from "../agents/noelleSend";
import { noellePublishTool } from "../agents/noellePublish";
import { beat } from "../agents/heartbeat";
import { clearSeatRefused, noteSeatRefused } from "../agents/seatRefused";
import { offDesk } from "../../../shared/boss/intake/mail.mjs";
import { admitTask } from "../tasks/admit";
import { callAckLine } from "../../../shared/boss/growth/noelle.mjs";
import { wallClock } from "../../../shared/boss/timezone";
import { getSetting, setSetting } from "../lib/settings";
import { HERS_ONLY, openedByHer } from "../auth";
import { approveFormat, businesses, load, markBrowseAsked, markBrowsed, turnOff, turnOn, type LoadRecord } from "../growth/tiktokLoader";
import { NOELLE_CONTROL_KEY, readControl, applyControl, switchStop } from "../../../shared/boss/growth/noelleControl.mjs";
import { noelleRunning, noelleStop } from "../lib/noelleRunning";
import { playbookPage, saveNote, saveNoelleBrainWrite, saveStrategy } from "../growth/playbookNotes";
import { writeBet } from "../growth/bets";
import { publishPlan, listPlanForNoelle, transitionPlanItemState, getOwnerPlanView, updateOwnerPlanItem } from "../growth/noellePlan";

/**
 * THE GROWTH DIRECTOR'S RECORD (21 Nov 2026).
 *
 *   POST /readings   the daily scoreboard read (scripts/ops/growth-scoreboard.mjs): refused when a
 *                    measure is unknown, a value is not a number, or a missing number has no
 *                    "not read" reason. Same day + measure replaces the row (a re-run is one row).
 *   GET  /           the scoreboard per business: the newest reading of each measure beside the one
 *                    from about 28 days earlier, and the newest day read.
 *   GET  /page       the Growth page, per business: upcoming (the Director's open to-dos, the rows
 *                    her roster links, her pending Decide cards), happening (the scoreboard and the
 *                    newest decision), happened (earlier decisions and finished to-dos, 8 weeks),
 *                    and `ai`: the site's AI answers week (growth/aiAnswers.ts), apart from its numbers.
 *   GET  /backlink-orders  (machine token, as ai-misses; public address /api/boss/growth/backlink-orders)
 *                    the backlink network's weekly read:
 *                    { cycle, read_at, orders: [{ business, topic, draft, why }] } from the NEWEST
 *                    cycle's decisions only (director.mjs backlinkOrders). No cycle yet → orders [].
 */
export const growthRoutes = new Hono<{ Bindings: Env; Variables: Vars }>();

// Every call Noelle's broker makes is her heartbeat (agents/heartbeat.ts). Her own session's calls carry no
// machine token, so they never count as Noelle being alive.
growthRoutes.use("/noelle/*", async (c, next) => {
  if (await machineTokenOk(c)) await beat(c.env.DB, "noelle", c.req.path.split("/noelle/")[1] ?? "call");
  await next();
});

const MAX_READINGS = 500;

growthRoutes.post("/readings", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  const problems = readingProblems(body, manifest);
  if (problems.length) throw badRequest("The readings were refused", problems.slice(0, 8).join("; "));
  if (body.readings.length > MAX_READINGS) throw badRequest("Too many readings", `At most ${MAX_READINGS}.`);
  const at = Date.now();
  await c.env.DB.batch(body.readings.map((r: any) => c.env.DB.prepare(
    // A same-day re-run replaces the row, except that a failed read never overwrites a good number.
    `INSERT INTO growth_readings (day, measure, business, kind, channel, language, value, unread, at) VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(day, measure) DO UPDATE SET value = excluded.value, unread = excluded.unread, at = excluded.at
       WHERE excluded.value IS NOT NULL OR growth_readings.value IS NULL`,
  ).bind(body.day, r.measure, r.business, r.kind, r.channel, r.language, r.value, r.unread ?? null, at)));
  return ok(c, { kept: body.readings.length, day: body.day }, 201);
});

/** The newest reading per measure, and the newest one at least 25 days older (the "before"). */
export async function latestReadings(db: D1Database) {
  const latest = (await db.prepare(
    `SELECT r.* FROM growth_readings r JOIN (SELECT measure, MAX(day) AS day FROM growth_readings GROUP BY measure) m ON m.measure = r.measure AND m.day = r.day`,
  ).all<any>()).results ?? [];
  const before = (await db.prepare(
    `SELECT r.* FROM growth_readings r JOIN (SELECT g.measure, MAX(g.day) AS day FROM growth_readings g
       JOIN (SELECT measure, MAX(day) AS top FROM growth_readings GROUP BY measure) t ON t.measure = g.measure
      WHERE g.day <= date(t.top, '-25 days') GROUP BY g.measure) m ON m.measure = r.measure AND m.day = r.day`,
  ).all<any>()).results ?? [];
  const day = latest.reduce((d: string | null, r: any) => (!d || r.day > d ? r.day : d), null);
  return { latest, before, day };
}

growthRoutes.get("/", async (c) => {
  const { latest, before, day } = await latestReadings(c.env.DB);
  return ok(c, { day, businesses: summarize(manifest, latest, before, dayIdInZone(Date.now())) });
});

/**
 * The route's path INSIDE the Boss app (the session gate in boss/index.ts matches on it). Its public
 * address is `/api/boss/growth/backlink-orders`: the Worker's entry hands only `/api/boss/*` to this app
 * (bossMount.ts handleBossRequest) and answers every other /api path with the retired fund API's 410.
 * Give callers the public address, never this one.
 */
export const BACKLINK_ORDERS_PATH = "/api/growth/backlink-orders";
/** Noelle's machine routes (her Mac's run and the posting jobs' ledger rows): the machine token only, checked in each handler below. */
export const NOELLE_PATHS: ReadonlySet<string> = new Set(["/api/growth/noelle/context", "/api/growth/noelle/done", "/api/growth/noelle/call/words", "/api/growth/noelle/notice", "/api/growth/noelle/ledger", "/api/growth/noelle/bet", "/api/growth/noelle/backlinks", "/api/growth/noelle/call/claim", "/api/growth/noelle/call/claimed", "/api/growth/noelle/call/reply", "/api/growth/noelle/call/release", "/api/growth/noelle/card", "/api/growth/noelle/control","/api/growth/noelle/replies", "/api/growth/noelle/replies/next", "/api/growth/noelle/replies/posted", "/api/growth/noelle/replies/release", "/api/growth/noelle/strategy", "/api/growth/noelle/brain", "/api/growth/noelle/plan", "/api/growth/noelle/data", "/api/growth/noelle/send", "/api/growth/noelle/publish", "/api/growth/noelle/bridge/claim", "/api/growth/noelle/bridge/tool", "/api/growth/noelle/bridge/end"]);
/** Matches both exact NOELLE_PATHS and parameterized machine routes (PATCH /api/growth/noelle/plan/:id/state). */
export const isNoellePath = (path: string) =>
  NOELLE_PATHS.has(path) || /^\/api\/growth\/noelle\/plan\/[^/]+\/state$/.test(path);

/**
 * The backlink orders of the newest WEEK (Noelle runs daily since 23 Nov 2026, so a week is the 7 days
 * ending on the newest cycle): every decided row's orders, once each per business and topic. Never Open
 * Loops rows. A malformed actions row is skipped and logged.
 */
export async function readBacklinkOrders(db: D1Database, now = Date.now(), map: any = BUSINESS_MAP) {
  // An order for a business the map holds paused, parked or off is not served (Time-2-Read parked, 5 Dec 2026);
  // its row stays, so the order is served again once the entry is live. A key the map does not know is served as before.
  const held = (k: string) => { const e = findEntry(k, map); return Boolean(e && e.status !== "live"); };
  const top = await db.prepare(`SELECT MAX(cycle) AS cycle FROM growth_decisions`).first<{ cycle: string | null }>();
  const cycle = top?.cycle ?? null;
  if (!cycle) return { cycle: null, read_at: new Date(now).toISOString(), orders: [] };
  const rows = (await db.prepare(`SELECT id, business, state, actions, created_at FROM growth_decisions WHERE cycle > date(?, '-7 days') ORDER BY created_at DESC`).bind(cycle).all<any>()).results ?? [];
  const seen = new Set<string>(); const orders: any[] = []; const skipped: string[] = [];
  for (const r of rows) {
    const one = backlinkOrders([r]);
    skipped.push(...one.skipped);
    for (const o of one.orders) { if (held(o.business)) continue; const k = `${o.business}|${o.topic.toLowerCase()}`; if (!seen.has(k)) { seen.add(k); orders.push(o); } }
  }
  orders.sort((a, b) => a.business.localeCompare(b.business));
  if (skipped.length) console.warn(`backlink-orders: skipped ${skipped.length} growth_decisions row(s) whose actions are not a JSON list: ${skipped.join(", ")}`);
  return { cycle, read_at: new Date(now).toISOString(), orders };
}

// Noelle's run (growth/noelle.ts): the machine token only, as the backlink network's read.
growthRoutes.get("/noelle/context", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  if (await operatingStopped(c.env.DB)) throw new AppError(409, "Boss OS operations are paused by the owner.");
  const ctx = await noelleContext(c.env);
  // Absent while the bridge is off, so her prompt is then exactly what it was.
  const bridge = await noelleDigest(c.env);
  // Her emails waiting for a plan. Null is "could not be read", never "none".
  const sends = await waitingSendsOf(c.env, "noelle").catch(() => null);
  return ok(c, { ...ctx, sends, ...(bridge ? { bridge } : {}) });
});
growthRoutes.post("/noelle/done", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const body = await c.req.json<any>().catch(() => null);
  try { return ok(c, await recordDone(c.env, body), 201); }
  catch (e) { const m = String((e as Error)?.message ?? e); if (/NAMED STOP/.test(m)) throw e; throw badRequest("The run's end was refused", m.slice(0, 200)); }
});

/**
 * A door that writes something new as Noelle: machine token, then her switch, read on every call, so a run the
 * switch stops half way writes nothing more. /done, /call/release, /replies/release, /replies/posted and /ledger
 * stay open: they record or hand back what already happened.
 */
async function machineAndRunning(c: Parameters<typeof machineTokenOk>[0]): Promise<void> {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const why = await noelleStop(c.env);
  if (why) throw new AppError(409, `NAMED STOP [NOELLE_NOT_RUNNING] ${why}: nothing was written`);
}

growthRoutes.post("/noelle/notice", async (c) => {
  await machineAndRunning(c);
  return ok(c, await recordNotice(c.env, await c.req.json<any>().catch(() => null)));
});
// Her backlink requests to the network: one growth_decisions row per business, read by GET /backlink-orders.
growthRoutes.post("/noelle/backlinks", async (c) => {
  await machineAndRunning(c);
  return ok(c, await recordBacklinks(c.env, await c.req.json<any>().catch(() => null)));
});
// One row (her own call) or { rows } from a posting job on the platform's confirmation (H5).
growthRoutes.post("/noelle/ledger", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return ok(c, await writeLedger(c.env, await c.req.json<any>().catch(() => null)));
});

// Her bet log (phase 3): { action: "open" | "judge", … } with the playbook version she acted on (growth/bets.ts).
growthRoutes.post("/noelle/bet", async (c) => {
  await machineAndRunning(c);
  return ok(c, await writeBet(c.env, await c.req.json<any>().catch(() => null)));
});

// Simone's control over Noelle (29 Nov 2026, the approved plan's step 7): her Mac run and her broker read it with the
// machine token (GET /noelle/control, in NOELLE_PATHS); Sequoia sets it from her own session (POST /noelle/control/set,
// NOT in NOELLE_PATHS, so the session gate in boss/index.ts holds it); Simone uses set_noelle_control (agents/simoneTools.ts).
growthRoutes.get("/noelle/control", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  if (await operatingStopped(c.env.DB)) return ok(c, { state: "stopped", redirect: "", caps: {}, why: "Boss OS operations are paused by the owner", reason: "BOSS_STOPPED" });
  // `reason` names why she may not act ("" when she may); her Mac prints it on the CONTROL line.
  const raw = await getSetting(c.env.DB, NOELLE_CONTROL_KEY);
  return ok(c, { ...readControl(raw), reason: switchStop(raw) });
});
growthRoutes.post("/noelle/control/set", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  const r = applyControl(await getSetting(c.env.DB, NOELLE_CONTROL_KEY), body, openedByHer(c.get("session")) ? "owner" : "job");
  if (!r.value) throw badRequest("That control change was refused", `${r.error}: send { state: run|paused|stopped, redirect?, caps? }`);
  // Jobs sign in too, and may hold her; only Sequoia's own passcode session turns Noelle on.
  if (r.value.state === "run" && r.value.by !== "owner") throw new AppError(403, HERS_ONLY.message, HERS_ONLY.hint);
  await setSetting(c.env.DB, NOELLE_CONTROL_KEY, JSON.stringify(r.value));
  return ok(c, r.value);
});

// Her replies (29 Nov 2026, the approved plan step 9; growth/replies.ts). Her broker's verbs use the machine token;
// the batch page and its buttons are her session's only (not in NOELLE_PATHS).
growthRoutes.post("/noelle/replies", async (c) => {
  await machineAndRunning(c);
  const { recordDrafts } = await import("../growth/replies");
  try { return ok(c, await recordDrafts(c.env, await c.req.json<any>().catch(() => null)), 201); }
  catch (e) { throw badRequest("The drafts were refused", String((e as Error)?.message ?? e).slice(0, 300)); }
});
growthRoutes.get("/noelle/replies/next", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  // Asked before the claim: while she is stopped no draft is handed out to publish and none is taken.
  const why = await noelleStop(c.env);
  if (why) return ok(c, { draft: null, why });
  const { nextThreadsDraft } = await import("../growth/replies");
  return ok(c, { draft: await nextThreadsDraft(c.env) });
});
growthRoutes.post("/noelle/replies/posted", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const { markPosted } = await import("../growth/replies");
  const b = await c.req.json<any>().catch(() => null);
  try { return ok(c, await markPosted(c.env, String(b?.id ?? ""), String(b?.permalink ?? ""), "api")); }
  catch (e) { throw badRequest("Not recorded", String((e as Error)?.message ?? e).slice(0, 300)); }
});
growthRoutes.post("/noelle/replies/release", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const { releaseThreadsDraft } = await import("../growth/replies");
  const b = await c.req.json<any>().catch(() => null);
  return ok(c, await releaseThreadsDraft(c.env, String(b?.id ?? "")));
});
growthRoutes.get("/replies/sitting/:day", async (c) => {
  const day = c.req.param("day");
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw badRequest("A sitting is a date", "YYYY-MM-DD");
  const { sittingPage } = await import("../growth/replies");
  return c.html(await sittingPage(c.env, day));
});
growthRoutes.post("/replies/:id/:what", async (c) => {
  const { markPosted, markSkipped } = await import("../growth/replies");
  const id = c.req.param("id"), what = c.req.param("what");
  const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
  const back = async () => {
    const r = await c.env.DB.prepare(`SELECT sitting_day FROM reply_drafts WHERE id = ?`).bind(id).first<{ sitting_day: string | null }>();
    return c.redirect(r?.sitting_day ? `/api/boss/growth/replies/sitting/${r.sitting_day}` : "/?tab=growth", 303);
  };
  try {
    if (what === "posted") await markPosted(c.env, id, String(form.permalink ?? "").trim(), "owner");
    else if (what === "skip") await markSkipped(c.env, id);
    else throw badRequest("Unknown action", "posted or skip");
  } catch (e) { if (e instanceof AppError) throw e; throw badRequest("Not recorded", String((e as Error)?.message ?? e).slice(0, 300)); }
  return back();
});

/**
 * H3b: her message on Noelle's page (her own session, the passcode gate in boss/index.ts). It is a call on
 * the same claim path as her email: a task on Noelle's seat, source boss_page, parked for her Mac
 * (queue/consumer.ts), answered on the card. Says when Noelle answers (H3c).
 */
growthRoutes.post("/noelle/message", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, 20_000) : "";
  if (!text) throw badRequest("Write a message for Noelle", "Send { text }.");
  const subject = text.split("\n")[0].slice(0, 120);
  // Noelle off on the business map (her word, 4 Dec 2026): Simone holds the message with a note, never a desk
  // nobody works, and the page says so instead of promising a reply in 30 minutes.
  const off = offDesk("Noelle");
  if (off) {
    const note = `For Noelle, who is ${off}, so Simone (Chief of Staff) has it, with this note; nothing waits on Noelle.`;
    const held = await admitTask(c.env, { title: `For Noelle (held by Simone): ${subject}`, lane: "ops", employee_id: "emp_chief", input: { source: "boss_page", subject, body: text, routing: note, held_for: "emp_growth" } });
    return ok(c, { task_id: held.task_id, line: note, held_for: "emp_growth" }, 201);
  }
  const r = await admitTask(c.env, { title: `Noelle: ${subject}`, lane: "ops", employee_id: "emp_growth", input: { source: "boss_page", subject, body: text } });
  const w = wallClock(Date.now());
  return ok(c, { task_id: r.task_id, line: callAckLine(`${String(w.h).padStart(2, "0")}:${String(w.min).padStart(2, "0")}`) }, 201);
});

// Noelle's bridge runs (agentBridge/noelleRun.ts). Only her Mac runs one: the GitHub turn holds no tool to act with.
growthRoutes.post("/noelle/bridge/claim", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return ok(c, await claimBridgeRun(c.env));
});
growthRoutes.post("/noelle/bridge/tool", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const body = await c.req.json<any>().catch(() => ({}));
  return ok(c, await noelleBridgeTool(c.env, typeof body?.run_id === "string" && body.run_id ? body.run_id : null, String(body?.tool ?? ""), body?.input ?? {}));
});
growthRoutes.post("/noelle/bridge/end", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const body = await c.req.json<any>().catch(() => ({}));
  try { return ok(c, await endBridgeRun(c.env, String(body?.run_id ?? ""), body?.state, body?.code)); }
  catch (e) { if (e instanceof BridgeError) throw new AppError(e.status, e.message); throw e; }
});

// A #noelle call (growth/noelle.ts claimCall): her Mac claims one waiting email, replies once, or releases it.
growthRoutes.post("/noelle/call/claim", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  if (await operatingStopped(c.env.DB)) return ok(c, { call: null });
  const body = await c.req.json<any>().catch(() => ({}));
  const call = await claimCall(c.env, String(body?.device_id ?? "mac"));
  // `busy`: her GitHub run or a container turn has her, so the Mac starts nothing of hers (agents/noelleFallback.ts).
  return ok(c, call ? { call } : { call: null, busy: (await noelleOnGithub(c.env)) || (await containerHolds(c.env.DB, "noelle")) });
});
/** The one call a GitHub run was started for (scripts/ops/agent-turn.mjs): paused or stopped puts it back unread. */
growthRoutes.post("/noelle/call/claimed", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const body = await c.req.json<any>().catch(() => ({}));
  const id = String(body?.id ?? ""), lease = Number(body?.lease), turn = String(body?.turn ?? "");
  const call = await claimedNoelle(c.env, id, lease, turn);
  if (call && !(await noelleRunning(c.env))) {
    await undoGithubClaim(c.env, id, lease);
    return ok(c, { call: null });
  }
  return ok(c, { call });
});
/** Her words on the call Noelle holds, for her broker's `ship` gate. */
growthRoutes.post("/noelle/call/words", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  if (!await noelleRunning(c.env)) return ok(c, { words: null });
  const body = await c.req.json<any>().catch(() => ({}));
  return ok(c, await callWords(c.env.DB, body?.task_id));
});
/** Noelle's card verbs (her broker's `card`): her own growth cards only; every refusal is in noelleCards. */
growthRoutes.post("/noelle/card", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return ok(c, await noelleCardTool(c.env, await c.req.json<any>().catch(() => null), Date.now()));
});
growthRoutes.post("/noelle/data", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return ok(c, await noelleDataTool(c.env, await c.req.json<any>().catch(() => null), Date.now()));
});
growthRoutes.post("/noelle/send", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return ok(c, await noelleSendTool(c.env, await c.req.json<any>().catch(() => null), Date.now()));
});
growthRoutes.post("/noelle/publish", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return ok(c, await noellePublishTool(c.env, await c.req.json<any>().catch(() => null), Date.now()));
});
growthRoutes.post("/noelle/call/reply", async (c) => {
  await machineAndRunning(c);
  const body = await c.req.json<any>().catch(() => null);
  const result = await replyCall(c.env, body);
  // The turn matched or nothing was answered, so it names the side that answered.
  if (result.replied) await clearSeatRefused(c.env.DB, "noelle", typeof body.turn === "string" ? "github" : "mac");
  return ok(c, result);
});
growthRoutes.post("/noelle/call/release", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const body = await c.req.json<any>().catch(() => null);
  const result = await releaseCall(c.env, body);
  if (result.released) await noteSeatRefused(c.env.DB, "noelle", typeof body.turn === "string" ? "github" : "mac", String(body.stop ?? ""));
  return ok(c, result);
});

growthRoutes.get("/backlink-orders", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return c.json(await readBacklinkOrders(c.env.DB));
});

const DIRECTOR = "emp_growth";
/** The Monday (YYYY-MM-DD) of a Central day's week. */
function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const HAPPENED_DAYS = 56;

/**
 * THE PLAYBOOK CARDS AND HER NOTE BOX (Noelle plan phase 4, 4 Dec 2026; growth/playbookNotes.ts).
 *   GET  /playbooks  one card per business the map gives Noelle (its playbook from its brain) + the Bets tab.
 *   POST /notes      { business, text } → her words saved verbatim and dated as the newest of that
 *                    business's Sequoia's notes; answers where it went. The brain is worked out here, never sent.
 */
growthRoutes.get("/playbooks", async (c) => ok(c, await playbookPage(c.env)));
// Noelle's weekly strategy edit (her ruling 5 Dec 2026): Learned, current bet, channels and the whole plays list (with her
// reason), one brain save; machine token only. The one route that edits plays.
growthRoutes.post("/noelle/strategy", async (c) => {
  await machineAndRunning(c);
  const body = await c.req.json<any>().catch(() => null);
  if (!body || typeof body.business !== "string" || !body.edit || typeof body.edit !== "object" || typeof body.seed !== "string") throw badRequest("Send { business, edit, seed }");
  return ok(c, await saveStrategy(c.env, { business: body.business, edit: body.edit, seed: body.seed }));
});

// Noelle's brain write (Open Loops 790zyz, 5 Dec 2026): Growth/<her business>/<her own field>, Numbers or Open questions;
// never Settled decisions, History or a private brain. Machine token only; the rules are noelleBrainWrite.mjs.
growthRoutes.post("/noelle/brain", async (c) => {
  await machineAndRunning(c);
  const body = await c.req.json<any>().catch(() => null);
  if (!body || typeof body !== "object") throw badRequest("Send { slug, section, text }");
  return ok(c, await saveNoelleBrainWrite(c.env, { slug: body.slug, section: body.section, text: body.text }));
});

// Noelle's weekly plan items (machine token): publish/upsert with 8-week auto-prune, pre-execution read,
// and atomic fail-closed state transitions (409 ITEM_STOPPED when stopped by the owner).
growthRoutes.post("/noelle/plan", async (c) => {
  await machineAndRunning(c);
  return ok(c, await publishPlan(c.env.DB, await c.req.json<any>().catch(() => null)), 201);
});
growthRoutes.get("/noelle/plan", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  return ok(c, await listPlanForNoelle(c.env.DB, { week: c.req.query("week") ?? undefined, business: c.req.query("business") ?? undefined }));
});
growthRoutes.patch("/noelle/plan/:id/state", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const body = await c.req.json<any>().catch(() => null);
  // "running" starts work, so it reads the switch. "done" and "refused" record what already happened.
  if (body?.status === "running") await machineAndRunning(c);
  return ok(c, await transitionPlanItemState(c.env.DB, c.req.param("id"), body));
});

// Owner weekly plan dashboard & stop/comment controls (passcode-gated session, NOT in NOELLE_PATHS).
growthRoutes.get("/plan", async (c) => {
  return ok(c, await getOwnerPlanView(c.env.DB, { week: c.req.query("week") ?? undefined }));
});
growthRoutes.patch("/plan/:id", async (c) => {
  return ok(c, await updateOwnerPlanItem(c.env.DB, c.req.param("id"), await c.req.json<any>().catch(() => null)));
});

growthRoutes.post("/notes", async (c) => {
  const body = await c.req.json<{ business?: unknown; text?: unknown }>().catch(() => null);
  if (!body || typeof body.business !== "string" || typeof body.text !== "string") throw badRequest("Send the business and the note's words");
  return ok(c, await saveNote(c.env, { business: body.business, text: body.text, by: "Sequoia", via: "Growth page" }));
});

growthRoutes.get("/page", async (c) => {
  const db = c.env.DB;
  const { latest, before } = await latestReadings(db);
  const today = dayIdInZone(Date.now());
  const board = summarize(manifest, latest, before, today);
  const { roster, problems } = await loadRoster(db);
  const linked = [...new Set(roster.flatMap((e) => e.linked))];
  const loops = ((await db.prepare(
    `SELECT id, title, next_step, owner, next_date, business, status, source_key, updated_at FROM owner_open_loops
      WHERE (owner = ? OR source_key LIKE 'growth#%' OR source_key LIKE 'growth-yes#%' OR id IN (SELECT value FROM json_each(?)))
        AND (status = 'open' OR (status = 'closed' AND updated_at >= ?))
      ORDER BY updated_at DESC LIMIT 200`,
  ).bind(DIRECTOR, JSON.stringify(linked), Date.now() - HAPPENED_DAYS * 86_400_000).all<any>()).results ?? []);
  // The Director's cards are judgement calls (resume kind growth_proposal); the business rides in resume_detail.
  const cards = ((await db.prepare(
    `SELECT a.id, a.title, a.status, a.requested_at, j.resume_detail AS payload FROM approvals a JOIN judgement_calls j ON j.approval_id = a.id
      WHERE j.resume_kind = 'growth_proposal' AND j.state <> 'superseded' AND (a.status = 'pending' OR a.requested_at >= ?) ORDER BY a.requested_at DESC LIMIT 30`,
  ).bind(Date.now() - HAPPENED_DAYS * 86_400_000).all<any>()).results ?? []);
  const decisions = ((await db.prepare(
    `SELECT business, cycle, state, decision, evidence, test, actions, next_check FROM growth_decisions WHERE created_at >= ? ORDER BY cycle DESC, created_at DESC`,
  ).bind(Date.now() - HAPPENED_DAYS * 86_400_000).all<any>()).results ?? []);
  const parse = (t: string | null, d: unknown) => { try { return t ? JSON.parse(t) : d; } catch { return d; } };
  const aiReads = ((await db.prepare(`SELECT site, week, status, stop, run_at, prompts, answered, cited, mentioned, recommended, engines, extras FROM ai_answer_reads WHERE read_at >= ? ORDER BY week DESC`)
    .bind(Date.now() - 5 * 7 * 86_400_000).all<any>()).results ?? []);
  const noelle = await queueView(db);
  const hostOf = (key: string) => Object.entries(AI_SITES).find(([, v]) => v.business === key)?.[0] ?? null;
  const businesses = (manifest as any).scoreboard.businesses.map((b: any) => {
    const entry = roster.find((e) => e.key === b.key);
    const mine = (l: any) => entry?.linked.includes(l.id) || String(l.source_key ?? "").startsWith(`growth#${b.key}#`) || String(l.source_key ?? "").startsWith(`growth-yes#${b.key}#`) || (l.owner === DIRECTOR && (l.title as string).startsWith(`${b.label}:`));
    const own = loops.filter(mine);
    const ds = decisions.filter((d) => d.business === b.key).map((d) => ({ ...d, evidence: parse(d.evidence, []), test: parse(d.test, null), actions: parse(d.actions, []) }));
    const cs = cards.filter((x) => parse(x.payload, {})?.business === b.key).map(({ payload: _p, ...x }) => x);
    const host = hostOf(b.key);
    return {
      key: b.key, label: b.label,
      ai: host ? { host, ...aiCard(aiReads.filter((r) => r.site === host)) } : null,
      // Live, paused or parked comes from the one business map only (redo plan item 7, 4 Dec 2026).
      paused: pausedReason(b.key),
      onRoster: !!entry,
      // What Noelle last saw queued on each owned channel; a failed read says "not read", never an empty queue.
      queue: noelle.unread ? { unread: noelle.unread, channels: [] } : { unread: null, channels: noelle.queues[b.key] ?? [] },
      upcoming: {
        todos: own.filter((l) => l.status === "open").map((l) => ({ id: l.id, title: l.title, next: l.next_step, date: l.next_date, elsewhere: l.owner !== DIRECTOR && !String(l.source_key ?? "").startsWith("growth") })),
        cards: cs.filter((x) => x.status === "pending"),
      },
      // Happening is THIS week's decision only; an older one is history, with its date said.
      happening: { board: board.find((x: any) => x.key === b.key) ?? null, decision: ds[0] && ds[0].cycle >= weekStart(today) ? ds[0] : null, last: ds[0]?.cycle ?? null },
      happened: {
        decisions: ds[0] && ds[0].cycle >= weekStart(today) ? ds.slice(1) : ds,
        done: own.filter((l) => l.status !== "open").map((l) => ({ id: l.id, title: l.title, at: l.updated_at, status: l.status })),
        answered: cs.filter((x) => x.status !== "pending"),
      },
    };
  });
  // The Director's to-dos that name no one business (the "Growth Director: …" list): their own block.
  const placed = new Set(businesses.flatMap((b: any) => [...b.upcoming.todos, ...b.happened.done].map((t: any) => t.id)));
  const general = loops.filter((l) => !placed.has(l.id) && l.status === "open").map((l) => ({ id: l.id, title: l.title, next: l.next_step, date: l.next_date, elsewhere: l.owner !== DIRECTOR && !String(l.source_key ?? "").startsWith("growth") }));
  // This week = this Monday's Central cycle (the duty runs Mondays); a held decision counts as written.
  // One per business: the newest (rows arrive newest first), so a same-day re-run is not counted twice.
  const thisWeek = decisions.filter((d, i) => d.cycle >= weekStart(today) && decisions.findIndex((x) => x.business === d.business) === i);
  const week = { decided: thisWeek.filter((d) => d.state === "decided").length, held: thisWeek.filter((d) => String(d.state).startsWith("held")).length };
  return ok(c, { day: today, problems, general, businesses, week, noelle: noelle.last });
});

// TikTok (growth/tiktokLoader.ts). A job may load and may turn off; only her own sign-in turns on, approves a
// first video or marks an account browsed.
const TIKTOK_MAX_BYTES = 95 * 1024 * 1024; // under the Worker's 100 MB request limit

growthRoutes.post("/tiktok/load", async (c) => {
  if (Number(c.req.header("content-length") ?? 0) > TIKTOK_MAX_BYTES) throw new AppError(413, "The video is over 95 MB");
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file") as unknown as File | string | null | undefined;
  let record: LoadRecord | null = null;
  try { record = JSON.parse(String(form?.get("record") ?? "")) as LoadRecord; } catch { /* refused below */ }
  if (!file || typeof file === "string" || !record) throw badRequest("Send multipart: file (the video) and record (JSON).");
  if (file.size > TIKTOK_MAX_BYTES) throw new AppError(413, "The video is over 95 MB");
  const done = await load(c.env, record, await file.arrayBuffer());
  if (done.result === "refused") return c.json({ ok: false, error: done.why, ask: done.ask }, 409);
  if (done.result === "unknown") throw new AppError(503, done.why!);
  return ok(c, done);
});

growthRoutes.post("/tiktok/switch", async (c) => {
  const b = await c.req.json<{ business?: string; want?: string }>().catch(() => ({}) as { business?: string; want?: string });
  if (b.want !== "on" && b.want !== "off") throw badRequest('want is "on" or "off"');
  if (b.want === "on" && !openedByHer(c.get("session"))) throw new AppError(403, HERS_ONLY.message, HERS_ONLY.hint);
  // "all" only ever turns off: turning on is one business at a time.
  const list = b.business === "all" && b.want === "off" ? businesses() : businesses().filter((x) => x === b.business);
  if (!list.length) throw badRequest("That business is not on the account map");
  // Off always works. On is refused while Noelle may not act: the next tick would only turn it off again.
  const why = b.want === "on" ? await noelleStop(c.env) : "";
  if (why) throw new AppError(409, `NAMED STOP [NOELLE_NOT_RUNNING] ${why}: nothing was written`);
  const done: Record<string, unknown> = {};
  for (const business of list) done[business] = b.want === "on" ? await turnOn(c.env, business) : await turnOff(c.env, business);
  return ok(c, done);
});

growthRoutes.post("/tiktok/yes", async (c) => {
  if (!openedByHer(c.get("session"))) throw new AppError(403, HERS_ONLY.message, HERS_ONLY.hint);
  const b = await c.req.json<{ business?: string; format?: string }>().catch(() => ({}) as { business?: string; format?: string });
  if (!(await approveFormat(c.env, b.business ?? "", b.format ?? ""))) throw badRequest("Send a business on the account map and a format name");
  return ok(c, { approved: true });
});

growthRoutes.post("/tiktok/browse-asked", async (c) => {
  const b = await c.req.json<{ account?: string }>().catch(() => ({}) as { account?: string });
  if (!(await markBrowseAsked(c.env, b.account ?? ""))) throw badRequest("That account is not on the account map");
  return ok(c, { marked: true });
});

growthRoutes.post("/tiktok/browsed", async (c) => {
  if (!openedByHer(c.get("session"))) throw new AppError(403, HERS_ONLY.message, HERS_ONLY.hint);
  const b = await c.req.json<{ account?: string }>().catch(() => ({}) as { account?: string });
  if (!(await markBrowsed(c.env, b.account ?? ""))) throw badRequest("That account is not on the account map");
  return ok(c, { browsed: true });
});
