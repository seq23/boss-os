/**
 * THE MONDAY COHESION CHECK (owner's Company Brains plan, step 10). The Mac half
 * (scripts/ops/cohesion-check.mjs) on a synthetic home directory, and the one line Simone's
 * Monday email reads (cohesionCheckLine). Rule 0: no Mac record this week never reads "all clear".
 */
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkMemory, checkRepos, checkSkills, checkCopy, checkRestating, mapCheckWords, runChecks, MEMORY_INDEX_MAX_LINES } from "../scripts/ops/cohesion-check.mjs";
import { cohesionCheckLine, cohesionEmailLine, cohesionLine } from "../src/shared/boss/brains/brain.mjs";

const NOW = Date.parse("2026-11-02T12:05:00Z");
const DAY = 86_400_000;
const put = (p: string, text = "x\n") => { mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, text); };

function fakeHome() {
  const home = mkdtempSync(join(tmpdir(), "cohesion-"));
  const mem = join(home, ".claude", "projects", "-Users-sequoiataylor", "memory");
  put(join(mem, "MEMORY.md"), "# index\n- a\n");
  put(join(mem, "stray_fact.md"), "a fact with no home\n");
  put(join(home, ".claude", "projects", "-Users-other", "memory", "sub", "old.md"));
  // Repos: one with a pointer, one without, one quiet, one worktree, one client.
  for (const r of ["has-pointer", "no-pointer", "quiet-repo", "horse-legal-guide-velocity"]) mkdirSync(join(home, "GitHub", r, ".git"), { recursive: true });
  put(join(home, "GitHub", "has-pointer", "CLAUDE.md"), "# x\n\n## Company brain\nRead ~/Brains/spry.md first.\n");
  put(join(home, "GitHub", "no-pointer", "CLAUDE.md"), "# x\n");
  put(join(home, "GitHub", "a-worktree", ".git"), "gitdir: elsewhere\n");
  // Skills: one clean, one carrying a phrase that contradicts the house rules.
  put(join(home, ".claude", "skills", "clean", "SKILL.md"), "Merge on green.\n");
  put(join(home, ".claude", "skills", "old-gate", "SKILL.md"), "A Human merge gate applies.\n");
  put(join(home, "Brains", "team.md"));
  put(join(home, "Brains", "personal.md"), "# Personal\n## Repo categories\n**Mine**\n- Biz: has-pointer, no-pointer, quiet-repo\n**Friends & clients**\n- Friends: horse-legal-guide-velocity (Claire)\n**The system**\n- boss-os\n");
  return home;
}
const lastCommit = (dir: string) => (dir.endsWith("quiet-repo") ? NOW - 400 * DAY : NOW - DAY);

