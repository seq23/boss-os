import type { Env } from "../env";
import { newId } from "../lib/id";
import { logEvent } from "../lib/log";
import { dayIdInZone } from "@shared/boss/timezone";
import { putMorningSection } from "../mail/morningSection";
import { sourcesReachable, type Reach } from "./floors";
import { couldNotVerify, notVerifiedLines } from "./briefingGrade";
import { inlineCitations, sectionText, stripExcludedSections, type FloorVerdict } from "./briefingSpec";
import { writtenByFromRun, type WrittenBy } from "./deliverReport";
import {
  FIRST_ISSUE_NO, WEEKLY_FOOTER, WEEKLY_PERSONAL_KEYS, WEEKLY_SECTIONS, assessWeekly, mondayOnOrBefore, weeklyGrade, weeklyWindow,
} from "./weeklyBriefing";

/**
 * FILING THE WEEKLY (21 Dec 2026). One row per Monday in weekly_briefings; a retry of the same Monday rewrites it only when
 * it is better (same keep-the-better rule as the daily: a complete issue is never replaced by a partial, a failed one never
 * replaces anything). Nothing delivered is a failed row that says so, never an empty "delivered".
 *
 * WHAT CODE DECIDES is structure only: which parts are present, that each citation points at a source, that the executive
 * summary's items carry the date of their development, that no fee, price target or offer wording is printed, and the email
 * block's shape. WHAT A SENTENCE MEANT is the second reader's job (the twelve questions) and shows as "Could not verify".
 * A grade that is missing or unreadable is never a pass: the issue files as partial and says it was not graded.
 */

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asText = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export interface WeeklyDelivery {
  status?: string; headline?: string; summary?: string; email_block?: string;
  sections?: unknown; sources?: unknown; gaps?: unknown; grade?: unknown;
}

const heading = (key: string) => WEEKLY_SECTIONS.find((s) => s.key === key)?.heading.replace(/^\d+\.\s*/, "") ?? key;

/** Misses a person can read, from the issue's own structure. Empty when the structure is sound. */
export function weeklyMisses(sections: Record<string, unknown>[], sources: unknown[], faults: string[], forDay?: string): string[] {
  const misses: string[] = [];
  const byKey = new Map(sections.map((s) => [String(s.key ?? ""), s]));
  const summary = byKey.get("executive_summary");
  const items = asArray(summary?.items).filter(obj);
  if (items.length === 0) misses.push("the executive summary has no ranked priority");
  const undated = items.filter((i) => !(typeof i.as_of === "string" && /^\d{4}-\d{2}-\d{2}$/.test(i.as_of))).length;
  if (undated > 0) misses.push(`${undated} priorit${undated === 1 ? "y has" : "ies have"} no date for the development itself`);
  const cited = sections.flatMap((s) => inlineCitations(sectionText(s)));
  const dangling = [...new Set(cited.filter((n) => n > sources.length))];
  if (dangling.length) misses.push(`${dangling.length} citation${dangling.length === 1 ? "" : "s"} point${dangling.length === 1 ? "s" : ""} at a source the issue does not list`);
  // A calendar row's as_of is the day its SOURCE reported it, so it cannot be after the Monday the issue is filed under (her editor, 21 Dec 2026).
  if (forDay) {
    const future = asArray(byKey.get("calendar")?.items).filter(obj).filter((i) => typeof i.as_of === "string" && /^\d{4}-\d{2}-\d{2}$/.test(i.as_of) && i.as_of > forDay).length;
    if (future > 0) misses.push(`${future} calendar row${future === 1 ? " uses" : "s use"} a future event date as the source's date`);
  }
  return [...misses, ...faults];
}

