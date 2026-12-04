import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROSTER, businessKit, kitProblems, syncScorecard, seatOf, loopDutyOf, loopScriptOf } from "../src/shared/boss/businesses/roster.mjs";
import { EMPLOYEE_BRAINS } from "../src/shared/boss/brains/brain.mjs";
import { EMPLOYEE_LOCAL_PARTS } from "../scripts/ops/notify.mjs";
import { seatByAddress } from "../src/shared/boss/intake/mail.mjs";
import { BUSINESS_SLUGS } from "../src/shared/boss/brains/brain.mjs";
import { shapeProblems } from "../src/shared/boss/scorecard/scorecard.mjs";
import { main, siteUp } from "../scripts/ops/business-loops.mjs";

const repo = join(__dirname, "..");
const sites = JSON.parse(readFileSync(join(repo, "src/shared/boss/searchReadiness/sites.json"), "utf8")).grid_repos;
const scorecard = JSON.parse(readFileSync(join(repo, "src/shared/boss/scorecard/manifest.json"), "utf8"));
const team = ["Simone", "Camille", "Danielle", "Monique", "Imani", "Kendra", "Toni", "Zora", "Noelle"];
/** Seats (id, name) and local_job duties (id, final owner, local_job) as the migrations leave them. */
const migrationSql = readdirSync(join(repo, "migrations")).filter((f) => f.endsWith(".sql")).sort()
  .map((f) => readFileSync(join(repo, "migrations", f), "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n"));
