/**
 * TIME-2-READ GROUPS & INSTITUTIONS (owner, 31 Oct 2026): the pure rules, the Mac job and the
 * Monday line, read against the "Time-2-Read groups" section of docs/boss/FEATURE_RULES.md. Synthetic data only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as R from "../src/shared/boss/t2rGroups/rules.mjs";
import { ACCESS_CODE_SHAPE, normaliseCode } from "../src/shared/boss/commands/parse.mjs";
import { INSTALLED_LOCAL_JOBS } from "../src/shared/boss/duties/lane.mjs";
import { personResearch, researchPrompt, runGroups, groupsOutputLine, RESEARCH_BELOW, stopFor } from "../scripts/ops/t2r-groups.mjs";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
/** A local port nothing listens on (opened, then closed): a connect there is refused, as when the wifi drops. */
const closedPort = () => new Promise<number>((ok) => { const srv = createServer().listen(0, "127.0.0.1", () => { const { port } = srv.address() as { port: number }; srv.close(() => ok(port)); }); });
import { t2rGroupsSectionFor } from "../scripts/ops/your-day.mjs";
import { BUSINESSES, businessByKey } from "../src/worker/boss/outreach/catalog";

const root = join(__dirname, "..");
const claude = readFileSync(join(root, "docs/boss/FEATURE_RULES.md"), "utf8");
const section = claude.slice(claude.indexOf("## Time-2-Read groups & institutions"));
const MONDAY = Date.parse("2026-11-02T13:00:00Z");
const TUESDAY = Date.parse("2026-11-03T14:00:00Z");
const SATURDAY = Date.parse("2026-11-07T14:00:00Z");

describe("the rules in FEATURE_RULES.md are the rules in code", () => {
  it("names every rule's home, and the numbers match", () => {
    expect(section).toContain("## Time-2-Read groups & institutions");
    for (const name of ["rules.mjs", "groups.ts", "t2r-groups.mjs", "duty_t2r_groups", "t2r_group_tiers", "groupSendGate",
      "groupCodeFor", "runCode", "outboundProblems", "suggestedPrice", "weeklyLine", "feedScoreboard", "NEW_GROUPS_PER_WEEKDAY"]) {
      expect(section, name).toContain(name);
    }
    expect(section).toMatch(/\(10\) new groups a weekday/);
    expect(R.NEW_GROUPS_PER_WEEKDAY).toBe(10);
    expect(R.MAX_FOLLOW_UPS).toBe(3);
    expect(section).toMatch(/15-day code/);
    expect(R.GROUP_TRIAL_DAYS).toBe(15);
    expect(section).toMatch(/off until Phase 8/);
    expect(section).toMatch(/Monique never quotes/);
  });
});

describe("the catalog business: two emails, the code, no price", () => {
  const b = businessByKey(R.GROUPS_KEY)!;
  it("is one sequence: a first email and a day-3 follow-up, never past four emails, none past two unapproved", () => {
    expect(b.steps.length).toBeGreaterThanOrEqual(2);
    expect(b.steps.length - 1).toBeLessThanOrEqual(R.MAX_FOLLOW_UPS);
    expect(R.FOLLOW_UP_AFTER_DAYS).toBe(3);
    expect(b.steps[1]!.afterDays).toBe(R.FOLLOW_UP_AFTER_DAYS);
    // An email 3 or 4 carries the key of the Decide card she approves its words on.
    for (const s of b.steps.slice(2)) expect(s.approvalKey).toBeTruthy();
    expect(BUSINESSES.filter((x) => x.key === R.GROUPS_KEY)).toHaveLength(1);
  });
  it("every step carries {code}, and none names a price, asks for a call or makes a claim we never make", () => {
    for (const s of b.steps) {
      expect(s.body).toContain("{code}");
      expect(R.outboundProblems(`${s.subject}\n${s.body}`), s.body).toEqual([]);
    }
  });
});

describe("outbound words: the guard fails what it must", () => {
  it("refuses a price, a call ask, 'no screens', anti-AI, medical claims and other languages", () => {
    for (const bad of [
      "Groups pay $8.99 a family.", "Only 79 dollars a year.", "Our group pricing is simple.", "It costs less than a book.",
      "Can we hop on a quick call?", "Book a time on my calendar.", "A screen-free way to read.", "No screens, just stories.",
      "An anti-AI reading app.", "It treats dyslexia.", "Clinically proven.", "Stories in Spanish too.", "Bilingual stories.",
    ]) expect(R.outboundProblems(bad), bad).not.toEqual([]);
    expect(R.outboundProblems("A free 15-day trial with the code MAPLEG15K7Q. Any questions, just reply here.")).toEqual([]);
  });
});

