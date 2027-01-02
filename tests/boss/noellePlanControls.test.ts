import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson } from "./helpers";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { handleRequest } from "../../src/worker/index";
import { publishPlan } from "../../src/worker/boss/growth/noellePlan";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import type { Env } from "../../src/worker/env";

const TOKEN = `olt_${"a7".repeat(32)}`;
const NOW = Date.parse("2026-12-08T18:00:00Z");

const outer = {
  WP_OS_DB: env.DB,
  WP_OS_DOCUMENTS: env.VAULT,
  WP_OS_KV: env.SESSIONS,
  WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE,
  BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;

const machine = (method: string, path: string, body?: unknown, auth: string | null = `Bearer ${TOKEN}`) =>
  handleRequest(
    new Request(`https://boss.sequoiataylor.com/api/boss/growth${path}`, {
      method,
      headers: {
        ...(auth ? { authorization: auth } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    outer,
  );

describe("Noelle weekly plan API, stop/comment controls & Simone oversight", () => {
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM noelle_plan_items;");
    await env.DB.exec("DELETE FROM tasks WHERE employee_id = 'emp_chief';");
    await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
  });

  it("requires machine token on /noelle/plan routes and owner session on /plan routes", async () => {
    expect((await machine("GET", "/noelle/plan", undefined, null)).status).toBe(401);
    expect((await machine("POST", "/noelle/plan", { week: "2026-12-07", items: [] }, null)).status).toBe(401);
    expect((await machine("PATCH", "/noelle/plan/item-1/state", { status: "running" }, null)).status).toBe(401);
    // Machine token cannot bypass owner session gate on /plan or /plan/:id
    expect((await machine("GET", "/plan")).status).toBe(401);
    expect((await machine("PATCH", "/plan/item-1", { status: "stopped" })).status).toBe(401);
  });

  it("POST /noelle/plan upserts idempotently, preserves stopped + owner_note, and auto-prunes >56-day rows", async () => {
    // Seed an old row (>56 days before 2026-12-08) directly
    await env.DB.prepare(
      `INSERT INTO noelle_plan_items (id, week, business, label, is_focus, kind, what, count, meta, status, created_at, updated_at)
       VALUES ('old-1', '2026-09-21', 'keepmyproof', 'KeepMyProof', 1, 'order', 'Old pin batch', 1, '{}', 'done', ?, ?)`,
    ).bind(NOW - 80 * 86_400_000, NOW - 80 * 86_400_000).run();

    // First publish via helper with controlled `now`
    const first = await publishPlan(env.DB, {
      week: "2026-12-07",
      items: [
        { id: "plan:2026-12-07:keepmyproof:o1", business: "keepmyproof", label: "KeepMyProof", is_focus: true, kind: "order", channel: "search", engine: "search-loop", what: "5 Spanish pages", count: 5, scheduled_day: "2026-12-08" },
        { id: "plan:2026-12-07:keepmyproof:t1", business: "keepmyproof", label: "KeepMyProof", is_focus: true, kind: "test", channel: "pinterest", what: "Checklist pin hook", count: 1, scheduled_day: "2026-12-10" },
      ],
    }, NOW);
    expect(first.saved).toBe(2);
    expect(first.pruned).toBe(1);

    // Owner stops o1 and adds a redirect note to t1
    const stopRes = await apiJson<any>("/api/growth/plan/plan%3A2026-12-07%3Akeepmyproof%3Ao1", {
      method: "PATCH",
      body: { status: "stopped", owner_note: "Hold until pricing page ships" },
    });
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.data.status).toBe("stopped");
    expect(stopRes.body.data.owner_note).toBe("Hold until pricing page ships");

    const noteRes = await apiJson<any>("/api/growth/plan/plan%3A2026-12-07%3Akeepmyproof%3At1", {
      method: "PATCH",
      body: { owner_note: "Focus on night-shift nurses" },
    });
    expect(noteRes.status).toBe(200);
    expect(noteRes.body.data.owner_note).toBe("Focus on night-shift nurses");

    // Re-publishing the same week updates `what` but NEVER overwrites `stopped` or `owner_note`
    const repub = await machine("POST", "/noelle/plan", {
      week: "2026-12-07",
      items: [
        { id: "plan:2026-12-07:keepmyproof:o1", business: "keepmyproof", label: "KeepMyProof", is_focus: true, kind: "order", channel: "search", engine: "search-loop", what: "5 updated Spanish pages", count: 5, scheduled_day: "2026-12-08" },
        { id: "plan:2026-12-07:keepmyproof:t1", business: "keepmyproof", label: "KeepMyProof", is_focus: true, kind: "test", channel: "pinterest", what: "Updated checklist hook", count: 1, scheduled_day: "2026-12-10" },
      ],
    });
    expect(repub.status).toBe(201);

    const readRes = await machine("GET", "/noelle/plan?week=2026-12-07");
    expect(readRes.status).toBe(200);
    const items = ((await readRes.json()) as any).data.items;
    const o1 = items.find((i: any) => i.id === "plan:2026-12-07:keepmyproof:o1");
    const t1 = items.find((i: any) => i.id === "plan:2026-12-07:keepmyproof:t1");
    expect(o1.what).toBe("5 updated Spanish pages");
    expect(o1.status).toBe("stopped");
    expect(o1.owner_note).toBe("Hold until pricing page ships");
    expect(t1.what).toBe("Updated checklist hook");
    expect(t1.owner_note).toBe("Focus on night-shift nurses");
  });

  it("PATCH /noelle/plan/:id/state atomically returns 409 ITEM_STOPPED when stopped, and allows planned -> running -> done", async () => {
    await publishPlan(env.DB, {
      week: "2026-12-07",
      items: [
        { id: "item-ok", business: "porch-and-party", label: "Porch & Party", is_focus: true, kind: "order", channel: "instagram", engine: "studio", what: "Porch reel", count: 1 },
        { id: "item-stop", business: "porch-and-party", label: "Porch & Party", is_focus: true, kind: "order", channel: "tiktok", engine: "studio", what: "TikTok clip", count: 1 },
      ],
    }, NOW);

    await apiJson("/api/growth/plan/item-stop", { method: "PATCH", body: { status: "stopped", owner_note: "Skip TikTok this week" } });

    const blocked = await machine("PATCH", "/noelle/plan/item-stop/state", { status: "running" });
    expect(blocked.status).toBe(409);
    const blockedBody = (await blocked.json()) as any;
    expect(blockedBody.error).toBe("ITEM_STOPPED");

    const run = await machine("PATCH", "/noelle/plan/item-ok/state", { status: "running" });
    expect(run.status).toBe(200);
    expect(((await run.json()) as any).data.status).toBe("running");

    const done = await machine("PATCH", "/noelle/plan/item-ok/state", { status: "done" });
    expect(done.status).toBe(200);
    expect(((await done.json()) as any).data.status).toBe("done");

    // Once done, owner cannot stop/resume it
    const afterDone = await apiJson("/api/growth/plan/item-ok", { method: "PATCH", body: { status: "stopped" } });
    expect(afterDone.status).toBe(409);

    // Stopped item can be resumed by owner back to planned
    const resumed = await apiJson<any>("/api/growth/plan/item-stop", { method: "PATCH", body: { status: "planned" } });
    expect(resumed.status).toBe(200);
    expect(resumed.body.data.status).toBe("planned");
  });

  it("with Noelle off nothing may be marked running, while done and refused still record what already happened", async () => {
    expect((await machine("POST", "/noelle/plan", { week: "2026-12-07", items: [{ id: "item-off", business: "keepmyproof", label: "KeepMyProof", kind: "order", what: "TEST order", count: 1 }] })).status).toBe(201);
    for (const state of ["stopped", "paused"]) {
      await setSetting(env.DB, "noelle_control", JSON.stringify({ state, redirect: "", caps: {} }));
      const run = await machine("PATCH", "/noelle/plan/item-off/state", { status: "running" });
      expect(run.status).toBe(409);
      expect(await run.text()).toContain("NOELLE_NOT_RUNNING");
    }
    for (const status of ["done", "refused"]) expect((await machine("PATCH", "/noelle/plan/item-off/state", { status })).status).toBe(200);
    await setSetting(env.DB, "noelle_control", JSON.stringify({ state: "run", redirect: "", caps: {} }));
  });

  it("GET /plan returns week, weeks, control, items, focusKeys, autopilotKeys and simoneTools exposes noelle_plan_items", async () => {
    await publishPlan(env.DB, {
      week: "2026-12-07",
      items: [
        { id: "p-1", business: "keepmyproof", label: "KeepMyProof", is_focus: true, kind: "order", channel: "search", engine: "search-loop", what: "3 guide pages", count: 3, scheduled_day: "2026-12-09" },
      ],
    }, NOW);

    const view = await apiJson<any>("/api/growth/plan?week=2026-12-07");
    expect(view.status).toBe(200);
    expect(view.body.data.week).toBe("2026-12-07");
    expect(view.body.data.weeks).toContain("2026-12-07");
    expect(view.body.data.control).toBeDefined();
    expect(view.body.data.items).toHaveLength(1);
    expect(Array.isArray(view.body.data.focusKeys)).toBe(true);
    expect(Array.isArray(view.body.data.autopilotKeys)).toBe(true);

    // Simone's noelle_control read tool includes current week's noelle_plan_items
    await fileSimoneMessage(env as any, { source: "boss_page", subject: "Check Noelle", body: "How is Noelle's plan?" }, "sim-plan-1", NOW);
    const claimed = await claimSimone(env as any, NOW);
    expect(claimed).not.toBeNull();
    const toolRes = await simoneTool(env as any, {
      id: claimed!.id,
      lease: claimed!.lease,
      tool: "noelle_control",
      task: "",
    }, NOW);
    expect(toolRes.ok).toBe(true);
    expect((toolRes as any).plan.week).toBe("2026-12-07");
    expect((toolRes as any).plan.items).toEqual([expect.objectContaining({ id: "p-1", business: "keepmyproof", what: "3 guide pages" })]);
  });
});
