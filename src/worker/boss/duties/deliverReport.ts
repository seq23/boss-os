import type { Env } from "../env";
import {
  withheldForSourcing, missingSections, groundInsight, reportStanding, sectionKeyOf,
} from "../today/briefing";
import { newId } from "../lib/id";
import { noticeOnce, noticeBody } from "../service/notices";
import { taskToken } from "../../../shared/boss/service/waits.mjs";
import { logEvent } from "../lib/log";
import { dayIdInZone, wallClock, weekIdInZone, OWNER_TIMEZONE } from "@shared/boss/timezone";
import { materialiseDueDuties } from "./materialise";
import { macLastSeen, MAC_SEEN_MS } from "../queue/freeRung";
import { claimerTakesWorkAt } from "../backends/claimDeadline";
import { MAC_REST, formatIn } from "../../../shared/boss/schedule/clock.mjs";
import { isPlanSpent } from "../backends/spent";
import { BRIEFING_LADDER_IDS } from "./briefingLadder";
import { sourcesReachable, type Reach } from "./floors";
import {
  applyMarketData, assessBriefing, checkedThrough, stripExcludedSections, briefingFloor, BRIEFING_FLOOR,
  type FloorVerdict, type MarketData,
} from "./briefingSpec";

/**
 * WRITING THE EXECUTIVE INTELLIGENCE REPORT, WHICH NOTHING ANYWHERE USED TO DO.
 *
 * The table has existed since migration 0176. `today.ts` reads it on every page load. The duty
 * fires at 06:30 Central. And `grep -rl "INSERT INTO executive_reports" src/worker/boss` returned
 * nothing at all — there was no writer, so the Executive Briefing block on Today had rendered its
 * "no report yet" state every morning since the table was created, exactly as designed, for ever.
 *
 * WHY IT LANDS ON `/backends/report` RATHER THAN AN ENDPOINT OF ITS OWN. That path is already
 * authenticated for the device, already the only way a run finishes, and already carries the
 * runner's evidence. A second endpoint would be a second contract to keep in step with the first,
 * which is the failure this codebase has now hit twice in one morning.
 *
 * THE REPORT IS WRITTEN IMMEDIATELY AND THE APPROVAL IS STILL RAISED. Those are different
 * questions and collapsing them breaks one of them. The approval is about the RUN — what the
 * backend did on her machine, whether it touched anything it should not have. The report is a
 * document that was researched and delivered. Gating the reading of it behind an approval would
 * mean opening Boss OS at 7am to a decision instead of a report, which is the entire thing the duty
 * exists to prevent. Nothing about the run's proposal contract is weakened: it still ends as a
 * proposal, and this writes alongside it.
 *
 * A PARTIAL REPORT IS A REAL OUTCOME. The owner's instruction for this duty is explicit: "on
 * failure just say so and name the gaps". A report that refuses to appear teaches her to stop
 * looking at 7am; one that names what is missing keeps the habit and stays honest. So `status`
 * carries partial and failed as first-class values and a failed run still writes a row.
 */

export interface DeliveredReport {
  status?: unknown;
  /** 0205. One line, twelve words, no figures. The single thing that changed. */
  headline?: unknown;
  summary?: unknown;
  sections?: unknown;
  gaps?: unknown;
  /**
   * Forward-looking. It has not happened yet, so it is not a shortfall and never downgrades the
   * status — a report that wants Monday's Starship outcome is correct, not incomplete.
   */
  watching?: unknown;
  sources?: unknown;
  corrections?: unknown;
  day_id?: unknown;
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asText = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Turn one reported run into the day's report row, when the task it came from was contracted to
 * deliver one.
 *
 * Returns the row id, or null when this run delivers nothing — which is the ordinary case for every
 * other kind of backend work and must not be treated as an error.
 */
/**
 * The brokerage sourcing list, delivered the same way the report is.
 *
 * WHY IT SHARES THE PATH. One delivery contract, one place a run's structured output lands, one
 * `input.delivers` key deciding which table it is for. A second endpoint or a second convention
 * would be the drift that has already bitten this codebase twice in one day.
 *
 * NOTHING IS PROMOTED AUTOMATICALLY. Every row lands as `new` and stays there until she reviews it.
 * A web-found firm silently becoming a "relationship" would put a stranger into the daily touch
 * list and make the system lie about who she knows.
 *
 * A CANDIDATE WITHOUT A SOURCE IS DROPPED, and that is the load-bearing rule: the whole failure mode
 * of automated sourcing is a plausible name nobody can check, and checking one costs her a phone
 * call. The run is told this and it is enforced here as well, because being told is not a guarantee.
 */
export async function deliverSourcingCandidates(
  env: Env,
  args: { taskId: string; runId: string; payload: Record<string, unknown> | null; runStatus: string; now?: number },
): Promise<{ inserted: number; skipped: number } | null> {
  const now = args.now ?? Date.now();

  const task = await env.DB
    .prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId)
    .first<{ id: string; input: string | null }>();
  if (!task) return null;

  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  if (input.delivers !== "sourcing_candidates") return null;
  if (args.runStatus !== "succeeded") return { inserted: 0, skipped: 0 };

  const rows = Array.isArray(args.payload?.candidates) ? (args.payload!.candidates as Record<string, unknown>[]) : [];
  let inserted = 0;
  let skipped = 0;

  for (const c of rows) {
    const name = typeof c?.name === "string" ? c.name.trim() : "";
    const sourceUrl = typeof c?.source_url === "string" ? c.source_url.trim() : "";
    // No name, or no source that can be checked, means it does not enter the list at all.
    if (!name || !sourceUrl) { skipped++; continue; }

    const readAt = typeof c?.read_at === "string" ? Date.parse(c.read_at) : NaN;
    const floor = Number(c?.ticket_floor_usd);

    await env.DB
      .prepare(
        `INSERT INTO sourcing_candidates
           (id, name, kind, ticket_floor_usd, thesis, source_url, source_name, read_at, origin, status, run_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,'public_research','new',?,?,?)
         ON CONFLICT(name, kind) DO UPDATE SET
           thesis = excluded.thesis,
           source_url = excluded.source_url,
           source_name = excluded.source_name,
           read_at = excluded.read_at,
           updated_at = excluded.updated_at,
           run_id = excluded.run_id`,
      )
      .bind(
        newId("src"), name,
        typeof c?.kind === "string" && ["buyer", "seller", "intermediary"].includes(c.kind) ? c.kind : "buyer",
        Number.isFinite(floor) ? Math.floor(floor) : null,
        typeof c?.thesis === "string" ? c.thesis : null,
        sourceUrl,
        typeof c?.source_name === "string" ? c.source_name : null,
        Number.isFinite(readAt) ? readAt : null,
        args.runId, now, now,
      )
      .run();
    inserted++;
  }

