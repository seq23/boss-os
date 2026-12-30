import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBriefingSteps, lastIssueNotes, shipByFor, READER_SEATS } from "../../src/worker/boss/duties/briefingReader";
import { briefingIssueKind } from "../../scripts/sync-agent/briefingSteps.mjs";
import { composeBriefingPrompt } from "../../src/worker/boss/duties/briefingSpec";
import { readTodaysDraft } from "../../src/worker/boss/duties/briefingDraft";
import { handleTask } from "../../src/worker/boss/queue/consumer";
import { materialiseDueDuties } from "../../src/worker/boss/duties/materialise";
import { BRAINS, seedFor, replaceSection } from "../../src/shared/boss/brains/brain.mjs";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import { all, api, insertTask, row } from "./helpers";

/**
 * THE READER FILE (21 Dec 2026, private-data). It is built from her private brains and may reach the
 * Claude seat and Codex only: never a free seat, never the task row, an event or the research step's
 * prompt. Every phrase below is invented test text.
 */

const MARK = "TESTMARK-priority-for-the-reader-file";
const SECRET = "TESTSECRET-confidential-span";
const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);

async function seedBrains() {
  for (const b of BRAINS) {
    await env.DB.prepare(`INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES (?, ?, ?, ?, 'seed')`).bind(b.slug, b.title, seedFor(b.slug, b.title), Date.now()).run();
  }
  const title = BRAINS.find((b) => b.slug === "personal")!.title;
  const body = replaceSection(seedFor("personal", title), "Priorities", `- ${MARK}\n- <!-- confidential -->${SECRET}<!-- /confidential -->`);
  await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'personal'`).bind(body).run();
}

beforeEach(async () => { await seedBrains(); await env.DB.prepare(`DELETE FROM executive_reports`).run(); });
afterEach(async () => { await env.DB.prepare(`DELETE FROM executive_reports`).run(); });

describe("who may be handed the reader file", () => {
  it("is only the Claude seat and Codex: every other seat, and a free model, gets nothing at all", async () => {
    expect([...READER_SEATS].sort()).toEqual(["bk_claude_code", "bk_codex"]);
    for (const seat of ["bk_gemini", "bk_workers_ai", "bk_openrouter", "", "bk_unknown"]) {
      expect(await buildBriefingSteps(env as any, seat, NOW), seat).toBeNull();
    }
    const claude = await buildBriefingSteps(env as any, "bk_claude_code", NOW);
    expect(claude?.reader_md).toContain(MARK);
    expect(claude?.question_count).toBe(12);
    expect(briefingIssueKind(claude)).toBe("daily");
    expect(briefingIssueKind(await buildBriefingSteps(env as any, "bk_claude_code", NOW, "weekly"))).toBe("weekly");
    // Wire shape deliberately unchanged so an older deployed Mac never refuses a new claim.
    expect(claude).not.toHaveProperty("issue_kind");
  });

  it("keeps her confidential spans for Claude's seat and strips them for Codex", async () => {
    const claude = await buildBriefingSteps(env as any, "bk_claude_code", NOW);
    const codex = await buildBriefingSteps(env as any, "bk_codex", NOW);
    expect(claude!.reader_md).toContain(SECRET);
    expect(codex!.reader_md).not.toContain(SECRET);
    expect(codex!.reader_md).toContain(MARK);
  });

  it("is refused when the brains cannot be read: no file, so no for-you writing and never a guess", async () => {
    await env.DB.prepare(`DELETE FROM brains`).run();
    expect(await buildBriefingSteps(env as any, "bk_claude_code", NOW)).toBeNull();
  });

  it("is refused when one topic brain is unreadable: the block says NOT READ, so there is no file", async () => {
    await env.DB.prepare(`DELETE FROM brains WHERE slug = 'boss-system'`).run();
    expect(await buildBriefingSteps(env as any, "bk_claude_code", NOW)).toBeNull();
    expect(await buildBriefingSteps(env as any, "bk_codex", NOW)).toBeNull();
  });

  it("is refused when only the who's-who is readable: no business brain, so no file", async () => {
    const keep = (await env.DB.prepare(`SELECT slug FROM brains WHERE slug = 'team'`).first()) as { slug: string } | null;
    expect(keep?.slug, "the seed holds a team brain").toBe("team");
    await env.DB.prepare(`DELETE FROM brains WHERE slug != 'team'`).run();
    expect(await buildBriefingSteps(env as any, "bk_claude_code", NOW)).toBeNull();
  });

  it("carries no private text in the three prompts, and repairs stop at 06:40 Central", async () => {
    const s = await buildBriefingSteps(env as any, "bk_claude_code", NOW);
    for (const p of [s!.personal_prompt, s!.grader_prompt, s!.repair_prompt]) {
      expect(p).not.toContain(MARK);
      expect(p).not.toContain(SECRET);
    }
    expect(new Date(shipByFor(Date.UTC(2026, 11, 21, 12, 0, 0))).toISOString()).toBe("2026-12-21T12:40:00.000Z");
    expect(new Date(shipByFor(Date.UTC(2026, 5, 21, 12, 0, 0))).toISOString()).toBe("2026-06-21T11:40:00.000Z");
  });
});

describe("the research step never sees it", () => {
  it("is built without the reader file's words and does not ask for the two private sections", () => {
    const p = composeBriefingPrompt({ dayLabel: "Monday, December 21, 2026", hasMarketData: true, priorDraft: null });
    expect(p).not.toContain(MARK);
    expect(p).toMatch(/unattended writing run/);
    expect(p).toMatch(/separate step/i);
  });
});

describe("the claim carries it in memory only", () => {
  it("hands the briefing's own run a briefing_steps on the Claude seat, and stores none of it", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    const out = await materialiseDueDuties(env as any, Date.now(), "duty_exec_intel");
    const taskId = out.fired[0]!.task_id!;
    await handleTask(env as any, { taskId, lane: "ops" });
    const res = await api("/api/backends/claim", { method: "POST", body: { device_id: "dev_test", backend_id: "bk_claude_code" } });
    const envelope = ((await res.json()) as any).data.run;
    expect(envelope.briefing_steps?.reader_md).toContain(MARK);
    expect(envelope.web_tools).toEqual(["WebSearch", "WebFetch"]);

    const stored = JSON.stringify([
      await all(`SELECT input FROM tasks WHERE id = ?`, taskId),
      await all(`SELECT requested FROM backend_runs WHERE task_id = ?`, taskId),
      await all(`SELECT detail FROM task_events WHERE task_id = ?`, taskId),
    ]);
    expect(stored).not.toContain(MARK);
    expect(stored).not.toContain("reader_md");
    expect(JSON.parse((await row<any>(`SELECT requested FROM backend_runs WHERE task_id = ? LIMIT 1`, taskId)).requested).briefing_steps).toBe(true);
  });

  it("gives a task that is not the briefing nothing", async () => {
    const taskId = await insertTask({ status: "queued", title: "Not the briefing", input: JSON.stringify({ backend_id: "bk_claude_code", delivers: "tool_suggestions" }), intake_kind: "research" });
    await handleTask(env as any, { taskId, lane: "ops" });
    const res = await api("/api/backends/claim", { method: "POST", body: { device_id: "dev_test", backend_id: "bk_claude_code" } });
    expect(((await res.json()) as any).data.run?.briefing_steps).toBeUndefined();
  });
});

describe("the last issue and a retry never carry the private sections back out", () => {
  const sections = [
    { key: "what_this_means_for_you", bullets: ["TESTPERSONAL line about her plans."] },
    { key: "since_last_issue", bullets: ["TESTPERSONAL another."] },
    { key: "one_minute_summary", bullets: ["The index rose."] },
    { key: "top_5_headlines", items: [{ headline: "A headline", as_of: "2026-12-20", why_it_matters: "Because." }] },
  ];
  async function seedYesterday() {
    await env.DB.prepare(`INSERT INTO executive_reports (id, day_id, generated_at, task_id, status, sections, gaps) VALUES ('xr_prev', '2026-12-20', ?, NULL, 'complete', ?, '[{"wanted":"LP flows"}]')`)
      .bind(Date.now(), JSON.stringify(sections)).run();
  }

  it("lists yesterday's headlines, summary lines and gaps, and not the for-you sections", async () => {
    await seedYesterday();
    const notes = await lastIssueNotes(env as any, "2026-12-21");
    expect(notes).toContain("A headline");
    expect(notes).toContain("The index rose.");
    expect(notes).toContain("LP flows");
    expect(notes).not.toContain("TESTPERSONAL");
  });

  it("says it is the first issue when there is no earlier one", async () => {
    expect(await lastIssueNotes(env as any, "2026-12-21")).toMatch(/first/);
  });

  it("strips the two private sections from the draft that feeds a retry prompt", async () => {
    const day = dayIdInZone(Date.now());
    await env.DB.prepare(`INSERT INTO executive_reports (id, day_id, generated_at, task_id, status, sections, floor) VALUES ('xr_today', ?, ?, NULL, 'partial', ?, ?)`)
      .bind(day, Date.now(), JSON.stringify(sections), JSON.stringify({ pass: false, misses: ["a miss"] })).run();
    const got = await readTodaysDraft(env as any, Date.now());
    expect(got?.sections.length).toBe(2);
    const draft = JSON.stringify(got);
    expect(draft).not.toContain("TESTPERSONAL");
  });
});
