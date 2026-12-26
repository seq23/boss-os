/**
 * FULL AGENTS (owner, 5 Dec 2026: "how do i sotp this fucking stupidity form happening"). The one capability list,
 * the gate CI runs on it, and the morning email's line per missing capability (nothing when all are had).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FULL_AGENTS, missingCapabilities, problems } from "../src/shared/boss/fullAgents.mjs";
import { buildDay, fullAgentsSectionFor } from "../scripts/ops/your-day.mjs";

const NOW = Date.parse("2026-12-07T12:40:00Z"); // Monday 7 Dec 2026, 06:40 Central
const GATE = "scripts/validate/every-full-agent-has-every-capability.mjs";

describe("the full-agent list", () => {
  it("names Simone and Noelle, every capability for each, and the gate passes on it today", () => {
    expect(Object.keys(FULL_AGENTS.agents).sort()).toEqual(["Noelle", "Simone"]);
    for (const caps of Object.values(FULL_AGENTS.agents)) {
      expect(Object.keys(caps).sort()).toEqual(FULL_AGENTS.capabilities.map((c: { id: string }) => c.id).sort());
    }
    // Pinned: a power dropped from the list AND from both agents would leave the gate green. This goes red.
    expect(FULL_AGENTS.capabilities.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining([
      "signed_in_browser", "land_deploy", "tail_powers", "two_lanes", "send_publish", "calendar", "live_data_write",
    ]));
    const missing = missingCapabilities();
    expect(missing.map((m: { agent: string; id: string }) => `${m.agent}.${m.id}`)).toEqual([
      "Simone.tail_powers",
      "Simone.send_publish",
      "Simone.live_data_write",
      "Noelle.land_deploy",
      "Noelle.tail_powers",
      "Noelle.two_lanes",
      "Noelle.send_publish",
      "Noelle.calendar",
      "Noelle.live_data_write",
    ]);
    // Noelle's signed-in browser is her ruling now (11 Dec 2026: "why does she need to sign in to pintereest").
    expect(FULL_AGENTS.agents.Noelle!.signed_in_browser).toMatchObject({ state: "her_ruling", brain: "spry", date: "2026-12-11" });
    const run = spawnSync(process.execPath, [GATE], { encoding: "utf8", env: { ...process.env, FULL_AGENTS_TODAY: "2026-12-05" } });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/OUTPUT 32 capabilities checked across 2 full agents; \d+ missing, none past due/);
  });

  it("the real gate goes red the day after a missing capability's due day", () => {
    // The day after the row's real due day, read from the data, so moving the due day never breaks this test.
    const first = missingCapabilities()[0]!;
    const dayAfter = new Date(Date.parse(`${first.due}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const run = spawnSync(process.execPath, [GATE], { encoding: "utf8", env: { ...process.env, FULL_AGENTS_TODAY: dayAfter } });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain(`${first.agent}.${first.id}: PAST DUE (was due ${first.due}, Open Loops ${first.loop})`);
    expect(run.stdout).toMatch(/NAMED STOP \[FULL_AGENT_GAP\]/);
  });

  it("a have whose code is gone fails, so a claimed capability cannot outlive its code", () => {
    const got = problems(FULL_AGENTS, { today: "2026-12-05", read: () => "" });
    expect(got.some((p: string) => /Simone\.browser: proof scripts\/ops\/lib\/simone-browser\.mjs no longer holds/.test(p))).toBe(true);
  });

  it("records Noelle's browser and Antigravity sign-in as the rows and days she was given", () => {
    const n = FULL_AGENTS.agents.Noelle!;
    expect(n.browser).toMatchObject({ state: "have" }); // her browser landed 5 Dec 2026
    expect(n.second_model).toMatchObject({ state: "have" }); // she signed the Antigravity lane in, 5 Dec 2026 18:05
    expect(n.signed_in_browser.limits[0].words).toMatch(/press post/);
  });
});

describe("the morning email", () => {
  it("names every missing capability with its due day, and the email says how many in one Systems line (21 Dec 2026)", () => {
    const section = fullAgentsSectionFor({ fullAgentsMissing: missingCapabilities() });
    expect(section?.items).toHaveLength(missingCapabilities().length);
    expect(section?.items[0]?.text).toBe("Simone: the tail's powers on work cards (open, assign, retry, reopen, re-plan, close, stop or restart a run, file a repair that checks daily, overrule). Due Thursday, December 31.");
    const e = buildDay({ fullAgentsMissing: missingCapabilities() }, NOW);
    expect(e.text).toMatch(new RegExp(`Systems[\\s\\S]*${missingCapabilities().length} things? Simone and Noelle still cannot do, the first due Thursday, December 31\\.`));
  });

  it("the morning run's read puts the live list on the data", () => {
    const src = readFileSync("scripts/ops/your-day.mjs", "utf8");
    expect(src).toMatch(/return \{ fullAgentsMissing: missingCapabilities\(\), stallBanners/);
  });

  it("shows nothing when every capability is had", () => {
    expect(fullAgentsSectionFor({ fullAgentsMissing: [] })).toBeNull();
    expect(buildDay({ fullAgentsMissing: [] }, NOW).text).not.toMatch(/Full agents/);
  });
});