  await logEvent(env.DB, {
    level: "info", scope: "duties", event: "sourcing_delivered", entityId: args.taskId,
    detail: { inserted, skipped, run_id: args.runId },
  });

  return { inserted, skipped };
}

/**
 * Prospects and practice, delivered the same way everything else is.
 *
 * ONE CONTRACT, NOT FOUR. `input.delivers` names the table; a run's `delivers.json` carries the
 * payload; this decides where it lands. A second convention per duty is the drift that has already
 * cost this codebase two separate days.
 *
 * A PROSPECT WITHOUT A URL IS DROPPED, for the identical reason a buyer without a source is: the
 * failure mode of automated prospecting is a plausible-sounding page that costs her an hour to
 * discover is dead. The run is told; being told is not a guarantee.
 */
export async function deliverLinkProspects(
  env: Env,
  args: { taskId: string; runId: string; payload: Record<string, unknown> | null; runStatus: string; now?: number },
): Promise<{ inserted: number; skipped: number } | null> {
  const now = args.now ?? Date.now();
  const task = await env.DB.prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId)
    .first<{ id: string; input: string | null }>();
  if (!task) return null;

  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  if (input.delivers !== "link_prospects") return null;
  if (args.runStatus !== "succeeded") return { inserted: 0, skipped: 0 };

  const rows = Array.isArray(args.payload?.prospects) ? (args.payload!.prospects as Record<string, unknown>[]) : [];
  let inserted = 0;
  let skipped = 0;
  const KINDS = ["resource_page", "directory", "unlinked_mention", "guest_post", "profile", "other"];

  for (const p of rows) {
    const url = typeof p?.url === "string" ? p.url.trim() : "";
    const property = typeof p?.property === "string" ? p.property.trim() : "";
    if (!url || !property) { skipped++; continue; }

    await env.DB.prepare(
      `INSERT INTO link_prospects
         (id, property, url, site_name, kind, rationale, approach, authority_note, status, run_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?, 'new', ?,?,?)
       ON CONFLICT(property, url) DO UPDATE SET
         rationale = excluded.rationale,
         approach = excluded.approach,
         authority_note = excluded.authority_note,
         updated_at = excluded.updated_at,
           run_id = excluded.run_id`,
    ).bind(
      newId("lnk"), property, url,
      typeof p?.site_name === "string" ? p.site_name : null,
      typeof p?.kind === "string" && KINDS.includes(p.kind) ? p.kind : "other",
      typeof p?.rationale === "string" ? p.rationale : null,
      typeof p?.approach === "string" ? p.approach : null,
      // Never estimated on this side either: absent stays absent.
      typeof p?.authority_note === "string" ? p.authority_note : null,
      args.runId, now, now,
    ).run();
    inserted++;
  }

  await logEvent(env.DB, {
    level: "info", scope: "duties", event: "link_prospects_delivered", entityId: args.taskId,
    detail: { inserted, skipped, run_id: args.runId },
  });
  return { inserted, skipped };
}

/**
 * The monthly quality read (drift.ts): her seat's verdict on one real output of each deliverable
 * beside its best example. Only a read with a verdict and a checkable reason is written.
 */
