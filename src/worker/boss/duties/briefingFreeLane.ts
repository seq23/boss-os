import type { Env } from "../env";
import { logEvent } from "../lib/log";
import { runGroundedResearch, type GroundedOutcome } from "../research/grounded";
import { walkFreeSearchRungs } from "../research/freeSearch";
import { SECTION_SHAPES } from "./briefingSpec";
import { deliverExecutiveReport, type DeliveredReport, type WrittenBy } from "./deliverReport";
import { dayIdInZone } from "@shared/boss/timezone";
import { newId } from "../lib/id";
import { operatingStopped } from "../lib/operatingStop";
import { materialiseDueDuties } from "./materialise";
import { BRIEFING_DUTY, FREE_LANE_EVENT, FREE_LANE_RESUME_AFTER_MS, readBriefingMorning, withinBriefingRecoveryDay } from "./briefingMorning";

/**
 * Morning recovery applies the same decision after seat failure, after reaping, and when there
 * is no task at all. The grounded rung uses public section briefs and retains finished sections
 * in task events when a Worker invocation needs to resume.
 *
 * Her model plan (4 Dec 2026): reading work starts on free Gemini. Nothing paid is ever called here.
 * NOTHING PRIVATE GOES TO THE FREE TIER: the ask is the sections' public briefs and the date. Her
 * calendar lines, which the seat prompt may carry, are never put in this one.
 *
 * A lane that cannot write it stops by name (BRIEFING_FREE_LANE_DOWN, or the grounded rung's own
 * FREE_SEARCH_CAP) on the task, in system_events and in the day's failed report row, so the morning
 * email says why. It never ends "done" with nothing delivered.
 */

/**
 * The dashboard table is built by the system from market data, never typed by a model, so it is not asked.
 * The two sections written from her private reader file are never asked of a free model (private-data-routes):
 * an issue from this lane names them as gaps instead.
 */
export const FREE_LANE_SECTIONS = SECTION_SHAPES.filter(
  (s) => s.key !== "markets_dashboard" && s.key !== "what_this_means_for_you" && s.key !== "since_last_issue",
);