describe("the Mac half", () => {
  it("moves every memory stray into the dated archive, never deletes, and leaves MEMORY.md", () => {
    const home = fakeHome();
    const r = checkMemory({ home, today: "2026-11-02" });
    expect(r.strays_moved).toHaveLength(2);
    const archived = join(home, ".claude", "memory-archive", "2026-11-02", "-Users-sequoiataylor", "stray_fact.md");
    expect(readFileSync(archived, "utf8")).toBe("a fact with no home\n");
    expect(existsSync(join(home, ".claude", "projects", "-Users-other", "memory", "sub", "old.md"))).toBe(false);
    expect(existsSync(join(home, ".claude", "memory-archive", "2026-11-02", "-Users-other", "sub", "old.md"))).toBe(true);
    expect(existsSync(join(home, ".claude", "projects", "-Users-sequoiataylor", "memory", "MEMORY.md"))).toBe(true);
    expect(r.memory_index_too_big).toBe(false);
    put(join(home, ".claude", "projects", "-Users-sequoiataylor", "memory", "MEMORY.md"), Array.from({ length: MEMORY_INDEX_MAX_LINES + 1 }, (_, i) => `- ${i}`).join("\n"));
    expect(checkMemory({ home, today: "2026-11-02" }).memory_index_too_big).toBe(true);
  });

  it("dry run moves nothing", () => {
    const home = fakeHome();
    expect(checkMemory({ home, today: "2026-11-02", dryRun: true }).strays_moved).toHaveLength(2);
    expect(existsSync(join(home, ".claude", "projects", "-Users-sequoiataylor", "memory", "stray_fact.md"))).toBe(true);
  });

  it("names active repos missing the pointer; skips quiet repos, worktrees and client repos", () => {
    const r = checkRepos({ home: fakeHome(), now: NOW, lastCommit });
    expect(r.repos_missing_pointer).toEqual(["no-pointer"]);
    expect(r.repos_checked).toBe(2);
    expect(r.unchecked).toEqual([]);
  });

  it("catches a contradiction in different words using the full skill and rules", async () => {
    const home = fakeHome();
    const rules = "# Rules\nAfter checks pass, merge without another signoff.\n";
    const phrase = "Wait for a second person before integrating checked work.";
    put(join(home, ".claude", "CLAUDE.md"), rules);
    put(join(home, ".claude", "skills", "old-gate", "SKILL.md"), `# Workflow\n${phrase}\n`);
    const r = await checkSkills({ home, read: async ({ worker, source, accept }) => {
      expect(worker).toBe("zora");
      expect(JSON.parse(source).rules).toBe(rules);
      const conflict = JSON.parse(source).skill === `# Workflow\n${phrase}\n`;
      const text = JSON.stringify({ verdict: conflict ? "conflict" : "consistent", evidence: conflict ? phrase : "" });
      expect(accept?.(text)).toBe(true);
      return { status: "ok", provider: "workers-ai", text, inTokens: 1, outTokens: 1 };
    } });
    expect(r).toEqual({ skills_checked: 2, skills_flagged: [{ skill: "old-gate", phrase }], unchecked: [] });
  });

  it("keeps refused and explicitly confidential skills unchecked", async () => {
    const home = fakeHome();
    put(join(home, ".claude", "CLAUDE.md"), "# Rules\nFollow the rules here.\n");
    put(join(home, ".claude", "skills", "old-gate", "SKILL.md"), "<!-- confidential -->\nFixture-only restricted text");
    const r = await checkSkills({ home, read: async ({ source, accept }) => {
      expect(source).not.toContain("Fixture-only restricted text");
      expect(accept?.('{"verdict":"conflict","evidence":"invented rule"}')).toBe(false);
      return { status: "unavailable" };
    } });
    expect(r.skills_checked).toBe(0);
    expect(r.unchecked).toEqual(["the skills"]);
  });

  it("flags a skill line that copies a house rule or a brain's settled decision, never one that points to it", () => {
    const home = fakeHome();
    put(join(home, ".claude", "CLAUDE.md"), "# rules\n- **Agents never spend money**: prepare everything up to checkout and let her or Scooter pay for it.\n");
    put(join(home, "Brains", "spry.md"), "# Spry\n## Settled decisions\n- Outreach is signed by S.L. Taylor on every local guide and every follow up email.\n## Open questions\n- the colour of the new studio logo and the domain to buy next\n");
    put(join(home, ".claude", "skills", "copier", "SKILL.md"), "intro\nRemember: agents never spend money, prepare everything up to checkout and let her or Scooter pay.\nOutreach is signed by S.L. Taylor on every local guide and every follow up.\nThe colour of the new studio logo and the domain to buy next matter here a lot.\n");
    put(join(home, ".claude", "skills", "pointer", "SKILL.md"), "Rules: follow ~/.claude/CLAUDE.md (Do it yourself) and the brain's Settled decisions; this skill is only the how-to.\n");
    const r = checkRestating({ home });
    expect(r.unchecked).toEqual([]);
    expect(r.skills_restating).toEqual([
      { skill: "copier", line: 2, source: "CLAUDE.md" },
      { skill: "copier", line: 3, source: "the spry brain" },
    ]);
    // Rule 0: with no rules to compare against it is "could not be checked", never clean.
    const bare = mkdtempSync(join(tmpdir(), "cohesion-"));
    expect(checkRestating({ home: bare }).unchecked).toHaveLength(1);
  });

  it("restarts a stale brain copy and re-measures it", async () => {
    const home = fakeHome();
    const f = join(home, "Brains", "team.md");
    for (const g of [f, join(home, "Brains", "personal.md")]) utimesSync(g, new Date(Date.now() - 5 * 3_600_000), new Date(Date.now() - 5 * 3_600_000));
    let kicked = 0;
    const r = await checkCopy({ home, restart: () => { kicked++; utimesSync(f, new Date(), new Date()); }, wait: async () => 0 });
    expect(kicked).toBe(1);
    expect(r).toMatchObject({ copy_restarted: true, copy_fresh_after: true });
    expect(r.copy_age_hours).toBeGreaterThan(4);
    const fresh = await checkCopy({ home, restart: () => { throw new Error("must not restart a fresh copy"); } });
    expect(fresh.copy_restarted).toBe(false);
  });

  it("Rule 0: an empty home is 'could not be checked', never clean", async () => {
    const home = mkdtempSync(join(tmpdir(), "cohesion-empty-"));
    const r = await runChecks({ home, now: NOW, restart: () => {}, wait: async () => null });
    expect(r.unchecked).toEqual(["memory", "the repos", "the skills", "the house rules"]);
    expect(cohesionCheckLine([], r, NOW)).not.toMatch(/all clear/);
  });
});

