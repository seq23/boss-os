/**
 * CAMILLE'S MONDAY CONTRACTS AND GRANTS DIGEST, THE WORKER HALF (owner, 12 Dec 2026: "camille do all",
 * "make sure no paid models are used for it", "if usage is gone we can skip until its back").
 *
 * Runs as code on the hourly runDuties tick (panel Decision 2: never an agent task, never Simone):
 *   1. SCAN, daily from 05:00 Central (`whatIsDue`): SAM.gov, NYC City Record; Memphis and Shelby are
 *      NOT_READ by name. Items upsert into gov_items; the day's feed states go on the gov_runs row.
 *   2. DIGEST, Mondays from 07:00 Central: judge the week's open items (core.ts), read USAspending for
 *      card candidates (price evidence, incumbent), write a one-line summary per card through govWrite
 *      (free Gemini only; WAITING_FREE_ALLOWANCE = the summary is skipped and said so, never a weaker
 *      model), and park one email per lane in gov_outbox. The errand-reminders tick sends it from Camille.
 *   3. AMBER, from the 15th: a kit per eligible owner, ready by the 20th; Valerie's waits for her one-tap
 *      "still eligible". Each answer must differ from last month's (tooSimilar).
 *   4. TAPS (`/tap/gv…`, routes/lpTap.ts): Yes builds the paste-only quote kit and sets T-3 / T-1
 *      reminders; No records a reason chip; Ask gets Camille's answer; Stop pauses a lane. On a reminder,
 *      Already sent / Not bidding record the answer and cancel the reminder still to come; on Valerie's Amber
 *      check, No records "not eligible", writes no kit and ends the monthly check. A GET never acts.
 *
 * Nothing here sends to an agency or a prime, fills a browser, signs, certifies or pays.
 */
import { bodyLimit } from "hono/body-limit";
import { pressForm, type Press } from "../lib/pressForm";
import { Hono } from "hono";
import type { Context } from "hono";
import type { Env, Vars } from "../env";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { getSetting, setSetting } from "../lib/settings";
import { ORIGIN } from "../clients/hicksUpdate";
import { wallClock } from "../../../shared/boss/schedule/clock.mjs";
import {
  LANES, LANE_MAX, WATCH_MAX, DAY_MS, isLane, judge, composeDigest, reminderLayout, amberConfirmLayout, amberKitLayout, healthLine, whatIsDue, killRule, brokerageProblems,
  type Lane, type Item, type FeedState, type CardView, type Verdict, type DropReason,
  type GovLayout,
} from "../../../shared/boss/gov/core";
import { priceEvidence, quoteKit, amberKit, kitPage, tooSimilar, wageFloor, AMBER_LANES, type GovEntity, type Kit, type PriceRead } from "../../../shared/boss/gov/kits";
import { govWrite, WAIT_STOP, type GovWriteInput, type GovWriteResult } from "./govWrite";
import { readSam, readNyc, readPrice, NOT_READ_FEEDS } from "./feeds";
import { recordRun } from "../agents/runRecord";

export const LANES_KEY = "gov_lanes";
export const CLAIM_HOLD_MS = 15 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export interface LaneConf { to?: string | null; paused?: string | null }
export type Lanes = Partial<Record<Lane, LaneConf>>;
export interface GovDeps {
  fetch: typeof fetch;
  write: (input: GovWriteInput) => Promise<GovWriteResult>;
  price: (item: Item, now: number) => Promise<PriceRead>;
}
export function depsFor(env: Env, fetchImpl: typeof fetch = fetch): GovDeps {
  return { fetch: fetchImpl, write: (input) => govWrite(env as any, input), price: (item, now) => readPrice(item, now, fetchImpl) };
}

const json = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) as T : d; } catch { return d; } };
const pad = (n: number) => String(n).padStart(2, "0");
export const centralDay = (ms: number) => { const c = wallClock(ms); return `${c.y}-${pad(c.m)}-${pad(c.d)}`; };
const zoneShift = (ms: number) => wallClock(ms);
/** Why a sources-sought notice is on the watch list: answering one is how a small business is seen before the bid opens. */
const SOURCES_SOUGHT = "an early \"who could do this?\" notice, not a bid yet. You can answer it on the notice page by the due date, and answering gets you noticed before the bid opens";

export const govToken = () => {
  const b = crypto.getRandomValues(new Uint8Array(28));
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  return `gv${[...b].map((x) => abc[x % abc.length]).join("").slice(0, 28)}`;
};
export const isGovToken = (t: string) => /^gv[A-Za-z0-9]{28}$/.test(t);
const tap = (token: string, d: string) => `${ORIGIN}/tap/${token}?do=${d}`;

export async function lanesOf(db: D1Database): Promise<Lanes> { return json<Lanes>(await getSetting(db, LANES_KEY), {}); }
async function setLane(db: D1Database, lane: Lane, patch: LaneConf) {
  const all = await lanesOf(db);
  all[lane] = { ...(all[lane] ?? {}), ...patch };
  await setSetting(db, LANES_KEY, JSON.stringify(all));
}

export async function loadEntities(db: D1Database): Promise<GovEntity[]> {
  const rows = (await db.prepare(`SELECT id, lane, name, facts_json FROM gov_entities ORDER BY id`).all<{ id: string; lane: string; name: string; facts_json: string }>()).results ?? [];
  return rows.filter((r) => isLane(r.lane)).map((r) => ({ ...json<Partial<GovEntity>>(r.facts_json, {}), id: r.id, lane: r.lane as Lane, name: r.name }));
}

/** One claim per kind and day; a crashed claim is re-offered after 15 minutes, a partial scan after an hour. */
async function claim(db: D1Database, kind: string, day: string, now: number): Promise<boolean> {
  const r = await db.prepare(`INSERT OR IGNORE INTO gov_runs (kind, day, status, claimed_at) VALUES (?,?,'running',?)`).bind(kind, day, now).run();
  if (r.meta.changes) return true;
  const re = await db.prepare(
    `UPDATE gov_runs SET status = 'running', claimed_at = ? WHERE kind = ? AND day = ? AND ((status = 'running' AND claimed_at < ?) OR (status = 'partial' AND claimed_at < ?))`,
  ).bind(now, kind, day, now - CLAIM_HOLD_MS, now - 60 * 60 * 1000).run();
  return Boolean(re.meta.changes);
}
const finish = (db: D1Database, kind: string, day: string, status: string, detail: unknown, now: number) =>
  db.prepare(`UPDATE gov_runs SET status = ?, detail_json = ?, finished_at = ? WHERE kind = ? AND day = ?`).bind(status, JSON.stringify(detail), now, kind, day).run();
