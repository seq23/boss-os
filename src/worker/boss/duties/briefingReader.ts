import type { Env } from "../env";
import { recentSignalLines } from "./researchSignals";
import { brainBlockFor } from "../brains/store";
import { BUSINESS_MAP, mapEntries, reasonOf } from "@shared/boss/businessMap.mjs";
import { dayIdInZone, zonedTime } from "@shared/boss/timezone";
import { CLAUDE_SEAT, OPENAI_SEAT } from "./seatOrder";
import {
  GRADE_QUESTION_COUNT, composeGraderPrompt, composePersonalPrompt, composeRepairPrompt,
} from "./briefingGrade";
import { sectionKeyOf } from "../today/briefing";
import { dealGrid } from "../capital/grid";
import { ageDays, ageWords, STALE_DAYS } from "@shared/boss/deals/match.mjs";
import {
  composeWeeklyPersonalPrompt, WEEKLY_QUESTIONS, WEEKLY_QUESTION_COUNT, FIRST_ISSUE_NO, mondayOnOrBefore,
} from "./weeklyBriefing";

/**
 * THE READER FILE AND THE LAST ISSUE FOR STEP 2 (21 Dec 2026, panel must-fix 1, 3 and 4).
 *
 * PRIVATE-DATA RULE (her words 16 and 17 Dec 2026). The reader file is built from her private
 * brains. It goes ONLY to the Claude seat and to Codex, in the claim's envelope, in memory: it is
 * not written to the task row, a log, an event or the repo. A seat that is not one of those two gets
 * `null` here and so no key at all, and the page then says the "for you" section is missing. The
 * free lane (briefingFreeLane.ts) and the cloud search rung never call this file.
 *
 * The Codex seat reads the file with its private spans removed (keepConfidential is the Claude seat
 * only), the same as every other brain read.
 */

export const READER_SEATS: readonly string[] = [CLAUDE_SEAT, OPENAI_SEAT];

/** When the issue must be out by (her Central 06:40) for the day `now` falls in; repairs stop then. */
export function shipByFor(now: number): number {
  const day = dayIdInZone(now);
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return zonedTime(y, m, d, 6, undefined, 40);
}

const list = (v: unknown): unknown[] => { try { const p = typeof v === "string" ? JSON.parse(v) : v; return Array.isArray(p) ? p : []; } catch { return []; } };
const text = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * The last issue as plain notes. It carries NO "for you" or "since the last issue" section: those
 * were written from her private file and never travel back out as input. A first issue says so.
 */
export async function lastIssueNotes(env: Env, forDay: string): Promise<string> {
  let row: { day_id: string; sections: string | null; gaps: string | null; summary?: string | null } | null = null;
  try {
    row = await env.DB
      .prepare(`SELECT day_id, sections, gaps FROM executive_reports WHERE day_id < ? AND status != 'failed' ORDER BY day_id DESC LIMIT 1`)
      .bind(forDay).first();
  } catch { row = null; }
  if (!row) return "There is no earlier issue on record: today's is the first. Say so in the section.\n";
  const lines = [`THE LAST ISSUE, for ${row.day_id}.`];
  for (const sec of list(row.sections) as Record<string, unknown>[]) {
    const key = sectionKeyOf(sec);
    if (key === "what_this_means_for_you" || key === "since_last_issue") continue;
    if (key === "top_5_headlines") {
      for (const h of list(sec?.items) as Record<string, unknown>[]) {
        lines.push(`- Headline (${text(h?.as_of, 10) || "undated"}): ${text(h?.headline, 200)} Why it mattered: ${text(h?.why_it_matters, 300)}`);
      }
    } else if (key === "one_minute_summary") {
      for (const b of list(sec?.bullets) as unknown[]) lines.push(`- Summary line: ${text(b, 260)}`);
    }
  }
  for (const g of list(row.gaps) as Record<string, unknown>[]) lines.push(`- It could not verify: ${text(g?.wanted, 160)}`);
  lines.push(...(await recentSignalLines(env, forDay)));
  return `${lines.join("\n")}\n`;
}

export function businessMapLines(): string {
  return mapEntries(BUSINESS_MAP as any)
    .filter((e: Record<string, unknown>) => e.kind === "business")
    .map((e: Record<string, unknown>) => `- ${text(e.label, 80)}: ${text(e.status, 20)}${e.status === "live" ? "" : ` ${text(reasonOf(e as any), 160)}`}`)
    .join("\n");
}

/** A grid whose newest row is older than this is said to be old: mail reading may be paused. */
export const GRID_OLD_DAYS = 7;

/**
 * THE DEAL GRID, READ-ONLY, FOR THE WEEKLY'S READER FILE (her 21 Dec 2026 words allow positions, sizes and counterparties
 * in the "for you" part). Company, side, size and price as written, and each order's age with a stale flag. The sender
 * (from_text) and the rainmaker are LEFT OUT: the weekly never needs who sent an order. A failed read says so; it never
 * reads as an empty grid. Goes to the Claude seat and Codex only, in memory, like the rest of the reader file.
 */
