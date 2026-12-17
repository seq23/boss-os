import { Hono } from "hono";
import type { Context } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";
import { getSetting, setSetting } from "../lib/settings";
import { audit } from "../lib/audit";
import { pauseDuty } from "../duties/ownerEdits";
import scorecard from "../../../shared/boss/scorecard/manifest.json";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { STATES, addDays, centralDay, pauseTargets } from "../../../shared/boss/scorecard/scorecard.mjs";
import { operatingReport } from "../agents/simoneOperations";

/**
 * THE SCORECARD'S RECORD (owner ruling, 1 Nov 2026: "nothing runs unmeasured").
 *
 * The rows are src/shared/boss/scorecard/manifest.json. What each row has done — its state, its
 * clock, version B, a pause, and its weekly history — is kept here (setting `scorecard_state`),
 * written by the Monday run on her Mac (scripts/ops/scorecard-monday.mjs) and read by the Scorecard
 * page (☰ More → Scorecard).
 *
 *   GET  /         { state, strays, dailyChecks }          state null when no run has been recorded
 *   POST /run      the Monday run's results (refused when a row is unknown or a value is not a number)
 *   POST /strays   Kendra's monthly sweep: things running with no row get a default row here
 *   POST /restarted  the Mac switched a restarted row's workflows back on
 *   POST /paused     the Mac carried out a pause she approved: what turned off, what did not
 *   POST /b-live     the row's agent confirms version B is live: version B's clock starts that day
 *   POST /review     the Mac's checked review of a proposed pause (or that it failed): shown on her tap page
 *
 * NOTHING IS SWITCHED OFF WITHOUT HER TAP (owner, 16 Dec 2026: "we def need some intelligence and POVs
 * by experts behind any changes that could turn something off"). A second miss is "Pause proposed";
 * her email carries one link (`/tap/sc…`, routes/lpTap.ts → scorecardTap*) whose page has two buttons,
 * "Pause it" and "Keep running". A paused row's link has one button, "Restart it". A GET only shows the
 * page — no script presses anything, so a mail scanner changes nothing. Each link works once and for 14
 * days; the Monday run puts a fresh one in her email every week the row still waits on her.
 *
 * Her tap always wins over the Mac: the Mac's run carries the record it read that morning, so a row she
 * tapped after that read keeps her decision (`tapAt`), and only the Mac's new weekly line is added.
 */
export const scorecardRoutes = new Hono<{ Bindings: Env; Variables: Vars }>();

export const STATE_KEY = "scorecard_state";
export const STRAYS_KEY = "scorecard_strays";
const MAX_BYTES = 600_000;
const ROW_IDS = new Set((scorecard as any).rows.map((r: any) => r.id));

type Rec = Record<string, any>;
export interface ScorecardState { at: number; week: string; rows: Record<string, { state: string; note: string; next: string | null; record: Rec }> }

export async function loadState(db: D1Database): Promise<ScorecardState | null> {
  const raw = await getSetting(db, STATE_KEY);
  try { return raw ? (JSON.parse(raw) as ScorecardState) : null; } catch { return null; }
}

const isNumOrNull = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));

/** What is wrong with a run the Mac posted, by name. Numbers only: a string with an @ never gets in. */
export function runProblems(body: any): string[] {
  const p: string[] = [];
  if (!body || typeof body !== "object") return ["not an object"];
  if (!/^\d{4}-\d\d-\d\d$/.test(String(body.week))) p.push("no week");
  if (!Array.isArray(body.results) || body.results.length === 0) return [...p, "no results (a run that read nothing is a named stop, not a record)"];
  for (const r of body.results) {
    if (!ROW_IDS.has(r?.id)) p.push(`unknown row ${r?.id}`);
    if (!STATES.includes(r?.state)) p.push(`${r?.id}: unknown state`);
    for (const h of r?.record?.history ?? []) for (const k of ["first", "real", "firstRaw", "realRaw"]) if (!isNumOrNull(h[k]) && !(k.endsWith("Raw") && typeof h[k] === "string" && /^\d{4}-/.test(h[k]))) p.push(`${r.id}: history ${k} is not a number`);
    if (JSON.stringify(r ?? {}).includes("@")) p.push(`${r?.id}: carries an address`);
    // Paused means every switch was turned off and read back at her word (POST /paused), never the Mac's say.
    if (r?.state === "Paused" && !r?.record?.pausedOn) p.push(`${r?.id}: Paused with no recorded pause`);
    if ((r?.actions ?? []).some((a: any) => a?.kind === "pause")) p.push(`${r?.id}: a run never pauses; a pause waits on her tap`);
  }
  return p;
}