export async function deliverQualityReads(
  env: Env,
  args: { taskId: string; runId: string | null; payload: Record<string, unknown> | null; route: string | null; now?: number },
): Promise<{ inserted: number } | null> {
  const task = await env.DB.prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId).first<{ id: string; input: string | null }>();
  if (!task) return null;
  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  if (input.delivers !== "quality_reads") return null;
  const { validReads } = await import("./drift");
  const now = args.now ?? Date.now();
  let inserted = 0;
  for (const r of validReads(args.payload)) {
    await env.DB.prepare(`INSERT INTO quality_reads (id, at, deliverable, verdict, why, task_id, run_id, route) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(newId("qrd"), now, r.deliverable, r.verdict, r.why, args.taskId, args.runId, args.route).run();
    inserted++;
  }
  return { inserted };
}

/**
 * Kendra's tool suggestions.
 *
 * THE VENDOR CANNOT BE THE EVIDENCE, and that is enforced here rather than only requested. A row
 * whose `evidence_url` shares a host with the product's own URL is stored with its evidence
 * stripped and its verdict marked unproven — because a suggestion sourced from marketing copy is a
 * repost, and the owner's whole question was "I don't know if it's good."
 */
export async function deliverToolSuggestions(
  env: Env,
  args: { taskId: string; runId: string; payload: Record<string, unknown> | null; runStatus: string; now?: number },
): Promise<{ inserted: number; skipped: number; unproven: number } | null> {
  const now = args.now ?? Date.now();
  const task = await env.DB.prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId)
    .first<{ id: string; input: string | null }>();
  if (!task) return null;

  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  if (input.delivers !== "tool_suggestions") return null;
  if (args.runStatus !== "succeeded") return { inserted: 0, skipped: 0, unproven: 0 };

  const rows = Array.isArray(args.payload?.tools) ? (args.payload!.tools as Record<string, unknown>[]) : [];
  const SERVES = ["brokerage", "west_peek", "ads", "saas", "digital_products", "youtube", "practice", "ops"];
  let inserted = 0;
  let skipped = 0;
  let unproven = 0;

  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return null; } };

  for (const t of rows) {
    const name = typeof t?.name === "string" ? t.name.trim() : "";
    const url = typeof t?.url === "string" ? t.url.trim() : "";
    const what = typeof t?.what_it_does === "string" ? t.what_it_does.trim() : "";
    if (!name || !url || !what) { skipped++; continue; }

    let evidence = typeof t?.evidence === "string" ? t.evidence : null;
    let evidenceUrl = typeof t?.evidence_url === "string" ? t.evidence_url : null;
    let verdict = typeof t?.verdict === "string" ? t.verdict : null;

    // Same host as the product, or no evidence at all: the verdict is unproven and says so.
    const selfSourced = Boolean(evidenceUrl && host(evidenceUrl) && host(evidenceUrl) === host(url));
    if (selfSourced || !evidenceUrl) {
      unproven++;
      evidence = selfSourced ? "The only source found was the vendor's own site." : evidence ?? "No independent source found.";
      evidenceUrl = null;
      verdict = `UNPROVEN — ${verdict ?? "no independent evidence found"}.`;
    }

    await env.DB.prepare(
      `INSERT INTO tool_suggestions
         (id, name, url, serves, what_it_does, price_note, free_tier, instead_of, verdict, evidence, evidence_url, status, run_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?, 'new', ?,?,?)
       ON CONFLICT(url) DO UPDATE SET
         verdict = excluded.verdict, evidence = excluded.evidence, evidence_url = excluded.evidence_url,
         price_note = excluded.price_note, instead_of = excluded.instead_of, updated_at = excluded.updated_at,
         run_id = excluded.run_id`,
    ).bind(
      newId("tol"), name, url,
      typeof t?.serves === "string" && SERVES.includes(t.serves) ? t.serves : "ops",
      what,
      // Never defaulted to a number: a hidden price stays hidden.
      typeof t?.price_note === "string" ? t.price_note : null,
      t?.free_tier === true ? 1 : 0,
      typeof t?.instead_of === "string" ? t.instead_of : null,
      verdict, evidence, evidenceUrl, args.runId, now, now,
    ).run();
    inserted++;
  }

  await logEvent(env.DB, {
    level: "info", scope: "duties", event: "tools_delivered", entityId: args.taskId,
    detail: { inserted, skipped, unproven, run_id: args.runId },
  });
  return { inserted, skipped, unproven };
}

/**
 * Imani's week of practice — the fifth delivery, and the one that had nowhere to land.
 *
 * WHAT THIS FIXES. `duty_practice_week` has declared `delivers: 'practice_week'` since 0192 and
 * nothing here handled that key. The duty fired every Sunday at 17:00 Central, spent its ~$0.15,
 * wrote its `delivers.json`, and the payload was dropped on the floor with no error anywhere —
 * `input.delivers` simply matched none of the four handlers and every one of them returned null,
 * which is the ordinary and correct answer for a run that delivers something else. Succeeding at
 * the wrong thing, again. `0202`'s validator is the guard that makes this class of gap loud.
 *
 * IT FOLLOWS THE REPORT, NOT THE LISTS. Sourcing, prospects and tools deliver MANY rows and each
 * one is a candidate she reviews. The practice week is ONE document for one week, with a status and
 * named gaps — structurally the executive report on a weekly clock — so it upserts a single row and
 * borrows the report's honesty rules rather than inventing a third convention.
 *
 * A FAILED RUN STILL WRITES A ROW, for the reason the report gives: the difference between "the
 * week's practice has not been prepared" and "nothing has ever run" is the whole value of the block,
 * and it costs one row to say.
 *
 * "complete" WITH GAPS IS DOWNGRADED, identically to the report. 0192's prompt tells the run an
 * honest short week is fine; a run that names what it could not source and then calls itself
 * complete has redefined the word rather than done the work.
 */
export async function deliverPracticeWeek(
  env: Env,
  args: { taskId: string; runId: string; payload: Record<string, unknown> | null; runStatus: string; now?: number },
): Promise<string | null> {
  const now = args.now ?? Date.now();

  const task = await env.DB.prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId)
    .first<{ id: string; input: string | null }>();
  if (!task) return null;

  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  if (input.delivers !== "practice_week") return null;

  /*
   * THE WEEK IT IS FOR, IN HER ZONE. Sunday is the last day of an ISO week: the scheduled 17:00
   * Central run is 22:00 UTC and still Sunday, but any retry past 19:00 Central is already Monday
   * in UTC and therefore the NEXT week — so a re-run after a bad Sunday would file the week-ahead
   * brief under the week that just ended, with a plausible-looking number. The runner may name the
   * week explicitly; otherwise it is computed in Central.
   */
  /*
   * AND A SUNDAY RUN IS FOR THE WEEK AHEAD (24 Oct 2026). The duty is "Practice — the week ahead"
   * and fires Sunday 17:00 Central — the last day of an ISO week — so filing it under "today's
   * week" labelled the 18 Oct brief 2026-W42; on Monday the screen's week was W43 and it read
   * stale all week. A Sunday delivery is filed under Monday's week. A week the runner names is
   * taken only when it is that week or later: a model's idea of "this week" never files it back.
   */
  const ahead = weekIdInZone(new Date(now).toLocaleDateString("en-US", { weekday: "short", timeZone: OWNER_TIMEZONE }) === "Sun" ? now + 86_400_000 : now);
  const named = asText(args.payload?.week_id);
  const forWeek = named && /^\d{4}-W\d{2}$/.test(named) && named >= ahead ? named : ahead;

  const reported = asText(args.payload?.status);
  /*
   * THE SIBLING OF THE EXECUTIVE REPORT'S FAULT, FIXED HERE BEFORE IT COSTS A WEEK. See the long
   * note at `deliverExecutiveReport`: a null payload means the run wrote no `delivers.json` at all,
   * and reading that as "partial" is what filed an empty Executive Intelligence Report as a
   * delivered one on 17 Sep 2026. Nothing delivered is not a partial week; there is nothing to be
   * partial about. A contract change rarely breaks one pin, and this was the other one.
   */
  const deliveredNothing = args.payload === null || args.payload === undefined;
  const status =
    args.runStatus !== "succeeded" ? "failed"
    : deliveredNothing ? "failed"
    : reported === "complete" || reported === "partial" || reported === "failed" ? reported
    // Succeeded and named no status: it delivered SOMETHING, and calling that complete would be a
    // claim the runner never made. Partial is the honest floor.
    : "partial";

  const gaps = asArray(args.payload?.gaps);
  const honest = status === "complete" && gaps.length > 0 ? "partial" : status;

  /*
   * RITUALS ARE ALLOWED TO BE EMPTY AND THAT IS NOT A FAILURE. Most weeks hold no new or full moon.
   * 0192's prompt is explicit that inventing an occasion is how this becomes noise, so an empty
   * array is stored as an empty array and the screen says the sky offered nothing this week.
   */
  const rituals = asArray(args.payload?.rituals);
  const practice = args.payload?.practice && typeof args.payload.practice === "object" ? args.payload.practice : null;
  const body = args.payload?.body && typeof args.payload.body === "object" ? args.payload.body : null;

  const id = newId("prw");

  await env.DB
    .prepare(
      `INSERT INTO practice_week
         (id, week_id, generated_at, task_id, backend_run_id, status, rituals, practice, body, gaps)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(week_id) DO UPDATE SET
         generated_at = excluded.generated_at,
         task_id = excluded.task_id,
         backend_run_id = excluded.backend_run_id,
         status = excluded.status,
         rituals = excluded.rituals,
         practice = excluded.practice,
         body = excluded.body,
         gaps = excluded.gaps`,
    )
    .bind(
      id, forWeek, now, args.taskId, args.runId, honest,
      JSON.stringify(rituals),
      practice ? JSON.stringify(practice) : null,
      body ? JSON.stringify(body) : null,
      JSON.stringify(gaps),
    )
    .run();

  await logEvent(env.DB, {
    level: honest === "failed" ? "warn" : "info",
    scope: "duties", event: "practice_week_delivered", entityId: args.taskId,
    detail: { week_id: forWeek, status: honest, rituals: rituals.length, gaps: gaps.length, run_id: args.runId },
  });

  return id;
}

/** The briefing retry cutoff, in Central time, shared with Today. */
export function briefingRetryWindowOpen(now: number): boolean {
  return wallClock(now).h < 12;
}

/** "tomorrow's 04:00 run", read from the duty's own row; the migration that moves it moves these words. */
async function tomorrowsRun(env: Env): Promise<string> {
  const row = await env.DB
    .prepare(`SELECT local_hour, local_minute FROM standing_duties WHERE id = 'duty_exec_intel'`)
    .first<{ local_hour: number | null; local_minute: number | null }>()
    .catch(() => null);
  if (typeof row?.local_hour !== "number") return "tomorrow morning's run";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `tomorrow's ${pad(row.local_hour)}:${pad(row.local_minute ?? 0)} run`;
}

/**
 * When every seat on the briefing's ladder is out of usage, the earliest of their resets; null when
 * any seat can take work (or a seat's row is missing, so the dispatch's own guard decides). Pure.
 */
export function ladderOutUntil(seats: Array<{ id: string; exhausted_until?: number | null }>, now: number, ladder: readonly string[] = BRIEFING_LADDER_IDS): number | null {
  if (ladder.length === 0) return null;
  let earliest: number | null = null;
  for (const id of ladder) {
    const row = seats.find((s) => s.id === id);
    if (!row || !isPlanSpent(row, now)) return null;
    earliest = Math.min(earliest ?? Infinity, row.exhausted_until as number);
  }
  return earliest;
}

/**
 * Re-queue the briefing after a failed delivery, at most three attempts a morning and none after
 * noon Central, and ONLY when something can claim it (2 Dec 2026): her Mac seen polling recently and
 * its claimer inside its hours. A retry nothing can claim re-arms the morning email's wait for a run
 * that cannot move, and tells her a slot that is not coming. `macSeenAt` is passed by a caller that
 * just heard from her Mac (a seat's delivery); otherwise it is read. Returns whether it queued one and
 * the sentence her screen carries either way.
 */
export async function retryFailedBriefing(
  env: Env, forDay: string, now: number, opts: { macSeenAt?: number | null } = {},
): Promise<{ queued: boolean; why: string }> {
  const wc = wallClock(now);
  if (!briefingRetryWindowOpen(now)) return { queued: false, why: `No retry: it is past noon Central; ${await tomorrowsRun(env)} is the next attempt.` };
  const seenAt = opts.macSeenAt !== undefined ? opts.macSeenAt : await macLastSeen(env);
  if (!claimerTakesWorkAt(now)) {
    const back = `${String(Math.floor(MAC_REST[1] / 60)).padStart(2, "0")}:${String(MAC_REST[1] % 60).padStart(2, "0")}`;
    return { queued: false, why: `No retry: your Mac takes no work until ${back} Central, so a retry now would sit unclaimed; ${await tomorrowsRun(env)} is the next attempt.` };
  }
  if (seenAt === null || now - seenAt >= MAC_SEEN_MS) {
    return { queued: false, why: `No retry: your Mac has not checked for work ${seenAt === null ? "at all" : "in the last half hour"}, so nothing would claim it; ${await tomorrowsRun(env)} is the next attempt.` };
  }
  /*
   * NOR WHEN EVERY SEAT THAT COULD WRITE IT IS OUT OF USAGE (4 Dec 2026). A retry parked on a spent
   * seat re-arms the morning email's wait for a run that cannot move; the dispatch would only park it
   * again. When one seat is free, the retry's own dispatch walks the ladder from the top.
   */
  const { results: seats } = await env.DB
    .prepare(`SELECT id, exhausted_until FROM execution_backends WHERE id IN (${BRIEFING_LADDER_IDS.map(() => "?").join(",")})`)
    .bind(...BRIEFING_LADDER_IDS)
    .all<{ id: string; exhausted_until: number | null }>()
    .catch(() => ({ results: [] as { id: string; exhausted_until: number | null }[] }));
  const outUntil = ladderOutUntil(seats ?? [], now);
  if (outUntil !== null) {
    const at = formatIn(outUntil, { hour: "2-digit", minute: "2-digit", hour12: false, month: "short", day: "numeric" });
    return { queued: false, why: `No retry: every AI seat that writes the briefing is out of usage until at least ${at} Central, so a retry could not run; ${await tomorrowsRun(env)} is the next attempt.` };
  }
  const dayStart = now - ((wc.h * 60 + wc.min) * 60_000);
  const attempts = await env.DB
    .prepare(`SELECT COUNT(*) AS n FROM tasks WHERE created_at >= ? AND input LIKE '%"delivers":"executive_reports"%'`)
    .bind(dayStart)
    .first<{ n: number }>()
    .catch(() => ({ n: 0 }));
  if ((attempts?.n ?? 0) >= 3) return { queued: false, why: `No retry: ${attempts?.n} attempts already today; ${await tomorrowsRun(env)} is the next.` };
  try {
    const out = await materialiseDueDuties(env, now, "duty_exec_intel");
    if (out.fired.length > 0) {
      await logEvent(env.DB, { level: "warn", scope: "duties", event: "executive_report_retry_queued", entityId: "duty_exec_intel", detail: { day_id: forDay, attempt: (attempts?.n ?? 0) + 1, task_id: out.fired[0]!.task_id } }).catch(() => {});
      return { queued: true, why: "A retry is queued for your Mac's next slot." };
    }
    return { queued: false, why: `No retry could be queued: ${out.skipped.map((x) => x.reason).join("; ") || "the duty did not fire"}.` };
  } catch (err) {
    return { queued: false, why: `No retry could be queued: ${err instanceof Error ? err.message : String(err)}.` };
  }
}

export interface WrittenBy {
  kind: "seat" | "cloud_rung";
  backend_id: string;
  model: string | null;
  label: string;
  /** Seats that refused before this one wrote it, in ladder order. */
  refused_seats?: string[];
}

/** Which seat wrote a run, from its row. Null when the run is not on record. */
export async function writtenByFromRun(env: Env, runId: string): Promise<WrittenBy | null> {
  const run = await env.DB
    .prepare(`SELECT backend_id, requested FROM backend_runs WHERE id = ?`).bind(runId)
    .first<{ backend_id: string; requested: string | null }>()
    .catch(() => null);
  if (!run) return null;
  let requested: Record<string, unknown> = {};
  try { requested = run.requested ? (JSON.parse(run.requested) as Record<string, unknown>) : {}; } catch { requested = {}; }
  const model = typeof requested.model === "string" ? requested.model : null;
  const label = run.backend_id === "bk_claude_code"
    ? `Claude Code on her Max seat${model ? ` (${model})` : ""}`
    : run.backend_id === "bk_codex"
      ? `Codex CLI on her ChatGPT Plus seat${model ? ` (${model})` : ""}`
      : run.backend_id;
  const ladder = Array.isArray(requested.backend_ladder) ? (requested.backend_ladder as string[]) : [];
  const at = ladder.indexOf(run.backend_id);
  return { kind: "seat", backend_id: run.backend_id, model, label, refused_seats: at > 0 ? ladder.slice(0, at) : [] };
}

export async function deliverExecutiveReport(
  env: Env,
  args: {
    taskId: string; runId: string; report: DeliveredReport | null; runStatus: string; now?: number;
    /** MARKETS.json as the runner observed it in the workspace before the run. */
    marketData?: MarketData | null;
    /**
     * Who wrote it, when it was not a seat on her Mac. A seat's identity is read off `backend_runs`
     * (backend and requested model); a cloud rung has no run row and names itself here.
     */
    writtenBy?: WrittenBy | null;
    /** How many cited sources answered a plain GET; measured here when absent (tests hand it in). */
    reach?: Reach | null;
    /** Filled with what the floor found, for the caller that decides what the run's route is told. */
    out?: { floor?: FloorVerdict; status?: "complete" | "partial" | "failed"; kept_earlier?: boolean };
  },
): Promise<string | null> {
  const now = args.now ?? Date.now();

  const task = await env.DB
    .prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId)
    .first<{ id: string; input: string | null }>();
  if (!task) return null;

  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  if (input.delivers !== "executive_reports") return null;
  const promptVersion = typeof input.prompt_version === "string" ? input.prompt_version : null;

  /*
   * THE DAY IT IS FOR, IN HER ZONE, NOT THE DAY IT WAS WRITTEN. A report generated at 06:30 for the
   * 7th belongs to the 7th even if a retry writes it at 09:00 — and 06:30 Central is already the
   * next day in UTC for half the year, which is precisely how a report would silently file itself
   * under tomorrow. The runner may name the day explicitly; otherwise this computes it in Central.
   */
  const forDay = asText(args.report?.day_id) ?? dayIdInZone(now);

  /*
   * A RUN THAT FAILED STILL WRITES A ROW. The block on Today can then say when the last good report
   * was, rather than rendering an unexplained blank that looks identical to "nothing ran".
   */
  const reported = asText(args.report?.status);
  /*
   * NOTHING DELIVERED IS NOT A PARTIAL REPORT, AND READING IT AS ONE COST HER 17 SEPTEMBER 2026.
   *
   * `args.report` is null exactly when the run wrote no `delivers.json` this process could read —
   * the runner grades that `delivery.present === false` and the route passes null through. The line
   * this replaces did not distinguish it from a payload that simply named no status, so a run that
   * exited 0 having produced NOTHING was filed `partial` with a null headline, a null summary and
   * `sections '[]'`.
   *
   * WHAT SHE SAW. Today.tsx renders the collapsed line as `headline ?? summary ?? "Report
   * delivered."`, so the one sentence she reads at 7am said REPORT DELIVERED over an empty report.
   * The row then archived every earlier day, burying the last good briefing, and the newest-report
   * fallback (`WHERE status != 'failed'`) kept serving the empty row to the next morning as well.
   * The honest copy — "Today's research run failed. Nothing below is a finding." — existed the whole
   * time, twenty lines below, and was structurally unreachable from this branch.
   *
   * Her own firmwide notice, `fnt_a_quiet_run_says_why`: "Quiet success and silent failure must
   * never look the same... Never end a run reporting success over an empty loop." This is the line
   * that made the system break it.
   *
   *   no payload at all          → failed. There is nothing to be partial about.
   *   payload, no status named   → partial, unchanged. It delivered SOMETHING.
   *   payload naming its status  → believed, then re-derived below.
   */
  const deliveredNothing = args.report === null || args.report === undefined;
  const status =
    args.runStatus !== "succeeded" ? "failed"
    : deliveredNothing ? "failed"
    : reported === "complete" || reported === "partial" || reported === "failed" ? reported
    // A run that succeeded and named no status delivered SOMETHING, and calling that complete would
    // be a claim the runner never made. Partial is the honest floor.
    : "partial";

  const gaps = asArray(args.report?.gaps);
  const watching = asArray(args.report?.watching);
  const filedSections = asArray(args.report?.sections);

  /*
   * ── THE SPIRIT PAGE'S CONTENT IS REMOVED, NAMED, AND NEVER RENDERED ─────
   */
  const excluded = stripExcludedSections(filedSections);

  /*
   * ── THE DASHBOARD FROM THE FEED, THE SPACEX ANSWER FROM THE FEED ────────
   */
  const market = args.marketData && typeof args.marketData === "object" ? args.marketData : null;
  const applied = applyMarketData(
    excluded.kept.filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object"),
    asArray(args.report?.sources),
    market,
    now,
  );
  const sections = applied.sections;
  const reportSources = applied.sources;

  /*
   * ── GRADED AGAINST THE FILE'S SHAPE ─────────────────────────────────────
   * Uncited summary figures, dangling [n] references, thin sections, unusable sources. Each is a
   * shortfall she can read; none is silently fixed.
   */
  const run = await env.DB
    .prepare(`SELECT started_at, finished_at FROM backend_runs WHERE id = ?`).bind(args.runId)
    .first<{ started_at: number | null; finished_at: number | null }>()
    .catch(() => null);
  /*
   * ── THE FLOOR IS MEASURED ON WHAT WAS DELIVERED (owner, 13 Nov 2026) ──────
   * The last report's headlines (one carried over word for word is caught) and whether the cited
   * sources answer a plain GET. The fetches run only for a report that already carries enough
   * sources to pass: a thin one has missed on the count and nothing is gained by asking.
   */
  const earlier = await env.DB
    .prepare(`SELECT sections FROM executive_reports WHERE day_id < ? AND status != 'failed' ORDER BY day_id DESC LIMIT 1`).bind(forDay)
    .first<{ sections: string | null }>().catch(() => null);
  let previousHeadlines: unknown[] = [];
  try {
    const top = (JSON.parse(earlier?.sections ?? "[]") as Record<string, unknown>[]).find((x) => sectionKeyOf(x) === "top_5_headlines");
    previousHeadlines = asArray(top?.items).map((h) => (h && typeof h === "object" ? (h as Record<string, unknown>).headline : null));
  } catch { previousHeadlines = []; }
  const citedUrls = reportSources
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object").map((x) => x.url);
  const reach = args.reach !== undefined ? args.reach
    : status !== "failed" && citedUrls.length >= BRIEFING_FLOOR.sources
      ? await sourcesReachable(citedUrls, { need: BRIEFING_FLOOR.reachable }).catch(() => null)
      : null;
  const assessment = assessBriefing(
    { sections, sources: reportSources, gaps },
    { dayId: forDay, finishedAt: run?.finished_at ?? now, reach, previousHeadlines },
  );

  /*
   * ── "partial" IS DERIVED, AND IT NO LONGER MEANS "WANTS TOMORROW'S NEWS" ──
   *
   * A run filed all ELEVEN sections, withheld nothing and grounded its insight — and reported
   * `status: "partial"`. The four gaps behind that were every one of them a FUTURE EVENT: Monday's
   * Starship flight, Sunday-evening escalation in the Red Sea, the Anthropic IPO's pricing date,
   * secondary spreads after Wednesday's FOMC.
   *
   * Wanting tomorrow's news is not an incomplete report; it is a correct one. Her own standing rule
   * says a legitimate stop should read green and self-explaining rather than amber, because an
   * amber that fires on correct behaviour stops meaning anything.
   *
   * So `watching` is its own field and never touches the status, and the status itself is COMPUTED
   * rather than believed — the run said "partial" and the old code wrote "partial" down. Missing
   * sections and insight grounding are both derived here from the delivered report. The only thing
   * still taken on the run's word is which gaps are forward-looking, and the prompt draws that line
   * explicitly.
   */
  const sourcing = withheldForSourcing(sections, { sources: reportSources });
  const missing = missingSections(sourcing.kept, gaps);
  const insight = groundInsight({
    headline: args.report?.headline,
    summary: args.report?.summary,
    sections: sourcing.kept,
  });
  const attemptedInsight = sourcing.kept.some((sec) => sectionKeyOf(sec) === "investor_insight");

  const standing = reportStanding({
    runStatus: status,
    missing,
    withheldForSources: sourcing.withheld,
    gaps,
    watching,
    insightWithheld: !insight.grounded,
    insightAttempted: attemptedInsight,
  });
  const extraShortfalls = [
    ...excluded.removed.map((r) => `A section carried ${r.rule} content and was removed; that belongs on the Spirit page.`),
    ...(applied.dashboard_built && applied.unavailable > 0
      ? [`${applied.unavailable} dashboard figure${applied.unavailable === 1 ? " was" : "s were"} not available from the feed and read${applied.unavailable === 1 ? "s" : ""} so.`]
      : []),
    ...(!applied.dashboard_built && status !== "failed" ? ["No live market snapshot reached this run; the dashboard is the run's own, cited figures."] : []),
    ...assessment.problems.filter((p) => !/is not in the report\.$/.test(p)),
  ];
  /*
   * ── "partial" MEANS BELOW THE STANDARD, AND NOTHING ELSE (owner, 13 Nov 2026) ──
   * Every report since 19 Sep read "partial": a read time typed a minute late, one homepage in
   * thirty sources. A label every good day gets carries no signal, and a half-depth briefing wore
   * the same one. The status is now the FLOOR's verdict (briefingSpec.ts `briefingFloor`): complete
   * when the report is at the standard, partial when it is below it, with what fell short said
   * first. The smaller notes stay on the row and never move the status.
   */
  // On the sections she is SHOWN: one withheld for printing a figure with no source is not there.
  const floor = briefingFloor({ sections: sourcing.kept, sources: reportSources, gaps }, { reach, previousHeadlines });
  const honest: "complete" | "partial" | "failed" =
    standing.status === "failed" ? "failed" : floor.pass ? "complete" : "partial";
  const shortfalls = [
    ...(honest === "partial" ? [`Below the standard today: ${floor.misses.join("; ")}.`] : []),
    ...standing.shortfalls, ...extraShortfalls,
  ];
  if (args.out) { args.out.floor = floor; args.out.status = honest; }

  /*
   * ── THE BEST ATTEMPT OF THE DAY STANDS ───────────────────────────────────
   * A second attempt (the next seat after a floor miss, a retry) replaces the day's row only when it
   * is at least as good: a report at the standard is never overwritten by one below it, a delivered
   * report never by a failed run, and of two below the standard the one with fewer misses is kept.
   */
  const standingRow = await env.DB
    .prepare(`SELECT id, status, floor FROM executive_reports WHERE day_id = ?`).bind(forDay)
    .first<{ id: string; status: string; floor: string | null }>().catch(() => null);
  if (standingRow && standingRow.status !== "failed" && honest !== "complete") {
    let had: number | null = null;
    try { const f = JSON.parse(standingRow.floor ?? "null"); had = Array.isArray(f?.misses) ? f.misses.length : null; } catch { had = null; }
    const keep = honest === "failed" || standingRow.status === "complete" || (had !== null && had < floor.misses.length);
    if (keep) {
      if (args.out) args.out.kept_earlier = true;
      await logEvent(env.DB, {
        level: "warn", scope: "duties", event: "executive_report_kept_better", entityId: args.taskId,
        detail: { day_id: forDay, kept: standingRow.id, kept_status: standingRow.status, this_status: honest, this_misses: floor.misses, run_id: args.runId },
      }).catch(() => {});
      return standingRow.id;
    }
  }

  const stamp = checkedThrough({ sources: reportSources, market, finishedAt: now });
  const writtenBy = args.writtenBy ?? (await writtenByFromRun(env, args.runId));
  const consulted = [
    ...(market?.consulted ?? []).map((c) => ({ url: c.url, status: c.status, fetched_at: c.fetched_at, kind: "market_feed" })),
    ...reportSources
      .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
      .map((s) => ({ url: String(s.url ?? ""), status: "cited", fetched_at: String(s.read_at ?? ""), kind: "web" })),
  ];

  /*
   * ── A FAILED MORNING RETRIES ITSELF, BOUNDED, AND SAYS SO ─────────────────
   *
   * Her brief: "the run must never exit silent — a failed run delivers a named notice with the
   * reason and the retry time." On 9 September the run failed at 12:07Z and that was the day's
   * report: nothing re-queued it, and the block read "failed" until the next morning. Now a failed
   * delivery re-materialises the duty once, and the Mac's five-minute poll claims the new task
   * (none while her Mac rests or is not seen: a retry nothing can claim is a promise nothing keeps). Three attempts a morning, none after noon Central — a retry that costs a
   * run each time must not turn a broken feed into six runs a day.
   */
  // A seat's delivery is her Mac speaking now; a cloud rung's says nothing about her Mac, so it is read.
  const retry = honest === "failed"
    ? await retryFailedBriefing(env, forDay, now, args.writtenBy?.kind === "cloud_rung" ? {} : { macSeenAt: now })
    : { queued: false, why: "" };

  const summary =
    asText(args.report?.summary) ??
    (honest === "failed"
      ? `The research run did not produce a usable report. Nothing here is a finding. ${retry.why}`.trim()
      : null);

  /*
   * THE HEADLINE — one line, and the whole point of 0205.
   *
   * Her instruction: "it needs to be synthesized and summarized and formatted properly ... the way
   * it is formmated now is for a machine not for a human eyes." Today's block shows ONE line when
   * collapsed, and until now that line was the first sentence of a five-sentence summary built out
   * of stacked figures. The headline is the answer; everything below it is the evidence.
   *
   * FALLING BACK TO THE FIRST SENTENCE IS DELIBERATE AND NOT PRETTY. Reports written before this
   * column existed have no headline, and a block that reads "—" for them would make the fix look
   * like a regression on every historical day. A sentence is a worse headline than a headline and
   * a much better one than nothing.
   */
  const headline =
    asText(args.report?.headline) ??
    (honest === "failed"
      ? "Today's research run failed. Nothing below is a finding."
      : summary
        ? summary.split(/(?<=[.!?])\s+/)[0]!.slice(0, 160)
        : null);

  const id = newId("xrp");

  /*
   * ONE ROW PER DAY, REPLACED RATHER THAN DUPLICATED. `idx_report_day` is unique on `day_id`, so a
   * retry after a partial morning overwrites it with the better answer instead of failing the whole
   * report path on a constraint the caller cannot see.
   */
  await env.DB
    .prepare(
      `INSERT INTO executive_reports
         (id, day_id, generated_at, task_id, backend_run_id, status, headline, summary, sections, gaps, sources, corrections, watching, shortfalls,
          checked_through, prompt_version, market_data, consulted, written_by, floor)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(day_id) DO UPDATE SET
         generated_at = excluded.generated_at,
         task_id = excluded.task_id,
         backend_run_id = excluded.backend_run_id,
         status = excluded.status,
         headline = excluded.headline,
         summary = excluded.summary,
         sections = excluded.sections,
         gaps = excluded.gaps,
         sources = excluded.sources,
         watching = excluded.watching,
         shortfalls = excluded.shortfalls,
         corrections = excluded.corrections,
         checked_through = excluded.checked_through,
         prompt_version = excluded.prompt_version,
         market_data = excluded.market_data,
         consulted = excluded.consulted,
         written_by = excluded.written_by,
         floor = excluded.floor`,
    )
    .bind(
      id, forDay, now, args.taskId, args.runId, honest, headline, summary,
      JSON.stringify(sections),
      JSON.stringify(gaps),
      JSON.stringify(reportSources),
      JSON.stringify(asArray(args.report?.corrections)),
      JSON.stringify(watching),
      JSON.stringify(shortfalls),
      stamp.at,
      promptVersion,
      market ? JSON.stringify(market) : null,
      JSON.stringify(consulted),
      writtenBy ? JSON.stringify(writtenBy) : null,
      honest === "failed" ? null : JSON.stringify(floor),
    )
    .run();

  /*
   * YESTERDAY'S REPORT ARCHIVES ITSELF WHEN TODAY'S ARRIVES.
   *
   * The owner's instruction: "the old ones should auto archive". She prunes nothing, ever, and a
   * system that needs her to is a system that accumulates until she stops opening it.
   *
   * ARCHIVED, NOT DELETED. `archived_at` is a timestamp rather than a `DELETE`, so the chain of
   * corrections the report format depends on — "where today's reading contradicts yesterday's" —
   * still has yesterday to point at. What archiving changes is only whether Today may fall back to
   * it: the fallback exists so a missing 06:30 run shows a day-old briefing instead of a blank, and
   * a briefing from LAST WEEK standing in for this morning would be the same failure with a longer
   * fuse.
   *
   * A FAILED ROW ARCHIVES ITS PREDECESSORS TOO, and that is deliberate. A failed report is still
   * today's answer, and the honest screen is "today's run failed, here is why" rather than a
   * fortnight-old briefing quietly presented as current.
   */
  await env.DB
    .prepare(`UPDATE executive_reports SET archived_at = ? WHERE day_id < ? AND archived_at IS NULL`)
    .bind(now, forDay)
    .run();

  await logEvent(env.DB, {
    level: honest === "failed" ? "warn" : "info",
    scope: "duties", event: "executive_report_delivered", entityId: args.taskId,
    detail: {
      day_id: forDay, status: honest, sections: sourcing.kept.length,
      missing: missing.length, withheld_for_sourcing: sourcing.withheld.length,
      gaps: gaps.length, watching: watching.length,
      shortfalls, run_id: args.runId,
      dashboard_built: applied.dashboard_built, excluded_removed: excluded.removed.length,
      checked_through: stamp.label, prompt_version: promptVersion,
      written_by: writtenBy?.label ?? null,
      floor_pass: floor.pass, floor_misses: floor.misses, floor_measured: floor.measured,
    },
  });

  return id;
}

