/**
 * THE ONE BUSINESS MAP (her yes to the redo plan, 4 Dec 2026, item 7). src/shared/boss/business-map.json is
 * the only place her screens and emails read whether a business runs:
 *   - the morning email (morningSections.mjs pausedSections, your-day.mjs map cards),
 *   - the growth dashboard (growth/scoreboard.mjs, routes/growth.ts),
 *   - the Schedule page (Schedule.tsx businessWords / notLiveLines);
 * and scripts/brains/map-check.mjs holds it to the brains (PASS / DRIFT / UNREAD, never PASS unread).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUSINESS_MAP, findEntry, mapDecisionSettled, mapEntries, mapLinesFor, pausedBy, pausedReason, reasonOf } from "../src/shared/boss/businessMap.mjs";
import { MORNING_SECTION_SPECS, pausedSections } from "../src/shared/boss/mail/morningSections.mjs";
import { summarize } from "../src/shared/boss/growth/scoreboard.mjs";
import { buildDay } from "../scripts/ops/your-day.mjs";
import { businessWords, notLiveLines } from "../src/client/boss/pages/Schedule";
import { checkMap, brainsNamed } from "../scripts/brains/map-check.mjs";
import SCHEDULE from "../src/shared/boss/schedule/manifest.json";
import SCORECARD from "../src/shared/boss/scorecard/manifest.json";

const clone = () => JSON.parse(JSON.stringify(BUSINESS_MAP));
const withStatus = (key: string, status: string) => {
  const m = clone();
  const all = [...m.businesses, ...m.businesses.flatMap((b: any) => b.units ?? [])];
  all.find((e: any) => e.key === key).status = status;
  return m;
};

describe("the map covers everything that reads it", () => {
  it("every Schedule business, scoreboard business and business-bound morning section is on the map", () => {
    for (const b of (SCHEDULE as any).businesses) expect(findEntry(b.key), b.key).not.toBeNull();
    for (const r of (SCHEDULE as any).rows) expect(findEntry(r.business), `${r.id} → ${r.business}`).not.toBeNull();
    for (const b of (SCORECARD as any).scoreboard.businesses) expect(findEntry(b.key), b.key).not.toBeNull();
    const bound = MORNING_SECTION_SPECS.filter((s: any) => s.business);
    expect(bound.length).toBeGreaterThanOrEqual(3);
    for (const s of bound) expect(findEntry((s as any).business), s.name).not.toBeNull();
  });

  it("every entry not live says until when or what, and every ruling carries its brain, day and words", () => {
    const entries = mapEntries();
    expect(entries.length).toBeGreaterThan(20);
    for (const e of entries) {
      expect(BUSINESS_MAP.statuses).toContain(e.status);
      if (e.status !== "live") expect(Boolean(e.until || e.trigger), e.key).toBe(true);
      if (e.ruling) expect(e.ruling.brain && /^\d{4}-\d{2}-\d{2}$/.test(e.ruling.date) && e.ruling.words.length > 10, e.key).toBe(true);
    }
  });

  it("holds the 5 Dec truth: the growth pause is lifted, Wren and Walker are West Peek OS agents off until 11 Dec", () => {
    const spry = findEntry("spry") as any;
    expect(spry.growthPaused).toBeUndefined();
    expect(spry.ruling).toMatchObject({ brain: "spry", date: "2026-12-05" });
    for (const name of ["Wren", "Walker"]) {
      expect(findEntry(name), name).toMatchObject({ kind: "agent", status: "off", until: "2026-12-11", system: "west-peek-os" });
    }
  });

  it("a paused business's Scorecard rows are held, named, never judged (brokerage, How We Know, Whisper Almanac)", () => {
    for (const id of ["brokerage-prospect-emails", "brokerage-deal-matches", "how-we-know-youtube", "whisper-almanac-youtube"]) {
      expect(pausedBy("scorecard", id)?.line, id).toMatch(/^SKIPPED \[PAUSED_BY_OWNER\] /);
    }
    expect(pausedBy("scorecard", "fund-lp-drip")).toBeNull();
  });

  it("holds her rulings: brokerage paused until after the first Friday in January (16 Dec), KET parked, Noelle off with no date (she launches her when she is ready, 11 Dec), security off", () => {
    expect(findEntry("brokerage")).toMatchObject({ status: "paused", until: "2027-01-04" });
    expect(findEntry("brokerage")!.trigger).toMatch(/after the first fri in Jan/); // her words 16 Dec 2026
    expect(findEntry("8Raise")!.key).toBe("brokerage");
    expect(findEntry("ket")).toMatchObject({ status: "parked", until: "2027-02-01" });
    expect(findEntry("noelle")).toMatchObject({ status: "off", until: null }); // her words 11 Dec 2026: "then i can just launch her when im ready"
    expect(findEntry("security-redo")).toMatchObject({ status: "off" });
    expect(findEntry("how-we-know")!.status).toBe("paused");
    expect(findEntry("whisper-almanac")!.status).toBe("paused");
    expect(pausedReason("west-peek-ventures")).toBeNull();
    // A key nobody put on the map is never quietly live.
    expect(pausedReason("a-business-nobody-mapped")).toBe("not on the business map");
    expect(reasonOf({ status: "off", until: null, trigger: "she switches it on" } as any)).toBe("— she switches it on");
    expect(reasonOf({ status: "paused", until: null, trigger: "until she says" } as any)).toBe("until she says");
  });
});

describe("the readers take the map's word, with nothing hard-coded beside it", () => {
  it("no reader keeps a status of its own (the grep, as a test)", () => {
    expect(readFileSync("src/shared/boss/scorecard/manifest.json", "utf8")).not.toMatch(/"paused"\s*:/);
    expect(readFileSync("src/shared/boss/mail/morningSections.mjs", "utf8")).not.toMatch(/paused:\s*"/);
    const growth = readFileSync("src/worker/boss/routes/growth.ts", "utf8");
    expect(growth).not.toMatch(/b\.paused|entry\?\.paused|"paused for now"/);
    expect(growth).toMatch(/paused: pausedReason\(b\.key\)/);
    expect(readFileSync("src/client/boss/pages/Schedule.tsx", "utf8")).toMatch(/businessWords\(r\.business\)/);
  });

  it("morning email: the brokerage sections go while the map holds it paused and come back the day it says live", () => {
    // growth_daily is Noelle's daily check (16 Dec 2026): paused while the map holds Noelle off.
    expect([...pausedSections()].sort()).toEqual(["deals", "eightraise", "growth_daily", "monique_found"]);
    expect([...pausedSections(MORNING_SECTION_SPECS, withStatus("brokerage", "live"))]).toEqual(["growth_daily"]);
    expect(pausedSections(MORNING_SECTION_SPECS, withStatus("porch-and-party", "paused")).has("deals")).toBe(true);
  });

  it("morning email: The Table puts the map's question in Decide on its day, no other day does, and Noelle never nags (no date)", () => {
    const table = mapLinesFor("2026-12-11").map((l) => l.key);
    expect(table).not.toContain("ket"); // her 18 Dec ruling: parked until Feb
    expect(mapLinesFor("2027-02-01").map((l) => l.key)).toEqual(expect.arrayContaining(["ket"]));
    expect(table).not.toContain("brokerage"); // her 16 Dec ruling moved brokerage to after the first Friday in January
    expect(table).not.toContain("noelle");
    // An agent another system runs is decided there: never a card in Boss OS's email.
    const elsewhere = { businesses: [], switches: [], agents: [{ name: "Example", role: "r", status: "off", until: "2026-12-11", system: "another-os" }] };
    expect(mapLinesFor("2026-12-21", elsewhere)).toEqual([]);
    expect(mapDecisionSettled("map:example", "2026-12-21", elsewhere)).toBe(true);
    expect(mapLinesFor("2026-12-10")).toEqual([]);
    expect(mapLinesFor("2026-12-04").map((l) => l.key)).toEqual([]); // her 5 Dec ruling: no Friday ask; Noelle launches 11 Dec
    expect(mapLinesFor("2027-02-02").map((l) => l.key)).toEqual(expect.arrayContaining(["ket"]));
    expect(mapLinesFor("2027-01-04").map((l) => l.key)).toEqual(expect.arrayContaining(["brokerage"]));
    expect(mapLinesFor("2027-01-05").find((l) => l.key === "brokerage")!.text).toMatch(/since Mon 4 Jan 2027/);
    const base = { tasks: [], approvals: [], repoChanges: [], morning: {}, waiting: [], carried: [], settings: [] };
    const day = buildDay({ ...base, mapLines: mapLinesFor("2027-01-04") }, Date.parse("2027-01-04T12:00:00Z"));
    expect(JSON.stringify(day)).toContain("is the day to decide: she restarts it");
    const quiet = buildDay({ ...base, mapLines: mapLinesFor("2026-12-10") }, Date.parse("2026-12-10T12:00:00Z"));
    expect(JSON.stringify(quiet)).not.toContain("is the day to decide");
  });

  it("growth dashboard: a business is paused exactly when the map says so, with the map's reason", () => {
    const now = summarize(SCORECARD, []);
    expect(now.find((b: any) => b.key === "how-we-know")).toMatchObject({ state: "paused", paused: expect.stringMatching(/until she says/) });
    expect(now.find((b: any) => b.key === "porch-and-party").state).not.toBe("paused");
    const live = summarize(SCORECARD, [], [], null, withStatus("how-we-know", "live"));
    expect(live.find((b: any) => b.key === "how-we-know").state).not.toBe("paused");
  });

  it("Schedule page: each job names its business's map status; the not-live list holds every paused thing", () => {
    expect(businessWords("brokerage")).toMatch(/^Brokerage · paused until Mon 4 Jan 2027 — she restarts it/);
    expect(businessWords("personal")).toBe("Personal & Boss OS");
    expect(businessWords("nobody")).toMatch(/not on the business map/);
    const lines = notLiveLines().join("\n");
    for (const n of ["Spry Ventures", "Noelle", "KET", "How We Know", "Whisper Almanac", "Security redo"]) expect(lines).toContain(n);
  });
});

describe("map-check: the map against the brains", () => {
  const brains = () => {
    const out: Record<string, string> = {};
    for (const s of brainsNamed()) out[s] = "# brain\n";
    for (const e of mapEntries()) if (e.ruling) out[e.ruling.brain] += `- ${e.ruling.date} — her words: "${e.ruling.words}"\n`;
    return out;
  };
  const reader = (b: Record<string, string | null>) => (s: string) => b[s] ?? null;

  it("PASS when every quote stands and no newer ruling names anything on the map", () => {
    const b = brains();
    b.spry += "- 2026-12-09 — a new rule about the office plants\n";
    const r = checkMap(BUSINESS_MAP, reader(b));
    expect(r).toMatchObject({ verdict: "PASS", lines: [] });
    expect(r.read).toBe(brainsNamed().length);
  });

  it("DRIFT when a brain's newer ruling names a business on the map (the newest line wins)", () => {
    const b = brains();
    b.brokerage += "- 2026-12-11 — The Table: brokerage restarts Monday\n";
    const r = checkMap(BUSINESS_MAP, reader(b));
    expect(r.verdict).toBe("DRIFT");
    expect(r.lines.join("\n")).toMatch(/brokerage ruling of 2026-12-11 is newer than the map .* names Spry Ventures \(brokerage\)/);
  });

  it("DRIFT when the brain line a quote stands on was amended later: a newer ruling replaced it (5 Dec growth pause)", () => {
    const b = brains();
    const e = mapEntries().find((x: any) => x.key === "ket") as any;
    b.spry = b.spry!.replace(`"${e.ruling.words}"`, `"${e.ruling.words}" (LIFTED 2026-12-20: she unparked it)`);
    const r = checkMap(BUSINESS_MAP, reader(b), { today: "2026-12-21" });
    expect(r.verdict).toBe("DRIFT");
    expect(r.lines.join("\n")).toMatch(/KET \(micro-drama app\): the ruling the map quotes \(spry, 2026-12-18\) was replaced on 2026-12-20/);
    // A day still ahead in the line (a deadline) is not an amendment, and neither is the ruling's own day.
    expect(checkMap(BUSINESS_MAP, reader(b), { today: "2026-12-19" })).toMatchObject({ verdict: "PASS" });
  });

  it("DRIFT when a quoted ruling is gone from its brain", () => {
    const b = brains();
    b.brokerage = b.brokerage!.replace("we can pause all of that until further notice", "brokerage is back on");
    const r = checkMap(BUSINESS_MAP, reader(b));
    expect(r.verdict).toBe("DRIFT");
    expect(r.lines.join("\n")).toMatch(/no longer says it/);
  });

  it("UNREAD, never PASS, when a brain cannot be read, the reader throws, or nothing is read", () => {
    const b = brains(); b.spry = null as any;
    expect(checkMap(BUSINESS_MAP, reader(b))).toMatchObject({ verdict: "UNREAD" });
    expect(checkMap(BUSINESS_MAP, () => { throw new Error("disk gone"); })).toMatchObject({ verdict: "UNREAD", read: 0 });
    expect(checkMap(BUSINESS_MAP, () => "")).toMatchObject({ verdict: "UNREAD" });
    expect(checkMap({ asOf: "2026-12-04", businesses: [], agents: [] }, () => "x")).toMatchObject({ verdict: "UNREAD" });
  });
});

describe("a map decision she has answered leaves the email (21 Dec 2026: KET, parked to 1 Feb on 18 Dec, still read 'today is the day')", () => {
  it("settled when the map moved its day on or runs it; open on and after its day", () => {
    const m = clone();
    const ket = mapEntries(m).find((e: any) => e.key === "ket") as any;
    const set = (over: any) => { for (const b of m.businesses) for (const u of b.units ?? []) if (u.key === "ket") Object.assign(u, over); };
    expect(ket).toBeTruthy();
    set({ status: "parked", until: "2027-02-01" });
    expect(mapDecisionSettled("map:ket:2026-12-11", "2026-12-21", m)).toBe(true);
    expect(mapDecisionSettled("map:ket", "2027-02-01", m)).toBe(false);
    set({ status: "live", until: null });
    expect(mapDecisionSettled("map:ket", "2026-12-21", m)).toBe(true);
    expect(mapDecisionSettled("lp-again:1", "2026-12-21", m)).toBe(false);
  });
});

describe("guide sites' provider outreach is paused for the Memphis family test (22 Dec 2026)", () => {
  it.each(["uscisexam", "dentistryguides", "hormonesivhair", "neuroevalguides", "theaccidentguides", "memphisseniorcarehomes"])("%s sends nothing", (key) => {
    expect(pausedBy("outreach", key)?.line).toMatch(/PAUSED_BY_OWNER/);
  });

  // 24 Dec 2026: the two Memphis senior emails offer what the site says it does not sell.
  it("Memphis senior homes has its own block: restarting the guides does not restart it", () => {
    const m = withStatus("guides-provider-outreach", "live");
    expect(pausedBy("outreach", "dentistryguides", m)).toBeNull();
    expect(pausedBy("outreach", "memphisseniorcarehomes", m)?.key).toBe("memphis-senior-outreach");
    // And lifting Memphis alone does not restart the guides.
    const n = withStatus("memphis-senior-outreach", "live");
    expect(pausedBy("outreach", "memphisseniorcarehomes", n)).toBeNull();
    expect(pausedBy("outreach", "dentistryguides", n)?.key).toBe("guides-provider-outreach");
  });
});
