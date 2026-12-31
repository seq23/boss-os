/**
 * OWNER IDENTITY, ROLE, COMPANY NAME, ACCOUNT RECORD, PROJECT LABEL, AND TASK REPO SCOPE GUARD
 *
 * Blameless postmortem guard for repeated mistakes involving wrong owner, role, company name,
 * account record, project label, or task scope. Checks the live repo against the owner's
 * authoritative lists (`business-map.json`, active employee seats from `migrations/*.sql`,
 * `maps/{repos,accounts}.json`, `growth/accountsPlan.json`, `searchReadiness/sites.json`,
 * `today/projects.ts`, `businesses/roster.mjs`, `scorecard/businessGoals.mjs`, `noelle-guard.mjs`,
 * `grid.mjs`, and `siteAudit/repoPolicy.mjs`) and fails any out-of-scope task repo or any new
 * project label that differs from the owner's list.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  replayEmployeeSeats,
  ownerAndRoleProblems,
  companyNameProblems,
  accountRecordProblems,
  repoScopeConfigProblems,
  checkTaskRepoScope,
  ownerProjectLabels,
  checkProjectLabel,
  projectLabelProblems,
} from "../src/shared/boss/ownerIdentityScope.mjs";
import { ROSTER } from "../src/shared/boss/businesses/roster.mjs";
import { DIVINE_9_GOALS } from "../src/shared/boss/scorecard/businessGoals.mjs";
import { isExcluded } from "../src/shared/boss/grid.mjs";
import { NO_AUTO_FIX_REPOS } from "../src/shared/boss/siteAudit/repoPolicy.mjs";
import { gridRepoNames, REGISTERED_REPOS, parseRepoChange, systemRepoChange } from "../src/shared/boss/repoChange/lane.mjs";
import { PROJECTS } from "../src/worker/boss/today/projects";
// @ts-expect-error plain .mjs script, no types
import { HER_REPOS, REPO_BUSINESS } from "../scripts/ops/noelle-guard.mjs";

const ROOT = join(__dirname, "..");
const readJson = (p: string) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const migrationSqls = readdirSync(join(ROOT, "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(ROOT, "migrations", f), "utf8"));

const realSeats = replayEmployeeSeats(migrationSqls);
const realSimoneRepos = [...new Set(["boss-os", ...(HER_REPOS as string[]), ...gridRepoNames()])];

function loadReal() {
  return {
    businessMap: readJson("src/shared/boss/business-map.json"),
    repos: readJson("src/shared/boss/maps/repos.json"),
    accounts: readJson("src/shared/boss/maps/accounts.json"),
    accountsPlan: readJson("src/shared/boss/growth/accountsPlan.json"),
    readiness: readJson("src/shared/boss/searchReadiness/sites.json"),
    schedule: readJson("src/shared/boss/schedule/manifest.json"),
    scorecard: readJson("src/shared/boss/scorecard/manifest.json"),
    emailMap: readJson("src/shared/boss/emailMap/manifest.json"),
    seats: realSeats,
    roster: ROSTER,
    divine9Goals: DIVINE_9_GOALS,
    projects: PROJECTS,
    herRepos: [...(HER_REPOS as string[])],
    repoBusiness: clone(REPO_BUSINESS) as Record<string, string[]>,
    simoneRepos: [...realSimoneRepos],
    gridRepos: gridRepoNames(),
    registeredRepos: REGISTERED_REPOS.map((r) => r.name),
    isExcluded,
    noAutoFixRepos: [...NO_AUTO_FIX_REPOS],
  };
}

describe("live repo matches the owner's lists (owners, roles, company names, accounts, scopes, project labels)", () => {
  it("every business owner and agent role agrees with business-map.json and active migration seats", () => {
    const ctx = loadReal();
    expect(ctx.seats.active.length).toBeGreaterThanOrEqual(8);
    expect(ctx.seats.retired.length).toBeGreaterThanOrEqual(5);
    expect(ownerAndRoleProblems(ctx)).toEqual([]);
  });

  it("every company and business name across all manifests agrees with business-map.json and _groups", () => {
    expect(companyNameProblems(loadReal())).toEqual([]);
  });

  it("every account record in maps/accounts.json and growth/accountsPlan.json agrees with the owner's lists", () => {
    expect(accountRecordProblems(loadReal())).toEqual([]);
  });

  it("every repo scope allowlist stays inside its owner's boundary and excludes West Peek / brokerage / parked / client-locked repos", () => {
    const ctx = loadReal();
    expect(repoScopeConfigProblems(ctx)).toEqual([]);
    // Simone's GitHub helper stays wired to the same SAFE_REPOS expression checked here.
    const simoneGh = readFileSync(join(ROOT, "scripts/ops/simone/github.mjs"), "utf8");
    expect(simoneGh).toContain('const SAFE_REPOS = new Set(["boss-os", ...HER_REPOS, ...gridRepoNames()]);');
    // Danielle's repo-change door refuses every West Peek and brokerage repo on maps/repos.json.
    for (const r of ctx.repos.rows) {
      if (!["west-peek-ventures", "west-peek", "brokerage"].includes(r.business)) continue;
      const parsed = parseRepoChange(`update copy in seq23/${r.repo}`);
      expect(parsed === null || "excluded" in parsed, `parseRepoChange(${r.repo})`).toBe(true);
      const sys = systemRepoChange(`Unsaved edits in ~/GitHub/${r.repo}`);
      expect(sys && "excluded" in sys, `systemRepoChange(${r.repo})`).toBe(true);
    }
  });

  it("every project label in today/projects.ts, businesses/roster.mjs, and businessGoals.mjs matches the owner's list", () => {
    expect(projectLabelProblems(loadReal())).toEqual([]);
  });
});

describe("refuses wrong owner or role", () => {
  it("fails on an unlisted business lead, a retired owner, a swapped agent role, or a West Peek agent on the Boss OS roster", () => {
    const ctx = loadReal();

    const badLead = clone(ctx.businessMap);
    badLead.businesses[0].lead = "Odessa";
    expect(ownerAndRoleProblems({ ...ctx, businessMap: badLead }).join("\n")).toContain('owner "Odessa" is not on business-map.json');

    const retiredLead = clone(ctx.businessMap);
    retiredLead.businesses.find((b: any) => b.key === "spry").units[0].lead = "Celeste";
    expect(ownerAndRoleProblems({ ...ctx, businessMap: retiredLead }).join("\n")).toContain("retired seat");

    const swappedRole = clone(ctx.businessMap);
    swappedRole.agents.find((a: any) => a.name === "Monique").role = "Growth Director: side businesses";
    expect(ownerAndRoleProblems({ ...ctx, businessMap: swappedRole }).join("\n")).toContain("conflicts with active seat role");

    const wrongKitTitle = ctx.roster.map((r, i) => (i === 0 ? { ...r, owner: { ...r.owner, title: "Chief of Staff" } } : r));
    expect(ownerAndRoleProblems({ ...ctx, roster: wrongKitTitle }).join("\n")).toContain("conflicts with seat emp_growth role");

    const wposKitOwner = ctx.roster.map((r, i) => (i === 0 ? { ...r, owner: { seat: "emp_wren", name: "Wren", title: "Chief of Staff" } } : r));
    expect(ownerAndRoleProblems({ ...ctx, roster: wposKitOwner }).join("\n")).toContain("not an active Boss OS seat");
  });

  it("lets only the Agent Bridge's own outside agents stand on the map without a Boss OS seat", () => {
    const ctx = loadReal();

    const stranger = clone(ctx.businessMap);
    stranger.agents.push({ name: "Odessa", role: "Outside work agent", status: "off", system: "ChatGPT" });
    expect(ownerAndRoleProblems({ ...ctx, businessMap: stranger })).toContain("business-map agent Odessa: not found among active Boss OS employee seats");

    const seated = { ...ctx.seats, active: [...ctx.seats.active, { ...ctx.seats.active[0]!, id: "emp_dot", name: "Dot", role: "Outside work agent" }] };
    expect(ownerAndRoleProblems({ ...ctx, seats: seated }).join("\n")).toContain("an outside agent of the Agent Bridge but also an active Boss OS seat (emp_dot)");
  });
});

describe("refuses wrong company or business names", () => {
  it("fails on an unknown business key, cross-contaminated company label, or unmapped Divine 9 business", () => {
    const ctx = loadReal();

    const badRepos = clone(ctx.repos);
    badRepos.businesses.brokerage = "Time-2-Read";
    expect(companyNameProblems({ ...ctx, repos: badRepos }).join("\n")).toContain("mislabeled with time-2-read's company name");

    const unknownKey = clone(ctx.scorecard);
    unknownKey.businesses.push({ key: "acme-labs", label: "Acme Labs" });
    expect(companyNameProblems({ ...ctx, scorecard: unknownKey }).join("\n")).toContain('business key "acme-labs" is not on business-map.json');

    const badReadiness = clone(ctx.readiness);
    badReadiness._groups.divine_9.push("Whisper Alamance");
    expect(companyNameProblems({ ...ctx, readiness: badReadiness }).join("\n")).toContain('"Whisper Alamance" is not on business-map.json');

    const badRoster = ctx.roster.map((r, i) => (i === 0 ? { ...r, name: "Spry AI Consulting" } : r));
    expect(companyNameProblems({ ...ctx, roster: badRoster }).join("\n")).toContain('company name "Spry AI Consulting" does not match business-map.json');
  });
});

describe("refuses wrong account records", () => {
  it("fails on an unknown account owner, wrong business for a dedicated inbox, mismatched login domain, or excluded social account", () => {
    const ctx = loadReal();

    const badOwner = clone(ctx.accounts);
    badOwner.rows[0].owner = "made-up-login";
    expect(accountRecordProblems({ ...ctx, accounts: badOwner }).join("\n")).toContain('owner "made-up-login" is not in maps/accounts.json owners list');

    const wrongInboxBiz = clone(ctx.accounts);
    wrongInboxBiz.rows.find((r: any) => r.id === "workspace-spry").business = "spry";
    expect(accountRecordProblems({ ...ctx, accounts: wrongInboxBiz }).join("\n")).toContain('owner "brokerage-inbox" belongs to brokerage, not "spry"');

    const wrongDomain = clone(ctx.accounts);
    wrongDomain.rows.find((r: any) => r.id === "workspace-wpv").login = "se**@gmail.com";
    expect(accountRecordProblems({ ...ctx, accounts: wrongDomain }).join("\n")).toContain("expects @westpeek.ventures");

    const clientMix = clone(ctx.accounts);
    clientMix.rows.find((r: any) => r.id === "resend-sheila").business = "spry";
    expect(accountRecordProblems({ ...ctx, accounts: clientMix }).join("\n")).toContain('owner "friend" belongs to friends, not "spry"');

    const badPlanBiz = clone(ctx.accountsPlan);
    badPlanBiz.active[0].businesses.push("time-2-read");
    expect(accountRecordProblems({ ...ctx, accountsPlan: badPlanBiz }).join("\n")).toContain('business "time-2-read" is excluded by notOnSocial');

    const badPlanKeeper = clone(ctx.accountsPlan);
    badPlanKeeper.active[0].keeps = "Wren";
    expect(accountRecordProblems({ ...ctx, accountsPlan: badPlanKeeper }).join("\n")).toContain('keeper "Wren" is not on the owner\'s allowed keepers list');
  });
});

describe("refuses any task touching a repo outside its named owner's scope", () => {
  it("accepts in-scope tasks for each named owner", () => {
    const ctx = loadReal();
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "WKYS", business: "we-keep-you-spry" }, ctx)).toEqual({ ok: true, problems: [] });
    expect(checkTaskRepoScope({ owner: "emp_growth", repo: "seq23/peace-be-still", business: "peace-be-still" }, ctx)).toEqual({ ok: true, problems: [] });
    expect(checkTaskRepoScope({ owner: "Danielle", repo: "p-n-p" }, ctx)).toEqual({ ok: true, problems: [] });
    expect(checkTaskRepoScope({ owner: "Simone", repo: "boss-os" }, ctx)).toEqual({ ok: true, problems: [] });
    expect(checkTaskRepoScope({ owner: "Monique", repo: "spry-vc", business: "brokerage" }, ctx)).toEqual({ ok: true, problems: [] });
    expect(checkTaskRepoScope({ owner: "Wren", repo: "west-peek-os", business: "west-peek-ventures" }, ctx)).toEqual({ ok: true, problems: [] });
    expect(checkTaskRepoScope({ owner: "Parker", repo: "westpeek-live", business: "west-peek" }, ctx)).toEqual({ ok: true, problems: [] });
  });

  it("fails tasks outside Noelle's, Danielle's, Simone's, Monique's, Wren's, or Parker's scope, or with retired/unknown owners", () => {
    const ctx = loadReal();
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "boss-os" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "west-peek-os" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "spry-vc" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "sheila-bruce" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "dailystory" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "peace-be-still", business: "keepmyproof" }, ctx).problems.join("\n"))
      .toContain('Noelle task for business "keepmyproof" touches "peace-be-still"');

    expect(checkTaskRepoScope({ owner: "Danielle", repo: "west-peek-os" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Danielle", repo: "join-west-peek-main" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Danielle", repo: "spry-vc" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Danielle", repo: "sheila-bruce" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Danielle", repo: "charm-nest" }, ctx).ok).toBe(false);

    expect(checkTaskRepoScope({ owner: "Simone", repo: "west-peek-os" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Simone", repo: "spry-vc" }, ctx).ok).toBe(false);

    expect(checkTaskRepoScope({ owner: "Monique", repo: "peace-be-still" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Monique", repo: "west-peek-os" }, ctx).ok).toBe(false);

    expect(checkTaskRepoScope({ owner: "Wren", repo: "boss-os" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Wren", repo: "p-n-p" }, ctx).ok).toBe(false);
    expect(checkTaskRepoScope({ owner: "Parker", repo: "p-n-p" }, ctx).ok).toBe(false);

    expect(checkTaskRepoScope({ owner: "Celeste", repo: "WKYS" }, ctx).problems.join("\n")).toContain("retired seat");
    expect(checkTaskRepoScope({ owner: "emp_biz_wkys", repo: "WKYS" }, ctx).problems.join("\n")).toContain("retired seat");
    expect(checkTaskRepoScope({ owner: "Odessa", repo: "WKYS" }, ctx).problems.join("\n")).toContain("not on the owner's agent");
    expect(checkTaskRepoScope({ owner: "Noelle", repo: "seq23/invented-repo" }, ctx).problems.join("\n")).toContain("not on maps/repos.json");
  });

  it("fails if an out-of-scope repo is added to HER_REPOS or SAFE_REPOS", () => {
    const ctx = loadReal();
    expect(repoScopeConfigProblems({ ...ctx, herRepos: [...ctx.herRepos, "west-peek-os"] }).join("\n"))
      .toContain('repo "west-peek-os" is excluded');
    expect(repoScopeConfigProblems({ ...ctx, simoneRepos: [...ctx.simoneRepos, "spry-vc"] }).join("\n"))
      .toContain('repo "spry-vc" is excluded');
  });
});

describe("refuses any new project label that differs from the owner's list", () => {
  it("accepts labels on the owner's list and fails misspelled, renamed, invented, or excluded project labels", () => {
    const ctx = loadReal();
    const labels = ownerProjectLabels({ businessMap: ctx.businessMap, readiness: ctx.readiness });
    const never = ctx.readiness.never;

    for (const ok of ["We Keep You Spry", "Peace Be Still — peacebestillapp.com", "Porch & Party", "KeepMyProof", "Time-2-Read — time-2-read.com"]) {
      expect(checkProjectLabel(ok, labels, { never }), ok).toBeNull();
    }
    for (const bad of ["Whisper Alamance", "Time 2 Read", "Time2Read App", "Spry AI Studio", "WKYS Consulting", "West Peek Crypto", "WHA", "Shirley Brown"]) {
      expect(checkProjectLabel(bad, labels, { never }), bad).not.toBeNull();
    }

    const withBadProject = [...ctx.projects, { key: "new_label", name: "Spry AI Studio — example.com", lane: "spry" }];
    expect(projectLabelProblems({ ...ctx, projects: withBadProject }).join("\n"))
      .toContain('project label "Spry AI Studio — example.com" (base "Spry AI Studio") differs from the owner\'s list');
  });
});

describe("Rule 0: empty inputs hard-fail rather than silently passing", () => {
  it("fails loudly when any authoritative list is empty", () => {
    const ctx = loadReal();
    expect(ownerAndRoleProblems({ ...ctx, businessMap: { agents: [], businesses: [] } })[0]).toMatch(/^RULE 0:/);
    expect(ownerAndRoleProblems({ ...ctx, seats: { active: [], retired: [] } })[0]).toMatch(/^RULE 0:/);
    expect(companyNameProblems({ ...ctx, businessMap: { businesses: [] } })[0]).toMatch(/^RULE 0:/);
    expect(accountRecordProblems({ ...ctx, accounts: { owners: {}, rows: [] } })[0]).toMatch(/^RULE 0:/);
    expect(repoScopeConfigProblems({ ...ctx, herRepos: [] })[0]).toMatch(/^RULE 0:/);
    expect(projectLabelProblems({ ...ctx, projects: [] })[0]).toMatch(/^RULE 0:/);
  });
});