const release = (db: D1Database, kind: string, day: string) => db.prepare(`DELETE FROM gov_runs WHERE kind = ? AND day = ? AND status = 'running'`).bind(kind, day).run();
/** A kit being written holds a claim on its card (kind `kit`, the card's id), so a second Yes tap never pays for a second writer call. */
const building = async (db: D1Database, cardId: string, now: number) =>
  Boolean(await db.prepare(`SELECT 1 FROM gov_runs WHERE kind = 'kit' AND day = ? AND status = 'running' AND claimed_at >= ?`).bind(cardId, now - CLAIM_HOLD_MS).first());
const BUILDING = () => page("Camille is building your kit", "Give it a few minutes, then open it here.", `<a class="b" href="?do=kit">Open the kit</a>`);

// ─── 1. The daily scan ───────────────────────────────────────────────────────────────────────────

export async function scan(env: Env, now: number, deps: GovDeps): Promise<FeedState[]> {
  const db = env.DB;
  const day = centralDay(now);
  const sam = await readSam(now, {
    key: env.SAM_GOV_API_KEY,
    usedToday: async () => (await db.prepare(`SELECT calls FROM gov_feed_calls WHERE day = ? AND source = 'sam'`).bind(day).first<{ calls: number }>())?.calls ?? 0,
    countCall: async () => { await db.prepare(`INSERT INTO gov_feed_calls (day, source, calls) VALUES (?, 'sam', 1) ON CONFLICT(day, source) DO UPDATE SET calls = calls + 1`).bind(day).run(); },
  }, deps.fetch);
  const nyc = await readNyc(now, deps.fetch);
  const items = [...sam.items, ...nyc.items];
  for (let i = 0; i < items.length; i += 50) {
    await db.batch(items.slice(i, i + 50).map((it) => db.prepare(
      `INSERT INTO gov_items (id, source, data_json, due_at, first_seen_at, last_seen_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, due_at = excluded.due_at, last_seen_at = excluded.last_seen_at`,
    ).bind(it.id, it.source, JSON.stringify(it), it.dueAt, now, now)));
  }
  return [sam.state, nyc.state, ...NOT_READ_FEEDS];
}

/** The week's feed states: a feed read on any day counts as read; one never read all week is NOT read. */
export async function weekFeeds(db: D1Database, now: number): Promise<FeedState[]> {
  const rows = (await db.prepare(`SELECT detail_json FROM gov_runs WHERE kind = 'scan' AND day >= ? AND detail_json IS NOT NULL`).bind(centralDay(now - 6 * DAY_MS)).all<{ detail_json: string }>()).results ?? [];
  const by = new Map<string, FeedState>();
  for (const r of rows) for (const f of json<{ feeds?: FeedState[] }>(r.detail_json, {}).feeds ?? []) {
    const had = by.get(f.source);
    by.set(f.source, had ? { ...had, read: had.read || f.read, items: had.items + f.items, stop: had.read ? had.stop : f.stop, why: had.read ? had.why : f.why } : { ...f });
  }
  if (!by.size) return [
    { source: "sam", read: false, items: 0, stop: "SCAN_DID_NOT_RUN", why: "no daily scan ran this week" },
    { source: "nyc", read: false, items: 0, stop: "SCAN_DID_NOT_RUN", why: "no daily scan ran this week" },
    ...NOT_READ_FEEDS,
  ];
  return [...by.values()];
}

// ─── 2. The Monday digest ────────────────────────────────────────────────────────────────────────

type CardRow = { id: string; week: string; lane: string; item_id: string; kind: string; entity_id: string | null; band: string; score: number | null; view_json: string; tap_token: string | null; status: string; reason: string | null; kit_json: string | null; decided_at: number | null; created_at: number };

const NO_CHIPS: Record<string, string> = { not_ours: "Not our kind of work", too_small: "Too small to bother", too_big: "Too big for us", no_time: "No time this week", other: "Something else" };