export async function deliverWeeklyBriefing(
  env: Env,
  args: {
    taskId: string; runId: string; report: WeeklyDelivery | null; runStatus: string; now?: number;
    writtenBy?: WrittenBy | null; failureReason?: string; reach?: Reach | null;
    out?: { floor?: FloorVerdict; status?: "complete" | "partial" | "failed"; kept_earlier?: boolean };
  },
): Promise<string | null> {
  const now = args.now ?? Date.now();
  const task = await env.DB.prepare(`SELECT id, input FROM tasks WHERE id = ?`).bind(args.taskId).first<{ id: string; input: string | null }>();
  if (!task) return null;
  let input: Record<string, unknown> = {};
  try { input = task.input ? (JSON.parse(task.input) as Record<string, unknown>) : {}; } catch { input = {}; }
  if (input.delivers !== "weekly_briefings") return null;
  const promptVersion = typeof input.prompt_version === "string" ? input.prompt_version : null;

  // The Monday it is FOR, in her zone: a run that lands on Tuesday still files under Monday.
  const forDay = mondayOnOrBefore(dayIdInZone(now));
  const window = weeklyWindow(forDay);

  const reported = asText(args.report?.status);
  const deliveredNothing = args.report === null || args.report === undefined;
  const runStatus: "complete" | "partial" | "failed" =
    args.runStatus !== "succeeded" || deliveredNothing ? "failed"
    : reported === "complete" || reported === "partial" || reported === "failed" ? reported : "partial";

  const excluded = stripExcludedSections(asArray(args.report?.sections));
  const sections = excluded.kept.filter(obj);
  const sources = asArray(args.report?.sources);
  const reportedGaps = asArray(args.report?.gaps);
  // The two parts written from her private file are named as gaps when they are missing: a quiet hole is the worst outcome.
  const have = new Set(sections.map((s) => String(s.key ?? "")));
  const personalGaps = WEEKLY_PERSONAL_KEYS.filter((k) => !have.has(k)).map((k) => ({
    wanted: k === "since_last_issue" ? "Last issue" : "What this means for us",
    why: "This part is written in a separate step from a private file that only the Claude seat and Codex read; it was not written for this issue.",
  }));
  const gaps = [...reportedGaps, ...personalGaps];

  const grade = weeklyGrade(args.report?.grade);
  const couldNot = couldNotVerify(grade);
  const assessed = assessWeekly({ sections, sources, email_block: args.report?.email_block, headline: args.report?.headline });
  // The parts the run neither filed nor named: only the numbered parts count here (the two personal ones are named just above).
  const absent = WEEKLY_SECTIONS.filter((s) => !have.has(s.key)).map((s) => s.heading.replace(/^\d+\.\s*/, ""));
  const misses = runStatus === "failed" ? [] : weeklyMisses(sections, sources, assessed.faults, forDay);

  const reach = args.reach !== undefined ? args.reach
    : runStatus !== "failed" && sources.length > 0
      ? await sourcesReachable(sources.filter(obj).map((s) => s.url), { need: 1 }).catch(() => null)
      : null;
  const floor: FloorVerdict = {
    pass: misses.length === 0,
    misses,
    notes: [
      ...(sources.length < 12 && runStatus !== "failed" ? [`${sources.length} sources listed (the target is twelve)`] : []),
      ...(reach && reach.answered > 0 && reach.reachable < reach.checked ? [`only ${reach.reachable} of ${reach.checked} sources opened when checked`] : []),
      ...(gaps.length ? [`${gaps.length} thing${gaps.length === 1 ? "" : "s"} could not be verified, named in the issue`] : []),
    ],
    measured: { parts: WEEKLY_SECTIONS.length - absent.length, sources: sources.length, gaps: gaps.length, citations_dangling: misses.filter((m) => /citation/.test(m)).length },
    grade,
  };
  const honest: "complete" | "partial" | "failed" =
    runStatus === "failed" || sections.length === 0 ? "failed"
    : floor.pass && !couldNot && absent.length === 0 && personalGaps.length === 0 && runStatus === "complete" ? "complete" : "partial";

  const shortfalls = [
    ...(honest === "partial" && !floor.pass ? [`Below the standard this week: ${floor.misses.join("; ")}.`] : []),
    ...(honest !== "failed" && absent.length ? [`Parts missing from the issue: ${absent.join(", ")}.`] : []),
    ...(honest !== "failed" && personalGaps.length ? [`Written without: ${personalGaps.map((g) => g.wanted).join(", ")}.`] : []),
    ...(honest !== "failed" && couldNot ? [couldNot, ...notVerifiedLines(grade)] : []),
    ...(honest !== "failed" && assessed.emailWhy ? [`The Monday email block was left out: ${assessed.emailWhy}.`] : []),
    ...(honest !== "failed" && assessed.emailNote ? [`Note: ${assessed.emailNote}.`] : []),
    ...excluded.removed.map((r) => `A part carried ${r.rule} content and was removed.`),
  ];
  if (args.out) { args.out.floor = floor; args.out.status = honest; }

  const standing = await env.DB.prepare(`SELECT id, status, floor, issue_no FROM weekly_briefings WHERE for_day = ?`).bind(forDay)
    .first<{ id: string; status: string; floor: string | null; issue_no: number }>().catch(() => null);
  if (standing && standing.status !== "failed" && honest !== "complete") {
    let had: number | null = null;
    try { const f = JSON.parse(standing.floor ?? "null"); had = Array.isArray(f?.misses) ? f.misses.length : null; } catch { had = null; }
    if (honest === "failed" || standing.status === "complete" || (had !== null && had < floor.misses.length)) {
      if (args.out) args.out.kept_earlier = true;
      await logEvent(env.DB, { level: "warn", scope: "duties", event: "weekly_briefing_kept_better", entityId: args.taskId, detail: { for_day: forDay, kept: standing.id, kept_status: standing.status, this_status: honest, run_id: args.runId } }).catch(() => {});
      return standing.id;
    }
  }

  const writtenBy = args.writtenBy ?? (await writtenByFromRun(env, args.runId));
  const summary = honest === "failed"
    ? ["The research run did not produce a usable issue.", args.failureReason ?? asText(args.report?.summary)].filter(Boolean).join(" ")
    : asText(args.report?.summary);
  const headline = asText(args.report?.headline) ?? (honest === "failed" ? "This week's research run failed. Nothing below is a finding." : summary ? summary.split(/(?<=[.!?])\s+/)[0]!.slice(0, 160) : null);
  const id = newId("wkb");
  const row = await env.DB.prepare(
    `INSERT INTO weekly_briefings
       (id, for_day, issue_no, window_start, window_end, generated_at, task_id, backend_run_id, status, headline, summary, email_block,
        sections, gaps, sources, grade, shortfalls, written_by, prompt_version, floor)
     VALUES (?,?,COALESCE((SELECT issue_no FROM weekly_briefings WHERE for_day = ?), (SELECT COALESCE(MAX(issue_no), ?) + 1 FROM weekly_briefings)),
             ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(for_day) DO UPDATE SET
       generated_at = excluded.generated_at, task_id = excluded.task_id, backend_run_id = excluded.backend_run_id, status = excluded.status,
       headline = excluded.headline, summary = excluded.summary, email_block = excluded.email_block, sections = excluded.sections,
       gaps = excluded.gaps, sources = excluded.sources, grade = excluded.grade, shortfalls = excluded.shortfalls,
       written_by = excluded.written_by, prompt_version = excluded.prompt_version, floor = excluded.floor
     WHERE weekly_briefings.status = 'failed' OR excluded.status = 'complete'
        OR (weekly_briefings.status = 'partial' AND excluded.status = 'partial'
            AND COALESCE(json_array_length(weekly_briefings.floor, '$.misses'), 999) >= COALESCE(json_array_length(excluded.floor, '$.misses'), 999))
     RETURNING id`,
  ).bind(
    id, forDay, forDay, FIRST_ISSUE_NO - 1,
    window.start, window.end, now, args.taskId, args.runId, honest, headline, summary, honest === "failed" ? null : assessed.emailBlock,
    JSON.stringify(sections), JSON.stringify(gaps), JSON.stringify(sources), JSON.stringify(grade), JSON.stringify(shortfalls),
    JSON.stringify(writtenBy), promptVersion, JSON.stringify(floor),
  ).first<{ id: string }>().catch(async (err) => {
    await logEvent(env.DB, { level: "error", scope: "duties", event: "weekly_briefing_store_failed", entityId: args.taskId, detail: { error: err instanceof Error ? err.message : String(err) } }).catch(() => {});
    return null;
  });
  // The Monday email's block (morning section "weekly"): written only for the row this run stored, never for a failed one.
  // A section that cannot be written is logged and the issue stays: the page is the issue, the email is its pointer.
  if (row?.id && honest !== "failed") {
    await writeWeeklyMorning(env.DB, {
      issueNo: Number((await env.DB.prepare(`SELECT issue_no FROM weekly_briefings WHERE id = ?`).bind(row.id).first<{ issue_no: number }>().catch(() => null))?.issue_no ?? 0),
      status: honest, emailBlock: assessed.emailBlock, emailWhy: assessed.emailWhy, now,
    }).catch((err) => logEvent(env.DB, { level: "error", scope: "duties", event: "weekly_briefing_morning_failed", entityId: args.taskId, detail: { error: err instanceof Error ? err.message : String(err) } }).catch(() => undefined));
  }
  return row?.id ?? standing?.id ?? null;
}

