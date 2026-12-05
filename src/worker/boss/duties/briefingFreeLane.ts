import type { Env } from "../env";
import { logEvent } from "../lib/log";
import { runGroundedResearch, type GroundedOutcome } from "../research/grounded";
import { SECTION_SHAPES } from "./briefingSpec";
import { deliverExecutiveReport, type DeliveredReport, type WrittenBy } from "./deliverReport";
import { dayIdInZone } from "@shared/boss/timezone";
import { newId } from "../lib/id";

/**
 * CAMILLE'S BRIEFING NEVER WAITS ON A SEAT OR A MAC (4 Dec 2026 rebuild, her yes to the redo plan).
 *
 * From 30 Nov to 4 Dec there was no Executive Intelligence Report. Claude's weekly limit ran to 06:59
 * Central on the 4th and Codex was out until 10 Dec, so every 04:00 run was parked "for the reset"
 * and then failed. Three patches to that wait (#653, #657, #674) never produced a report: patch twice,
 * rebuild. The rebuild is one rule, in two places:
 *
 *   - backends/claimDeadline.ts: a briefing nobody claims within `CLAIM_POLLS` of her Mac's polls is
 *     judged, whatever kept it (seat out, Mac silent, passed over);
 *   - backends/reap.ts: the judged briefing is written HERE, by the Worker, on the free Google lane
 *     the research rung already uses (research/grounded.ts: Gemini free tier with Google Search, one
 *     grounded call per section, only lines Google tied to a page kept, resumable from task_events).
 *
 * Her model plan (4 Dec 2026): reading work starts on free Gemini. Nothing paid is ever called here.
 * NOTHING PRIVATE GOES TO THE FREE TIER: the ask is the sections' public briefs and the date. Her
 * calendar lines, which the seat prompt may carry, are never put in this one.
 *
 * A lane that cannot write it stops by name (BRIEFING_FREE_LANE_DOWN, or the grounded rung's own
 * FREE_SEARCH_CAP) on the task, in system_events and in the day's failed report row, so the morning
 * email says why. It never ends "done" with nothing delivered.
 */

/** The dashboard table is built by the system from market data, never typed by a model, so it is not asked. */
export const FREE_LANE_SECTIONS = SECTION_SHAPES.filter((s) => s.key !== "markets_dashboard");

export const FREE_LANE_EVENT = "briefing_free_lane";
/** A free-lane run whose Worker died is picked up again after this long (a cron runs at most 15 minutes). */
export const FREE_LANE_RESUME_AFTER_MS = 20 * 60_000;

export const FREE_LANE_WRITER: Omit<WrittenBy, "model"> = {
  kind: "cloud_rung",
  backend_id: "bk_gemini",
  label: "Gemini free tier with Google Search (no seat could take it this morning)",
};

/** The numbered ask the grounded rung splits into one search per section. Pure. */
export function freeLaneInstruction(dayLabel: string): string {
  return [
    `The Executive Intelligence Report for ${dayLabel}: what changed in the last 24 hours for an investor in venture capital, private markets and secondaries, with figures from the pages you find.`,
    ...FREE_LANE_SECTIONS.map((s, i) =>
      `${i + 1}. ${s.heading}: ${s.brief.replace(/MARKETS\.json/g, "today's market data").replace(/\s+/g, " ")}`),
    "Output: a briefing she reads at 7am, standing up. Lead each part with the single most important development.",
  ].join("\n");
}

const CITE = /\[(\d{1,3})\]/g;
const isRule = (l: string) => /^\s*\|?\s*:?-{3,}/.test(l);

/** The grounded page, read back into the report shape the seats deliver. Pure. */
export function reportFromGroundedPage(
  page: Extract<GroundedOutcome, { state: "done" }>["page"],
  dayId: string,
  readAt: string,
): DeliveredReport {
  const sources = page.sources.map((s) => ({ name: s.title, url: s.url, read_at: readAt }));
  const blocks = new Map<number, string[]>();
  let current: number | null = null;
  for (const raw of page.markdown.split("\n")) {
    const head = /^##\s+(\d{1,2})\.\s/.exec(raw);
    if (head) { current = Number(head[1]); blocks.set(current, []); continue; }
    if (/^##\s/.test(raw)) { current = null; continue; }
    if (current === null) continue;
    const line = raw.trim();
    if (!line || isRule(line) || /^_.*_$/.test(line)) continue;
    const text = line.startsWith("|")
      ? line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).filter(Boolean).join(" — ")
      : line.replace(/^[-*]\s+/, "");
    if (text) blocks.get(current)!.push(text);
  }
  const sections = FREE_LANE_SECTIONS.map((shape, i) => {
    const bullets = (blocks.get(i + 1) ?? []).slice(0, shape.max_items + 2);
    const cited = new Set<number>();
    for (const b of bullets) for (const m of b.matchAll(CITE)) { const n = Number(m[1]); if (n >= 1 && n <= sources.length) cited.add(n); }
    return { key: shape.key, heading: shape.heading, bullets, sources: [...cited].sort((a, b) => a - b) };
  }).filter((s) => s.bullets.length > 0);
  const missing = FREE_LANE_SECTIONS.filter((shape) => !sections.some((s) => s.key === shape.key));
  const gaps = [
    ...page.gaps.map((g) => ({ wanted: g, why: "Google Search tied no page to it" })),
    ...missing.map((s) => ({ wanted: s.heading, why: "nothing in this section could be tied to a page" })),
  ];
  return {
    status: gaps.length || page.status === "partial" ? "partial" : "complete",
    headline: page.title,
    summary: page.summary,
    sections,
    sources,
    gaps,
    watching: [],
    day_id: dayId,
  };
}