const token = () => `sc${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "").slice(0, 4)}`;
export const isScorecardToken = (t: string) => /^sc[a-f0-9]{36}$/.test(t);
/** A tap link works for 14 days; the Monday run swaps in a fresh one once a link is a week old. */
export const TOKEN_DAYS = 14;
const REMINT_DAYS = 7;
const ageDays = (on: string | null | undefined, today: string) => (on ? Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${on}T12:00:00Z`)) / 86_400_000) : Infinity);
/** Keep a link that is under a week old; otherwise a fresh one. Mutates `rec`. */
function freshToken(rec: Rec, field: "decisionToken" | "restartToken", today: string): string {
  if (rec[field] && ageDays(rec[`${field}On`], today) < REMINT_DAYS) return rec[field];
  rec[field] = token(); rec[`${field}On`] = today;
  return rec[field];
}

const OWNED = ["decisionToken", "decisionTokenOn", "restartToken", "restartTokenOn", "pauseApprovedOn", "pausedOn", "pausedTargets", "pauseError", "tapAt", "bLiveOn", "bLiveHow", "review", "reviewFailedOn", "decisions"];
const DEFS = new Map((scorecard as any).rows.map((r: any) => [r.id, r]));
const clean = (v: unknown, n: number) => String(v ?? "").replace(/@/g, " at ").replace(/\s+/g, " ").trim().slice(0, n);
/** A row can be restarted when it is paused, or when a pause she approved turned some switches off and then failed. */
const restartable = (state: string, rec: Rec) => state === "Paused" || Boolean(rec.pauseApprovedOn && rec.pauseError && rec.pausedTargets?.length);

/**
 * One row of the Mac's run, merged with what Boss OS already holds. Her tap wins: when the stored
 * record carries a tap the Mac's copy does not (`tapAt` newer), the stored row stays as it is and only
 * the Mac's newest weekly line is added. Links are minted here, never by the Mac. Pure but for ids.
 */
export function mergeRow(prev: { state: string; note: string; next: string | null; record: Rec } | undefined, r: any, today: string) {
  const mine = prev?.record ?? {};
  if ((mine.tapAt ?? 0) > (r.record?.tapAt ?? 0)) {
    const line = (r.record?.history ?? []).at(-1);
    const history = [...(mine.history ?? []).filter((h: any) => h.week !== line?.week), ...(line ? [line] : [])].slice(-26);
    return { row: { ...prev!, record: { ...mine, history } }, kept: true };
  }
  const record: Rec = { ...r.record };
  // Links, her approval and what was switched off are Boss OS's: the Mac's copy never sets them.
  for (const f of OWNED) record[f] = mine[f] ?? null;
  if (r.state === "Paused" && !record.pausedOn) return { row: prev ?? { state: "Too early", note: "", next: null, record }, kept: true };
  if (r.state === "Pause proposed" && !record.pauseApprovedOn) freshToken(record, "decisionToken", today);
  else { record.decisionToken = null; record.decisionTokenOn = null; }
  if (restartable(r.state, record)) freshToken(record, "restartToken", today);
  else { record.restartToken = null; record.restartTokenOn = null; }
  return { row: { state: r.state, note: String(r.note ?? "").slice(0, 600), next: r.next ?? null, record }, kept: false };
}

scorecardRoutes.get("/", async (c) => {
  const state = await loadState(c.env.DB);
  const raw = await getSetting(c.env.DB, STRAYS_KEY);
  let strays: unknown[] = [];
  try { strays = raw ? JSON.parse(raw).items ?? [] : []; } catch { strays = []; }
  const daily = await c.env.DB.prepare(
    `SELECT finished_at, outcome, reason FROM duty_runs
      WHERE duty_id = ? AND source = 'launchd' ORDER BY finished_at DESC LIMIT 1`,
  ).bind("duty_deal_grid").first<{ finished_at: number; outcome: string; reason: string | null }>();
  const today = centralDay();
  const checked = daily?.outcome === "ok" && daily.reason?.startsWith("MONIQUE DAILY CHECK: ");
  const dailyChecks = {
    "brokerage-deal-matches": daily && centralDay(daily.finished_at) === today
      ? { day: today, status: checked ? "checked" : "needs-review",
          // Her words only: the log's verdict prefix and stop code stay in the log.
          note: daily.reason?.replace(/^MONIQUE DAILY CHECK: /, "").replace(/^NAMED STOP \[[A-Z_]+\]\s*/, "") || "The brokerage coverage check did not report a verdict." }
      : { day: today, status: "pending", note: "Today's brokerage coverage check has yet to report." },
  };
  const operations = await operatingReport(c.env.DB).catch(() => null);
  const workerChecks = operations?.rows.filter((row) => row.kind === "schedule" && row.id.startsWith("worker-check:"))
    .map(({ id, name, state, evidence }) => ({ id, name, state, evidence })) ?? [];
  return ok(c, { state, strays, dailyChecks, workerChecks });
});

scorecardRoutes.post("/run", async (c) => {
  const body = await c.req.json().catch(() => null);
  const problems = runProblems(body);
  if (problems.length) throw badRequest("That is not a scorecard run", problems.slice(0, 3).join("; "));
  const prev = await loadState(c.env.DB);
  const rows: ScorecardState["rows"] = { ...(prev?.rows ?? {}) };
  const tokens: Record<string, { decide?: string; restart?: string }> = {};
  const today = centralDay();
  const kept: string[] = [];
  for (const r of body.results) {
    const m = mergeRow(prev?.rows?.[r.id], r, today);
    rows[r.id] = m.row;
    if (m.kept) kept.push(r.id);
    const rec = m.row.record;
    if (rec.decisionToken && m.row.state === "Pause proposed") tokens[r.id] = { decide: rec.decisionToken };
    if (rec.restartToken && restartable(m.row.state, rec)) tokens[r.id] = { ...tokens[r.id], restart: rec.restartToken };
  }
  const rec: ScorecardState = { at: Date.now(), week: body.week, rows };
  const text = JSON.stringify(rec);
  if (text.length > MAX_BYTES) throw badRequest("The scorecard record is too big to keep");
  await setSetting(c.env.DB, STATE_KEY, text);
  const counts: Record<string, number> = {};
  for (const r of body.results) counts[r.state] = (counts[r.state] ?? 0) + 1;
  await audit(c.env.DB, { actor: "mac", lane: "ops", entityType: "scorecard", entityId: body.week, action: "scorecard_run_recorded", detail: { counts, kept_her_tap: kept, actions: body.results.filter((r: any) => r.actions?.length).map((r: any) => ({ id: r.id, actions: r.actions.map((a: any) => a.kind) })) } });
  return ok(c, { recorded: body.results.length, tokens, kept });
});

scorecardRoutes.post("/strays", async (c) => {
  const body = await c.req.json<{ items?: Array<{ key: string; name: string; business?: string; where: string }> }>().catch(() => null);
  const items = Array.isArray(body?.items) ? body!.items : null;
  if (!items) throw badRequest("Send { items: [...] }");
  if (items.some((i) => typeof i?.key !== "string" || typeof i?.name !== "string" || JSON.stringify(i).includes("@"))) throw badRequest("Each stray needs a key and a name, and no address");
  const today = centralDay();
  const raw = await getSetting(c.env.DB, STRAYS_KEY);
  const have: Array<Record<string, unknown>> = (() => { try { return raw ? JSON.parse(raw).items ?? [] : []; } catch { return []; } })();
  const known = new Set(have.map((h) => h.key));
  const added = items.filter((i) => !known.has(i.key)).map((i) => ({ ...i, found: today, state: "No number", note: "Running with no scorecard row: a default row was added (first floor day 30, real floor day 60); its source still needs wiring." }));
  await setSetting(c.env.DB, STRAYS_KEY, JSON.stringify({ at: Date.now(), items: [...have.filter((h) => items.some((i) => i.key === h.key)), ...added] }));
  await audit(c.env.DB, { actor: "emp_kendra", lane: "ops", entityType: "scorecard", entityId: "strays", action: "scorecard_strays_recorded", detail: { seen: items.length, added: added.map((a) => a.key) } });
  return ok(c, { seen: items.length, added: added.length });
});

scorecardRoutes.post("/restarted", async (c) => {
  const body = await c.req.json<{ id?: string }>().catch(() => null);
  const st = await loadState(c.env.DB);
  const row = body?.id ? st?.rows?.[body.id] : null;
  if (!st || !row) throw badRequest("No such scorecard row");
  row.record.pendingEnable = [];
  await setSetting(c.env.DB, STATE_KEY, JSON.stringify(st));
  return ok(c, { id: body!.id });
});

/**
 * The Mac carried out a pause she approved. `done` lists each switch turned off and read back (with
 * `ours`: false when it was already off, so a restart leaves it alone); `failed` says what did not.
 * Paused is recorded only when nothing failed. Returns the row so the Mac judges from it.
 */
scorecardRoutes.post("/paused", async (c) => {
  const body = await c.req.json<{ id?: string; done?: any[]; failed?: string[] }>().catch(() => null);
  const st = await loadState(c.env.DB);
  const row = body?.id ? st?.rows?.[body.id] : null;
  if (!st || !row) throw badRequest("No such scorecard row");
  const rec = row.record;
  if (!rec.pauseApprovedOn || rec.pausedOn) throw badRequest("That row has no pause waiting", "Only a pause she approved is carried out.");
  const done = Array.isArray(body!.done) ? body!.done.filter((t) => t && typeof t === "object" && typeof t.kind === "string") : [];
  const failed = Array.isArray(body!.failed) ? body!.failed.map((f) => String(f).replace(/@/g, " at ").slice(0, 200)) : [];
  if (JSON.stringify(done).includes("@")) throw badRequest("A switch carries an address");
  const today = centralDay();
  // One switch is its kind, its repo (one workflow file can live in several repos) and its name. A retry
  // keeps each switch's first record, so its `ours` stays what the first pause found.
  const switchId = (t: any) => JSON.stringify([t.kind, t.repo ?? null, t.duty ?? t.key ?? t.file]);
  const seen = new Set((rec.pausedTargets ?? []).map(switchId));
  rec.pausedTargets = [...(rec.pausedTargets ?? []), ...done.filter((t) => !seen.has(switchId(t)))];
  if (failed.length) {
    rec.pauseError = failed.join("; ").slice(0, 300);
    row.state = "Pause proposed";
    row.note = `You said pause it on ${rec.pauseApprovedOn}, but the pause did not finish: ${rec.pauseError}. Sent to repairs; it is still running where it could not be stopped.`;
    // Some switches are already off: she can turn them back on with a restart while repairs work.
    if (rec.pausedTargets.length) freshToken(rec, "restartToken", today);
  } else {
    rec.pauseError = null;
    rec.pausedOn = today;
    freshToken(rec, "restartToken", today);
    row.state = "Paused";
    row.note = `Paused on ${today} at your word; nothing deleted.`;
  }
  await setSetting(c.env.DB, STATE_KEY, JSON.stringify(st));
  await audit(c.env.DB, { actor: "mac", lane: "ops", entityType: "scorecard", entityId: body!.id!, action: failed.length ? "scorecard_pause_failed" : "scorecard_paused", detail: { done: done.map((t) => t.kind), failed: failed.length } });
  return ok(c, { id: body!.id, row });
});

/**
 * VERSION B IS LIVE (expert panel, 16 Dec 2026, must-fix 1: "The B clock starts only when B is shipped and
 * confirmed"). The row's agent, or Simone for a B that is hers, confirms it here with what was changed. A B that
 * changes a price, a free limit, a paid service or who is contacted (`versionB.hers`) is confirmed only with
 * `approvedBy: "owner"` and where she said yes (`approval`): the agent's task says to ask her first.
 */
scorecardRoutes.post("/b-live", async (c) => {
  const body = await c.req.json<{ id?: string; how?: string; approvedBy?: string; approval?: string }>().catch(() => null);
  const st = await loadState(c.env.DB);
  const row = body?.id ? st?.rows?.[body.id] : null;
  const def: any = body?.id ? DEFS.get(body.id) : null;
  if (!st || !row || !def) throw badRequest("No such scorecard row");
  const rec = row.record;
  if (row.state !== "Making version B" || !rec.bAskedOn) throw badRequest("That row is not making a version B", "Only a version B the Scorecard asked for is confirmed here.");
  if (rec.bLiveOn && rec.bLiveOn >= rec.bAskedOn) throw badRequest("Version B is already confirmed live", `It went live on ${rec.bLiveOn}; its clock started that day and is not restarted.`);
  const how = clean(body!.how, 300);
  if (how.length < 8) throw badRequest("Say what was changed", "Send { id, how } with what version B changed, in a sentence.");
  if (def.versionB?.hers && !(body!.approvedBy === "owner" && clean(body!.approval, 200).length >= 4)) throw badRequest("This version B is hers to approve", "It changes a price, a free limit, a paid service or who is contacted: confirm it only with approvedBy \"owner\" and where she said yes.");
  const today = centralDay();
  const bDays = (scorecard as any).defaults?.versionBDays ?? 30;
  Object.assign(rec, { bLiveOn: today, bLiveHow: how, bOn: today });
  row.state = "Trying version B";
  row.next = addDays(today, bDays);
  row.note = `Version B live since ${today}: ${how} Judged again ${row.next}.`;
  await setSetting(c.env.DB, STATE_KEY, JSON.stringify(st));
  await audit(c.env.DB, { actor: "agent", lane: "ops", entityType: "scorecard", entityId: body!.id!, action: "scorecard_version_b_live", detail: { hers: def.versionB?.hers ?? null, approval: def.versionB?.hers ? clean(body!.approval, 200) : null } });
  return ok(c, { id: body!.id, row });
});

/** The checked review of a proposed pause (review.mjs checks it on the Mac), or that it failed this week. */
scorecardRoutes.post("/review", async (c) => {
  const body = await c.req.json<{ id?: string; review?: any; failed?: string }>().catch(() => null);
  const st = await loadState(c.env.DB);
  const row = body?.id ? st?.rows?.[body.id] : null;
  if (!st || !row) throw badRequest("No such scorecard row");
  const rec = row.record;
  if (row.state !== "Pause proposed" || rec.pauseApprovedOn) throw badRequest("That row has no pause waiting on her");
  const today = centralDay();
  if (body!.failed) {
    rec.reviewFailedOn = today;
  } else {
    const r = body!.review ?? {};
    const fields = ["skeptic", "cause", "keepCost", "pauseLoss"];
    if (!["pause", "keep"].includes(r.recommendation) || fields.some((f) => typeof r[f] !== "string" || !r[f].trim() || r[f].length > 400) || /@|https?:/i.test(JSON.stringify(r))) throw badRequest("That is not a checked review");
    rec.review = { ...Object.fromEntries(fields.map((f) => [f, clean(r[f], 400)])), recommendation: r.recommendation, forProposal: rec.pauseProposedOn ?? null, on: today };
    rec.reviewFailedOn = null;
  }
  await setSetting(c.env.DB, STATE_KEY, JSON.stringify(st));
  await audit(c.env.DB, { actor: "mac", lane: "ops", entityType: "scorecard", entityId: body!.id!, action: body!.failed ? "scorecard_review_failed" : "scorecard_review_recorded", detail: { recommendation: rec.review?.recommendation ?? null } });
  return ok(c, { id: body!.id });
});

// ─── The one-tap links: Pause it / Keep running, and Restart it ────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** A tap page. Buttons only: no script presses anything, so opening the link never acts. */
function page(title: string, line: string | string[], buttons: Array<{ action: string; label: string; quiet?: boolean }> = []) {
  const paras = (Array.isArray(line) ? line : [line]).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("");
  const auto = buttons.map((b) => `<form method="post" action="${esc(b.action)}"><button type="submit"${b.quiet ? ' class="quiet"' : ""}>${esc(b.label)}</button></form>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#faf8f5;color:#222;margin:0;padding:48px 20px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{margin:0 auto 18px;color:#555;max-width:560px}form{margin:0 0 12px}button{font:inherit;padding:14px 28px;border-radius:10px;border:0;background:#1f4d3a;color:#fff;min-width:200px}button.quiet{background:#e9e4dc;color:#222}
</style></head><body><h1>${esc(title)}</h1>${paras}${auto}</body></html>`;
}

async function byToken(db: D1Database, t: string) {
  const st = await loadState(db);
  const today = centralDay();
  for (const [id, row] of Object.entries(st?.rows ?? {})) {
    const rec = row.record ?? {};
    const kind = rec.decisionToken === t ? "decide" : rec.restartToken === t ? "restart" : null;
    if (!kind) continue;
    const on = kind === "decide" ? rec.decisionTokenOn : rec.restartTokenOn;
    // A link left from an older record (no date) or older than 14 days has expired.
    if (ageDays(on, today) > TOKEN_DAYS) return { expired: true as const };
    if (kind === "decide" && (row.state !== "Pause proposed" || rec.pauseApprovedOn)) return null;
    if (kind === "restart" && !restartable(row.state, rec)) return null;
    return { st, id, row, kind, def: (scorecard as any).rows.find((r: any) => r.id === id) };
  }
  return null;
}

const DONE = () => page("This link has done its job", "Nothing else to do here.");
const EXPIRED = () => page("This link has expired", "Nothing was changed. Your next Monday email has a fresh one, and the Scorecard page shows the row.");

export async function scorecardTapGet(c: Context<{ Bindings: Env; Variables: Vars }>, t: string) {
  const f = await byToken(c.env.DB, t);
  if (!f) return c.html(DONE());
  if ("expired" in f) return c.html(EXPIRED());
  const name = f.def?.initiative ?? "this";
  if (f.kind === "decide") {
    const rv = f.row.record.review;
    const fresh = rv && rv.forProposal === f.row.record.pauseProposedOn;
    const review = fresh
      ? [`The review suggests ${rv.recommendation === "pause" ? "pausing it" : "keeping it running"}.`, `Keeping it: ${rv.keepCost}`, `Pausing: ${rv.pauseLoss}`, `The skeptic's case: ${rv.skeptic}`, `Likely cause: ${rv.cause}`]
      : ["The expert review did not finish this week; you can still decide."];
    return c.html(page(`Pause ${name}?`, [f.row.note, ...review, `Pausing turns off its own switches; nothing is deleted, and you get a one-tap restart. Keep running gives it another ${(scorecard as any).defaults?.versionBDays ?? 30} days.`],
      [{ action: "?do=pause", label: "Pause it" }, { action: "?do=keep", label: "Keep running", quiet: true }]));
  }
  return c.html(page(`Restart ${name}?`, "It runs again and is judged from its first floor.", [{ action: "?do=restart", label: "Restart it" }]));
}