export async function digest(env: Env, now: number, deps: GovDeps) {
  const db = env.DB;
  const week = centralDay(now);
  const entities = await loadEntities(db);
  const lanes = await lanesOf(db);
  const feeds = await weekFeeds(db, now);
  const shown = new Set(((await db.prepare(`SELECT DISTINCT item_id FROM gov_cards WHERE kind = 'bid' AND week < ?`).bind(week).all<{ item_id: string }>()).results ?? []).map((r) => r.item_id));
  const items = ((await db.prepare(`SELECT data_json FROM gov_items WHERE last_seen_at >= ? AND (due_at IS NULL OR due_at > ?)`).bind(now - 8 * DAY_MS, now).all<{ data_json: string }>()).results ?? [])
    .map((r) => json<Item | null>(r.data_json, null)).filter((x): x is Item => x !== null && !shown.has(x.id));

  // Price evidence for the card candidates only (USAspending is free; two calls at most per candidate).
  const first = judge(items, entities, now);
  const byId = new Map(items.map((i) => [i.id, i]));
  const candidates = LANES.flatMap((lane) => first.verdicts.filter((v) => v.lane === lane && v.band === "card").sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, LANE_MAX[lane] + 2));
  const evidence = new Map<string, ReturnType<typeof priceEvidence>>();
  for (const v of candidates) evidence.set(v.itemId, priceEvidence(await deps.price(byId.get(v.itemId)!, now)));
  const final = judge(items, entities, now, Object.fromEntries([...evidence].map(([k, e]) => [k, e.incumbent])));

  // A "not our kind of work" No on a NAICS in the last 180 days moves that NAICS's cards to the watch list.
  const noRows = (await db.prepare(`SELECT c.lane, i.data_json FROM gov_cards c JOIN gov_items i ON i.id = c.item_id WHERE c.status = 'no' AND c.reason = 'not_ours' AND c.decided_at >= ?`).bind(now - 180 * DAY_MS).all<{ lane: string; data_json: string }>()).results ?? [];
  const notOurs = new Set(noRows.map((r) => `${r.lane}:${json<Item | null>(r.data_json, null)?.naics ?? ""}`));
  const verdicts: Verdict[] = final.verdicts.map((v) => v.band === "card" && notOurs.has(`${v.lane}:${byId.get(v.itemId)?.naics ?? ""}`) ? { ...v, band: "watch", why: [...v.why, "You said No to this kind of work before."] } : v);

  let skipped = 0;
  let waiting = false;
  const sent: Lane[] = [];
  const notes: { lane: Lane; cards: number; note: string }[] = [];
  // Queueing is not sending: what went out is read from the earlier rows the mail provider accepted.
  const earlier = await db.prepare(
    `SELECT substr(key, -10) AS day, COUNT(*) AS queued, COUNT(emailed_at) AS sent FROM gov_outbox WHERE kind = 'digest' AND substr(key, -10) < ? GROUP BY day ORDER BY day DESC LIMIT 1`,
  ).bind(week).first<{ day: string; queued: number; sent: number }>();
  const health = { feeds, seen: items.length, kept: verdicts.length, dropped: final.dropped.length, earlier };
  const held = () => notes.filter((n) => n.note).length;

  // Her lane last, so her copy carries the other lanes and the weekly health line (Decision 18).
  for (const lane of [...LANES.filter((l) => l !== "sequoia"), "sequoia" as const]) {
    const conf = lanes[lane] ?? {};
    // The 6-month kill rule (Decision 9): a lane with 26 weeks of digests and no card is paused, and she is told.
    const weeksSent = (await db.prepare(`SELECT COUNT(*) AS n FROM gov_outbox WHERE kind = 'digest' AND lane = ? AND emailed_at IS NOT NULL`).bind(lane).first<{ n: number }>())?.n ?? 0;
    const lastCard = (await db.prepare(`SELECT MAX(created_at) AS t FROM gov_cards WHERE kind = 'bid' AND band = 'card' AND lane = ?`).bind(lane).first<{ t: number | null }>())?.t ?? null;
    if (!conf.paused && killRule(weeksSent, lastCard === null ? null : Math.floor((now - lastCard) / WEEK_MS))) {
      conf.paused = "no biddable card in 6 months, so this lane is paused";
      await setLane(db, lane, { paused: conf.paused });
    }
    const laneCards = verdicts.filter((v) => v.lane === lane && v.band === "card").sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, LANE_MAX[lane]);
    if (conf.paused) { notes.push({ lane, cards: laneCards.length, note: `paused (${conf.paused})` }); continue; }
    if (lane !== "sequoia" && !conf.to) { notes.push({ lane, cards: laneCards.length, note: "not sent: no address on file for this lane" }); continue; }

    const cards: CardView[] = [];
    for (const v of laneCards) {
      const item = byId.get(v.itemId)!;
      const e = entities.find((x) => x.id === v.entityId)!;
      let summary: string | null = null;
      if (!waiting) {
        const w = await deps.write({ instruction: "In one or two sentences, say what this buyer wants done and by when.", fields: [{ text: item.text }], maxOutputTokens: 160 });
        if (w.ok) summary = w.text.replace(/\s+/g, " ").slice(0, 400);
        else { skipped++; if (w.stop === WAIT_STOP) waiting = true; }
      } else skipped++;
      const ev = evidence.get(v.itemId) ?? null;
      const token = await cardToken(db, { week, lane, item, v, now });
      cards.push({
        itemId: item.id, title: item.title, entityName: e.name, agency: item.agency, score: v.score ?? 0, valueCents: item.valueCents, dueAt: item.dueAt,
        how: item.proposal ? "a written proposal" : "a quote", why: v.why, steps: v.steps, url: item.url, setAside: item.setAside, summary,
        incumbent: ev?.incumbent.name ?? null, price: ev?.price ?? null, typicalCents: ev?.typicalCents ?? null, taps: { yes: tap(token, "yes"), no: tap(token, "no"), ask: tap(token, "ask") },
      });
      await db.prepare(`UPDATE gov_cards SET view_json = ? WHERE tap_token = ?`).bind(JSON.stringify(cards[cards.length - 1]), token).run();
    }
    let watch = verdicts.filter((v) => v.lane === lane && v.band === "watch").sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, WATCH_MAX)
      .map((v) => { const it = byId.get(v.itemId)!; return { title: it.title, agency: it.agency, dueAt: it.dueAt, url: it.url, why: it.noticeType === "sources_sought" ? SOURCES_SOUGHT : v.why[0] ?? (it.noticeType === "solicitation" ? "worth watching" : "not open for bids yet") }; });
    const laneEntities = entities.filter((e) => e.lane === lane);
    // Scooter's lane before the WPP bidder record exists (Decision 16): the NYC readiness list.
    if (lane === "scooter" && !laneEntities.length) {
      watch = items.filter((i) => i.source === "nyc" && i.noticeType === "solicitation").sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity)).slice(0, WATCH_MAX)
        .map((i) => ({ title: i.title, agency: i.agency, dueAt: i.dueAt, url: i.url, why: "NYC readiness: biddable once the business is registered on PASSPort (free) and its bidder record is set up." }));
    }
    const asks = await asksFor(db, lane, now, deps, waiting);
    const stopToken = govToken();
    const dropped = final.dropped.filter((d) => d.lane === lane || (lane === "sequoia" && d.lane === null)).map((d) => ({ reason: d.reason as DropReason, entityId: d.entityId, valueCents: d.valueCents }));
    const text = composeDigest({
      lane, now, cards, watch, dropped, entities: laneEntities, feeds, asks, stopLink: tap(stopToken, "stop"),
      summarySkipped: skipped ? (waiting ? "free allowance used up" : "free Gemini did not answer") : null,
      otherLanes: lane === "sequoia" ? notes.filter((n) => n.lane !== "sequoia") : undefined,
      health: lane === "sequoia" ? healthLine({ ...health, queued: sent.length + 1, held: held(), skippedForAllowance: skipped }) : null, paused: null,
    }, zoneShift);
    await db.prepare(`INSERT OR IGNORE INTO gov_outbox (id, key, kind, lane, subject, body, stop_token, send_after, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(`gvo_${lane}_${week}`, `digest:${lane}:${week}`, "digest", lane, text.subject, JSON.stringify(text.layout), stopToken, now, now).run();
    sent.push(lane);
    notes.push({ lane, cards: cards.length, note: "" });
  }

  const hl = healthLine({ ...health, queued: sent.length, held: held(), skippedForAllowance: skipped });
  return { week, sent, notes, health: hl, waiting };
}

async function cardToken(db: D1Database, x: { week: string; lane: Lane; item: Item; v: Verdict; now: number }): Promise<string> {
  await db.prepare(`INSERT OR IGNORE INTO gov_cards (id, week, lane, item_id, kind, entity_id, band, score, view_json, tap_token, created_at) VALUES (?,?,?,?,'bid',?,'card',?,'{}',?,?)`)
    .bind(`gvc_${x.week}_${x.lane}_${x.item.id}`, x.week, x.lane, x.item.id, x.v.entityId, x.v.score, govToken(), x.now).run();
  return (await db.prepare(`SELECT tap_token FROM gov_cards WHERE week = ? AND lane = ? AND item_id = ?`).bind(x.week, x.lane, x.item.id).first<{ tap_token: string }>())!.tap_token;
}

/** Her Ask questions from the last week, answered now when the first answer waited on the free allowance. */
async function asksFor(db: D1Database, lane: Lane, now: number, deps: GovDeps, waiting: boolean) {
  const rows = (await db.prepare(`SELECT c.*, i.data_json AS item_json FROM gov_cards c LEFT JOIN gov_items i ON i.id = c.item_id WHERE c.lane = ? AND c.status = 'ask' AND c.decided_at >= ?`).bind(lane, now - WEEK_MS).all<CardRow & { item_json: string | null }>()).results ?? [];
  const out: { title: string; question: string; answer: string | null }[] = [];
  for (const r of rows) {
    const item = json<Item | null>(r.item_json, null);
    let answer = json<{ answer?: string | null }>(r.kit_json, {}).answer ?? null;
    if (!answer && !waiting && item) {
      const w = await deps.write({ instruction: "Answer the owner's question about this notice in two sentences, only from the notice.", fields: [{ text: item.text }, { text: `Question: ${r.reason ?? ""}` }] });
      if (w.ok) { answer = w.text; await db.prepare(`UPDATE gov_cards SET kit_json = ? WHERE id = ?`).bind(JSON.stringify({ answer }), r.id).run(); }
    }
    out.push({ title: item?.title ?? "a notice", question: r.reason ?? "", answer });
  }
  return out;
}

// ─── 3. Amber kits (from the 15th, ready by the 20th) ────────────────────────────────────────────

export async function amber(env: Env, now: number, deps: GovDeps) {
  const db = env.DB;
  const c = wallClock(now);
  const month = `${c.y}-${pad(c.m)}`;
  if (c.d >= 15) {
    for (const e of (await loadEntities(db)).filter((x) => x.amber?.eligible === true && !x.amber?.stopped && AMBER_LANES.includes(x.lane))) {
      const needsTap = e.lane === "valerie" && e.amber?.confirmedMonth !== month;
      const token = govToken();
      const ins = await db.prepare(`INSERT OR IGNORE INTO gov_cards (id, week, lane, item_id, kind, entity_id, band, view_json, tap_token, status, created_at) VALUES (?,?,?,?,'amber',?,'card',?,?,?,?)`)
        .bind(`gva_${e.id}_${month}`, month, e.lane, `amber:${e.id}:${month}`, e.id, JSON.stringify({ entityName: e.name, month }), token, needsTap ? "open" : "yes", now).run();
      if (ins.meta.changes && needsTap) {
        await outbox(db, `amber-confirm:${e.id}:${month}`, "amber", e.lane, amberConfirmLayout({ entityName: e.name, month, yesUrl: tap(token, "yes"), noUrl: tap(token, "no"), stopUrl: tap(token, "stop") }), now);
      }
    }
  }
  // Build every confirmed kit still missing (a wait on the free allowance is retried next tick).
  const due = (await db.prepare(`SELECT * FROM gov_cards WHERE kind = 'amber' AND status = 'yes' AND kit_json IS NULL`).all<CardRow>()).results ?? [];
  const entities = await loadEntities(db);
  let built = 0;
  for (const card of due) {
    const e = entities.find((x) => x.id === card.entity_id);
    if (!e || e.amber?.stopped) continue;
    const last = await db.prepare(`SELECT kit_json FROM gov_cards WHERE kind = 'amber' AND entity_id = ? AND week < ? AND kit_json IS NOT NULL ORDER BY week DESC LIMIT 1`).bind(e.id, card.week).first<{ kit_json: string }>();
    const lastKit = json<Kit | null>(last?.kit_json, null);
    const lastOf = (label: string) => lastKit?.fields.find((f) => f.label === label)?.value ?? null;
    const about = await freshAnswer(deps, e, "Tell us about your business or business idea", lastOf("Tell us about your business or business idea"),
      "Write 120 to 180 words, in the owner's first person, about this business: what it does, who it serves and why the owner started it.");
    if (about.wait) break;
    const use = await freshAnswer(deps, e, "Tell us what you would do with the money if awarded a grant", lastOf("Tell us what you would do with the money if awarded a grant"),
      "Write 80 to 140 words, in the owner's first person, on what this business would do with a small grant. Write {{amount}} for every dollar figure.");
    if (use.wait) break;
    const kit = amberKit({ entity: e, month: card.week, about: about.text, money: use.text, why: about.why ?? use.why });
    kit.refused.push(...about.refused, ...use.refused);
    await db.prepare(`UPDATE gov_cards SET kit_json = ? WHERE id = ? AND kit_json IS NULL`).bind(JSON.stringify(kit), card.id).run();
    await outbox(db, `amber-kit:${e.id}:${card.week}`, "amber", card.lane as Lane, amberKitLayout({ entityName: e.name, month: card.week, kitUrl: tap(card.tap_token!, "kit"), stopUrl: tap(card.tap_token!, "stop"), held: kit.refused, answers: kit.fields.filter((f) => !f.owner).length }), now);
    built++;
  }
  // Confirmed kits still unbuilt: only a wait on the free writing allowance leaves any.
  const left = due.filter((card) => entities.some((x) => x.id === card.entity_id && !x.amber?.stopped)).length - built;
  return { built, left };
}

/** One answer from public About text only, different from last month's; a second try says what to avoid. */
async function freshAnswer(deps: GovDeps, e: GovEntity, label: string, last: string | null, instruction: string) {
  if (!e.about) return { text: null, wait: false, why: "no public About text is on the bidder record", refused: [] as string[] };
  for (let attempt = 0; attempt < 2; attempt++) {
    const w = await deps.write({ instruction: attempt ? `${instruction} It must read clearly differently from last month's answer, given after the About text.` : instruction, fields: [{ text: e.about }, ...(attempt && last ? [{ text: `Last month's answer (do not repeat it): ${last}` }] : [])], maxOutputTokens: 500 });
    if (!w.ok) return { text: null, wait: w.stop === WAIT_STOP, why: w.why, refused: [] as string[] };
    if (!tooSimilar(w.text, last)) return { text: w.text, wait: false, why: null, refused: [] as string[] };
  }
  return { text: null, wait: false, why: "the new answer kept matching last month's", refused: [`"${label}" came out too close to last month's answer twice`] };
}