describe("replies: a price question goes to her, with a suggestion", () => {
  it("calculates the suggested price from the group size", () => {
    expect(R.suggestedPrice(40)).toMatch(/^Suggested: \$6\.99 per family a month/);
    expect(R.suggestedPrice(10)).toMatch(/^Suggested: \$8\.99 per family a month/);
    expect(R.suggestedPrice(null)).toMatch(/five or more families/);
  });
});

describe("prospects and codes", () => {
  it("only a published role or group mailbox with its https source page; never a guessed person", () => {
    const ok = { org_name: "Maple Grove Homeschool Co-op", kind: "homeschool co-op", email: "info@maplegrove.example", source_url: "https://maplegrove.example/contact" };
    expect(R.groupProspectProblems(ok)).toEqual([]);
    expect(R.groupProspectProblems({ ...ok, email: "maplegrovecoop@gmail.com" })).toEqual([]);
    expect(R.groupProspectProblems({ ...ok, email: "youthservices@library.example", kind: "public library youth services" })).toEqual([]);
    expect(R.groupProspectProblems({ ...ok, email: "jane.doe@maplegrove.example" })).toEqual([expect.stringMatching(/not a published role or group address/)]);
    expect(R.groupProspectProblems({ ...ok, email: "janedoe1984@gmail.com" })).toEqual([expect.stringMatching(/not a published role or group address/)]);
    expect(R.groupProspectProblems({ ...ok, source_url: "http://maplegrove.example" })).toEqual([expect.stringMatching(/https page/)]);
    expect(R.groupProspectProblems({ ...ok, kind: "church" })).toEqual([expect.stringMatching(/not a kind/)]);
    expect(R.tierOfKind("school district")).toBe(3);
    expect(R.tierOfKind("microschool")).toBe(1);
    expect(R.tierOfKind("tutoring center")).toBe(2);
  });
  it("a group's code fits time-2-read's code table exactly", () => {
    let i = 0;
    const rand = () => [0.1, 0.5, 0.9][i++ % 3]!;
    const code = R.groupCodeFor("The Maple Grove Homeschool Co-op", rand);
    expect(code).toMatch(/^MAPLEG15[A-Z2-9]{3}$/);
    expect(normaliseCode(code)).toBe(code);
    expect(code.length).toBeGreaterThanOrEqual(4);
    expect(code.length).toBeLessThanOrEqual(30);
    expect(R.GROUP_TRIAL_DAYS).toBeLessThanOrEqual(ACCESS_CODE_SHAPE.max_days);
    expect(R.groupCodeFor("A", rand)).toMatch(/^GROUP15/);
  });
});

