import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROSTER, GROWTH_OWNER, businessKit, kitProblems, kitFor, syncScorecard, seatOf, loopDutyOf, loopScriptOf, teamFromBrain, ownersOffTeam } from "../src/shared/boss/businesses/roster.mjs";
import { EMPLOYEE_BRAINS } from "../src/shared/boss/brains/brain.mjs";
import { EMPLOYEE_LOCAL_PARTS } from "../scripts/ops/notify.mjs";
import { holdForOffDesk, offDesk, replyBody, routeToSeat } from "../src/shared/boss/intake/mail.mjs";
import { BUSINESS_SLUGS } from "../src/shared/boss/brains/brain.mjs";
import { shapeProblems } from "../src/shared/boss/scorecard/scorecard.mjs";
import { main, siteUp } from "../scripts/ops/business-loops.mjs";

const repo = join(__dirname, "..");
const sites = JSON.parse(readFileSync(join(repo, "src/shared/boss/searchReadiness/sites.json"), "utf8")).grid_repos;
const scorecard = JSON.parse(readFileSync(join(repo, "src/shared/boss/scorecard/manifest.json"), "utf8"));
/** Seats (id, name) and local_job duties (id, final owner, local_job) as the migrations leave them. */
const migrationSql = readdirSync(join(repo, "migrations")).filter((f) => f.endsWith(".sql")).sort()
  .map((f) => readFileSync(join(repo, "migrations", f), "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n"));