const FREE_LANE_WRITERS: Record<"google" | "brave", Omit<WrittenBy, "model">> = {
  google: {
    kind: "cloud_rung",
    backend_id: "bk_gemini",
    label: "Gemini free tier with Google Search (no seat could take it this morning)",
  },
  brave: {
    kind: "cloud_rung",
    backend_id: "bk_openrouter",
    label: "OpenRouter free models with Brave Search (no seat could take it this morning)",
  },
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
    ...page.gaps.map((g) => ({ wanted: g, why: "the free search tied no page to it" })),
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
 * grounded search runner (tests hand in a stub at this boundary).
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
  if (await operatingStopped(env.DB)) return { state: "skipped", why: "operations are paused" };
  const dutyRow = await env.DB.prepare(`SELECT suspended FROM standing_duties WHERE id = ?`).bind(BRIEFING_DUTY).first<{ suspended: number }>();
  if (dutyRow?.suspended) return { state: "skipped", why: "the Executive Intelligence Report duty is suspended" };

  const dayId = dayIdInZone(now);
  const already = await env.DB
    .prepare(`SELECT id FROM executive_reports WHERE day_id = ? AND (status = 'complete' OR (status = 'partial' AND json_extract(written_by, '$.kind') = 'cloud_rung')) LIMIT 1`).bind(dayId)
    .first<{ id: string }>();
  if (already) return { state: "skipped", why: `today's report ${already.id} is already delivered` };

  const startedAt = Date.now();
  const event = (detail: Record<string, unknown>) => env.DB
    .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,?)`)
    .bind(newId("tev"), taskId, now + Math.max(0, Date.now() - startedAt), FREE_LANE_EVENT, JSON.stringify(detail)).run();
  await env.DB.prepare(`UPDATE tasks SET status = 'running', error = NULL, finished_at = NULL WHERE id = ?`).bind(taskId).run();
  await event({ phase: "started", day_id: dayId });

  const dayLabel = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date(now));
  const outcome = await walkFreeSearchRungs<DeliveredReport>(env, {
    // The briefing's ask is public by construction (see the header).
    task: { id: task.id, lane: task.lane, title: task.title ?? "Executive Intelligence Report", employee_id: task.employee_id, risk: task.risk, sensitivity: "public", model_access: task.model_access },
    ask: freeLaneInstruction(dayLabel),
    run,
    step: ({ backend_id, refused }) => event({ phase: "rung", backend_id, ...(refused ? { why: refused.slice(0, 300) } : {}) }),
    async accept(result) {
      const report = reportFromGroundedPage(result.page, dayId, new Date(now).toISOString());
      if (!(report.sections as unknown[]).length || !(report.sources as unknown[]).length) {
        return { refused: "no sourced section was returned" };
      }
      return { value: report };
    },
  });

  if (outcome.state === "out") {
    const code = outcome.capped?.all ? "FREE_SEARCH_CAP" : "BRIEFING_FREE_LANE_DOWN";
    const why = `NAMED STOP [${code}] the free search lanes could not write the briefing: ${outcome.reasons.join(" | ")}`;
    await deliverExecutiveReport(env, {
      taskId, runId: `free_${taskId}`, report: null, runStatus: "failed", now,
      failureReason: why,
    }).catch(() => null);
    await env.DB.prepare(`UPDATE tasks SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`).bind(now, why.slice(0, 900), taskId).run();
    await event({ phase: "stopped", code, why });
    await logEvent(env.DB, { level: "error", scope: "duties", event: "briefing_free_lane_stopped", entityId: "duty_exec_intel", detail: { task_id: taskId, code, why } }).catch(() => {});
    return { state: "stopped", code, why };
  }

  const { value: report, model, rung } = outcome;
  const out: { status?: "complete" | "partial" | "failed" } = {};
  const reportId = await deliverExecutiveReport(env, {
    taskId, runId: `free_${taskId}`, report, runStatus: "succeeded", now, out,
    writtenBy: { ...FREE_LANE_WRITERS[rung.engine], model },
  });
  const status = out.status ?? "failed";
  await env.DB.prepare(`UPDATE tasks SET status = ?, finished_at = ?, error = ? WHERE id = ?`)
    .bind(status === "failed" ? "failed" : "done", now, status === "failed" ? "The free-lane report did not pass the briefing's floor; the failed row says why." : null, taskId).run();
  await event({ phase: "delivered", report_id: reportId, status, sections: (report.sections as unknown[]).length, sources: (report.sources as unknown[]).length });
  await logEvent(env.DB, { level: status === "failed" ? "error" : "info", scope: "duties", event: "briefing_free_lane_delivered", entityId: "duty_exec_intel", detail: { task_id: taskId, report_id: reportId, status } }).catch(() => {});
  return { state: "delivered", reportId, status };
}

const RECOVERY_LEASE = "briefing_morning_recovery";

async function recordBriefingStop(env: Env, now: number, why: string, taskId?: string | null) {
  await env.DB.prepare(
    `INSERT INTO executive_reports (id, day_id, generated_at, task_id, status, summary)
      VALUES (?, ?, ?, ?, 'failed', ?)
      ON CONFLICT(day_id) DO UPDATE SET summary =
        CASE WHEN executive_reports.summary IS NULL THEN excluded.summary
             ELSE executive_reports.summary || ' ' || excluded.summary END
      WHERE executive_reports.status = 'failed' AND
            instr(COALESCE(executive_reports.summary, ''), excluded.summary) = 0`,
  ).bind(newId("xrp"), dayIdInZone(now), now, taskId ?? null, why).run();
}

export async function recoverTodaysBriefing(
  env: Env, now = Date.now(), run: typeof runGroundedResearch = runGroundedResearch,
) {
  const beforeLease = await readBriefingMorning(env, now);
  if (beforeLease.decision.action === "none" || (beforeLease.decision.action === "nothing_lands" && !beforeLease.recordStop)) return;
  // The reaper and tick can arrive together. D1 owns the lease, including across Worker isolates.
  const token = newId("brf");
  const lease = await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
     WHERE settings.updated_at <= ?`,
  ).bind(RECOVERY_LEASE, token, now, now - FREE_LANE_RESUME_AFTER_MS).run();
  if (!lease.meta.changes) return;
  try {
    if (await operatingStopped(env.DB)) return;
    const { decision, task, recordStop } = await readBriefingMorning(env, now);
    if (decision.action === "none") return;
    if (decision.action === "nothing_lands") {
      if (recordStop) await recordBriefingStop(env, now, decision.why, task?.id);
      return;
    }

    if (decision.action === "seat_retry") {
      const retry = await materialiseDueDuties(env, now, BRIEFING_DUTY);
      if (retry.fired.some((entry) => entry.task_id)) return;
      // An intake miss must never strand the recovery on the seat path.
    }

    let taskId = task?.id;
    if (!taskId) {
      const materialised = await materialiseDueDuties(env, now, BRIEFING_DUTY, "briefing_free_lane");
      taskId = materialised.fired[0]?.task_id ?? undefined;
      if (!taskId) {
        const why = materialised.skipped.map((x) => x.reason).join(", ") || "no briefing task was admitted";
        await recordBriefingStop(env, now, `The briefing task could not be admitted: ${why}.`);
        await logEvent(env.DB, { level: "error", scope: "duties", event: "briefing_recovery_not_admitted", entityId: BRIEFING_DUTY, detail: { why } });
        return;
      }
    }
    return await writeBriefingOnFreeLane(env, taskId, now, run);
  } finally {
    await env.DB.prepare(`UPDATE settings SET updated_at = 0 WHERE key = ? AND value = ?`).bind(RECOVERY_LEASE, token).run();
  }
}

/** Keep the scheduled guarantee independent of the normal duty clock and queue drain. */
export async function ensureTodaysBriefing(env: Env, now = Date.now(), run?: typeof runGroundedResearch) {
  if (withinBriefingRecoveryDay(now)) return recoverTodaysBriefing(env, now, run);
}
