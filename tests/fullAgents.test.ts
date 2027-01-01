/**
 * FULL AGENTS (owner, 5 Dec 2026: "how do i sotp this fucking stupidity form happening"). The one capability list,
 * the gate CI runs on it, and the morning email's line per missing capability (nothing when all are had).
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { FULL_AGENTS, missingCapabilities, problems } from "../src/shared/boss/fullAgents.mjs";
import { buildDay, fullAgentsSectionFor, read } from "../scripts/ops/your-day.mjs";

const NOW = Date.parse("2026-12-07T12:40:00Z"); // Monday 7 Dec 2026, 06:40 Central
const GATE = "scripts/validate/every-full-agent-has-every-capability.mjs";

// Nothing is missing on the live list now, so the missing-capability paths run on a copy with one power taken back.
const WITH_A_GAP = structuredClone(FULL_AGENTS) as unknown as { agents: Record<string, Record<string, unknown>> };
WITH_A_GAP.agents.Noelle!.send_publish = { state: "missing", loop: "f71t6a", due: "2027-01-15", why: "test fixture" };

/** The REAL gate script, run in a throwaway copy of the files it reads, over the list with the gap. */
function gateOnTheGap(today: string, change: (root: string) => void = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "full-agent-gap-"));
  const proofs = Object.values(WITH_A_GAP.agents).flatMap((caps) =>
    Object.values(caps).flatMap((c) => (c as { proof?: { path: string }[] }).proof?.map((p) => p.path) ?? []));
  const order = (WITH_A_GAP as unknown as { lane_order: { path: string; proof: { path: string }[] } }).lane_order;
  for (const path of [GATE, "src/shared/boss/fullAgents.mjs", "src/shared/boss/business-map.json", ...proofs, order.path, ...order.proof.map((p) => p.path)]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    cpSync(path, join(root, path));
  }
  writeFileSync(join(root, "src/shared/boss/full-agents.json"), JSON.stringify(WITH_A_GAP));
  change(root);
  const run = spawnSync(process.execPath, [join(root, GATE)], { encoding: "utf8", env: { ...process.env, FULL_AGENTS_TODAY: today } });
  rmSync(root, { recursive: true, force: true });
  return run;
}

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
    expect(missingCapabilities()).toEqual([]);
    // Her ask, 27 Dec 2026: Noelle is a full agent, so her signed-in browser is one she has, not one withheld.
    expect(FULL_AGENTS.agents.Noelle!.signed_in_browser).toMatchObject({ state: "have" });
    const run = spawnSync(process.execPath, [GATE], { encoding: "utf8", env: { ...process.env, FULL_AGENTS_TODAY: "2026-12-05" } });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/OUTPUT 32 capabilities checked across 2 full agents; \d+ missing, none past due/);
  });

  it("nothing narrows Noelle unless it is recorded as a ruling: a question, or words nobody classed, is refused", () => {
    const readReal = (p: string) => readFileSync(p, "utf8");
    const check = (change: (noelle: any) => void) => {
      const data = structuredClone(FULL_AGENTS) as any;
      change(data.agents.Noelle);
      return problems(data, { today: "2026-12-27", read: readReal });
    };
    const limit = (said_as?: string) => (n: any) => {
      n.web_search.limits = [{ what: "no searching", brain: "spry", date: "2026-12-20", words: "why does she need to search at all", said_as }];
    };
    const withheld = (said_as?: string) => (n: any) => {
      n.web_search = { state: "her_ruling", brain: "spry", date: "2026-12-20", words: "why does she need to search at all", said_as };
    };
    expect(check(() => {})).toEqual([]);
    for (const made of [limit, withheld]) {
      expect(check(made("question")).join("\n")).toMatch(/Noelle\.web_search: .*a question is not a ruling/);
      expect(check(made(undefined)).join("\n")).toContain("Noelle.web_search:");
      expect(check(made("ruling"))).toEqual([]);
    }
    // Every limit on the real list was recorded as a ruling.
    const limits = Object.values(FULL_AGENTS.agents.Noelle!).flatMap((e: any) => e.limits ?? []);
    expect(limits.length).toBeGreaterThan(0);
    expect(limits.every((l: any) => l.said_as === "ruling")).toBe(true);
  });

  it("the real gate goes red the day after a missing capability's due day", () => {
    expect(gateOnTheGap("2027-01-15").status).toBe(0); // the due day itself still passes
    const run = gateOnTheGap("2027-01-16");
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("Noelle.send_publish: PAST DUE (was due 2027-01-15, Open Loops f71t6a)");
    expect(run.stdout).toMatch(/NAMED STOP \[FULL_AGENT_GAP\] 1 problem/);
  });

  // p0-chains (1 Jan 2027): the contract points at the agents' one order and types no lane.
  it("the real gate goes red on a lane typed into the contract, a renamed cited function, or an unreadable order", () => {
    const rewrite = (path: string, from: string, to: string) => (root: string) => {
      const text = readFileSync(join(root, path), "utf8");
      expect(text).toContain(from);
      writeFileSync(join(root, path), text.replace(from, to));
    };
    for (const [change, says] of [
      [rewrite("src/shared/boss/full-agents.json", '"kind":"agents"', '"kind":"agents","note":"then gemini_free"'), /LANE_NAMED|LANE_ORDER_SHAPE/],
      [rewrite("scripts/ops/simone.mjs", "export function simoneLanes", "export function herLanes"), /no longer holds/],
      [(root: string) => writeFileSync(join(root, "src/shared/models/chains.json"), "{not json"), /LANE_ORDER_UNREAD/],
    ] as const) {
      const run = gateOnTheGap("2027-01-15", change);
      expect(run.status).toBe(1);
      expect(run.stdout).toMatch(says);
    }
  });

  it("Noelle's sending and publishing is claimed with the code that does it", () => {
    for (const path of ["src/worker/boss/agents/noelleSend.ts", "src/worker/boss/agents/noellePublish.ts", "scripts/ops/noelle.mjs"]) {
      const got = problems(FULL_AGENTS, { today: "2026-12-05", read: (p: string) => (p === path ? "" : readFileSync(p, "utf8")) });
      expect(got.join("\n")).toContain(`Noelle.send_publish: proof ${path} no longer holds`);
    }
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
    const missing = missingCapabilities(WITH_A_GAP);
    const section = fullAgentsSectionFor({ fullAgentsMissing: missing });
    expect(section?.items).toHaveLength(1);
    expect(section?.items[0]?.text).toBe("Noelle: sending and publishing after the gates (the first of each kind waits for her yes; LP and brokerage email always do). Due Friday, January 15.");
    const e = buildDay({ fullAgentsMissing: missing }, NOW);
    expect(e.text).toMatch(/Systems[\s\S]*1 thing Noelle still cannot do, the first due Friday, January 15\./);
  });

  it("the morning run's read puts the live list on the data", async () => {
    const lists = ["/tasks", "/tasks?status=awaiting_approval", "/approvals"];
    const get = async (p: string) => (lists.includes(p) ? [] : p === "/today" ? { blocks: [] } : p === "/lp/replies" ? { rows: [] } : {});
    const data = await read({ get }, NOW);
    expect(data.fullAgentsMissing).toEqual(missingCapabilities());
  });

  it("shows nothing when every capability is had", () => {
    expect(fullAgentsSectionFor({ fullAgentsMissing: [] })).toBeNull();
    expect(buildDay({ fullAgentsMissing: [] }, NOW).text).not.toMatch(/Full agents/);
  });
});
