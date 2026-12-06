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
    const run = spawnSync(process.execPath, [GATE], { encoding: "utf8", env: { ...process.env, FULL_AGENTS_TODAY: "2026-12-05" } });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/OUTPUT 20 capabilities checked across 2 full agents; 4 missing/);
  });

  it("the real gate goes red the day after a missing capability's due day", () => {
    const run = spawnSync(process.execPath, [GATE], { encoding: "utf8", env: { ...process.env, FULL_AGENTS_TODAY: "2026-12-11" } });
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/Noelle\.second_model: PAST DUE \(was due 2026-12-10, Open Loops 1dpy7k\)/);
    expect(run.stdout).toMatch(/NAMED STOP \[FULL_AGENT_GAP\]/);
  });

  it("a have whose code is gone fails, so a claimed capability cannot outlive its code", () => {
    const got = problems(FULL_AGENTS, { today: "2026-12-05", read: () => "" });
    expect(got.some((p: string) => /Simone\.browser: proof scripts\/ops\/lib\/simone-browser\.mjs no longer holds/.test(p))).toBe(true);
  });

  it("records Noelle's browser and Antigravity sign-in as the rows and days she was given", () => {
    const n = FULL_AGENTS.agents.Noelle!;
    expect(n.browser).toMatchObject({ state: "missing", loop: "15s8rb", due: "2026-12-11" });
    expect(n.second_model).toMatchObject({ state: "missing", loop: "1dpy7k", due: "2026-12-10" });
    expect(n.signed_in_browser.limits[0].words).toMatch(/press post/);
  });
});

describe("the morning email", () => {
  it("shows one line per missing capability with its due day", () => {
    const section = fullAgentsSectionFor({ fullAgentsMissing: missingCapabilities() });
    expect(section?.items).toHaveLength(missingCapabilities().length);
    expect(section?.items[0]?.text).toBe("Noelle: a second model lane of its own, signed in, so work goes on when the main seat is out or busy. Due Thursday, December 10.");
    const e = buildDay({ fullAgentsMissing: missingCapabilities() }, NOW);
    expect(e.text).toMatch(/Full agents: still missing[\s\S]*Simone: a signed-in browser[^\n]*Due Friday, December 18\./);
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