const seats = migrationSql.flatMap((sql) => [...sql.matchAll(/INSERT(?: OR IGNORE)? INTO employees[\s\S]*?;/g)]
  .flatMap((b) => [...b[0].matchAll(/\(\s*'(emp_[a-z0-9_]+)',\s*'[a-z]+',\s*'([^']+)'/g)].map((m) => ({ id: m[1]!, name: m[2]! }))));
/** The final owner of each duty: its INSERT tuple, then any later UPDATE … employee_id (the seat validator's replay). */
const owners = new Map<string, string>();
for (const sql of migrationSql) {
  for (const m of sql.matchAll(/'(duty_[a-z0-9_]+)'\s*,\s*'[^']*'\s*,\s*'(emp_[a-z0-9_]+)'/g)) owners.set(m[1]!, m[2]!);
  for (const m of sql.matchAll(/UPDATE standing_duties[\s\S]{0,400}?employee_id\s*=\s*'(emp_[a-z0-9_]+)'[\s\S]{0,300}?WHERE id\s*=\s*'(duty_[a-z0-9_]+)'/g)) owners.set(m[2]!, m[1]!);
}
const duties = migrationSql.flatMap((sql) => sql.split(";").filter((st) => /INTO standing_duties/.test(st))
  .flatMap((st) => [...st.matchAll(/\(\s*'(duty_[a-z0-9_]+)'/g)].map((m) => ({ id: m[1]!, owner: owners.get(m[1]!) ?? "", localJob: /json_object\(\s*'local_job',\s*'([^']+)'/.exec(st)?.[1] ?? null }))));
const env = (rows = scorecard.rows, extraFiles: string[] = [], over: object = {}) => ({
  brainSlugs: BUSINESS_SLUGS, scorecardRows: rows, gridSites: sites, otherNames: team, seats, duties,
  fileExists: (p: string) => extraFiles.includes(p) || existsSync(join(repo, p)),
  ...over,
});
/** The fake business seated and given its loop, as its migration would. */
const fakeSeated = (rows: unknown[]) => env(rows, ["docs/businesses/fake-candles.md", "scripts/ops/business-loop-fake-candles.mjs"], {
  seats: [...seats, { id: "emp_biz_fake_candles", name: "Odessa" }],
  duties: [...duties, { id: "duty_business_loop_fake_candles", owner: "emp_biz_fake_candles", localJob: "business-loop-fake-candles.mjs" }],
});

const fake = {
  key: "fake-candles", name: "Fake Candles", brain: "spry",
  owner: { name: "Odessa", title: "General Manager, Fake Candles" },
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
    expect(before.some((p) => p.includes("Odessa is not seated (no employee emp_biz_fake_candles"))).toBe(true);
    expect(before.some((p) => p.includes("no daily loop duty duty_business_loop_fake_candles"))).toBe(true);
    expect(before.some((p) => p.includes("no loop script at scripts/ops/business-loop-fake-candles.mjs"))).toBe(true);
    // businesses:sync writes the row (and the playbook stub); then the kit is whole.
    const synced = syncScorecard(scorecard, roster, "2026-12-04");
    expect(shapeProblems(synced)).toEqual([]);
    expect(kitProblems(roster, fakeSeated(synced.rows))).toEqual([]);
    const kit = businessKit(roster, sites).find((k) => k.key === "fake-candles")!;
    expect(kit.owner).toEqual({ name: "Odessa", title: "General Manager, Fake Candles" });
    expect(kit.brain).toBe("spry");
    expect(kit.seat).toBe("emp_biz_fake_candles");
    expect(kit.loop).toMatchObject({ duty: "duty_business_loop_fake_candles", script: "business-loop-fake-candles.mjs" });
    expect(kit.loop.signals).toContainEqual({ kind: "site_up", domain: "time-2-read.com" });
    expect(kit.loop.signals).toContainEqual({ kind: "scorecard", row: "fake-candles-signups" });
    expect(kit.scorecard).toEqual(["fake-candles-signups"]);
    expect(kit.playbook).toBe("docs/businesses/fake-candles.md");
    expect(synced.rows.find((r: { id: string }) => r.id === "fake-candles-signups")!).toMatchObject({ kit: "fake-candles", owner: "Odessa · the daily business loop", jobs: [] });
  });

  it("refuses a West Peek name, a taken name, an unknown brain, a money row and a loop that reads nothing", () => {
    const bad = (over: object) => kitProblems([{ ...fake, ...over }], fakeSeated(syncScorecard(scorecard, [fake]).rows));
    expect(bad({ owner: { name: "Parker", title: "x" } }).join()).toMatch(/starts with P or W/);
    expect(bad({ owner: { name: "Simone", title: "x" } }).join()).toMatch(/already taken/);
    expect(bad({ brain: "personal" }).join()).toMatch(/not a business brain/);
    expect(bad({ scorecard: { rows: ["spry-kdp"] } }).join()).toMatch(/judges money/);
    expect(bad({ grid: [], scorecard: { rows: [] } }).join()).toMatch(/no activity scorecard row/);
    // A seat under another name, or a loop owned by someone else, is named.
    const wrongSeat = fakeSeated(syncScorecard(scorecard, [fake]).rows);
    wrongSeat.seats = wrongSeat.seats.map((x) => (x.id === "emp_biz_fake_candles" ? { ...x, name: "Odile" } : x));
    expect(kitProblems([fake], wrongSeat).join()).toMatch(/seat emp_biz_fake_candles is named Odile/);
    const wrongOwner = fakeSeated(syncScorecard(scorecard, [fake]).rows);
    wrongOwner.duties = wrongOwner.duties.map((d) => (d.id === "duty_business_loop_fake_candles" ? { ...d, owner: "emp_chief" } : d));
    expect(kitProblems([fake], wrongOwner).join()).toMatch(/owned by emp_chief, not emp_biz_fake_candles/);
  });
});

describe("the five owners are real employees (seat, loop, address, brain, portrait)", () => {
  it("each is seated under her roster name and owns her own business's loop, which runs her own script", () => {
    for (const e of ROSTER) {
      expect(seats.filter((x) => x.id === seatOf(e))).toEqual([{ id: seatOf(e), name: e.owner.name }]);
      expect(duties.find((d) => d.id === loopDutyOf(e))).toEqual({ id: loopDutyOf(e), owner: seatOf(e), localJob: loopScriptOf(e) });
      expect(readFileSync(join(repo, "scripts/ops", loopScriptOf(e)), "utf8")).toContain(`"--business", "${e.key}"`);
    }
    // The old shared duty is gone: one run never vouches for five businesses.
    expect(duties.some((d) => d.id === "duty_business_loops")).toBe(false);
  });

  it("her mail to <name>@ reaches that seat, and each seat reads only her own business's brain", () => {
    const roster = seats.map((x) => ({ ...x, role: "x", lane: "ops" as const }));
    for (const e of ROSTER) {
      const local = e.owner.name.toLowerCase();
      expect(EMPLOYEE_LOCAL_PARTS).toContain(local);
      expect(seatByAddress(`${local}@sequoiataylor.com`, roster)?.id).toBe(seatOf(e));
      expect(EMPLOYEE_BRAINS[seatOf(e) as keyof typeof EMPLOYEE_BRAINS]).toEqual([e.brain]);
    }
  });

  it("each has a casting line and a portrait in the existing style, marked as AI-generated", () => {
    const dir = join(repo, "src/client/public/employees-boss");
    const casting = JSON.parse(readFileSync(join(dir, "CASTING.json"), "utf8")).cast;
    const manifest = JSON.parse(readFileSync(join(dir, "MANIFEST.json"), "utf8"));
    for (const e of ROSTER) {
      expect(casting.find((c: { name: string }) => c.name === e.owner.name)).toMatchObject({ role: e.owner.title });
      const file = `${e.owner.name.toLowerCase()}.jpg`;
      expect(existsSync(join(dir, file))).toBe(true);
      expect(JSON.stringify(manifest)).toContain(file);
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
    expect((written.business_status as { text: string }[])[0]!.text).toMatch(/^Celeste · We Keep You Spry: wekeepyouspry.com up · .*2 requests in 28 days/);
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
    expect(written.businesses).toEqual([{ key: "wkys:up:wekeepyouspry.com", text: "Celeste · We Keep You Spry: wekeepyouspry.com answers 503 (was fine)." }]);
  });

  it("an unknown business is refused by name", async () => {
    const { d } = deps();
    expect(await main(["--business", "nope"], d)).toBe(2);
  });
});