/**
 * Camille's research page (22 Oct 2026) — one question, one page, filed where it can be found.
 *
 * The run's `delivers.json` carries `{ research_page: { title, summary, markdown, sources } }`;
 * `readResearchDelivery` checks it in the shared module the tests run. A run that delivered no page
 * is recorded as FAILED with the reason — never an empty page filed as done (Rule 0). A delivered
 * page is also filed in `delivered_work`, the one list of everything the team has delivered, which
 * Zora's Friday duty keeps whole.
 */
/** Why a page with no source is not filed as delivered. */
export const NO_SOURCE = "the page cites no source a person can open, so it was not filed as delivered";

export async function deliverResearchPage(
  env: Env,
  args: { taskId: string; runId: string; payload: Record<string, unknown> | null; runStatus: string; now?: number },
): Promise<{ state: "delivered" | "failed"; page_id: string; why?: string } | null> {
  const now = args.now ?? Date.now();
  const task = await env.DB.prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId)
    .first<{ id: string; input: string | null }>();
  if (!task) return null;
  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  const { RESEARCH_PAGE_DELIVERS, readResearchDelivery } = await import("../../../shared/boss/research/page.mjs");
  if (input.delivers !== RESEARCH_PAGE_DELIVERS) return null;
  const ref = input.research_page && typeof input.research_page === "object" ? (input.research_page as { page_id?: unknown }) : null;
  const pageId = typeof ref?.page_id === "string" ? ref.page_id : null;
  if (!pageId) return null;

  const read = args.runStatus === "succeeded"
    ? readResearchDelivery(args.payload)
    : { ok: false as const, why: `the run ended ${args.runStatus}` };
  if (!read.ok) {
    await env.DB
      .prepare(`UPDATE research_pages SET state = 'failed', failure_reason = ?, run_id = ?, updated_at = ? WHERE id = ?`)
      .bind(read.why, args.runId, now, pageId).run();
    await logEvent(env.DB, { level: "error", scope: "duties", event: "research_page_failed", entityId: pageId, detail: { task_id: args.taskId, run_id: args.runId, why: read.why } });
    return { state: "failed", page_id: pageId, why: read.why };
  }
  // A PAGE WITH NO SOURCE IS NEVER STORED "delivered" (owner, 13 Nov 2026: three of six free pages were).
  const filed = await fileResearchPage(env, { pageId, taskId: args.taskId, runId: args.runId, page: read.page, now });
  if (!filed) return { state: "failed", page_id: pageId, why: NO_SOURCE };
  return { state: "delivered", page_id: pageId };
}