export async function gridBlock(env: Env, now: number): Promise<string> {
  let g: Awaited<ReturnType<typeof dealGrid>>;
  try { g = await dealGrid(env, now); } catch { return "## Deal grid\nThe deal grid could not be read this run. Say so in one line; never treat it as empty.\n"; }
  const lines = ["## Deal grid (read-only; orders are shown with their age; nothing here is to be contacted about)"];
  if (!g.updated_at) lines.push("The grid holds no rows and no update time: mail reading may be paused. Say so in one line.");
  else {
    const old = Math.floor((now - g.updated_at) / 86_400_000);
    lines.push(old > GRID_OLD_DAYS ? `The grid was last updated ${old} days ago: mail reading may be paused. Treat no order as live.` : `The grid was last updated ${old === 0 ? "today" : `${old} day(s) ago`}.`);
  }
  for (const r of g.rows) {
    const d = ageDays(r.received_on, now);
    const stale = d !== null && d > STALE_DAYS ? " MAY BE STALE: check it is still live" : "";
    lines.push(`- ${text(r.company, 80)} | ${text(r.side, 10)} | ${text(r.size_text, 40) || "size not stated"} | ${text(r.price_text, 60) || "price not stated"} | received ${ageWords(r.received_on, now)}${stale}`);
  }
  if (g.rows.length === 0 && g.updated_at) lines.push("No open orders on the grid.");
  return `${lines.join("\n")}\n`;
}

/** The last WEEKLY issue as plain notes (its ranked priorities, what it was watching, what it could not verify). Never its "for you" parts. */
export async function lastWeeklyNotes(env: Env, forDay: string): Promise<string> {
  let row: { for_day: string; issue_no: number; sections: string | null; gaps: string | null; summary: string | null } | null = null;
  try {
    row = await env.DB.prepare(`SELECT for_day, issue_no, sections, gaps, summary FROM weekly_briefings WHERE for_day < ? AND status != 'failed' ORDER BY for_day DESC LIMIT 1`).bind(forDay).first();
  } catch { row = null; }
  if (!row) return `There is no earlier issue written by Boss OS: this is issue ${String(FIRST_ISSUE_NO).padStart(3, "0")}, the first it wrote (001 to 003 came from another product). Say so in one bullet.\n`;
  const lines = [`THE LAST ISSUE: number ${String(row.issue_no).padStart(3, "0")}, for ${row.for_day}.`, `- Its summary: ${text(row.summary, 400)}`];
  for (const sec of list(row.sections) as Record<string, unknown>[]) {
    const key = String(sec?.key ?? "");
    if (key === "executive_summary" || key === "calendar" || key === "tenders") {
      for (const h of list(sec?.items) as Record<string, unknown>[]) lines.push(`- ${key} (${text(h?.as_of, 10) || "undated"}): ${text(h?.headline, 200)} ${text(h?.summary, 240)} Watch next: ${text(h?.watch_next, 160)}`);
    }
  }
  for (const g of list(row.gaps) as Record<string, unknown>[]) lines.push(`- It could not verify: ${text(g?.wanted, 160)}`);
  return `${lines.join("\n")}\n`;
}

export interface BriefingSteps {
  reader_md: string; last_issue_md: string;
  personal_prompt: string; grader_prompt: string; repair_prompt: string;
  question_count: number; repair_until: string;
}

/**
 * The `briefing_steps` of one claim, or null. Null for any seat but Claude's and Codex's, for a
 * reader file that could not be read or is empty (fail closed: no file means no for-you writing,
 * never a guess), and for a run that is not the daily briefing.
 */
export async function buildBriefingSteps(env: Env, backendId: string, now: number, kind: "daily" | "weekly" = "daily"): Promise<BriefingSteps | null> {
  if (!READER_SEATS.includes(backendId)) return null;
  let brains = "";
  try { brains = await brainBlockFor(env, "emp_chief", backendId === CLAUDE_SEAT); } catch { return null; }
  // Fail closed: a block that says a brain could not be read (a missing brain always says so), or is empty, is not a reader file.
  if (!brains.trim() || /^NOT READ:/m.test(brains)) return null;
  const forDay = kind === "weekly" ? mondayOnOrBefore(dayIdInZone(now)) : dayIdInZone(now);
  const readerMd = [
    `# READER FILE for the issue of ${forDay}. Private: never put any of it into a search, a link, a URL or an outside form.`,
    "",
    "## What is live, paused or parked (the business map; a paused business is prepared, verified, watched or waited on, never contacted about)",
    businessMapLines(),
    "",
    brains,
    ...(kind === "weekly" ? ["", await gridBlock(env, now)] : []),
  ].join("\n");
  const weekly = kind === "weekly";
  return {
    reader_md: readerMd,
    last_issue_md: weekly ? await lastWeeklyNotes(env, forDay) : await lastIssueNotes(env, forDay),
    personal_prompt: weekly ? composeWeeklyPersonalPrompt() : composePersonalPrompt(),
    grader_prompt: composeGraderPrompt(weekly ? WEEKLY_QUESTIONS : undefined),
    repair_prompt: composeRepairPrompt(),
    question_count: weekly ? WEEKLY_QUESTION_COUNT : GRADE_QUESTION_COUNT,
    repair_until: new Date(shipByFor(now)).toISOString(),
  };
}
