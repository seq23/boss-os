import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain .mjs script, no types
import { buildPlanItems, runWeek } from "../scripts/ops/noelle-weekly.mjs";
// @ts-expect-error plain .mjs script, no types
import { readsText, finishOptions } from "../scripts/ops/noelle.mjs";
import { parseChannels } from "../src/shared/boss/growth/roster.mjs";
import { panelFor } from "../src/shared/boss/growth/weekly.mjs";

const ROOT = join(__dirname, "..");

describe("Batch 3 — noelle.sh full-agent restoration under Simone", () => {
  it("checks Simone/owner control BEFORE the KIND=week branch and falls through to full Claude Code on success", () => {
    const sh = readFileSync(join(ROOT, "scripts/ops/noelle.sh"), "utf8");
    const controlIdx = sh.indexOf('node scripts/ops/noelle.mjs control "$WORK"');
    const weekIdx = sh.indexOf('node scripts/ops/noelle-weekly.mjs week --date "$DAY"');
    const claudeIdx = sh.indexOf('NOELLE_CLAUDE_ARGS=');
    expect(controlIdx).toBeGreaterThan(0);
    expect(weekIdx).toBeGreaterThan(controlIdx);
    expect(claudeIdx).toBeGreaterThan(weekIdx);

    // Must NOT exit 0 right after noelle-weekly.mjs succeeds (falls through to full agent loop)
    const between = sh.slice(weekIdx, claudeIdx);
    expect(between).not.toMatch(/if \[ "\$WRC" = 0 \]; then[\s\S]*?exit "\$WRC"/);
    expect(between).toMatch(/if \[ "\$WRC" != 0 \]; then[\s\S]*?exit "\$WRC"/);
    expect(between).toMatch(/continuing into full Claude Code agent execution/);
  });
});