/**
 * File a checked page: the research_pages row delivered, and one line on `delivered_work`. Shared by
 * a seat's delivery above and the free Google-grounded rung (queue/freeRung.ts), so both file alike.
 */
export async function fileResearchPage(
  env: Env,
  a: { pageId: string; taskId: string; runId: string; now: number; page: { title: string; summary: string; markdown: string; sources: unknown[]; gaps: unknown[]; status: string } },
): Promise<boolean> {
  const { researchPageUrl } = await import("../../../shared/boss/research/page.mjs");
  const p = a.page;
  // THE ONE PLACE EVERY RUNG AND SEAT FILES A PAGE, SO THE RULE LIVES HERE: no source, not delivered.
  if (!Array.isArray(p.sources) || p.sources.length === 0) {
    await env.DB
      .prepare(`UPDATE research_pages SET state = 'failed', failure_reason = ?, run_id = ?, updated_at = ? WHERE id = ?`)
      .bind(NO_SOURCE, a.runId, a.now, a.pageId).run();
    await logEvent(env.DB, { level: "error", scope: "duties", event: "research_page_failed", entityId: a.pageId, detail: { task_id: a.taskId, run_id: a.runId, why: NO_SOURCE } });
    return false;
  }
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE research_pages SET state = 'delivered', title = ?, summary = ?, markdown = ?, sources = ?, gaps = ?, status = ?,
              run_id = ?, failure_reason = NULL, delivered_at = ?, updated_at = ? WHERE id = ?`,
    ).bind(p.title, p.summary, p.markdown, JSON.stringify(p.sources), JSON.stringify(p.gaps), p.status, a.runId, a.now, a.now, a.pageId),
    env.DB.prepare(
      `INSERT INTO delivered_work (id, kind, title, location, owner_seat, delivered_at, filed_at, filed_by)
       VALUES (?, 'research_page', ?, ?, 'emp_research', ?, ?, 'deliverResearchPage')
       ON CONFLICT(location) DO UPDATE SET title = excluded.title, delivered_at = excluded.delivered_at`,
    ).bind(newId("dlw"), p.title, researchPageUrl(a.pageId), a.now, a.now),
  ]);
  await logEvent(env.DB, { level: "info", scope: "duties", event: "research_page_delivered", entityId: a.pageId, detail: { task_id: a.taskId, run_id: a.runId, sources: p.sources.length, status: p.status } });
  await noticeResearchDone(env, a);
  return true;
}

/**
 * EVERY FILED PAGE TELLS HER, WHOEVER WROTE IT (repair, 6 Nov 2026). The deep research for Valerie
 * was filed by the Claude seat and no Done email was written: only the free rung wrote one, and the
 * seat's follow-through (`service/afterResult.ts`) writes one only for a task she sent by email. The
 * notice is written HERE, where every rung and seat files its page, so no path can skip it.
 *
 * ONE notice per report, however many attempts it took (13 Nov 2026): the kind is `done#<attempt>`,
 * the key afterResult uses, but ANY attempt's Done notice counts. One still waiting becomes this
 * one (research words, page link); once one has been sent, a retried report never emails again.
 * A report with no source or no findings is filed and listed on Updates, never emailed.
 */
async function noticeResearchDone(
  env: Env,
  a: { pageId: string; taskId: string; page: { title: string; summary: string; markdown: string; sources: unknown[]; gaps: unknown[]; status: string } },
): Promise<void> {
  const task = await env.DB.prepare(`SELECT t.id, t.lane, t.title, t.attempts, t.input, e.name AS employee_name FROM tasks t LEFT JOIN employees e ON e.id = t.employee_id WHERE t.id = ?`)
    .bind(a.taskId).first<{ id: string; lane: string; title: string; attempts: number | null; input: string | null; employee_name: string | null }>();
  if (!task) return;
  /*
   * EMAIL ONLY WHEN SHE ASKED (owner, 7 Nov 2026). A page she asked for, however she asked, is her
   * answer and is emailed whole; a page a duty or an alarm started by itself (Kendra's "Done (partial): Fixing the Stale Task
   * System Alarm", five in twelve hours) is a row on the Updates page. A field, never the words.
   */
  const { needsHer, startedBySystem } = await import("../../../shared/boss/mail/noticeGate.mjs");
  const { researchNotEmailable } = await import("../../../shared/boss/research/doneEmail.mjs");
  const empty = researchNotEmailable(a.page);
  if (empty) await logEvent(env.DB, { level: "warn", scope: "duties", event: "research_page_not_emailed", entityId: a.pageId, detail: { task_id: a.taskId, why: empty } }).catch(() => {});
  const her = !empty && needsHer({ kind: "done", systemStarted: startedBySystem(task.input) });
  const { researchPageUrl } = await import("../../../shared/boss/research/page.mjs");
  const { researchDoneLines, researchDoneSubject } = await import("../../../shared/boss/research/doneEmail.mjs");
  const kind = `done#${Number(task.attempts ?? 0)}`;
  const url = researchPageUrl(a.pageId);
  const subject = researchDoneSubject(a.page);
  const lines = researchDoneLines(a.page, url);
  const earlier = (await env.DB.prepare(`SELECT id, sent_at FROM boss_task_notices WHERE task_id = ? AND kind LIKE 'done#%' ORDER BY created_at`)
    .bind(task.id).all<{ id: string; sent_at: number | null }>()).results ?? [];
  const waiting = earlier.find((n) => n.sent_at != null) ?? earlier[0];
  if (waiting) {
    if (waiting.sent_at == null) {
      await env.DB.prepare(`UPDATE boss_task_notices SET subject = ?, body = ?, needs_her = ? WHERE id = ?`)
        .bind(`${subject} ${taskToken(task.id)}`, noticeBody(lines, null, task.id), her ? 1 : 0, waiting.id).run();
    }
    return;
  }
  await noticeOnce(env, { task: { id: task.id, lane: task.lane, title: task.title }, fromName: task.employee_name ?? "Camille", kind, subject, lines, needsHer: her });
}