/** One email parked for the errand-reminders tick: `body` is the layout as JSON (core.ts GovLayout), laid out at send time. */
async function outbox(db: D1Database, key: string, kind: "digest" | "reminder" | "amber", lane: Lane, mail: { subject: string; layout: GovLayout }, sendAfter: number) {
  await db.prepare(`INSERT OR IGNORE INTO gov_outbox (id, key, kind, lane, subject, body, send_after, created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .bind(`gvo_${crypto.randomUUID()}`, key, kind, lane, mail.subject.slice(0, 160), JSON.stringify(mail.layout), sendAfter, Date.now()).run();
}

// ─── The hourly tick ─────────────────────────────────────────────────────────────────────────────

export async function runGovDigest(env: Env, now = Date.now(), deps: GovDeps = depsFor(env)) {
  try {
    return await govTick(env, now, deps);
  } catch (err) {
    await recordRun(env.DB, "gov-digest", { owed: null, done: 0, failed: err instanceof Error ? err.message : String(err) }, now);
    throw err;
  }
}

async function govTick(env: Env, now: number, deps: GovDeps) {
  const c = wallClock(now);
  const due = whatIsDue({ h: c.h, dow: c.dow });
  const out: Record<string, unknown> = {};
  if (!due.scan) return { ran: false as const, reason: "before_5am_central" };
  const db = env.DB;
  const day = centralDay(now);
  if (await claim(db, "scan", day, now)) {
    try {
      const feeds = await scan(env, now, deps);
      const transient = feeds.some((f) => !f.read && /_UNREAD$/.test(f.stop ?? ""));
      await finish(db, "scan", day, transient && c.h < 12 ? "partial" : "done", { feeds }, now);
      out.scan = feeds.map((f) => `${f.source}:${f.read ? f.items : f.stop}`);
    } catch (err) {
      await release(db, "scan", day);
      throw err;
    }
  }
  if (due.digest && await claim(db, "digest", day, now)) {
    try {
      const d = await digest(env, now, deps);
      await finish(db, "digest", day, "done", d, now);
      out.digest = d;
    } catch (err) {
      await release(db, "digest", day);
      throw err;
    }
  }
  const kits = await amber(env, now, deps);
  out.amber = kits;
  await recordDay(db, day, due.digest, kits, now);
  return { ran: true as const, ...out };
}

/**
 * What today owed and has done, read back from the day's own rows: each feed this OS may read, Monday's digest,
 * and every confirmed grant kit. Feeds marked NOT_READ block automated checks and are never owed.
 */
async function recordDay(db: D1Database, day: string, digestDue: boolean, kits: { built: number; left: number }, now: number): Promise<void> {
  const rows = await db.prepare(`SELECT kind, status, detail_json FROM gov_runs WHERE day = ?`).bind(day)
    .all<{ kind: string; status: string; detail_json: string | null }>().then((r) => r.results ?? []).catch(() => null);
  if (!rows) return recordRun(db, "gov-digest", { owed: null, done: 0, failed: "today's scan and digest could not be read" }, now);
  const scanned = rows.find((r) => r.kind === "scan");
  const feeds = json<{ feeds?: FeedState[] }>(scanned?.detail_json, {}).feeds?.filter((f) => f.stop !== "NOT_READ") ?? [];
  const sent = rows.some((r) => r.kind === "digest" && r.status === "done");
  const owed = Math.max(feeds.length, 1) + (digestDue ? 1 : 0) + kits.built + kits.left;
  const done = feeds.filter((f) => f.read).length + (digestDue && sent ? 1 : 0) + kits.built;
  const waits = kits.left ? "the free writing allowance" : scanned?.status === "partial" ? "a feed that could not be read, tried again" : null;
  await recordRun(db, "gov-digest", { owed, done, waitUntil: waits ? now + 3_600_000 : null, waitFor: waits }, now);
}

// ─── The API (behind the session, or the errand-reminders tick's sign-in) ───────────────────────

export const govRoutes = new Hono<{ Bindings: Env; Variables: Vars }>();
// Bidder records and lane addresses are small: the bytes are capped before anything is parsed.
govRoutes.use("*", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ ok: false, error: "that is too large" }, 413) }));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What the errand-reminders tick sends now: rows due, with each lane's address (her lane: null = her). */
govRoutes.get("/outbox/next", async (c) => {
  const lanes = await lanesOf(c.env.DB);
  const rows = (await c.env.DB.prepare(`SELECT id, kind, lane, subject, body FROM gov_outbox WHERE emailed_at IS NULL AND send_after <= ? ORDER BY send_after LIMIT 20`).bind(Date.now()).all<{ id: string; kind: string; lane: Lane; subject: string; body: string }>()).results ?? [];
  const ready = [], held = [];
  for (const r of rows) {
    const to = r.lane === "sequoia" ? (lanes.sequoia?.to ?? null) : (lanes[r.lane]?.to ?? null);
    if (r.lane !== "sequoia" && !to) { held.push({ id: r.id, lane: r.lane, why: "no address on file for this lane" }); continue; }
    if (lanes[r.lane]?.paused && r.kind === "digest") { held.push({ id: r.id, lane: r.lane, why: "lane paused" }); continue; }
    ready.push({ ...r, to });
  }
  return c.json({ ok: true, data: { rows: ready, held } });
});

govRoutes.post("/outbox/:id/emailed", async (c) => {
  const r = await c.env.DB.prepare(`UPDATE gov_outbox SET emailed_at = ? WHERE id = ? AND emailed_at IS NULL`).bind(Date.now(), c.req.param("id")).run();
  return c.json({ ok: true, data: { recorded: Boolean(r.meta.changes) } });
});

/** Lane addresses and pauses are runtime config: { lane: { to?, paused? } }. */
govRoutes.put("/lanes", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, LaneConf>;
  for (const [lane, conf] of Object.entries(b ?? {})) {
    if (!isLane(lane)) return c.json({ ok: false, error: `unknown lane ${lane}` }, 400);
    if (conf?.to != null && (!EMAIL.test(String(conf.to)) || brokerageProblems(String(conf.to)).length)) return c.json({ ok: false, error: `a valid, non-brokerage address is required for ${lane}` }, 400);
  }
  for (const [lane, conf] of Object.entries(b)) await setLane(c.env.DB, lane as Lane, { ...(conf.to !== undefined ? { to: conf.to } : {}), ...(conf.paused !== undefined ? { paused: conf.paused } : {}) });
  return c.json({ ok: true, data: { set: true } });
});

/** A bidder record. Never an EIN, SSN or bank number; never the brokerage. Unknown means not held. */
govRoutes.put("/entities/:id", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { lane?: string; name?: string; facts?: Record<string, unknown> };
  const id = c.req.param("id");
  if (!/^[a-z0-9_-]{2,40}$/.test(id) || !isLane(b.lane) || !b.name || typeof b.facts !== "object") return c.json({ ok: false, error: "id, lane, name and facts are required" }, 400);
  const raw = JSON.stringify(b.facts);
  const privateHit = [/\b\d{2}-\d{7}\b/, /\b\d{3}-\d{2}-\d{4}\b/, /\b(?:routing|account)\s*(?:number|no\.?|#)?\s*:?\s*\d{6,}/i].some((re) => re.test(raw));
  if (privateHit || brokerageProblems(raw, b.name).length) return c.json({ ok: false, error: "bidder records never hold an EIN, SSN, bank number or the brokerage" }, 400);
  await c.env.DB.prepare(`INSERT INTO gov_entities (id, lane, name, facts_json, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET lane = excluded.lane, name = excluded.name, facts_json = excluded.facts_json, updated_at = excluded.updated_at`)
    .bind(id, b.lane, String(b.name).slice(0, 120), raw, Date.now()).run();
  return c.json({ ok: true, data: { saved: id } });
});

govRoutes.get("/health", async (c) => {
  const d = await c.env.DB.prepare(`SELECT day, detail_json FROM gov_runs WHERE kind = 'digest' AND status = 'done' ORDER BY day DESC LIMIT 1`).first<{ day: string; detail_json: string }>();
  const feeds = await weekFeeds(c.env.DB, Date.now());
  return c.json({ ok: true, data: { lastDigest: d?.day ?? null, health: json<{ health?: string }>(d?.detail_json, {}).health ?? "Health: no digest has run yet.", feeds } });
});

// ─── 4. Taps ─────────────────────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
function page(title: string, line: string, extra = ""): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}</title><style>:root{color-scheme:light dark}
body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#faf8f5;color:#222;margin:0;padding:40px 18px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{margin:0 0 20px;color:#555}textarea{width:100%;max-width:520px;min-height:120px;font:inherit;padding:12px;border-radius:10px;border:1px solid #ccc;box-sizing:border-box}
label{display:block;max-width:520px;margin:6px auto;text-align:left}a.b,button{display:inline-block;font:inherit;padding:14px 28px;border-radius:10px;border:0;background:#1f4d3a;color:#fff;margin-top:12px;text-decoration:none}
@media (prefers-color-scheme:dark){body{background:#151515;color:#eee}p{color:#bbb}textarea{background:#222;color:#eee;border-color:#444}}
</style></head><body><h1>${esc(title)}</h1><p>${esc(line)}</p>${extra}</body></html>`;
}
const DONE = () => page("This link has done its job", "Nothing else to do here.");
const confirmForm = (action: string, p: Press) => page(p.title, p.line, pressForm(action, p.label));

/** A reminder's two answers after a Yes, stored in `reason` (status stays yes, so the kit still opens). Keyed by tap and by stored value. */
const AFTER_YES: Record<string, string> = { sent: "already sent", drop: "not bidding", not_bidding: "not bidding" };
const AFTER_YES_STORED: Record<string, string> = { sent: "sent", drop: "not_bidding" };

async function cardBy(db: D1Database, token: string) { return db.prepare(`SELECT * FROM gov_cards WHERE tap_token = ?`).bind(token).first<CardRow>(); }

export async function govTapGet(c: Context<any>, token: string): Promise<Response> {
  const db = (c.env as Env).DB;
  const action = c.req.query("do") ?? "";
  const card = await cardBy(db, token);
  if (!card) {
    const ob = await db.prepare(`SELECT lane FROM gov_outbox WHERE stop_token = ?`).bind(token).first<{ lane: Lane }>();
    if (ob && action === "stop") return c.html(confirmForm("stop", { title: "Stop these emails?", line: "Camille stops sending this kind.", label: "Stop them" }));
    return c.html(DONE());
  }
  if (action === "stop" && card.kind === "amber") return c.html(confirmForm("stop", { title: "Stop the Amber Grant emails?", line: "No more reminders about it.", label: "Stop them" }));
  // A Yes whose kit never got written (a failed read or write) is finished by tapping it again.
  if (card.kind === "bid" && card.status === "yes" && !card.kit_json && (action === "yes" || action === "kit")) {
    if (await building(db, card.id, Date.now())) return c.html(BUILDING());
    return c.html(confirmForm("yes", { title: "Your kit did not finish", line: "Camille builds it again. Nothing is submitted.", label: "Yes, build my kit" }));
  }
  if (action === "kit") {
    const kit = json<Kit | null>(card.kit_json, null);
    if (card.status !== "yes" || !kit) return c.html(page("Not ready yet", card.kind === "amber" ? "Camille is writing it; it comes by email within the hour." : "Tap Yes in the email first."));
    if (kit.expiresAt !== null && kit.expiresAt < Date.now()) return c.html(page("This kit has expired", "Its due date has passed."));
    return c.html(kitPage(kit));
  }
  if (card.kind === "bid" && card.status === "yes" && AFTER_YES[action]) {
    if (card.reason) return c.html(page("Already answered", `You told Camille: ${AFTER_YES[card.reason] ?? card.reason}.`));
    return c.html(confirmForm(action, { title: `Tell Camille: ${AFTER_YES[action]}?`, line: "She stops reminding you about this one.", label: "Yes, tell her" }));
  }
  if (card.status !== "open") {
    if (card.status === "yes") return c.html(page("Already a Yes", "Your kit is ready.", `<a class="b" href="?do=kit">Open the kit</a>`));
    return c.html(page("Already answered", "Nothing else to do here."));
  }
  if (action === "yes") return c.html(confirmForm("yes", card.kind === "amber"
    ? { title: "Still eligible?", line: "Camille writes the application for you to check.", label: "Yes, still eligible" }
    : { title: "Yes to this one?", line: "Camille builds your kit. Nothing is submitted.", label: "Yes, build my kit" }));
  if (action === "no" && card.kind === "amber") return c.html(confirmForm("no", { title: "Not eligible any more?", line: "Camille stops writing the monthly application.", label: "No, not eligible" }));
  if (card.kind !== "bid") return c.html(DONE());
  if (action === "no") {
    return c.html(page("No to this one", "Why not? Camille uses it to pick better ones.", `<form method="post" action="?do=no">${Object.entries(NO_CHIPS).map(([k, w], i) => `<label><input type="radio" name="reason" value="${k}"${i === 0 ? " checked" : ""}> ${esc(w)}</label>`).join("")}<button type="submit">Save</button></form>`));
  }
  if (action === "ask") {
    return c.html(page("Ask Camille", "Ask anything about this notice. She answers from the notice itself.", `<form method="post" action="?do=ask"><textarea name="question" maxlength="500" required></textarea><br><button type="submit">Ask</button></form>`));
  }
  return c.html(DONE());
}

export async function govTapPost(c: Context<any>, token: string, deps?: GovDeps): Promise<Response> {
  const env = c.env as Env;
  const db = env.DB;
  const action = c.req.query("do") ?? "";
  const now = Date.now();
  const card = await cardBy(db, token);
  if (!card) {
    const ob = await db.prepare(`SELECT lane FROM gov_outbox WHERE stop_token = ?`).bind(token).first<{ lane: Lane }>();
    if (!ob || action !== "stop") return c.html(DONE());
    await setLane(db, ob.lane, { paused: `stopped by tap on ${centralDay(now)}` });
    await audit(db, { actor: "owner", lane: "ops", entityType: "gov_outbox", entityId: ob.lane, action: "gov_lane_stopped", detail: { via: "one_tap" } });
    return c.html(page("Stopped", "No more contract digests for this lane. Ask Camille to start them again."));
  }
  if (action === "stop" && card.kind === "amber") {
    // Stop works whatever the card's state: the bidder record is marked stopped, so no Amber email or kit follows.
    const row = await db.prepare(`SELECT facts_json FROM gov_entities WHERE id = ?`).bind(card.entity_id).first<{ facts_json: string }>();
    if (row) {
      const facts = json<Record<string, any>>(row.facts_json, {});
      facts.amber = { ...(facts.amber ?? {}), stopped: true };
      await db.prepare(`UPDATE gov_entities SET facts_json = ?, updated_at = ? WHERE id = ?`).bind(JSON.stringify(facts), now, card.entity_id).run();
      await audit(db, { actor: "owner", lane: "ops", entityType: "gov_entities", entityId: card.entity_id ?? "", action: "gov_amber_stopped", detail: { via: "one_tap" } });
    }
    return c.html(page("Stopped", "No more Amber Grant emails. If you want them back, tell Sequoia."));
  }
  if (card.kind === "bid" && card.status === "yes" && AFTER_YES_STORED[action]) {
    // First answer wins: a second tap (or the other button) changes nothing and says what was recorded.
    const set = await db.prepare(`UPDATE gov_cards SET reason = ? WHERE id = ? AND kind = 'bid' AND status = 'yes' AND reason IS NULL`).bind(AFTER_YES_STORED[action], card.id).run();
    if (!set.meta.changes) return govTapGet(c, token);
    // Only this card's own reminders that have not gone out yet; one already sent stays as the record.
    await db.prepare(`DELETE FROM gov_outbox WHERE key IN (?, ?) AND emailed_at IS NULL`).bind(`reminder:${card.id}:t3`, `reminder:${card.id}:t1`).run();
    await audit(db, { actor: "owner", lane: "ops", entityType: "gov_cards", entityId: card.id, action: "gov_reminder_answered", detail: { answer: AFTER_YES_STORED[action] } });
    return c.html(page("Saved", action === "sent" ? "Good luck. No more reminders for this one." : "No more reminders for this one."));
  }
  const unfinished = card.kind === "bid" && card.status === "yes" && !card.kit_json && action === "yes";
  if (card.status !== "open" && !unfinished) return govTapGet(c, token);
  const d = deps ?? depsFor(env);

  if (action === "no" && card.kind === "amber") {
    // No longer eligible: no kit is written, and the bidder record's amber.eligible goes false, so the monthly
    // check stops (round-8 review: a No that is asked again every month has no way out).
    const set = await db.prepare(`UPDATE gov_cards SET status = 'no', reason = 'not_eligible', decided_at = ? WHERE id = ? AND status = 'open'`).bind(now, card.id).run();
    if (!set.meta.changes) return govTapGet(c, token);
    const row = await db.prepare(`SELECT facts_json FROM gov_entities WHERE id = ?`).bind(card.entity_id).first<{ facts_json: string }>();
    if (row) {
      const facts = json<Record<string, any>>(row.facts_json, {});
      facts.amber = { ...(facts.amber ?? {}), eligible: false };
      await db.prepare(`UPDATE gov_entities SET facts_json = ?, updated_at = ? WHERE id = ?`).bind(JSON.stringify(facts), now, card.entity_id).run();
    }
    await audit(db, { actor: "owner", lane: "ops", entityType: "gov_cards", entityId: card.id, action: "gov_amber_declined", detail: { month: card.week } });
    return c.html(page("Saved", "No Amber Grant kit, and no more Amber Grant emails. If that changes, tell Sequoia."));
  }

  if (action === "no" && card.kind === "bid") {
    const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
    const reason = String((form as any).reason ?? "other");
    await db.prepare(`UPDATE gov_cards SET status = 'no', reason = ?, decided_at = ? WHERE id = ? AND status = 'open'`).bind(NO_CHIPS[reason] ? reason : "other", now, card.id).run();
    return c.html(page("Saved", "Camille will weigh that next Monday."));
  }
  if (action === "ask" && card.kind === "bid") {
    const form = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
    const q = String((form as any).question ?? "").trim().slice(0, 500);
    if (!q) return c.html(page("Nothing asked", "The question was empty."));
    const item = json<Item | null>((await db.prepare(`SELECT data_json FROM gov_items WHERE id = ?`).bind(card.item_id).first<{ data_json: string }>())?.data_json, null);
    const w = item ? await d.write({ instruction: "Answer the owner's question about this notice in two sentences, only from the notice.", fields: [{ text: item.text }, { text: `Question: ${q}` }] }) : null;
    const answer = w?.ok ? w.text : null;
    await db.prepare(`UPDATE gov_cards SET status = 'ask', reason = ?, kit_json = ?, decided_at = ? WHERE id = ? AND status = 'open'`).bind(q, JSON.stringify({ answer }), now, card.id).run();
    return c.html(page("Camille's answer", answer ?? "Camille answers in Monday's email, when the free allowance is back."));
  }
  if (action !== "yes") return c.html(DONE());

  const sayYes = () => db.prepare(`UPDATE gov_cards SET status = 'yes', decided_at = ? WHERE id = ? AND status = 'open'`).bind(now, card.id).run();
  if (card.kind === "amber") {
    const month = card.week;
    const row = await db.prepare(`SELECT facts_json FROM gov_entities WHERE id = ?`).bind(card.entity_id).first<{ facts_json: string }>();
    const facts = json<Record<string, any>>(row?.facts_json, {});
    facts.amber = { ...(facts.amber ?? {}), eligible: true, confirmedMonth: month };
    await db.prepare(`UPDATE gov_entities SET facts_json = ?, updated_at = ? WHERE id = ?`).bind(JSON.stringify(facts), now, card.entity_id).run();
    if (!(await sayYes()).meta.changes) return govTapGet(c, token);
    await audit(db, { actor: "owner", lane: "ops", entityType: "gov_cards", entityId: card.id, action: "gov_amber_confirmed", detail: { month } });
    return c.html(page("Thank you", "Camille writes this month's answers and emails your kit within the hour."));
  }
  if (!unfinished && !(await sayYes()).meta.changes) return govTapGet(c, token);
  if (!(await claim(db, "kit", card.id, now))) return c.html(BUILDING());
  // Released on every way out, a throw included, so a failed build can be tapped again at once.
  try {
    return await buildKit(c, card, token, d, now);
  } finally {
    await release(db, "kit", card.id);
  }
}

async function buildKit(c: Context<any>, card: CardRow, token: string, d: GovDeps, now: number): Promise<Response> {
  const db = (c.env as Env).DB;
  // The first tap may have finished between this tap's read of the card and its claim.
  if (await db.prepare(`SELECT 1 FROM gov_cards WHERE id = ? AND kit_json IS NOT NULL`).bind(card.id).first()) return c.redirect(`/tap/${token}?do=kit`, 303);
  const item = json<Item | null>((await db.prepare(`SELECT data_json FROM gov_items WHERE id = ?`).bind(card.item_id).first<{ data_json: string }>())?.data_json, null);
  const entity = (await loadEntities(db)).find((e) => e.id === card.entity_id);
  if (!item || !entity) return c.html(page("Kit not built", "The notice or the bidder record is gone, so nothing was built."));
  const view = json<Partial<CardView>>(card.view_json, {});
  const floor = wageFloor(item.text);
  const w = await d.write({
    instruction: `Draft a short, plain email from ${entity.name} to the buyer submitting a quote for this notice. Use {{price}}, {{date}} and {{name}}. Claim no certification, status, insurance, licence or past work.`,
    fields: [{ text: item.text }],
  });
  const kit = quoteKit({ item, entity, email: w.ok ? w.text : null, price: view.price ?? null, floor: floor.floor, floorWhy: floor.why });
  if (!w.ok) kit.intro += w.stop === WAIT_STOP ? " The submit email is Camille's plain template: the free allowance was used up." : " The submit email is Camille's plain template.";
  // T-3 and T-1 reminders, only for a kit that is ready and a due date still ahead (T-10 is cut, Decision 19).
  if (!kit.refused.length && item.dueAt) {
    for (const days of [3, 1]) {
      const at = item.dueAt - days * DAY_MS;
      if (at <= now) continue;
      await outbox(db, `reminder:${card.id}:t${days}`, "reminder", card.lane as Lane, reminderLayout({ title: item.title, agency: item.agency, days, dueAt: item.dueAt, entityName: entity.name, kitUrl: tap(token, "kit"), noticeUrl: item.url, sentUrl: tap(token, "sent"), dropUrl: tap(token, "drop"), metro: item.metro }, zoneShift), at);
    }
  }
  // Written last: a kit on the card means its reminders are in. outbox() ignores a key it already holds.
  await db.prepare(`UPDATE gov_cards SET kit_json = ? WHERE id = ?`).bind(JSON.stringify(kit), card.id).run();
  await audit(db, { actor: "owner", lane: "ops", entityType: "gov_cards", entityId: card.id, action: "gov_kit_built", detail: { refused: kit.refused.length, wrote: w.ok } });
  return c.redirect(`/tap/${token}?do=kit`, 303);
}

export async function logGovFailure(env: Env, err: unknown) {
  await logEvent(env.DB, { level: "error", scope: "cron", event: "gov_digest_failed", detail: { message: err instanceof Error ? err.message : String(err) } }).catch(() => {});
}
