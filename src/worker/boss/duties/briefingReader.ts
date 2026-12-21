import type { Env } from "../env";
import { brainBlockFor } from "../brains/store";
import { BUSINESS_MAP, mapEntries, reasonOf } from "@shared/boss/businessMap.mjs";
import { dayIdInZone, zonedTime } from "@shared/boss/timezone";
import { CLAUDE_SEAT, OPENAI_SEAT } from "./seatOrder";
import {
  GRADE_QUESTION_COUNT, composeGraderPrompt, composePersonalPrompt, composeRepairPrompt,
} from "./briefingGrade";
import { sectionKeyOf } from "../today/briefing";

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
  return `${lines.join("\n")}\n`;
}

export function businessMapLines(): string {
  return mapEntries(BUSINESS_MAP as any)
    .filter((e: Record<string, unknown>) => e.kind === "business")
    .map((e: Record<string, unknown>) => `- ${text(e.label, 80)}: ${text(e.status, 20)}${e.status === "live" ? "" : ` ${text(reasonOf(e as any), 160)}`}`)
    .join("\n");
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
export async function buildBriefingSteps(env: Env, backendId: string, now: number): Promise<BriefingSteps | null> {
  if (!READER_SEATS.includes(backendId)) return null;
  let brains = "";
  try { brains = await brainBlockFor(env, "emp_chief", backendId === CLAUDE_SEAT); } catch { return null; }
  // Fail closed: a block that says a brain could not be read, or holds no brain at all, is not a reader file.
  if (!brains.trim() || /^NOT READ:/m.test(brains) || !/THE BUSINESS(ES)? YOU SERVE/.test(brains)) return null;
  const forDay = dayIdInZone(now);
  const readerMd = [
    `# READER FILE for the issue of ${forDay}. Private: never put any of it into a search, a link, a URL or an outside form.`,
    "",
    "## What is live, paused or parked (the business map; a paused business is prepared, verified, watched or waited on, never contacted about)",
    businessMapLines(),
    "",
    brains,
  ].join("\n");
  return {
    reader_md: readerMd,
    last_issue_md: await lastIssueNotes(env, forDay),
    personal_prompt: composePersonalPrompt(),
    grader_prompt: composeGraderPrompt(),
    repair_prompt: composeRepairPrompt(),
    question_count: GRADE_QUESTION_COUNT,
    repair_until: new Date(shipByFor(now)).toISOString(),
  };
}