/**
 * Her tap. "Pause it" records her approval; the Mac's next daily run turns the switches off and reads
 * them back (POST /paused). "Keep running" withdraws the proposal and gives version B a fresh window.
 * "Restart it" turns back on only what the Scorecard itself turned off. Each link works once.
 */
export async function scorecardTapPost(c: Context<{ Bindings: Env; Variables: Vars }>, t: string) {
  const f = await byToken(c.env.DB, t);
  if (!f) return c.html(DONE());
  if ("expired" in f) return c.html(EXPIRED());
  const action = c.req.query("do") ?? "";
  const today = centralDay();
  const rec = f.row.record;
  const name = f.def?.initiative ?? "It";
  const bDays = (scorecard as any).defaults?.versionBDays ?? 30;
  // Her choice, the review's recommendation and a check 60 days on (review.mjs reviewerScore).
  if (f.kind === "decide" && (action === "pause" || action === "keep")) {
    const rv = rec.review && rec.review.forProposal === rec.pauseProposedOn ? rec.review.recommendation : null;
    rec.decisions = [...(rec.decisions ?? []), { on: today, recommended: rv, chose: action, checkOn: addDays(today, 60) }].slice(-10);
  }
  if (f.kind === "decide" && action === "pause") {
    Object.assign(rec, { pauseApprovedOn: today, pauseError: null, decisionToken: null, decisionTokenOn: null, tapAt: Date.now() });
    f.row.note = `You said pause it on ${today}; it is switched off on the next morning run. Nothing deleted.`;
  } else if (f.kind === "decide" && action === "keep") {
    Object.assign(rec, { pauseProposedOn: null, waitUntil: null, keptOn: today, bOn: today, decisionToken: null, decisionTokenOn: null, tapAt: Date.now() });
    f.row.state = "Trying version B";
    f.row.next = addDays(today, bDays);
    f.row.note = `You kept it running on ${today}; judged again ${f.row.next}.`;
  } else if (f.kind === "restart" && action === "restart") {
    const legacy = !Array.isArray(rec.pausedTargets);
    const ours = legacy ? pauseTargets(f.def, schedule as any) : rec.pausedTargets.filter((x: any) => x.ours !== false);
    for (const x of ours) {
      if (x.kind === "duty") await pauseDuty(c.env, x.duty, false).catch(() => null);
      // A row paused before 0420 wrote the shared slot with a "Scorecard:" reason: lift only that one.
      if (x.kind === "outreach" && legacy) await c.env.DB.prepare(`UPDATE outreach_domain_state SET paused_at = NULL, pause_reason = NULL, updated_at = ? WHERE business_key = ? AND pause_reason LIKE 'Scorecard:%'`).bind(Date.now(), x.key).run();
      // Only the Scorecard's own hold (0420): a complaint, bounce or Toni pause is never lifted here.
      if (x.kind === "outreach") await c.env.DB.prepare(`UPDATE outreach_domain_state SET scorecard_paused_at = NULL, scorecard_pause_reason = NULL, updated_at = ? WHERE business_key = ?`).bind(Date.now(), x.key).run();
    }
    Object.assign(rec, { start: today, bOn: null, bAskedOn: null, bLateOn: null, waitUntil: null, missed: null, pauseProposedOn: null, pauseApprovedOn: null, pauseError: null, pausedOn: null, pausedTargets: null, restartToken: null, restartTokenOn: null, restartedOn: today, tapAt: Date.now(), pendingEnable: ours.filter((x: any) => x.kind === "workflow") });
    f.row.state = "Too early";
    f.row.note = `Restarted ${today}; judged again from its first floor.`;
  } else {
    return c.html(page("Nothing was changed", "That button does not belong to this link."));
  }
  await setSetting(c.env.DB, STATE_KEY, JSON.stringify(f.st));
  const what = f.kind === "restart" ? "scorecard_restarted" : action === "pause" ? "scorecard_pause_approved" : "scorecard_kept_running";
  await audit(c.env.DB, { actor: "owner", lane: "ops", entityType: "scorecard", entityId: f.id, action: what, detail: { via: "one_tap" } });
  if (action === "pause") return c.html(page("Pause approved ✓", `${name} is switched off on tomorrow morning's run. You'll get a one-tap restart once it is paused.`));
  if (action === "keep") return c.html(page("Kept running ✓", `${name} keeps going with version B and is judged again on ${f.row.next}.`));
  const later = rec.pendingEnable.length ? " Its scheduled runs on GitHub come back on with tomorrow morning's check." : "";
  return c.html(page("Restarted ✓", `${name} is running again and will be judged from its first floor.${later}`));
}