export type FreeLaneResult =
  | { state: "delivered"; reportId: string | null; status: string }
  | { state: "stopped"; code: string; why: string }
  | { state: "skipped"; why: string };

/**
 * Write today's briefing for `taskId` on the free lane and deliver it like a seat's. `run` is the
 * grounded rung (tests hand in a stub at this boundary; the real one makes the Google calls).
 */
export async function writeBriefingOnFreeLane(
  env: Env,
  taskId: string,
  now = Date.now(),
  run: typeof runGroundedResearch = runGroundedResearch,
): Promise<FreeLaneResult> {
  const task = await env.DB.prepare(`SELECT id, lane, title, input, employee_id, risk, sensitivity, model_access FROM tasks WHERE id = ?`)
    .bind(taskId).first<{ id: string; lane: string; title: string | null; input: string | null; employee_id: string | null; risk: string | null; sensitivity: string | null; model_access: string | null }>();
  let input: Record<string, unknown> = {};
  try { input = JSON.parse(task?.input ?? "{}"); } catch { input = {}; }
  if (!task || input.delivers !== "executive_reports") return { state: "skipped", why: "not a briefing task" };

  const dayId = dayIdInZone(now);
  const already = await env.DB
    .prepare(`SELECT id FROM executive_reports WHERE day_id = ? AND status != 'failed' LIMIT 1`).bind(dayId)
    .first<{ id: string }>();
  if (already) return { state: "skipped", why: `today's report ${already.id} is already delivered` };

  const event = (detail: Record<string, unknown>) => env.DB
    .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,?)`)
    .bind(newId("tev"), taskId, Date.now(), FREE_LANE_EVENT, JSON.stringify(detail)).run();
  await env.DB.prepare(`UPDATE tasks SET status = 'running', error = NULL, finished_at = NULL WHERE id = ?`).bind(taskId).run();
  await event({ phase: "started", day_id: dayId });

  const dayLabel = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date(now));
  let outcome: GroundedOutcome;
  try {
    // The briefing's ask is public by construction (see the header), so it is sent as public work.
    outcome = await run(env, { id: task.id, lane: task.lane, title: task.title ?? "Executive Intelligence Report", employee_id: task.employee_id, risk: task.risk, sensitivity: "public", model_access: task.model_access }, freeLaneInstruction(dayLabel));
  } catch (err) {
    outcome = { state: "unavailable", why: err instanceof Error ? err.message : String(err) };
  }

  if (outcome.state !== "done") {
    const code = outcome.state === "stop" ? outcome.code : "BRIEFING_FREE_LANE_DOWN";
    const why = outcome.state === "stop"
      ? outcome.why
      : `NAMED STOP [BRIEFING_FREE_LANE_DOWN] the free Google lane could not write the briefing: ${outcome.why}`;
    await deliverExecutiveReport(env, {
      taskId, runId: `free_${taskId}`, report: null, runStatus: "failed", now,
      writtenBy: { ...FREE_LANE_WRITER, model: null },
    }).catch(() => null);
    await env.DB.prepare(`UPDATE tasks SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`).bind(now, why.slice(0, 900), taskId).run();
    await event({ phase: "stopped", code, why: why.slice(0, 400) });
    await logEvent(env.DB, { level: "error", scope: "duties", event: "briefing_free_lane_stopped", entityId: "duty_exec_intel", detail: { task_id: taskId, code, why: why.slice(0, 400) } }).catch(() => {});
    return { state: "stopped", code, why };
  }

  const report = reportFromGroundedPage(outcome.page, dayId, new Date(now).toISOString());
  const out: { status?: "complete" | "partial" | "failed" } = {};
  const reportId = await deliverExecutiveReport(env, {
    taskId, runId: `free_${taskId}`, report, runStatus: "succeeded", now, out,
    writtenBy: { ...FREE_LANE_WRITER, model: outcome.model },
  });
  const status = out.status ?? "partial";
  await env.DB.prepare(`UPDATE tasks SET status = ?, finished_at = ?, error = ? WHERE id = ?`)
    .bind(status === "failed" ? "failed" : "done", now, status === "failed" ? "The free-lane report did not pass the briefing's floor; the failed row says why." : null, taskId).run();
  await event({ phase: "delivered", report_id: reportId, status, sections: (report.sections as unknown[]).length, sources: (report.sources as unknown[]).length });
  await logEvent(env.DB, { level: status === "failed" ? "error" : "info", scope: "duties", event: "briefing_free_lane_delivered", entityId: "duty_exec_intel", detail: { task_id: taskId, report_id: reportId, status } }).catch(() => {});
  return { state: "delivered", reportId, status };
}

/**
 * A free-lane run whose Worker invocation died mid-way: the task still reads `running`, its last
 * free-lane event is a start older than `FREE_LANE_RESUME_AFTER_MS`, and no seat run holds it. The
 * grounded rung keeps finished sections, so picking it up repeats no search.
 */
export async function briefingFreeLaneToResume(env: Env, now = Date.now()): Promise<string | null> {
  const row = await env.DB.prepare(
    `SELECT t.id FROM tasks t
      WHERE t.status = 'running' AND t.input LIKE '%"delivers":"executive_reports"%'
        AND (SELECT MAX(e.ts) FROM task_events e WHERE e.task_id = t.id AND e.event = ?) BETWEEN ? AND ?
        AND NOT EXISTS (SELECT 1 FROM backend_runs r WHERE r.task_id = t.id AND r.status = 'running')
      ORDER BY t.created_at DESC LIMIT 1`,
  ).bind(FREE_LANE_EVENT, now - 6 * 3_600_000, now - FREE_LANE_RESUME_AFTER_MS).first<{ id: string }>().catch(() => null);
  return row?.id ?? null;
}