describe("the Mac job", () => {
  const plan = (over: Record<string, unknown> = {}) => ({
    tiers: [
      { tier: 1, kinds: R.TIER_KINDS[1], enabled: true },
      { tier: 2, kinds: R.TIER_KINDS[2], enabled: true },
      { tier: 3, kinds: R.TIER_KINDS[3], enabled: false },
    ], known_domains: ["oldgroup.example"], waiting: 0, queued: 0, ...over,
  });
  function fakeApi(p = plan(), { toVerify = ["info@maplegrove.example"], codesDue = [{ id: "g1", code: "MAPLEG15AAA", label: "Time2Read group: Maple" }] } = {}) {
    const posts: any[] = [];
    return {
      posts,
      get: async (path: string) => path.startsWith("/t2r-groups/plan") ? p : path.startsWith("/t2r-groups/to-verify") ? { emails: toVerify } : path.startsWith("/t2r-groups/codes-due") ? { codes: codesDue } : {},
      post: async (_: string, body: any) => { posts.push(body); return body.op === "import" ? { recorded: body.rows.length } : body.op === "code" ? { live: body.ok } : body.op === "queue" ? { queued: 1 } : { recorded: 1, matched: 1 }; },
    };
  }
  const found = [{ org_name: "Maple Grove Homeschool Co-op", kind: "homeschool co-op", email: "info@maplegrove.example", source_url: "https://maplegrove.example/contact" }];

  it("the research brief asks only for tiers that are ON — never schools or districts while tier 3 is off", () => {
    const p = researchPrompt(plan());
    expect(p).toContain("homeschool co-op");
    expect(p).toContain("public library youth services");
    expect(p).not.toMatch(/Look ONLY for these kinds:[^\n]*school district/);
    expect(p).toContain("never a\nguessed pattern");
    expect(p).toContain("oldgroup.example");
  });

  it("NeverBounce gate: with no verdict, nothing is coded or queued as ready, and the run says so", async () => {
    const api = fakeApi(plan(), { codesDue: [] });
    const r = await runGroups({ live: true, now: TUESDAY, api, discover: async () => found, published: async () => true,
      verify: async () => ({ verdicts: [] }), codeTable: async () => ({ ok: true, codes: [] }) });
    expect(r.stops).toEqual([expect.stringMatching(/NO_NEVERBOUNCE_VERDICT/)]);
    expect(api.posts.some((p) => p.op === "verdicts")).toBe(false);
    expect(api.posts.some((p) => p.op === "code")).toBe(false);
  });

  it("an address its page does not show is never imported; a full run checks, codes and queues", async () => {
    const api = fakeApi();
    const made: any[] = [];
    const r = await runGroups({ live: true, now: TUESDAY, api,
      discover: async () => [...found, { ...found[0], org_name: "Unseen Co-op", email: "info@unseen.example", source_url: "https://unseen.example" }],
      published: async (row: any) => row.email !== "info@unseen.example",
      verify: async (emails: string[]) => ({ verdicts: emails.map((email) => ({ email, result: "valid" })) }),
      codeTable: async (spec: any) => { made.push(spec); return spec.op === "count" ? { ok: true, codes: [{ code: "MAPLEG15AAA", checkouts_started: 2 }] } : { ok: true, already: false }; } });
    expect(api.posts.find((p) => p.op === "import").rows.map((x: any) => x.email)).toEqual(["info@maplegrove.example"]);
    expect(made[0]).toEqual({ op: "create", code: "MAPLEG15AAA", trial_days: 15, label: "Time2Read group: Maple" });
    expect(r).toMatchObject({ imported: 1, verdicts: 1, codes: 1, usage: 1, queued: 1, stops: [] });
  });

  it("a network failure after NeverBounce (4 Dec) ends NAMED STOP [FETCH_FAILED] exit 75, and a retry repeats nothing", async () => {
    // A real undici failure: the connection is refused.
    const netErr = await fetch(`http://127.0.0.1:${await closedPort()}/`).then(() => null, (e) => e);
    expect(netErr?.cause?.code).toBe("ECONNREFUSED");
    const api = fakeApi();
    const post = api.post;
    let dropped = false;
    api.post = async (path: string, body: any) => { if (body.op === "verdicts" && !dropped) { dropped = true; throw netErr; } return post(path, body); };
    let checks = 0;
    const cache: Record<string, string> = {};
    const verify = async (emails: string[]) => ({ verdicts: emails.map((email) => { if (!cache[email]) { checks += 1; cache[email] = "valid"; } return { email, result: cache[email] }; }) });
    const run = () => runGroups({ live: true, now: TUESDAY, api, discover: async () => found, published: async () => true, verify,
      codeTable: async (spec: any) => spec.op === "count" ? { ok: true, codes: [] } : { ok: true, already: false } });
    const err = await run().then(() => null, (e) => e);
    const stop = stopFor(err);
    expect(stop.code).toBe(75);
    expect(stop.line).toMatch(/^NAMED STOP \[FETCH_FAILED\] /);
    expect(api.posts.some((p) => p.op === "code" || p.op === "queue")).toBe(false);
    // The retry: NeverBounce is not paid twice (cached), and the run completes.
    const r = await run();
    expect(checks).toBe(1);
    expect(r).toMatchObject({ verdicts: 1, codes: 1, queued: 1, stops: [] });
    // A refusal is not a network failure: it stays an ordinary red run.
    expect(stopFor(new Error("POST /t2r-groups → 500 boom")).code).toBe(1);
  });

  it("the real job, with Boss OS unreachable, prints NAMED STOP [FETCH_FAILED] and exits 75 (never 0, never a bare 'fetch failed')", async () => {
    const r = spawnSync(process.execPath, [join(root, "scripts/ops/t2r-groups.mjs"), "--live"], {
      env: { ...process.env, BOSS_PASSCODE: "test-not-a-passcode", BOSS_OS_ORIGIN: `http://127.0.0.1:${await closedPort()}` }, encoding: "utf8", timeout: 20000 });
    expect(r.status).toBe(75);
    expect(r.stderr).toMatch(/^NAMED STOP \[FETCH_FAILED\] a network call got no answer \(fetch failed; ECONNREFUSED\)/m);
  });

  it("a code that cannot be made is a NAMED STOP, and no group goes without its code", async () => {
    const api = fakeApi(plan({ waiting: RESEARCH_BELOW }));
    const r = await runGroups({ live: true, now: TUESDAY, api, discover: async () => { throw new Error("no research when full"); },
      verify: async () => ({ verdicts: [] }), codeTable: async () => ({ ok: false, why: "the key is not in the vault" }) });
    expect(r.stops).toContain("NAMED STOP [GROUP_CODE_NOT_MADE] the key is not in the vault; no group is written to without its own working code.");
    expect(api.posts.find((p) => p.op === "code")).toEqual({ op: "code", id: "g1", ok: false, detail: "the key is not in the vault" });
  });

  it("a full pipeline skips research and reports the fresh depth, never the research count", async () => {
    const api = fakeApi(plan({ queued: 29 }), { toVerify: [], codesDue: [] });
    let reads = 0;
    const get = api.get;
    api.get = async (path: string) => path === "/t2r-groups/plan"
      ? plan({ queued: ++reads === 1 ? 29 : 30 }) : get(path);
    const logs: string[] = [];
    const r = await runGroups({ live: true, now: TUESDAY, api,
      discover: async () => { throw new Error("must skip research"); },
      codeTable: async () => ({ ok: true, codes: [] }), log: (s: string) => logs.push(s) });
    expect(r).toMatchObject({ researched: 0, ready: 30 });
    expect(reads).toBe(2);
    expect(groupsOutputLine(r)).toBe("OUTPUT 30 groups ready to write to");
    expect(logs.some((s) => s.includes("research skipped"))).toBe(true);
  });

  it.each(["failed", "missing", "negative"])("an unreadable depth (%s) prints no census", async (mode) => {
    const api = fakeApi(plan({ queued: 29 }), { toVerify: [], codesDue: [] });
    let reads = 0;
    const get = api.get;
    api.get = async (path: string) => {
      if (path !== "/t2r-groups/plan") return get(path);
      if (++reads === 1) return plan({ queued: 29 });
      if (mode === "failed") throw new Error("offline");
      return mode === "missing" ? {} : plan({ queued: -1 });
    };
    const r = await runGroups({ live: true, now: TUESDAY, api, codeTable: async () => ({ ok: true, codes: [] }) });
    expect(r.ready).toBeNull();
    expect(groupsOutputLine(r)).toBeNull();
  });

  it("weekdays only, and is an installed local job", async () => {
    const api = fakeApi();
    expect(await runGroups({ live: true, now: SATURDAY, api, discover: async () => found })).toMatchObject({ researched: 0, stops: [] });
    expect(api.posts).toEqual([]);
    expect(INSTALLED_LOCAL_JOBS).toContain("t2r-groups.mjs");
    expect(readFileSync(join(root, "scripts/ops/install-agent-launchd.sh"), "utf8")).toContain('install_l_job com.seq.boss-t2r-groups "duty-run.sh t2r-groups.mjs -- npm run --silent t2r:groups -- --live"');
  });
});