describe("the living maps ride in the Sunday check (8 Nov 2026)", () => {
  it("a map with problems is said in plain words; a check that could not run is 'could not be checked'", () => {
    expect(mapCheckWords([{ what: "the Email Map", status: 0, stdout: "ok" }, { what: "the Schedule", status: 0, stdout: "ok" }])).toMatchObject({ maps_flag: null, unchecked: [] });
    const r = mapCheckWords([
      { what: "the Email Map", status: 1, stdout: "Email Map: 99 rows\n  x: a.js sends email and no Email Map row cites it\n  launchd y is not installed\n" },
      { what: "the Schedule", status: 2, stdout: "NAMED STOP [SCHEDULE_NOTHING_CHECKED]" },
    ]);
    expect(r).toMatchObject({ maps_flag: "2 things are missing or wrong on the Email Map", unchecked: ["the Schedule"] });
    expect(mapCheckWords([{ what: "the Schedule", status: 1, stdout: "  WAITING a line\n" }]).unchecked).toEqual(["the Schedule"]);
  });
  it("the run's log names each map with its own dated result, never clean for one that was not read", async () => {
    const home = mkdtempSync(join(tmpdir(), "cohesion-map-lines-"));
    const run = (maps: () => unknown) => runChecks({ home, now: NOW, restart: () => {}, wait: async () => null, maps: maps as any });
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(NOW);
    const rec = await run(() => mapCheckWords([
      { what: "the Email Map", status: 0, stdout: "ok" },
      { what: "the Schedule", status: 1, stdout: "  one job has no row\n" },
      { what: "the Accounts map's Buffers", status: null, stdout: "" },
    ]));
    expect(rec.map_lines).toEqual([
      `${day} map check, the Email Map: clean`,
      `${day} map check, the Schedule: 1 thing is missing or wrong`,
      `${day} map check, the Accounts map's Buffers: could not be checked (unknown)`,
    ]);
    const thrown = await run(() => { throw new Error("spawn failed"); });
    expect(thrown.map_lines).toHaveLength(3);
    for (const line of thrown.map_lines) expect(line).toMatch(/could not be checked \(unknown\)$/);
    expect(thrown.unchecked).toContain("the Schedule");
  });
  it("the Monday line carries it", async () => {
    const home = mkdtempSync(join(tmpdir(), "cohesion-maps-"));
    const rec = await runChecks({ home, now: NOW, restart: () => {}, wait: async () => null, maps: () => ({ maps_flag: "1 thing is missing or wrong on the Schedule", unchecked: [] }) });
    expect(cohesionCheckLine([], rec, NOW)).toMatch(/1 thing is missing or wrong on the Schedule/);
  });
  it("the email's line counts the tidying and keeps repo words on the Brains page (23 Nov 2026 live read)", () => {
    const mac = { strays_moved: ["a", "b"], repos_missing_pointer: [".pbs-runner", "keepmyproof", "peace-be-still", "x"], validators_flag: 'the validator matrix could not read everything (WPP-llm: "test:release-self-heal (source-text pins)" has kind "meta")', maps_flag: "29 things are missing or wrong on the Email Map", unchecked: [] };
    const full = cohesionCheckLine([], mac as any, NOW);
    const email = cohesionEmailLine([], mac as any, NOW);
    expect(full).toMatch(/pbs-runner/);
    expect(email).not.toMatch(/pbs-runner|WPP-llm|test:|matrix|"/);
    expect(email).toMatch(/3 things for the team to tidy/);
    expect(email).toMatch(/moved 2 stray memory notes/);
    expect(cohesionEmailLine([], null, NOW)).toMatch(/did not run/);
    // Held on purpose: the brains half speaks alone, and an unread brain list is still never "all fresh".
    const fresh = [{ slug: "spry", title: "Spry", body_md: "", updated_at: NOW }];
    expect(cohesionEmailLine(fresh, null, NOW, { macPaused: true })).toBe("Weekly check of the brains: all fresh.");
    expect(cohesionEmailLine([], null, NOW, { macPaused: true })).toMatch(/did not run/);
  });
});

describe("the one line in Simone's Monday email", () => {
  const brain = (slug: string, title: string, age: number) => ({ slug, title, body_md: "# x", updated_at: NOW - age * DAY });
  const fresh = [brain("spry", "Spry", 1)];
  const clean = { strays_moved: [], repos_missing_pointer: [], skills_flagged: [], copy_restarted: false, copy_fresh_after: true, unchecked: [] };

  it("all clear only when the Mac ran this week and nothing is wrong", () => {
    expect(cohesionCheckLine(fresh, clean, NOW)).toBe("Cohesion: all clear");
  });

  it("Rule 0 (negative proof): no Mac record this week says so and never says all clear", () => {
    const line = cohesionCheckLine(fresh, null, NOW);
    expect(line).toMatch(/^Cohesion: the Mac's weekly check did not run this week/);
    expect(line).not.toMatch(/all clear/);
  });

  it("says what it fixed and what it could not, in plain words", () => {
    const mac = { ...clean, strays_moved: [{ from: "a", to: "b" }, { from: "c", to: "d" }], repos_missing_pointer: ["dream-wedding-builder"] };
    expect(cohesionCheckLine(fresh, mac, NOW)).toBe("Cohesion: moved 2 stray memory notes to the archive; the dream-wedding-builder repo is missing its brain pointer");
    expect(cohesionCheckLine(fresh, { ...clean, strays_moved: [{ from: "a", to: "b" }], copy_restarted: true, copy_fresh_after: true }, NOW))
      .toBe("Cohesion: all clear (moved 1 stray memory note to the archive and restarted the hourly brain copy)");
    expect(cohesionCheckLine(fresh, { ...clean, skills_flagged: [{ skill: "old-gate", phrase: "human merge gate" }] }, NOW)).toBe("Cohesion: the old-gate skill has a rule that contradicts the house rules");
    expect(cohesionCheckLine(fresh, { ...clean, repos_missing_pointer: ["a", "b", "c", "d", "e"] }, NOW)).toBe("Cohesion: 5 repos are missing their brain pointer (a, b, c and 2 more)");
    expect(cohesionCheckLine(fresh, { ...clean, copy_restarted: true, copy_fresh_after: false, copy_age_hours: 7 }, NOW)).toBe("Cohesion: the brain copy on the Mac is 7 hours old and a restart did not bring it back");
  });

  it("says skill lines that copy a rule in the same one line, without blocking anything else", () => {
    const line = cohesionCheckLine(fresh, { ...clean, skills_restating: [{ skill: "a", line: 3, source: "CLAUDE.md" }, { skill: "b", line: 9, source: "the spry brain" }] }, NOW);
    expect(line).not.toMatch(/all clear/);
    expect(line).toMatch(/2 skill lines/);
    expect(line).toMatch(/\(a and b\)|a, b/);
    expect(line.split("\n")).toHaveLength(1);
  });

  it("reuses the brains line's staleness words", () => {
    const stale = [brain("porch-and-party", "Porch & Party", 94)];
    expect(cohesionLine(stale, NOW)).toBe("Brains: P&P brain not updated in 94 days");
    expect(cohesionCheckLine(stale, clean, NOW)).toBe("Cohesion: P&P brain not updated in 94 days");
  });

  it("carries no jargon a non-technical reader would trip on", () => {
    const worst = cohesionCheckLine([brain("spry", "Spry", 200)], { ...clean, strays_moved: [{ from: "a", to: "b" }], memory_index_too_big: true, memory_index_lines: 90, repos_missing_pointer: ["x"], skills_flagged: [{ skill: "y", phrase: "z" }], unchecked: ["the skills"] }, NOW);
    expect(worst).not.toMatch(/launchd|plist|\.md|SKILL|CLAUDE|~\/|null|undefined|NaN|\[object/);
  });
});

describe("the schedule and the rule are the code's", () => {
  const sh = readFileSync(join(__dirname, "..", "scripts", "ops", "install-agent-launchd.sh"), "utf8");
  const claude = readFileSync(join(__dirname, "..", "CLAUDE.md"), "utf8");
  it("the installer writes the Sunday 18:45 Central job (rebalanced week, 1 Nov 2026) and verifies it", () => {
    const stanza = sh.slice(sh.indexOf('COHESION_LABEL="com.seq.boss-cohesion"'), sh.indexOf("\nCOHEOF\n", sh.indexOf('COHESION_LABEL="com.seq.boss-cohesion"')));
    expect(stanza).toContain("npm run --silent brains:cohesion");
    // Hours in the installer are CENTRAL (lint_plist moves them to the Mac's zone): Sunday 18:45.
    expect(stanza).toMatch(/<key>Weekday<\/key><integer>0<\/integer><key>Hour<\/key><integer>18<\/integer><key>Minute<\/key><integer>45<\/integer>/);
    expect(stanza).not.toMatch(/<key>Weekday<\/key><integer>1<\/integer>/);
    expect(sh).toContain('require_loaded "$COHESION_LABEL"');
    expect(sh).toContain('require_loaded "$BRAINS_PULL_LABEL"');
  });
});
