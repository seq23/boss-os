/**
 * THE LADDER NEVER ENDS ON A SPENT SEAT (owner, 6 Nov 2026).
 *
 * `tsk_m6pq1seyd1qp8j45` (Camille's deep research for Valerie) sat "running" from 07:00 Central with
 * no run anywhere: it named no seat, so the consumer sent it to the plain cloud rung inside a drain
 * that died, and nothing ever looked at it again. Codex was out until 10 Nov and the Mac's poll
 * re-claimed its spent seat every 30 minutes. Three rules, here and in consumer.ts:
 *
 *   1. RESEARCH WALKS THE FREE TIERS FIRST, THEN HER SUBSCRIPTION SEATS (owner, 6 Nov 2026, replacing
 *      the earlier seat-first walk): Gemini free with Google Search → OpenRouter `:free` models with
 *      Brave Search → Codex's seat if not spent → the Claude seat (her Mac seen recently) → NAMED STOP
 *      with the reset. Never a paid API; never a wait while a later rung can run.
 *   2. A free rung (`runFreeResearch`) files Camille's page, completes the task and writes the
 *      "Done" notice her Mac sends (task-notices.mjs) — the normal Boss OS way.
 *   3. A rung that cannot run is NAMED STOP [<CODE>] with its reset time: recorded on the task, put
 *      on Kendra's (Systems) list in system_events, re-queued for the reset — never a silent loop.
 */
import type { Env } from "../env";
import { newId } from "../lib/id";
import { logEvent } from "../lib/log";
import { noticeOnce, dutyNotRunning } from "../service/notices";
import { startedBySystem, openedBySystem } from "../../../shared/boss/mail/noticeGate.mjs";
import { runGroundedResearch, type FreeSearchEngine, type GroundedOutcome } from "../research/grounded";
import { getBackend } from "../backends/registry";
import { isPlanSpent } from "../backends/spent";
import { OPENAI_SEAT, seatsForRoutes } from "../duties/seatOrder";
import { routeOrder, SHORT } from "../../../shared/boss/aiRoles.mjs";
import { CENTRAL, formatIn, morningStillPossible } from "../../../shared/boss/schedule/clock.mjs";

const KENDRA = "emp_continuity";
/** The queue row's note that only the hourly tick may drain it (bossMount.ts drainBossTasks). */
export const TICK_ONLY = "tick-only: long research waits for the hourly tick";
/** The longest a re-queued task sleeps before it looks again (a Cloudflare Queue's own ceiling). */
const MAX_SLEEP_S = 12 * 3600;

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Research work: the task's kind, or a research page. */
export function isResearchWork(task: { intake_kind?: string | null }, input: Record<string, unknown>): boolean {
  // A research page, or a research ask that names nothing else. A duty with its own delivery (the
  // briefing, tool suggestions, link prospects…) keeps its own contract and is not this.
  const page = isObj(input.research_page) && input.delivers === "research_page";
  const bare = task.intake_kind === "research" && input.delivers === undefined && input.backend_id === undefined &&
    input.backend_ladder === undefined && input.spec_module === undefined;
  // A REPAIR IS NEVER RESEARCH (7 Nov 2026). Kendra's alarm repair for the stuck DNA research was
  // classified "research" from its own title, ran as a free research page and emailed her "Done
  // (partial): Fixing the Stale Task System Alarm" five times. A repair goes to the repair path.
  if (input.origin === "repair") return false;
  return (page || bare) && !isObj(input.firm_scan) && !isObj(input.repo_change) && input.chrome_job !== true;
}

/** The ask, in her words: the composed prompt is the page contract, not the question. */
export function researchAskOf(task: { title?: string | null }, input: Record<string, unknown>): string {
  const page = isObj(input.research_page) ? input.research_page : null;
  const parts = [input.instruction, input.body, page?.question, input.prompt]
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0);
  return (parts[0] ?? String(task.title ?? "")).trim();
}

/** "Tue, Nov 24, 3:05 PM" on the Central clock (schedule/clock.mjs). */
export function centralTime(ms: number): string {
  return formatIn(ms, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }, CENTRAL);
}

/**
 * NAMED STOP: on the task, on Kendra's list, re-queued for the reset when there is one. `tell` adds
 * ONE plain notice for her (a wait of days); a stop the overnight reset clears is a note only.
 */
