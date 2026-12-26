/**
 * OWNER REQUESTS & APPROVED DECISIONS TRACKING GUARD
 *
 * Ensures every owner request and approved decision in the repo's registries has a row in the
 * open-loops tracking file (`src/shared/boss/openLoops/open-loops.json`) with matching state and
 * date, and that the generated status file (`docs/boss/OWNER_REQUESTS_STATUS.md`) stays in sync.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SOURCE_PATHS,
  extractOwnerRequests,
  ownerRequestsProblems,
  renderOwnerRequestsStatus,
} from "../src/shared/boss/openLoops/ownerRequests.mjs";

const OPEN_LOOPS_PATH = "src/shared/boss/openLoops/open-loops.json";
const STATUS_PATH = "docs/boss/OWNER_REQUESTS_STATUS.md";
const VALIDATOR = "scripts/validate/every-owner-request-is-tracked.mjs";

const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const loadAll = () => ({
  sources: {
    businessMap: readJson(SOURCE_PATHS.businessMap),
    fullAgents: readJson(SOURCE_PATHS.fullAgents),
    accountsPlan: readJson(SOURCE_PATHS.accountsPlan),
    accountsSetup: readJson(SOURCE_PATHS.accountsSetup),
  },
  openLoopsFile: readJson(OPEN_LOOPS_PATH),
  statusMarkdown: readFileSync(STATUS_PATH, "utf8"),
});

describe("owner requests and approved decisions tracking", () => {
  it("every owner request and approved decision in the repo has a row in open-loops.json and a fresh generated status file", () => {
    const { sources, openLoopsFile, statusMarkdown } = loadAll();
    const extracted = extractOwnerRequests(sources);
    expect(extracted.length).toBeGreaterThan(0);
    expect(ownerRequestsProblems(sources, openLoopsFile, { statusMarkdown })).toEqual([]);

    for (const item of extracted) {
      expect(statusMarkdown).toContain(`\`${item.id}\``);
      if (item.date) expect(statusMarkdown).toContain(item.date);
    }
  });

  it("fails when an owner request or approved decision has no row in open-loops.json", () => {
    const { sources, openLoopsFile, statusMarkdown } = loadAll();
    const trimmed = {
      ...openLoopsFile,
      rows: openLoopsFile.rows.filter((r: any) => r.id !== "map:business:brokerage"),
    };
    const problems = ownerRequestsProblems(sources, trimmed, { statusMarkdown });
    expect(problems.some((p) => p.includes("MISSING_OPEN_LOOP_ROW") && p.includes("map:business:brokerage"))).toBe(true);
  });

  it("fails when a new approved decision is added to a registry without a row in open-loops.json", () => {
    const { sources, openLoopsFile, statusMarkdown } = loadAll();
    sources.businessMap.switches.push({
      key: "untracked-switch",
      label: "Untracked owner switch",
      status: "off",
      ruling: { brain: "personal", date: "2026-12-06", words: "keep untracked switch off" },
    });
    const problems = ownerRequestsProblems(sources, openLoopsFile, { statusMarkdown });
    expect(problems.some((p) => p.includes("MISSING_OPEN_LOOP_ROW") && p.includes("map:switch:untracked-switch"))).toBe(true);
  });

  it("fails when a tracking row disagrees with its source state or date, or the generated status file is stale", () => {
    const { sources, openLoopsFile, statusMarkdown } = loadAll();
    // An invented missing capability, so the case does not depend on which one is really missing today.
    const badSources = JSON.parse(JSON.stringify(sources));
    badSources.fullAgents.agents.Simone.signed_in_browser = { state: "missing", loop: "abc123", due: "2026-12-31" };
    const badState = JSON.parse(JSON.stringify(openLoopsFile));
    badState.rows.push({
      id: "full-agents:simone:signed_in_browser",
      kind: "owner-request",
      item: "Simone: an invented missing capability",
      source: "src/shared/boss/full-agents.json",
      state: "applied",
      date: "2026-12-31",
      until: "2026-12-31",
      loop: "abc123",
      owner: "claude",
    });
    expect(ownerRequestsProblems(badSources, badState).some((p) => p.includes("STATE_MISMATCH"))).toBe(true);

    const stale = statusMarkdown.replace("Total tracked items:", "Total items:");
    expect(ownerRequestsProblems(sources, openLoopsFile, { statusMarkdown: stale }).some((p) => p.includes("STALE_STATUS_FILE"))).toBe(true);
    expect(renderOwnerRequestsStatus(sources, openLoopsFile)).toBe(statusMarkdown);
  });

  it("the CLI validator and its self-test both exit 0 on the live repo", () => {
    const run = spawnSync(process.execPath, [VALIDATOR], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/OUTPUT \d+ owner requests\/decisions tracked/);

    const self = spawnSync(process.execPath, [VALIDATOR, "--self-test"], { encoding: "utf8" });
    expect(self.status).toBe(0);
    expect(self.stdout).toMatch(/OUTPUT \d+ self-test cases/);
  });
});