const seats = migrationSql.flatMap((sql) => [...sql.matchAll(/INSERT(?: OR IGNORE)? INTO employees[\s\S]*?;/g)]
  .flatMap((b) => [...b[0].matchAll(/\(\s*'(emp_[a-z0-9_]+)',\s*'[a-z]+',\s*'([^']+)'/g)].map((m) => ({ id: m[1]!, name: m[2]! }))));
/** Seats a later migration merged or retired (WHERE id = '…' or WHERE id IN ('…', …)): no longer on the team. */
const gone = new Set(migrationSql.flatMap((sql) => [...sql.matchAll(/UPDATE employees SET[^;]*?status\s*=\s*'retired'[^;]*?WHERE id\s*(?:=|IN)\s*\(?([^;)]*)/g)]
  .flatMap((m) => [...m[1]!.matchAll(/'(emp_[a-z0-9_]+)'/g)].map((x) => x[1]!))));
/** The current Boss OS team as the migrations leave it: every seat, minus the merged and retired ones. */
const team = seats.filter((x) => !gone.has(x.id));
/** The final owner of each duty: its INSERT tuple, then any later UPDATE … employee_id (the seat validator's replay). */
const owners = new Map<string, string>();
for (const sql of migrationSql) {
  for (const m of sql.matchAll(/'(duty_[a-z0-9_]+)'\s*,\s*'[^']*'\s*,\s*'(emp_[a-z0-9_]+)'/g)) owners.set(m[1]!, m[2]!);
  for (const m of sql.matchAll(/UPDATE standing_duties[\s\S]{0,400}?employee_id\s*=\s*'(emp_[a-z0-9_]+)'[\s\S]{0,300}?WHERE id\s*=\s*'(duty_[a-z0-9_]+)'/g)) owners.set(m[2]!, m[1]!);
}
const duties = migrationSql.flatMap((sql) => sql.split(";").filter((st) => /INTO standing_duties/.test(st))
  .flatMap((st) => [...st.matchAll(/\(\s*'(duty_[a-z0-9_]+)'/g)].map((m) => ({ id: m[1]!, owner: owners.get(m[1]!) ?? "", localJob: /json_object\(\s*'local_job',\s*'([^']+)'/.exec(st)?.[1] ?? null }))));
const env = (rows = scorecard.rows, extraFiles: string[] = [], over: object = {}) => ({
  brainSlugs: BUSINESS_SLUGS, scorecardRows: rows, gridSites: sites, team, duties,
  fileExists: (p: string) => extraFiles.includes(p) || existsSync(join(repo, p)),
  ...over,
});
/** The fake business given its loop (owned by Noelle's seat), as its migration would. */
const fakeSeated = (rows: unknown[]) => env(rows, ["docs/businesses/fake-candles.md", "scripts/ops/business-loop-fake-candles.mjs"], {
  duties: [...duties, { id: "duty_business_loop_fake_candles", owner: "emp_growth", localJob: "business-loop-fake-candles.mjs" }],
});

const fake = {
  key: "fake-candles", name: "Fake Candles", brain: "spry",
  owner: GROWTH_OWNER,
  grid: ["Time-2-Read"],
  scorecard: { newRow: {
    id: "fake-candles-signups", initiative: "Fake Candles sign-ups", result: "Sign-ups, then repeat visitors", business: "spry",
    first: { label: "sign-ups a week", by: 30, floor: { op: ">=", value: 1 }, reader: "d1", params: { db: "boss-os", sql: "SELECT 1 AS n" } },
    real: { label: "sign-ups a week", by: 60, floor: { op: ">=", value: 3 }, reader: "d1", params: { db: "boss-os", sql: "SELECT 1 AS n" } },
    versionB: { text: "A different first page for the sign-up." },
  } },
};

describe("the business kit (one roster entry per business)", () => {
  it("every business on the real roster has all five parts and the manifest is in step", () => {
    expect(ROSTER.map((e) => e.key)).toEqual(["wkys", "time-2-read", "industry-guides", "youtube", "kdp"]);
    expect(kitProblems(ROSTER, env())).toEqual([]);
    expect(syncScorecard(scorecard, ROSTER)).toEqual(scorecard);
    expect(shapeProblems(scorecard)).toEqual([]);
  });

  it("adding a business is ONE entry: owner, brain, daily loop, scorecard row and playbook all appear", () => {
    const roster = [...ROSTER, fake];
    // Before sync: the entry alone names what is missing, by name.
    const before = kitProblems(roster, env());
    expect(before.some((p) => p.includes("fake-candles-signups is not in the manifest"))).toBe(true);
    expect(before.some((p) => p.includes("no playbook at docs/businesses/fake-candles.md"))).toBe(true);
    expect(before.some((p) => p.includes("no daily loop duty duty_business_loop_fake_candles"))).toBe(true);
    expect(before.some((p) => p.includes("no loop script at scripts/ops/business-loop-fake-candles.mjs"))).toBe(true);
    // businesses:sync writes the row (and the playbook stub); then the kit is whole.
    const synced = syncScorecard(scorecard, roster, "2026-12-04");
    expect(shapeProblems(synced)).toEqual([]);
    expect(kitProblems(roster, fakeSeated(synced.rows))).toEqual([]);
    const kit = businessKit(roster, sites).find((k) => k.key === "fake-candles")!;
    expect(kit.owner).toEqual({ seat: "emp_growth", name: "Noelle", title: "Growth Director" });
    expect(kit.brain).toBe("spry");
    expect(kit.seat).toBe("emp_growth");
    expect(kit.loop).toMatchObject({ duty: "duty_business_loop_fake_candles", script: "business-loop-fake-candles.mjs" });
    expect(kit.loop.signals).toContainEqual({ kind: "site_up", domain: "time-2-read.com" });
    expect(kit.loop.signals).toContainEqual({ kind: "scorecard", row: "fake-candles-signups" });
    expect(kit.scorecard).toEqual(["fake-candles-signups"]);
    expect(kit.playbook).toBe("docs/businesses/fake-candles.md");
    expect(synced.rows.find((r: { id: string }) => r.id === "fake-candles-signups")!).toMatchObject({ kit: "fake-candles", owner: "Noelle · the daily business loop", jobs: [] });
  });

  it("refuses an owner who is not on the current team, an unknown brain, a money row and a loop that reads nothing", () => {
    const bad = (over: object) => kitProblems([{ ...fake, ...over }], fakeSeated(syncScorecard(scorecard, [fake]).rows));
    // A new name is a new hire, which she ruled out (4 Dec 2026): the owner must already be on the team.
    expect(bad({ owner: { seat: "emp_biz_fake_candles", name: "Odessa", title: "General Manager, Fake Candles" } }).join())
      .toMatch(/owner Odessa \(emp_biz_fake_candles\) is not on the current Boss OS team/);
    // A retired seat is not on the team, even under its old name.
    expect(seats.some((x) => x.id === "emp_biz_wkys")).toBe(true);
    expect(bad({ owner: { seat: "emp_biz_wkys", name: seats.find((x) => x.id === "emp_biz_wkys")!.name, title: "x" } }).join())
      .toMatch(/\(emp_biz_wkys\) is not on the current Boss OS team/);
    expect(bad({ owner: { seat: "emp_growth", name: "Simone", title: "x" } }).join()).toMatch(/seat emp_growth is Noelle, the roster says Simone/);
    expect(bad({ owner: { name: "Noelle", title: "Growth Director" } }).join()).toMatch(/an owner needs a seat, a name and a title/);
    expect(bad({ brain: "personal" }).join()).toMatch(/not a business brain/);
    expect(bad({ scorecard: { rows: ["spry-kdp"] } }).join()).toMatch(/judges money/);
    expect(bad({ grid: [], scorecard: { rows: [] } }).join()).toMatch(/no activity scorecard row/);
    // A loop owned by someone else is named.
    const wrongOwner = fakeSeated(syncScorecard(scorecard, [fake]).rows);
    wrongOwner.duties = wrongOwner.duties.map((d) => (d.id === "duty_business_loop_fake_candles" ? { ...d, owner: "emp_chief" } : d));
    expect(kitProblems([fake], wrongOwner).join()).toMatch(/owned by emp_chief, not emp_growth/);
  });
});

describe("every business folds into Noelle (her ruling 4 Dec 2026)", () => {
  it("every owner is Noelle on her existing seat, and owns its loop, which runs its own script", () => {
    for (const e of ROSTER) {
      expect(e.owner).toEqual({ seat: "emp_growth", name: "Noelle", title: "Growth Director" });
      expect(team.filter((x) => x.id === seatOf(e))).toEqual([{ id: "emp_growth", name: "Noelle" }]);
      expect(duties.find((d) => d.id === loopDutyOf(e))).toEqual({ id: loopDutyOf(e), owner: "emp_growth", localJob: loopScriptOf(e) });
      expect(readFileSync(join(repo, "scripts/ops", loopScriptOf(e)), "utf8")).toContain(`"--business", "${e.key}"`);
    }
    expect(duties.some((d) => d.id === "duty_business_loops")).toBe(false);
  });

  it("the five 0392 seats are retired by an additive migration, never deleted, and no longer send or read a brain", () => {
    const retired = ["emp_biz_wkys", "emp_biz_time_2_read", "emp_biz_industry_guides", "emp_biz_youtube", "emp_biz_kdp"];
    for (const id of retired) {
      expect(seats.some((x) => x.id === id)).toBe(true);
      expect(gone.has(id)).toBe(true);
      expect(Object.keys(EMPLOYEE_BRAINS)).not.toContain(id);
    }
    const all = migrationSql.join("\n");
    expect(all).not.toMatch(/DELETE FROM employees/i);
    expect(all).not.toMatch(/DELETE FROM standing_duties[^;]*business_loop/i);
    // The 0394 re-own never touches `suspended`: YouTube stays suspended live, the others keep running.
    const fold = readFileSync(join(repo, "migrations/0394_boss_business_kit_folds_into_noelle.sql"), "utf8");
    expect(fold.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")).not.toMatch(/suspended/);
    // A retired seat sends nothing: the senders list is the current team only.
    const names = seats.filter((x) => retired.includes(x.id)).map((x) => x.name.toLowerCase());
    expect(names).toHaveLength(5);
    for (const n of names) expect(EMPLOYEE_LOCAL_PARTS).not.toContain(n);
  });

  it("every owner is on the team brain's Boss OS list; an unknown name fails; an unread brain is UNREAD, never a pass", () => {
    const brain = "# Who's who\n\n## Boss OS — 9 employees\n\n| Name | Title |\n|---|---|\n| **Simone** | Chief of Staff |\n| **Noelle** | Growth Director |\n\n## West Peek OS\n\n| **Wren** | Chief of Staff |\n";
    expect(teamFromBrain(brain)).toEqual(["Simone", "Noelle"]);
    expect(ownersOffTeam(ROSTER, teamFromBrain(brain))).toEqual([]);
    expect(ownersOffTeam([{ ...fake, key: "x", owner: { seat: "emp_x", name: "Odessa", title: "t" } }], teamFromBrain(brain)))
      .toEqual(["business x: owner Odessa is not on the team brain's Boss OS list"]);
    // West Peek OS names never count as Boss OS team.
    expect(ownersOffTeam([{ ...fake, key: "x", owner: { seat: "emp_x", name: "Wren", title: "t" } }], teamFromBrain(brain))).toHaveLength(1);
    for (const unread of [null, "", "# Who's who\n\nnothing here", "## Boss OS\n\nno table"]) {
      expect(teamFromBrain(unread)).toBeNull();
      expect(ownersOffTeam(ROSTER, teamFromBrain(unread))).toEqual(["UNREAD: the team brain could not be read, so no owner was checked"]);
    }
  });
});

describe("the daily business loop (Rule 0, outages)", () => {
  const rows = scorecard.rows;
  const deps = (over: object = {}) => {
    const written: Record<string, unknown[]> = {};
    return {
      written,
      d: {
        roster: [ROSTER[0]], sites, rows,
        fetch: async () => new Response("ok", { status: 200 }),
        readMetric: async () => ({ raw: 2, error: null }),
        readLeads: async () => ({ ok: true, current: 2, previous: 0 }),
        ctx: {}, loadState: () => ({}), saveState: () => {},
        toMorning: (section: string, add: { lines: unknown[] }) => { written[section] = add.lines; return true; },
        ...over,
      },
    };
  };

  it("a normal run writes one status line per business and exits 0", async () => {
    const { d, written } = deps();
    expect(await main(["--auto"], d)).toBe(0);
    expect((written.business_status as { text: string }[])[0]!.text).toMatch(/^Noelle · We Keep You Spry: wekeepyouspry.com up · .*2 requests in 28 days/);
    expect(written.businesses).toEqual([]);
  });

  it("every source failing is NAMED STOP exit 2, never a quiet day, and says the business could not be read", async () => {
    const { d, written } = deps({
      fetch: async () => { throw new Error("network down"); },
      readMetric: async () => ({ raw: null, error: "NAMED STOP [SOURCE_FAILED] key refused" }),
      readLeads: async () => { throw new Error("Cloudflare refused"); },
    });
    expect(await main(["--auto"], d)).toBe(2);
    expect(JSON.stringify(written.businesses)).toMatch(/BUSINESS_UNREAD/);
    expect(JSON.stringify(written.business_status)).toMatch(/not read/);
    expect(JSON.stringify(written.business_status)).not.toMatch(/ up /);
  });

  it("a site that went down since yesterday is one morning line; a site that answers 5xx is down, an unanswered one is not read", async () => {
    expect((await siteUp("x.test", async () => new Response("", { status: 503 }))).state).toBe("alert");
    expect((await siteUp("x.test", async () => { throw new Error("ECONNRESET"); })).state).toBe("stop");
    const { d, written } = deps({ fetch: async () => new Response("", { status: 503 }), loadState: () => ({ "wkys:up:wekeepyouspry.com": "ok" }) });
    await main(["--auto"], d);
    expect(written.businesses).toEqual([{ key: "wkys:up:wekeepyouspry.com", text: "Noelle · We Keep You Spry: wekeepyouspry.com answers 503 (was fine)." }]);
  });

  it("says what it owed: every reading is work, so one that failed leaves the run short", async () => {
    const said: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((l: string) => void said.push(String(l)));
    try {
      const { d } = deps({ readLeads: async () => ({ ok: false, why: "Cloudflare refused" }) });
      await main(["--auto"], d);
    } finally { log.mockRestore(); }
    const owed = said.find((l) => l.startsWith("OWED "))!;
    const done = said.find((l) => l.startsWith("OUTPUT "))!;
    expect(Number(owed.split(" ")[1])).toBeGreaterThan(Number(done.split(" ")[1]));
  });

  it("an unknown business is refused by name", async () => {
    const { d } = deps();
    expect(await main(["--business", "nope"], d)).toBe(2);
  });
});

describe("work for a folded or off desk goes to Simone with a note (holdForOffDesk)", () => {
  const seat = (id: string, name: string, role: string) => ({ id, name, role, lane: "ops" as const });
  const roster = [seat("emp_chief", "Simone", "Chief of Staff"), seat("emp_growth", "Noelle", "Director of Growth"), seat("emp_repo", "Danielle", "Technical Program Manager")];
  const merged = [{ name: "Odessa", into_id: "emp_growth" }];
  const mapWith = (status: string) => ({ agents: [{ name: "Noelle", role: "Growth", status, until: null, trigger: "she switches Noelle on" }] });
  const go = (text: string, to: string, status = "off") =>
    holdForOffDesk(routeToSeat(text, roster, to)!, { to, text, roster, merged, map: mapWith(status) });

  it("a folded desk's address, while Noelle is off: Simone holds it, the note names both desks", () => {
    const r = go("subject\nplease look", "odessa@sequoiataylor.com");
    expect(r).toMatchObject({ outcome: "DEFAULTED", held: "emp_growth", folded: "Odessa", tag: null });
    expect(r.seat.id).toBe("emp_chief");
    expect(r.why).toBe("Sent to odessa@sequoiataylor.com, which was Odessa's desk; it folded into Noelle (Director of Growth). Noelle is off until you switch her on, so Simone (Chief of Staff) has it, with this note; nothing waits on Noelle.");
    expect(replyBody(r, roster, "subject").split("\n")[0]).toBe("Simone has it.");
  });

  it("a folded desk's #tag reaches Noelle once she is live, and is no longer 'unrecognised'", () => {
    const r = go("#odessa post this", "boss@sequoiataylor.com", "live");
    expect(r).toMatchObject({ outcome: "ROUTED", tag: "#noelle", folded: "Odessa", unknownTags: [] });
    expect(r.seat.id).toBe("emp_growth");
  });

  it("#noelle, noelle@ and 'Noelle, …' while she is off all go to Simone; a live desk and an unknown tag are untouched", () => {
    for (const [text, to] of [["#noelle post", "boss@sequoiataylor.com"], ["hi\nplease post", "noelle@sequoiataylor.com"], ["Noelle, post this\nthanks", "boss@sequoiataylor.com"]]) {
      const r = go(text!, to!);
      expect(r.seat.id).toBe("emp_chief");
      expect(r.held).toBe("emp_growth");
      expect(r.why).toContain("Noelle is off until you switch her on, so Simone (Chief of Staff) has it");
    }
    expect(go("#danielle fix it", "boss@sequoiataylor.com")).toEqual(routeToSeat("#danielle fix it", roster, "boss@sequoiataylor.com"));
    expect(go("#zelda hi", "boss@sequoiataylor.com")).toEqual(routeToSeat("#zelda hi", roster, "boss@sequoiataylor.com"));
    expect(go("#noelle post", "boss@sequoiataylor.com", "live").seat.id).toBe("emp_growth");
  });

  it("the real map today has Noelle off, and a smart worker who is not on the map is never held", () => {
    expect(offDesk("Noelle")).toMatch(/^off\b/);
    expect(offDesk("Danielle")).toBeNull();
    expect(offDesk("Kendra")).toBeNull();
  });
});

describe("each business loop's cloud job is given the keys its own readings need", () => {
  const schedule = JSON.parse(readFileSync(join(repo, "src/shared/boss/schedule/manifest.json"), "utf8"));
  const loops = ROSTER.flatMap((e) => {
    const row = schedule.rows.find((r: { id: string }) => r.id === `business-loop-${e.key}`);
    return row ? [{ e, secrets: row.trigger.secrets as string[] }] : [];
  });

  it("finds every loop row and at least one reading that needs its own key", () => {
    expect(loops.length).toBeGreaterThanOrEqual(5);
    expect(loops.flatMap(({ e }) => keysNeeded(e)).length).toBeGreaterThan(0);
  });

  it.each(loops.map((l) => [l.e.key, l] as const))("%s", (_key, { e, secrets }) => {
    expect(keysNeeded(e).filter((k) => !secrets.includes(k))).toEqual([]);
  });

  // The names of the keys a loop's readings ask for: a site's request source and a scorecard row's reader.
  function keysNeeded(entry: (typeof ROSTER)[number]): string[] {
    return kitFor(entry, sites).loop.signals.flatMap((s: { kind: string; domain?: string; row?: string }) => {
      const source = s.kind === "leads" ? sites.find((x: { domain: string }) => x.domain === s.domain)?.lead_source
        : s.kind === "scorecard" ? scorecard.rows.find((r: { id: string }) => r.id === s.row)?.first : null;
      return source?.params?.key ? [source.params.key as string] : [];
    });
  }
});