export const WEEKLY_PAGE_URL = "https://boss.sequoiataylor.com/?view=weekly";

/**
 * The morning section "weekly": the block under 120 words, the footer, and ONE button to the page. A block that did not pass its
 * checks is replaced by one sentence saying so; the email never carries a table or any other link (her ruling on the Monday block).
 * Throws when the section is refused, so the caller logs it.
 */
export async function writeWeeklyMorning(
  db: D1Database,
  a: { issueNo: number; status: "complete" | "partial"; emailBlock: string | null; emailWhy: string | null; now: number },
): Promise<void> {
  const body = a.emailBlock
    ? a.emailBlock.split(/\n+/).map((l) => l.trim()).filter(Boolean)
    : [`Weekly briefing ${String(a.issueNo).padStart(3, "0")} is written, but its short summary did not pass the checks${a.emailWhy ? ` (${a.emailWhy})` : ""}. Open the page.`];
  const lines = [
    ...(a.status === "partial" ? ["Partial issue: the page says what is missing or unchecked."] : []),
    ...body,
    WEEKLY_FOOTER,
  ];
  const problems = await putMorningSection(db, {
    section: "weekly", job: "duty_exec_weekly", day: dayIdInZone(a.now), now: a.now,
    obj: { section: "weekly", at: new Date(a.now).toISOString(), title: `Weekly briefing ${String(a.issueNo).padStart(3, "0")}`, lines, link: { label: "Read the weekly briefing →", url: WEEKLY_PAGE_URL } },
  });
  if (problems.length) throw new Error(`the weekly morning section was refused: ${problems.join("; ")}`);
}
