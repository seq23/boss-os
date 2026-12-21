import type { Env } from "../env";
import { dayIdInZone, startOfDayId } from "@shared/boss/timezone";
import type { PriorDraft } from "./briefingSpec";
import { sectionKeyOf } from "../today/briefing";

/**
 * Today's best earlier draft, for a retry to repair (scope item 2, 21 Dec 2026).
 *
 * The row is keyed by the day it is FOR and the existing keep-the-better rule in deliverReport.ts
 * already leaves the best attempt of the day there. This reads that row and nothing older: the day
 * id is computed here from `now`, never taken from the caller, and a row written before today began
 * is refused as well. A complete report, a failed one or one with no sections gives no draft: a
 * complete one needs no repair, and a blank retry is what the briefing does when there is nothing
 * to repair. A failed read is "no draft" and says so in the event, never a thrown error that
 * stops the retry from being queued.
 */
export async function readTodaysDraft(env: Env, now: number): Promise<PriorDraft | null> {
  const dayId = dayIdInZone(now);
  try {
    const row = await env.DB
      .prepare(`SELECT status, sections, sources, gaps, floor, generated_at FROM executive_reports WHERE day_id = ?`)
      .bind(dayId).first<{ status: string; sections: string; sources: string; gaps: string; floor: string | null; generated_at: number }>();
    if (!row || row.status !== "partial" || row.generated_at < startOfDayId(dayId)) return null;
    const list = (v: string | null): unknown[] => { try { const p = JSON.parse(v ?? "[]"); return Array.isArray(p) ? p : []; } catch { return []; } };
    const misses = (() => { try { const f = JSON.parse(row.floor ?? "null"); return Array.isArray(f?.misses) ? f.misses.filter((m: unknown) => typeof m === "string") as string[] : []; } catch { return []; } })();
    // The two sections written from her private file never travel back into a prompt: a retry may land on any seat.
    const sections = list(row.sections).filter((x) => { const k = sectionKeyOf(x as Record<string, unknown>); return k !== "what_this_means_for_you" && k !== "since_last_issue"; });
    if (!sections.length || !misses.length) return null;
    return { misses, sections, sources: list(row.sources), gaps: list(row.gaps) };
  } catch {
    return null;
  }
}

/** How many briefing tasks today already exist, so the retry steps down a model. A failed read counts as a retry (the weaker model), never as a first run. */
export async function briefingAttemptsToday(env: Env, now: number, delivers: "executive_reports" | "weekly_briefings" = "executive_reports"): Promise<number> {
  try {
    // Two literal statements, never a LIKE pattern built from a value (D1 refuses a long one; validate:scans checks it).
    const sql = delivers === "weekly_briefings"
      ? `SELECT COUNT(*) AS n FROM tasks WHERE created_at >= ? AND input LIKE '%"delivers":"weekly_briefings"%'`
      : `SELECT COUNT(*) AS n FROM tasks WHERE created_at >= ? AND input LIKE '%"delivers":"executive_reports"%'`;
    const r = await env.DB.prepare(sql).bind(startOfDayId(dayIdInZone(now))).first<{ n: number }>();
    return Number(r?.n ?? 1);
  } catch {
    return 1;
  }
}