describe("Monday's one line in Simone's email", () => {
  it("reads exactly as she asked, Mondays only, and says so when the counts did not load", () => {
    expect(R.weeklyLine({ emailed: 12, replied: 3, codesInUse: 2 })).toBe("Time-2-Read groups: 12 emailed, 3 replied, 2 codes in use");
    expect(R.weeklyLine({ emailed: 1, replied: 0, codesInUse: 1 })).toBe("Time-2-Read groups: 1 emailed, 0 replied, 1 code in use");
    expect(R.weeklyLine({ emailed: 0, replied: 0, codesInUse: null })).toBe("Time-2-Read groups: 0 emailed, 0 replied, codes in use not tracked yet");
    const s = t2rGroupsSectionFor({ t2rGroups: { line: "Time-2-Read groups: 4 emailed, 1 replied, 1 code in use" } }, MONDAY)!;
    expect(s.items[0].text).toBe("Time-2-Read groups: 4 emailed, 1 replied, 1 code in use");
    expect(t2rGroupsSectionFor({ t2rGroups: { line: "x" } }, TUESDAY)).toBeNull();
    expect(t2rGroupsSectionFor({}, MONDAY)!.items[0].text).toMatch(/did not load/);
  });
});

describe("a partner campaign's people are researched first (owner, 9 Nov 2026)", () => {
  it("keeps an address only when its cited page shows it; a person with none keeps their name, for a guess", async () => {
    const onPage = async (p: { email: string; source_url: string }) => p.source_url === "https://acme.example/press" && p.email === "dana.f@acme.example";
    const discover = async () => ({ domain: "acme.example", people: [
      { name: "Dana Fakename", email: "dana.f@acme.example", source_url: "https://acme.example/press" },
      { name: "Robin Sample", email: "robin@acme.example", source_url: "https://other.example/made-up" },
    ], seen: [{ name: "Kim Press", email: "kpress@acme.example", source_url: "https://acme.example/news" }] });
    const r = await personResearch({ id: "cmp_x", org: "Acme", domain: null, brand: "Time2Read", people: [{ name: "Dana Fakename", title: "" }, { name: "Robin Sample", title: "" }] }, { discover, onPage });
    expect(r.people).toEqual([{ name: "Dana Fakename", title: "", email: "dana.f@acme.example", source_url: "https://acme.example/press" }, { name: "Robin Sample", title: "" }]);
    expect(r.seen).toEqual([]);
    expect(r.domain).toBe("acme.example");
  });
});