describe("Batch 3 — noelle-weekly.mjs plan publishing & 409 ITEM_STOPPED handling", () => {
  it("buildPlanItems maps orders, tests, and strategy into deterministic plan items", () => {
    const items = buildPlanItems({
      week: "2026-12-07",
      business: "keepmyproof",
      label: "KeepMyProof",
      isFocus: true,
      final: {
        orders: [{ id: "o1", channel: "backlinks", format: "guide", engine: "backlinks", what: "Timecard guide", count: 2, inputs: ["GSC"] }],
        tests: [{ id: "t1", what: "Checklist hook", win: "40 downloads", read_on: "2026-12-11", kind: "copy-rival", rival_evidence: "Rival A" }],
        strategy: { current_bet: "Focus on shift workers", why: "Higher intent" },
      },
    });
    expect(items.map((x: any) => x.id)).toEqual([
      "plan:2026-12-07:keepmyproof:o1",
      "plan:2026-12-07:keepmyproof:t1",
      "plan:2026-12-07:keepmyproof:strategy",
    ]);
    expect(items[0]).toMatchObject({ kind: "order", count: 2, scheduled_day: "2026-12-07", engine: "backlinks" });
    expect(items[1]).toMatchObject({ kind: "test", scheduled_day: "2026-12-11" });
    expect(items[2]).toMatchObject({ kind: "strategy", what: "Higher intent" });
  });

  it("runWeek live publishes /plan, transitions backlinks running -> done, and skips cleanly on 409 ITEM_STOPPED", async () => {
    const PLAYBOOK = [
      "### Test App", "- key: test-app", "- strategy: help hourly workers", "- customer: hourly workers",
      "- channels: backlinks [guide] · search [page]", "- current bet: 20 sign-ups", "- Season: none",
    ].join("\n");
    const ROSTER = [{ key: "test-app", label: "Test App", tier: "full", channels: parseChannels("backlinks [guide] · search [page]"), problems: [], paused: null }];
    const draft = {
      summary: "s",
      orders: [
        { id: "o1", channel: "backlinks", format: "guide", engine: "backlinks", what: "Stopped backlink guide", count: 1, inputs: ["GSC"] },
        { id: "o2", channel: "backlinks", format: "guide", engine: "backlinks", what: "Active backlink guide", count: 1, inputs: ["GSC"] },
      ],
      tests: [{ id: "t1", what: "Copy rival hook", win: "20 sign-ups", read_on: "2026-12-20", kind: "copy-rival", rival_evidence: "Rival A" }],
      strategy: {},
      needs_her: [],
      sided: [],
    };
    const PASS = JSON.stringify({ verdict: "PASS", changes: [], block: [] });
    const ask = async ({ instruction }: any) => {
      if (instruction.includes("3 short phrases")) return { text: JSON.stringify({ seeds: ["hours proof"], rivals: [{ name: "Rival A", site: "rival.example", app: null }] }) };
      if (instruction.includes("Your expert panel answered")) return { text: JSON.stringify(draft) };
      if (instruction.includes("Begin each answer with its line's number")) return { text: JSON.stringify({ lines: ["1. Stopped backlink guide", "2. Active backlink guide", "3. Copy rival hook", "4. 20 sign-ups", "5. 20 sign-ups"] }) };
      return { text: PASS };
    };
    const fetchImpl = async () => new Response("<title>Rival A</title>", { status: 200 });
    const posts: { path: string; body: any }[] = [];
    const patches: { path: string; body: any }[] = [];
    const deps = {
      ask,
      fetchImpl,
      context: { playbooks: { "test-app": { label: "Test App", text: PLAYBOOK, held: false } }, results: [], bets: [] },
      roster: ROSTER,
      today: "2026-12-06",
      dry: false,
      draft,
      focus: true,
      post: async (path: string, body: any) => {
        posts.push({ path, body });
        if (path === "/plan") return { saved: body.items.length, pruned: 0 };
        if (path === "/backlinks") return { written: 1 };
        return {};
      },
      patch: async (path: string, body: any) => {
        patches.push({ path, body });
        if (path.includes("%3Ao1/state")) throw new Error("NAMED STOP [BOSS_REFUSED] PATCH /plan/... → 409 \"ITEM_STOPPED\"");
        return { status: body.status };
      },
    };
    const r = await runWeek("test-app", deps);
    expect(posts.some((p) => p.path === "/plan")).toBe(true);
    const backlinkCalls = posts.filter((p) => p.path === "/backlinks");
    expect(backlinkCalls).toHaveLength(1);
    expect(backlinkCalls[0]!.body.requests[0].topic).toBe("Active backlink guide");
    expect(r.live.join(" | ")).toContain("o1: skipped (stopped by owner)");
    expect(patches.some((p) => p.path.includes("%3Ao2/state") && p.body.status === "running")).toBe(true);
    expect(patches.some((p) => p.path.includes("%3Ao2/state") && p.body.status === "done")).toBe(true);
    // Her Noelle switch going off mid-run is also a 409, and is not "she stopped this one line": the run ends there, loudly.
    const off = async () => { throw new Error('NAMED STOP [BOSS_REFUSED] PATCH /plan/... → 409 "NAMED STOP [NOELLE_NOT_RUNNING] NOELLE_STOPPED: nothing may be marked running"'); };
    await expect(runWeek("test-app", { ...deps, patch: off })).rejects.toThrow("NOELLE_NOT_RUNNING");
  });
});

describe("Batch 3 — noelle.mjs readsText plan awareness & weekly kind mapping", () => {
  it("highlights STOPPED items and OWNER NOTEs in today.md", () => {
    const md = readsText({
      context: { today: "2026-12-08", runs: [], results: [], folded: {}, businesses: [] },
      reads: {},
      calendar: { queues: {}, unread: {}, missed: [] },
      plan: {
        week: "2026-12-07",
        items: [
          { id: "p1", business: "keepmyproof", kind: "order", channel: "search", engine: "search-loop", scheduled_day: "2026-12-08", status: "stopped", what: "Spanish guide", owner_note: "Wait for Q1" },
          { id: "p2", business: "porch-and-party", kind: "order", channel: "instagram", engine: "studio", scheduled_day: "2026-12-09", status: "planned", what: "Holiday porch reel", owner_note: "Use red bow photo" },
        ],
      },
    });
    expect(md).toContain("STOPPED BY SEQUOIA (DO NOT EXECUTE)");
    expect(md).toContain("[STOPPED] p1");
    expect(md).toContain("OWNER NOTE: Wait for Q1");
    expect(md).toContain("OWNER REDIRECTS / NOTES");
    expect(md).toContain("OWNER NOTE: Use red bow photo");
  });

  it("finishOptions maps week -> weekly", () => {
    const opts = finishOptions(["/tmp/d", "/tmp/l", "12:00", "week", "", ""], { log: "", api: null, env: { NOELLE_RUN_ID: "noelle-1", NOELLE_TRY: "1" } });
    expect(opts.kind).toBe("weekly");
  });
});