export async function namedStop(
  env: Env,
  task: { id: string; lane: string; title: string },
  stop: { code: string; why: string; resumeAt: number | null; tell?: boolean; requeue?: boolean },
): Promise<void> {
  const now = Date.now();
  const requeue = stop.requeue !== false;
  await env.DB.batch([
    ...(requeue ? [env.DB.prepare(`UPDATE tasks SET status = 'queued' WHERE id = ?`).bind(task.id)] : []),
    env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'named_stop',?)`)
      .bind(newId("tev"), task.id, now, JSON.stringify({ code: stop.code, why: stop.why, resume_at: stop.resumeAt, owner: KENDRA })),
  ]);
  await logEvent(env.DB, {
    level: "warn", scope: "systems", event: "named_stop", lane: task.lane, entityId: task.id,
    detail: { code: stop.code, why: stop.why, resume_at: stop.resumeAt, owner: KENDRA, title: task.title },
  });
  if (requeue && stop.resumeAt) {
    const delay = Math.max(60, Math.min(MAX_SLEEP_S, Math.round((stop.resumeAt - now) / 1000)));
    await env.TASKS.send({ taskId: task.id, lane: task.lane }, { delaySeconds: delay });
  }
  // A resume time already past is a retry now, never a pause to announce (16 Nov 2026).
  if (stop.tell && (stop.resumeAt === null || stop.resumeAt > now)) {
    await noticeOnce(env, {
      task, fromName: "Kendra", kind: `stop:${stop.code}`,
      subject: `Paused until ${stop.resumeAt ? centralTime(stop.resumeAt) : "a seat is free"}: ${task.title.slice(0, 100)}`,
      lines: [
        `"${task.title}" is paused, not lost.`,
        "",
        stop.resumeAt
          ? `Every worker that may do it is out until ${centralTime(stop.resumeAt)} (Central). It starts again on its own then.`
          : "Every worker that may do it is out, and none has said when it is back. I am watching it.",
      ],
    }).catch(() => null);
  }
}

type DutyRef = { id: string; name: string; task_title: string };

/** The duty a task is a run of: stamped on its input (materialise.ts), or, before the stamp, the duty's newest task. */
export async function dutyOf(env: Env, task: any, input: Record<string, any>): Promise<DutyRef | null> {
  const stamped = typeof input.duty_id === "string" ? input.duty_id : null;
  return env.DB.prepare(`SELECT id, name, task_title FROM standing_duties WHERE ${stamped ? "id" : "last_task_id"} = ? LIMIT 1`)
    .bind(stamped ?? task.id).first<DutyRef>().catch(() => null);
}

/** May its finished result skip her yes? A repair, a duty's run or a dated waiting-on check-in (`openedBySystem`). */
export async function mayNotAskHer(env: Env, task: any, input: Record<string, any>): Promise<boolean> {
  const duty = await dutyOf(env, task, input);
  return openedBySystem(input, { dutyRun: duty != null });
}

/** Did Boss OS start this itself (a repair, a duty's own run)? The one rule is `startedBySystem`. */
export async function selfStarted(env: Env, task: any, input: Record<string, any>): Promise<{ self: boolean; duty: DutyRef | null }> {
  const duty = await dutyOf(env, task, input);
  const self = startedBySystem(input, { dutyRun: duty != null });
  return { self, duty: self ? duty : null };
}

/**
 * OUT OF USAGE ON WORK BOSS OS STARTED ITSELF IS A WAIT FOR THE RESET, NEVER A FAILURE (owner, 13 Nov
 * 2026). The ONE place that writes the wait, for both places a usage limit arrives: at dispatch (a seat
 * refuses before a run exists, consumer.ts `waitForUsage`) and mid-run (a seat ran and then said its
 * plan is spent, routes/backends.ts POST /report). 13 Nov 2026: "Backlink prospecting" had Codex's
 * unusable answer handed to Claude's seat, the LAST seat on its ladder; Claude said "You've hit your
 * weekly limit" and the report route failed the duty for good, because only dispatch knew the rule.
 *
 * `true`: the task is back in the queue for `resumeAt` under NAMED STOP [USAGE_LIMIT], with ONE row on
 * the Updates page (needs_her = 0, never an email) and the duty's 2-day alarm (`dutyNotRunning`).
 * `false`: work SHE asked for — the caller fails it out loud, as before. Nothing moves to another seat
 * or a cloud model: the re-queued task walks its own ladder again.
 *
 * `false` too for MORNING work whose reset lands at or after the morning's last start (4 Dec 2026,
 * `morningCannotWait`): a wait that cannot end in time is not a wait. The caller fails it out loud,
 * so the morning email says what happened at its own time instead of holding open on a silent re-queue.
 */
export async function usageWait(
  env: Env, task: any, input: Record<string, any>, o: { resumeAt: number; why: string },
): Promise<boolean> {
  if (morningCannotWait(input, o.resumeAt, Date.now())) {
    await logEvent(env.DB, {
      level: "warn", scope: "queue", event: "usage_wait_too_late_for_morning", entityId: String(task.id),
      detail: { resume_at: o.resumeAt, why: o.why.slice(0, 300) },
    }).catch(() => null);
    return false;
  }
  const { self, duty } = await selfStarted(env, task, input);
  if (!self) return false;
  const title = String(task.title ?? task.id);
  await namedStop(env, { id: String(task.id), lane: String(task.lane), title }, {
    code: "USAGE_LIMIT", tell: false, resumeAt: o.resumeAt,
    why: `NAMED STOP [USAGE_LIMIT] ${o.why}; Boss OS started this itself, so it waits on the same seats and tries again at ${new Date(o.resumeAt).toISOString()}`,
  });
  await noticeOnce(env, {
    task: { id: String(task.id), lane: String(task.lane), title }, fromName: "Kendra", kind: "stop:USAGE_LIMIT", needsHer: false,
    subject: `Waiting for AI usage: ${title.slice(0, 120)}`,
    lines: [`"${title}" is waiting, not lost. The AI it may use is out of usage until ${centralTime(o.resumeAt)} Central, and it starts again by itself then.`],
  }).catch(() => null);
  if (duty) await dutyNotRunning(env, duty, { now: Date.now(), backAt: `${centralTime(o.resumeAt)} Central` }).catch(() => null);
  return true;
}

/**
 * Is this work the morning email waits on (`delivers: executive_reports`, a declared field) and does a
 * reset at `resumeAt` land at or after that morning's last start (clock.mjs `morningStillPossible`)?
 * Then waiting for it is not a wait. Pure.
 */
export function morningCannotWait(input: Record<string, any> | null | undefined, resumeAt: number, now: number): boolean {
  return input?.delivers === "executive_reports" && !morningStillPossible(now, resumeAt);
}

/** When Codex's seat is back, or null when it is not out. */
export async function codexResetAt(env: Env, now = Date.now()): Promise<number | null> {
  const row = await getBackend(env.DB, OPENAI_SEAT).catch(() => null) as { exhausted_until?: number | null } | null;
  const until = row?.exhausted_until;
  return typeof until === "number" && until > now ? until : null;
}

/**
 * The next top of the hour: the hourly tick ("0 * * * *") drains rows visible at or before the moment
 * it fires, so the row must be visible AT :00. (It was :01, so the :00 tick skipped it for an hour.)
 */
export function nextTickAt(now: number): number {
  return Math.floor(now / 3600_000) * 3600_000 + 3600_000;
}

/** How recently her Mac's agent must have polled for a seat on it to be worth parking work on. */
export const MAC_SEEN_MS = 30 * 60_000;

/**
 * HER MAC IS THERE TO CLAIM IT. The agent's five-minute poll stamps `sync_device.last_seen_at`
 * (routes/backends.ts, GET /runs?held_by= and POST /claim). No private device seen within
 * MAC_SEEN_MS means no seat run will be claimed: work is never parked on a seat nobody can claim
 * (the e2e machine has no Mac at all).
 */
export async function macSeen(env: Env, now = Date.now()): Promise<boolean> {
  const seen = await macLastSeen(env);
  return seen !== null && now - seen < MAC_SEEN_MS;
}

/**
 * When her Mac's agent last polled or claimed (epoch ms), or null when no private device ever has or
 * the read failed. The one query for it: the reaper reads it to tell "her Mac was there and passed the
 * work over" from "nothing was there to claim it" (backends/reap.ts).
 */
export async function macLastSeen(env: Env): Promise<number | null> {
  const row = await env.DB
    .prepare(`SELECT MAX(last_seen_at) AS seen FROM sync_device WHERE kind = 'private' AND revoked_at IS NULL`)
    .first<{ seen: number | null }>().catch(() => null);
  return typeof row?.seen === "number" ? row.seen : null;
}

/** A seat that can take work now: enabled, not marked spent, and her Mac seen recently. */
export async function seatReady(env: Env, backendId: string, now = Date.now()): Promise<boolean> {
  const seat = await getBackend(env.DB, backendId).catch(() => null) as { status?: string; exhausted_until?: number | null } | null;
  if (!seat || seat.status !== "enabled" || isPlanSpent(seat, now)) return false;
  return macSeen(env, now);
}

/**
 * THE SEATS RESEARCH MAY WALK TO, IN ORDER, after every free rung is out. Research is SHORT work
 * (aiRoles.mjs ROUTE_TABLE): public → Codex's seat, then Claude's; a PRIVATE ask (the screen kept it
 * off the free routes) → Claude's seat, then Codex's (owner, 13 Nov 2026). Each only when the seat
 * is not spent and her Mac is seen.
 */
export async function researchSeats(env: Env, now = Date.now()): Promise<string[]> {
  const out: string[] = [];
  for (const seat of seatsForRoutes(routeOrder({ jobClass: SHORT }).routes)) {
    if (await seatReady(env, seat, now)) out.push(seat);
  }
  return out;
}

/**
 * A BARE RESEARCH ASK BECOMES CAMILLE'S RESEARCH PAGE before it goes to a seat: the seat run delivers
 * `delivers.json` with a `research_page`, which `deliverResearchPage` files only for a task that
 * carries `research_page.page_id` and `delivers: "research_page"` (the same shape admit.ts writes).
 * Mutates `input` and the task row. Parts the free rungs already finished stay on the task's events.
 */
export async function asResearchPage(env: Env, task: any, input: Record<string, unknown>): Promise<void> {
  const page = await import("../../../shared/boss/research/page.mjs");
  if (isObj(input.research_page) && typeof input.research_page.page_id === "string" && input.delivers === page.RESEARCH_PAGE_DELIVERS) return;
  const now = Date.now();
  const question = researchAskOf(task, input).slice(0, 2000);
  const id = newId("rpg");
  await env.DB.prepare(`INSERT INTO research_pages (id, task_id, question, state, requested_at, updated_at) VALUES (?,?,?,'queued',?,?)`)
    .bind(id, String(task.id), question, now, now).run();
  Object.assign(input, {
    research_page: { page_id: id, question },
    delivers: page.RESEARCH_PAGE_DELIVERS,
    requested: { ...page.RESEARCH_PAGE_REQUESTED, allowed_paths: [...page.RESEARCH_PAGE_REQUESTED.allowed_paths], web_tools: [...page.RESEARCH_PAGE_REQUESTED.web_tools] },
    prompt: page.composeResearchPrompt({ id, question }),
  });
  await env.DB.prepare(`UPDATE tasks SET input = ? WHERE id = ?`).bind(JSON.stringify(input), String(task.id)).run();
}

export type FreeResearchOutcome =
  | { handled: true }
  /** Every free rung is out. `capped`: a daily allowance ran out (the earliest reset). */
  | { handled: false; why: string; capped: { code: string; why: string; resumeAt: number | null } | null };

/**
 * THE FREE RUNGS FOR RESEARCH, IN HER ORDER (owner, 6 Nov 2026: "it started with all free tiers and if
 * they were all out then it uses an allowance on the paid models i have subscriptions to"):
 *   1. Gemini free with Google Search grounding;
 *   2. OpenRouter `:free` models writing from Brave Search results (the repo's $0 search source;
 *      OpenRouter's own web plugin costs money and is never used). No Brave key → rung 2 is skipped
 *      with a ladder_step saying "no free search source for OpenRouter".
 * Long work, so a request's 30-second tail hands it to the hourly tick. Returns handled when the page
 * was filed (or the task was handed to the tick); otherwise why every free rung is out, so the
 * caller walks on to the seats (consumer.ts) and only then stops by name.
 */
export async function runFreeResearch(
  env: Env,
  task: any,
  input: Record<string, unknown>,
  o: { fromRequest?: boolean; employeeName?: string | null },
): Promise<FreeResearchOutcome> {
  const t = { id: String(task.id), lane: String(task.lane), title: String(task.title ?? task.id) };
  if (o.fromRequest) {
    await env.DB.prepare(`UPDATE tasks SET status = 'queued' WHERE id = ?`).bind(t.id).run();
    await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'ladder_step',?)`)
      .bind(newId("tev"), t.id, Date.now(), JSON.stringify({ next: "free Google search", why: "long research runs on the hourly tick, never in a request's 30-second tail" })).run();
    // Marked TICK-ONLY, so the next request's drain cannot take it first and defer it again (13:00, 6
    // Nov 2026: a request drained it six seconds after the tick and it waited another hour).
    await env.DB.prepare(
      `INSERT INTO boss_task_queue (id, task_id, lane, attempt, state, visible_at, enqueued_at, last_error)
       VALUES (?, ?, ?, 0, 'pending', ?, ?, ?)`,
    ).bind(crypto.randomUUID(), t.id, t.lane, nextTickAt(Date.now()), Date.now(), TICK_ONLY).run();
    return { handled: true };
  }
  const ask = researchAskOf(task, input);
  const step = (detail: Record<string, unknown>) => env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'ladder_step',?)`)
    .bind(newId("tev"), t.id, Date.now(), JSON.stringify(detail)).run();

  const reasons: string[] = [];
  let capped: { code: string; why: string; resumeAt: number | null } | null = null;
  const rungs: { engine: FreeSearchEngine; backend: string; label: string }[] = [
    { engine: "google", backend: "bk_gemini", label: "free Google search" },
    { engine: "brave", backend: "bk_openrouter", label: "OpenRouter free models with Brave Search" },
  ];
  for (const rung of rungs) {
    if (rung.engine === "brave" && !env.BRAVE_SEARCH_API_KEY) {
      await step({ backend_id: rung.backend, refused: "no free search source for OpenRouter (BRAVE_SEARCH_API_KEY is not on this Worker); its web plugin costs money", next: "the seats" });
      reasons.push("no free search source for OpenRouter");
      continue;
    }
    await step({ backend_id: rung.backend, next: rung.label, why: "research walks the free tiers first, then the subscription seats" });
    const out = await runGroundedResearch(env, task, ask, Date.now, rung.engine);
    if (out.state === "unavailable") {
      await step({ backend_id: rung.backend, refused: out.why, next: rung.engine === "google" ? "OpenRouter free models with Brave Search" : "the seats" });
      reasons.push(`${rung.label}: ${out.why.slice(0, 160)}`);
      continue;
    }
    if (out.state === "stop") {
      await step({ backend_id: rung.backend, refused: out.why, code: out.code, resume_at: out.resumeAt, next: rung.engine === "google" ? "OpenRouter free models with Brave Search" : "the seats" });
      reasons.push(out.why.slice(0, 200));
      if (!capped || (out.resumeAt !== null && (capped.resumeAt === null || out.resumeAt < capped.resumeAt))) capped = { code: out.code, why: out.why, resumeAt: out.resumeAt };
      continue;
    }
    // What this free route's page measured, kept for the weekly drift line (duties/drift.ts).
    const { recordMeasures } = await import("../duties/drift");
    await recordMeasures(env, {
      deliverable: "research_page", taskId: t.id, route: rung.backend,
      verdict: { pass: out.page.sources.length > 0, misses: out.page.sources.length ? [] : ["the page cites no source"], measured: { sources: out.page.sources.length, sources_reachable: "not read: a free route's sources are not fetch-checked" } },
    });
    // A page with no source is not a delivery (deliverReport.ts fileResearchPage refuses it): the walk goes on.
    if (out.page.sources.length === 0) {
      await step({ backend_id: rung.backend, refused: "the page it wrote cites no source a person can open", next: rung.engine === "google" ? "OpenRouter free models with Brave Search" : "the seats" });
      reasons.push(`${rung.label}: wrote a page with no source`);
      continue;
    }
    await fileFreePage(env, task, input, t, out, o.employeeName ?? null, rung.label);
    return { handled: true };
  }
  return { handled: false, capped, why: reasons.join(" | ") };
}

/** File Camille's page from a free rung, complete the task and write the "Done" notice. */
async function fileFreePage(
  env: Env, task: any, input: Record<string, unknown>, t: { id: string; lane: string; title: string },
  out: Extract<GroundedOutcome, { state: "done" }>, _employeeName: string | null, via: string,
): Promise<void> {
  const now = Date.now();
  const { researchPageUrl } = await import("../../../shared/boss/research/page.mjs");
  let pageId = isObj(input.research_page) && typeof input.research_page.page_id === "string" ? input.research_page.page_id : null;
  if (!pageId) {
    pageId = newId("rpg");
    await env.DB.prepare(`INSERT INTO research_pages (id, task_id, question, state, requested_at, updated_at) VALUES (?,?,?,'queued',?,?)`)
      .bind(pageId, t.id, researchAskOf(task, input).slice(0, 2000), now, now).run();
  }
  const { fileResearchPage } = await import("../duties/deliverReport");
  const runRef = `grounded:${t.id}`;
  await fileResearchPage(env, { pageId, taskId: t.id, runId: runRef, page: out.page, now });
  const url = researchPageUrl(pageId);
  const text = `${out.page.summary}\n\nPage: ${url}`;
  await env.DB.batch([
    env.DB.prepare(`UPDATE tasks SET status = 'done', output = ?, error = NULL, finished_at = ? WHERE id = ?`)
      .bind(JSON.stringify({ text, model: out.model, research_page_id: pageId, sources: out.page.sources.length, gaps: out.page.gaps.length }), now, t.id),
    env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'completed',?)`)
      .bind(newId("tev"), t.id, now, JSON.stringify({ via, model: out.model, research_page_id: pageId, sources: out.page.sources.length, gaps: out.page.gaps.length })),
  ]);
  // The Done notice is written by fileResearchPage, the one place every rung and seat files a page.
}
