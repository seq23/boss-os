/**
 * THE SCORECARD (owner ruling, 1 Nov 2026: "nothing runs unmeasured").
 *
 * Behaviour, each proven negatively: a job with no scorecard row fails the build; the six states move
 * the way the ruling says (version B once, then a pause PROPOSED, never switched off without her tap:
 * owner, 16 Dec 2026); a broken or stuck number is "No number", never fine; a pause goes through each
 * job's own switch, is read back and never deletes; the Monday run cannot pass on nothing; the email
 * lists only what needs a look.
 */
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  READER_IDS, STATES, addDays, coverageProblems, emailSection, findStrays, judge, judgeReason, mondayOnOrBefore, pauseTargets, shapeProblems,
  isStuck,
} from "../src/shared/boss/scorecard/scorecard.mjs";
import { READERS, d1Sql, spryLabsDomains } from "../scripts/ops/lib/scorecard-readers.mjs";
import { POSTING_SENDERS, applyApprovedPauses, holdVersionB, pauseOne, readPosting, runStop, versionBWork } from "../scripts/ops/scorecard-monday.mjs";
import { mergeRow, runProblems } from "../src/worker/boss/routes/scorecard";
import { buildDay } from "../scripts/ops/your-day.mjs";
import { POSTERS } from "../src/shared/boss/switches/posting.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));
const SC = read("src/shared/boss/scorecard/manifest.json");
const SCHEDULE = read("src/shared/boss/schedule/manifest.json");
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe("the build check: nothing runs unmeasured", () => {
  it("the real scorecard is clean and covers every scheduled job", () => {
    expect(SC.rows.length).toBeGreaterThanOrEqual(16);
    expect(shapeProblems(SC)).toEqual([]);
    expect(coverageProblems(SC, SCHEDULE)).toEqual([]);
  });

  it("a new scheduled job with no row and no exemption fails, by name", () => {
    const s = clone(SCHEDULE);
    s.rows.push({ id: "new-pin-feed", name: "New pin feed", trigger: { launchd: ["com.seq.new-pin-feed"] } });
    expect(coverageProblems(SC, s).join("\n")).toMatch(/new-pin-feed: runs with no scorecard row/);
    const sc = clone(SC);
    sc.rows[0].jobs.push("new-pin-feed");
    expect(coverageProblems(sc, s)).toEqual([]);
  });

  it("an exemption needs a known kind and a written reason, and goes stale with its job", () => {
    const s = clone(SCHEDULE); s.rows.push({ id: "plumbing", name: "x", trigger: {} });
    const sc = clone(SC);
    sc.exempt.plumbing = { kind: "system", why: "" };
    expect(coverageProblems(sc, s).join("\n")).toMatch(/exempt plumbing: no reason/);
    sc.exempt.plumbing = { kind: "because", why: "Keeps the system running and has no customer result." };
    expect(coverageProblems(sc, s).join("\n")).toMatch(/exempt plumbing: kind/);
    sc.exempt.gone = { kind: "system", why: "Keeps the system running and has no customer result." };
    expect(coverageProblems(sc, s).join("\n")).toMatch(/exempt gone: not in the Schedule/);
  });

  it("a job counted twice, or a row naming a job that is gone, fails", () => {
    const sc = clone(SC);
    sc.rows[1].jobs.push(sc.rows[0].jobs[0]);
    expect(coverageProblems(sc, SCHEDULE).join("\n")).toMatch(/is in two rows/);
    const sc2 = clone(SC); sc2.rows[0].jobs.push("no-such-job");
    expect(coverageProblems(sc2, SCHEDULE).join("\n")).toMatch(/no-such-job, which is not in the Schedule/);
  });

  it("an empty list is a named stop, never a pass", () => {
    expect(shapeProblems({ rows: [] })[0]).toMatch(/NAMED STOP \[SCORECARD_EMPTY\]/);
    expect(coverageProblems(SC, { rows: [] })[0]).toMatch(/NAMED STOP \[SCHEDULE_EMPTY\]/);
  });

  it("a row without version B, with an unknown reader, or with SQL that is not one counting SELECT fails", () => {
    const bad = (f: (r: any) => void) => { const sc = clone(SC); f(sc.rows[0]); return shapeProblems(sc).join("\n"); };
    expect(bad((r) => { r.versionB = { text: "" }; })).toMatch(/version B is not written/);
    expect(bad((r) => { r.first.reader = "a-person-checks"; })).toMatch(/is not a reader/);
    expect(bad((r) => { r.first.params.sql = "DELETE FROM prospects"; })).toMatch(/read-only SELECT/);
    expect(bad((r) => { r.first.params.sql = "SELECT email FROM prospects"; })).toMatch(/one number named n/);
    expect(bad((r) => { delete r.real.floor; })).toMatch(/real has no floor/);
  });

  it("every reader a row may name is implemented, and nothing else", () => {
    expect(Object.keys(READERS).sort()).toEqual([...READER_IDS].sort());
  });
});

// A row whose clock started on 1 Nov: first floor (>= 10) on day 30, real floor (>= 2) on day 60.
const ROW = {
  id: "t", initiative: "Test feed", business: "spry", owner: "x", result: "Visits, then sales", jobs: [], start: "2026-11-01",
  first: { label: "visits a week", reader: "d1", by: 30, floor: { op: ">=", value: 10 } },
  real: { label: "sales a month", reader: "d1", by: 60, floor: { op: ">=", value: 2 } },
  versionB: { text: "A new pin format." },
};
const R = (first: number | null, real: number | null, err?: string) => ({ first: err ? { raw: null, error: err } : { raw: first }, real: { raw: real } });
// A row whose version B went live on 1 Oct and has had four weekly readings since: a miss on 1 Dec is a clear one.
const AFTER_B = (record: any) => ({ start: "2026-11-01", ...record, v: 2, bAskedOn: "2026-10-01", bOn: "2026-10-01", missed: "first", history: ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].map((week) => ({ week, state: "Trying version B", first: 3, real: 0, note: "" })) });

describe("the states", () => {
  it("Too early before the first check date, judged from the row's own start", () => {
    const j = judge({ row: ROW, record: null, reading: R(0, 0), today: "2026-11-16" });
    expect(j.state).toBe("Too early");
    expect(j.next).toBe("2026-12-01");
    expect(j.actions).toEqual([]);
  });

  it("On track at the first check when the number meets the floor", () => {
    expect(judge({ row: ROW, record: null, reading: R(12, 0), today: "2026-12-01" }).state).toBe("On track");
  });

  it("a first miss ASKS for version B; its clock starts only when it is live; a second miss only PROPOSES a pause (16 Dec 2026 panel)", () => {
    const miss = judge({ row: ROW, record: null, reading: R(4, 0), today: "2026-12-01" });
    expect(miss.state).toBe("Making version B");
    expect(miss.actions).toEqual([{ kind: "makeVersionB", text: "A new pin format.", hers: null, bundled: false, channel: null }]);
    expect(miss.record).toMatchObject({ bAskedOn: "2026-12-01", bOn: null });
    const notLive = judge({ row: ROW, record: miss.record, reading: R(5, 0), today: "2026-12-08" });
    expect(notLive.state).toBe("Making version B"); // nothing is judged against a B that never ran
    expect(notLive.actions).toEqual([]);
    const late = judge({ row: ROW, record: notLive.record, reading: R(5, 0), today: "2026-12-15" });
    expect(late.actions).toEqual([{ kind: "bLate" }]); // 14 days and not live: a repair, once
    expect(late.note).toMatch(/not live after 14 days/);
    expect(judge({ row: ROW, record: late.record, reading: R(5, 0), today: "2026-12-22" }).actions).toEqual([]);
    const live = judge({ row: ROW, record: { ...late.record, bLiveOn: "2026-12-16" }, reading: R(5, 0), today: "2026-12-22" });
    expect(live.state).toBe("Trying version B");
    expect(live.record.bOn).toBe("2026-12-16");
    expect(live.next).toBe(addDays("2026-12-16", 30));
    const proposed = judge({ row: ROW, record: AFTER_B(miss.record), reading: R(4, 0), today: "2026-12-01" });
    expect(proposed.state).toBe("Pause proposed");
    expect(proposed.actions.map((a) => a.kind)).toEqual(["proposePause"]); // never "pause": nothing is switched off
    expect(proposed.record.pausedOn).toBeNull();
    expect(proposed.record.lessons.at(-1)).toMatchObject({ on: "2026-12-01", worked: false });
    const waiting = judge({ row: ROW, record: proposed.record, reading: R(7, 0), today: "2026-12-07" });
    expect(waiting.state).toBe("Pause proposed"); // still hers to decide; proposed once, not again
    expect(waiting.actions).toEqual([]);
    const recovered = judge({ row: ROW, record: proposed.record, reading: R(50, 0), today: "2026-12-07" });
    expect(recovered.state).toBe("On track"); // back at its floor: the proposal is withdrawn
    expect(recovered.record.pauseProposedOn).toBeNull();
  });

  it("a version B is live from the pull request that ships it, but one that is hers only with her yes", () => {
    const miss = judge({ row: ROW, record: null, reading: R(4, 0), today: "2026-12-01" });
    const shipped = { ...ROW, versionB: { ...ROW.versionB, liveOn: "2026-12-03" } };
    expect(judge({ row: shipped, record: miss.record, reading: R(5, 0), today: "2026-12-08" }).record.bOn).toBe("2026-12-03");
    const early = { ...ROW, versionB: { ...ROW.versionB, liveOn: "2026-11-20" } }; // older than the ask: not this B
    expect(judge({ row: early, record: miss.record, reading: R(5, 0), today: "2026-12-08" }).state).toBe("Making version B");
    const hers = { ...ROW, versionB: { ...ROW.versionB, hers: "price", liveOn: "2026-12-03" } };
    const askedHers = judge({ row: hers, record: null, reading: R(4, 0), today: "2026-12-01" });
    expect(askedHers.note).toMatch(/waits on your yes/);
    expect(askedHers.actions[0]).toMatchObject({ kind: "makeVersionB", hers: "price" });
    expect(judge({ row: hers, record: askedHers.record, reading: R(5, 0), today: "2026-12-08" }).state).toBe("Making version B");
    const yes = { ...ROW, versionB: { ...hers.versionB, herYes: "her reply in the Scorecard thread, 2 Dec" } };
    expect(judge({ row: yes, record: askedHers.record, reading: R(5, 0), today: "2026-12-08" }).record.bOn).toBe("2026-12-03");
  });

  it("a miss after version B with too few readings, or a count chance could lift to the floor, runs longer, never past twice B's window", () => {
    const thin = judge({ row: ROW, record: { ...AFTER_B({}), history: [] }, reading: R(4, 0), today: "2026-12-01" });
    expect(thin.state).toBe("Trying version B");
    expect(thin.note).toMatch(/Only 1 weekly reading since it went live; this channel needs 4/);
    expect(thin.record.waitUntil).toBe("2026-12-29");
    const close = judge({ row: ROW, record: AFTER_B({}), reading: R(7, 0), today: "2026-12-01" }); // 7 could be 11.6 by chance
    expect(close.state).toBe("Trying version B");
    expect(close.note).toMatch(/could have been as high as 11\.6 by chance alone/);
    const capped = judge({ row: ROW, record: AFTER_B({}), reading: R(7, 0), today: "2026-12-31" }); // the cap: day 60 of B
    expect(capped.state).toBe("Pause proposed");
    expect(capped.record.lessons.at(-1).text).toBeTruthy();
  });

  it("a record written before version B needed confirming asks for version B now, however old its start", () => {
    const old = { start: "2026-11-01", bOn: "2026-11-02", missed: "first", pauseProposedOn: "2026-12-02", history: [] };
    const j = judge({ row: ROW, record: old, reading: R(5, 0), today: "2026-12-08" });
    expect(j.state).toBe("Making version B");
    expect(j.actions.map((a: any) => a.kind)).toEqual(["makeVersionB"]); // asked, never sent straight to repairs
    expect(j.record).toMatchObject({ v: 2, bAskedOn: "2026-12-08", bOn: null, pauseProposedOn: null });
    const approved = judge({ row: ROW, record: { ...old, pauseApprovedOn: "2026-12-03" }, reading: R(5, 0), today: "2026-12-08" });
    expect(approved.state).toBe("Pause proposed"); // her approval stands
  });

  it("her own version B is never sent to repairs, and her email names it every week until she answers", () => {
    const hers = { ...ROW, versionB: { ...ROW.versionB, hers: "contacts" } };
    const asked = judge({ row: hers, record: null, reading: R(4, 0), today: "2026-12-01" });
    const later = judge({ row: hers, record: asked.record, reading: R(4, 0), today: "2026-12-22" });
    expect(later.actions).toEqual([]);
    expect(later.record.bLateOn).toBeNull();
    const links = () => ({ open: "https://boss.example/?tab=scorecard" });
    expect(JSON.stringify(emailSection([later], [hers], { today: "2026-12-22", links }).lines)).toMatch(/Your call · Test feed/);
  });

  it("a row West Peek OS runs is only recorded: never a version B, never a pause", () => {
    const j = judge({ row: { ...ROW, recordOnly: true, agent: null }, record: null, reading: R(0, 0), today: "2026-12-31" });
    expect(j.state).toBe("Recorded");
    expect(j.actions).toEqual([]);
  });

  it("no judgement ever returns a pause action, on any row of the real list, whatever the numbers", () => {
    for (const row of SC.rows) {
      let rec: any = null;
      for (const [i, today] of ["2026-12-01", "2027-01-05", "2027-02-09", "2027-03-16", "2027-08-02", "2027-09-06"].entries()) {
        const j = judge({ row, record: rec, reading: { first: { raw: 0 }, real: { raw: 0 }, started: { raw: "2026-11-01" } }, today, defaults: SC.defaults });
        expect(j.actions.map((a: any) => a.kind)).not.toContain("pause");
        expect(j.state).not.toBe("Paused");
        rec = j.record;
        void i;
      }
    }
  });

  it("she approved the pause: it waits for the Mac; Paused only once recorded, and it stays paused", () => {
    const base = { ...judge({ row: ROW, record: null, reading: R(4, 0), today: "2026-12-01" }).record, bOn: "2026-12-01", missed: "first", pauseProposedOn: "2026-12-31" };
    const approved = judge({ row: ROW, record: { ...base, pauseApprovedOn: "2027-01-02" }, reading: R(4, 0), today: "2027-01-04" });
    expect(approved.state).toBe("Pause proposed");
    expect(approved.note).toMatch(/You said pause it/);
    expect(approved.actions).toEqual([]);
    const failed = judge({ row: ROW, record: { ...base, pauseApprovedOn: "2027-01-02", pauseError: "w.yml reads back as active." }, reading: R(4, 0), today: "2027-01-04" });
    expect(failed.note).toMatch(/did not finish/);
    const paused = judge({ row: ROW, record: { ...base, pauseApprovedOn: "2027-01-02", pausedOn: "2027-01-03" }, reading: R(50, 50), today: "2027-01-11" });
    expect(paused.state).toBe("Paused"); // stays paused until she restarts it; never a third try
    expect(paused.actions).toEqual([]);
  });

  it("version B that works puts the row back on track", () => {
    const miss = judge({ row: ROW, record: null, reading: R(4, 0), today: "2026-12-01" });
    const ok = judge({ row: ROW, record: { ...miss.record, bLiveOn: "2026-12-01" }, reading: R(15, 0), today: "2026-12-31" });
    expect(ok.state).toBe("On track");
    expect(ok.record.bOn).toBeNull();
    expect(ok.record.lessons.at(-1)).toMatchObject({ on: "2026-12-31", worked: true });
  });

  it("from day 60 the real floor is the one judged", () => {
    expect(judge({ row: ROW, record: null, reading: R(99, 0), today: "2026-12-31" }).state).toBe("Making version B");
    expect(judge({ row: ROW, record: null, reading: R(0, 3), today: "2026-12-31" }).state).toBe("On track");
  });

  it("an unreadable source is No number, never fine, and does not move the clock", () => {
    const j = judge({ row: ROW, record: null, reading: R(null, 0, "NAMED STOP [KEY_MISSING] GUMROAD_ACCESS_TOKEN is not in the vault"), today: "2026-12-01" });
    expect(j.state).toBe("No number");
    expect(j.actions).toEqual([]);
    expect(j.record.bOn).toBeNull();
    expect(j.note).not.toMatch(/NAMED STOP/);
  });

  it("a number that has not moved for three weeks is No number; a window count at zero is judged instead", () => {
    let rec: any = null;
    for (const day of ["2026-11-02", "2026-11-09", "2026-11-16"]) rec = judge({ row: ROW, record: rec, reading: R(7, 1), today: day }).record;
    expect(judge({ row: ROW, record: rec, reading: R(7, 1), today: "2026-11-23" }).state).toBe("No number");
    expect(judge({ row: ROW, record: rec, reading: R(8, 2), today: "2026-11-23" }).state).toBe("Too early");
    let zero: any = null;
    for (const day of ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"]) zero = judge({ row: ROW, record: zero, reading: R(0, 0), today: day }).record;
    expect(judge({ row: ROW, record: zero, reading: R(0, 0), today: "2026-12-01" }).state).toBe("Making version B");
  });

  it("an unmoved handful counted live is judged; the same handful from a saved report, a rate or a running total is not trusted", () => {
    const flat = [1, 2, 3].map(() => ({ realRaw: 1 }));
    expect(isStuck({ reader: "d1" }, "real", 1, flat)).toBe(false);
    expect(isStuck({ reader: "repo-json" }, "real", 1, flat)).toBe(true);
    expect(isStuck({ reader: "d1", unit: "%" }, "real", 1, flat)).toBe(true);
    expect(isStuck({ reader: "d1", delta: 56 }, "real", 1, flat)).toBe(true);
    expect(isStuck({ reader: "d1" }, "real", 13, flat.map(() => ({ realRaw: 13 })))).toBe(true);
  });

  it("a row with a start condition is Too early until it starts, then its clock runs from that day", () => {
    const row = { ...ROW, start: null, startWhen: { label: "posting starts", reader: "d1" } };
    expect(judge({ row, record: null, reading: { ...R(0, 0), started: { raw: null } }, today: "2026-11-02" }).note).toMatch(/until posting starts/);
    const j = judge({ row, record: null, reading: { ...R(0, 0), started: { raw: "2026-11-20T10:00:00Z" } }, today: "2026-11-23" });
    expect(j.record.start).toBe("2026-11-20");
    expect(j.next).toBe("2026-12-20");
  });

  it("a repo report can be a start condition: null until launch, then its date; anything else is a named stop", async () => {
    const read = (json: string) => READERS["repo-json"]!({ files: [{ repo: "r", path: "p", field: "launchedOn", date: true }] }, { gh: () => json, now: Date.now() });
    expect(await read('{"launchedOn":null}')).toEqual({ raw: null });
    expect(await read('{"launchedOn":"2027-01-15T09:00:00Z"}')).toEqual({ raw: "2027-01-15" });
    await expect(read('{"launchedOn":12}')).rejects.toThrow(/REPORT_EMPTY/);
    await expect(read("{}")).rejects.toThrow(/REPORT_EMPTY/);
  });

  it("a ledger is counted by date, and Search Console can be read for named pages only", async () => {
    const now = Date.parse("2026-11-08T12:00:00Z");
    const ledger = JSON.stringify([{ day: "2026-11-08" }, { day: "2026-11-01" }, { day: "2026-09-01" }]);
    const count = (days: number) => READERS["repo-json"]!({ days, files: [{ repo: "r", path: "p", countSince: "day" }] }, { gh: () => ledger, now });
    expect(await count(28)).toEqual({ raw: 2 });
    expect(await count(3)).toEqual({ raw: 1 });
    await expect(READERS["repo-json"]!({ days: 28, files: [{ repo: "r", path: "p", countSince: "day" }] }, { gh: () => "{}", now })).rejects.toThrow(/REPORT_EMPTY/);
    const bodies: any[] = [];
    const fetch = async (url: string, init?: any) => {
      if (/oauth2|token/.test(url)) return { ok: true, json: async () => ({ access_token: "t" }) };
      if (url.endsWith("/webmasters/v3/sites")) return { ok: true, json: async () => ({ siteEntry: [{ siteUrl: "sc-domain:x.com" }] }) };
      bodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ rows: [{ clicks: 4 }] }) };
    };
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    const ctx: any = { now, fetch, env: { GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "probe@x.iam", private_key: privateKey }) } };
    expect(await READERS.gsc!({ sites: ["x.com"], metric: "clicks", days: 28, pages: ["/a/", "/b/"] }, ctx)).toEqual({ raw: 8, note: undefined });
    expect(bodies.map((b) => b.dimensionFilterGroups[0].filters[0].expression)).toEqual(["/a/", "/b/"]);
  });

  it("opens a private repo with its own read-only key only after the usual sign-in fails, and says which key is missing", async () => {
    const params = { files: [{ repo: "r", path: "p", field: "n", deployKey: "R_READ_KEY" }] };
    const refused = () => { throw new Error("404"); };
    const seen: unknown[] = [];
    const readByDeployKey = (a: unknown) => { seen.push(a); return '{"n": 4}'; };
    await expect(READERS["repo-json"]!(params, { gh: refused, env: { R_READ_KEY: "k" }, readByDeployKey, now: Date.now() })).resolves.toMatchObject({ raw: 4 });
    expect(seen).toEqual([{ repo: "r", path: "p", key: "k" }]);
    await READERS["repo-json"]!(params, { gh: () => '{"n": 9}', env: { R_READ_KEY: "k" }, readByDeployKey, now: Date.now() });
    expect(seen).toHaveLength(1);
    await expect(READERS["repo-json"]!(params, { gh: refused, env: {}, readByDeployKey, now: Date.now() })).rejects.toThrow(/REPORT_MISSING.*R_READ_KEY/);
  });

  it("gives the cloud Scorecard every key its rows name, and never the full-power Stripe key", () => {
    const sc = JSON.stringify(JSON.parse(readFileSync("src/shared/boss/scorecard/manifest.json", "utf8")).rows);
    const schedule = readFileSync("src/shared/boss/schedule/manifest.json", "utf8");
    const job = (function find(o: any): any { if (!o || typeof o !== "object") return null; if (o.id === "scorecard" && o.trigger) return o; for (const v of Object.values(o)) { const r = find(v); if (r) return r; } return null; })(JSON.parse(schedule));
    const named = [...new Set([...sc.matchAll(/"(?:key|deployKey)":"([A-Z][A-Z0-9_]+)"/g)].map((m) => m[1]!))];
    if (sc.includes('"reader":"gumroad"')) named.push("GUMROAD_ACCESS_TOKEN");
    expect(named.length).toBeGreaterThan(2);
    expect(named.filter((k) => !job.trigger.secrets.includes(k))).toEqual([]);
    expect(job.trigger.secrets.filter((k: string) => /STRIPE/.test(k))).toEqual(["STRIPE_INDUSTRY_GUIDES_READONLY"]);
  });

  it("a delta metric needs history before it can be judged, then judges the change", () => {
    const row = { ...ROW, first: { ...ROW.first, delta: 28 } };
    expect(judge({ row, record: null, reading: R(1000, 3), today: "2026-12-01" }).state).toBe("No number");
    const rec = { history: [{ week: "2026-11-02", firstRaw: 990, realRaw: 0, first: null, real: 0 }] };
    expect(judge({ row, record: rec, reading: R(1000, 3), today: "2026-12-01" }).values.first.value).toBe(10);
  });

  it("every state the judge returns is one of the five", () => {
    for (const today of ["2026-11-02", "2026-12-01", "2026-12-31"]) for (const rd of [R(0, 0), R(50, 50), R(null, 0, "x")]) expect(STATES).toContain(judge({ row: ROW, record: null, reading: rd, today }).state);
  });
});

describe("pause never deletes", () => {
  it("each job pauses through its own switch: a duty's pause, outreach's pause, a workflow disabled, else by hand", () => {
    const kinds = new Set(SC.rows.flatMap((r: any) => pauseTargets(r, SCHEDULE).map((t) => t.kind)));
    for (const k of kinds) expect(["duty", "outreach", "workflow", "record"]).toContain(k);
    const t2r = pauseTargets(SC.rows.find((r: any) => r.id === "t2r-institutional"), SCHEDULE);
    expect(t2r.map((t) => t.kind).sort()).toEqual(["duty", "outreach", "outreach"]);
  });

  it("the pause calls only pause or disable, reads each back, and never deletes or removes", async () => {
    const calls: string[] = [];
    let wf = "active";
    const api = {
      post: async (p: string, b: any) => { calls.push(`POST ${p} ${JSON.stringify(b)}`); return { duty_id: "duty_x", paused: true, version: 3 }; },
      put: async (p: string, b: any) => { calls.push(`PUT ${p} ${JSON.stringify(b)}`); return { business_key: "time2read", scorecard_paused_at: 1, paused_at: null }; },
    };
    const run = (args: string[]) => { calls.push(`gh ${args.join(" ")}`); if (args[0] === "workflow") wf = "disabled_manually"; return JSON.stringify({ state: wf }); };
    expect(await pauseOne(api, { kind: "duty", duty: "duty_x" }, "why", run)).toEqual({ line: "paused duty duty_x", ours: true });
    expect(await pauseOne(api, { kind: "outreach", key: "time2read" }, "why it paused", run)).toEqual({ line: "held outreach time2read", ours: true });
    expect(await pauseOne(api, { kind: "workflow", repo: "r", file: "w.yml" }, "why", run)).toEqual({ line: "disabled r w.yml", ours: true });
    await expect(pauseOne(api, { kind: "record", name: "A job" }, "why", run)).rejects.toThrow(/by hand/);
    expect(calls).toEqual([
      'POST /duties/duty_x/pause {"paused":true}',
      // The Scorecard's own hold: never the slot the complaint brake and Toni use.
      'PUT /outreach/business/time2read {"pause":true,"pause_reason":"why it paused","hold":"scorecard","by":"owner"}',
      "gh api repos/seq23/r/actions/workflows/w.yml",
      "gh workflow disable w.yml -R seq23/r",
      "gh api repos/seq23/r/actions/workflows/w.yml",
    ]);
    expect(calls.join(" ")).not.toMatch(/delete|remove/i);
  });

  it("a switch that does not read back as off is a failure, and one already off is not the Scorecard's", async () => {
    const api = { post: async () => ({ paused: false }), put: async () => ({ paused_at: 1, scorecard_paused_at: null }) };
    await expect(pauseOne(api, { kind: "duty", duty: "d" }, "why", () => "")).rejects.toThrow(/did not read back/);
    await expect(pauseOne(api, { kind: "outreach", key: "k" }, "why", () => "")).rejects.toThrow(/did not read back/);
    await expect(pauseOne(api, { kind: "workflow", repo: "r", file: "w.yml" }, "why", () => JSON.stringify({ state: "active" }))).rejects.toThrow(/reads back as active/);
    const already = { post: async () => ({ paused: true, version: null }), put: async () => ({}) };
    expect((await pauseOne(already, { kind: "duty", duty: "d" }, "why", () => "")).ours).toBe(false);
    expect((await pauseOne(already, { kind: "workflow", repo: "r", file: "w.yml" }, "why", () => JSON.stringify({ state: "disabled_manually" }))).ours).toBe(false);
  });

  it("only a pause she approved is carried out; a failed switch is reported, never recorded as Paused", async () => {
    const row = SC.rows.find((r: any) => r.id === "t2r-institutional");
    const posts: any[] = []; const fixes: string[] = [];
    const api = { post: async (p: string, b: any) => { posts.push([p, b]); return { row: { state: b.failed.length ? "Pause proposed" : "Paused", record: {} } }; } };
    const state: any = { rows: {
      "t2r-institutional": { state: "Pause proposed", record: { pauseProposedOn: "2026-12-28", pauseApprovedOn: "2026-12-29" } },
      [SC.rows[0].id]: { state: "Pause proposed", record: { pauseProposedOn: "2026-12-28" } }, // proposed, not approved: untouched
    } };
    let n = 0;
    const pause = async (_api: any, t: any) => { n++; if (t.kind === "duty") throw new Error("duty refused"); return { line: `ok ${t.kind}`, ours: true }; };
    await applyApprovedPauses(api, state, SC.rows, SCHEDULE, false, { pause, fix: async (_a: any, j: any) => { fixes.push(j.title); return null; } });
    expect(n).toBe(pauseTargets(row, SCHEDULE).length);
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe("/scorecard/paused");
    expect(posts[0][1].id).toBe("t2r-institutional");
    expect(posts[0][1].failed.join(" ")).toMatch(/duty refused/);
    expect(fixes).toHaveLength(1);
    expect(state.rows["t2r-institutional"].state).toBe("Pause proposed");
  });
});

describe("the Monday run", () => {
  it("cannot pass having read nothing", () => {
    expect(runStop([])).toMatch(/NAMED STOP \[SCORECARD_NOTHING_READ\]/);
    const dead = { state: "No number", values: { first: { error: "x" }, real: { error: "y" } } };
    expect(runStop([dead, dead])).toMatch(/NAMED STOP \[SCORECARD_ALL_UNREADABLE\]/);
    expect(runStop([dead, { state: "Too early", values: { first: {}, real: {} } }])).toBeNull();
  });

  it("fills a query's window and keeps it read-only", () => {
    const sql = d1Sql({ sql: "SELECT COUNT(*) AS n FROM t WHERE a >= :since_ms AND b >= datetime(:since_iso)", days: 7 }, Date.parse("2026-11-08T00:00:00Z"));
    expect(sql).toContain(String(Date.parse("2026-11-01T00:00:00Z")));
    expect(sql).toContain("'2026-11-01 00:00:00'");
    expect(() => d1Sql({ sql: "SELECT COUNT(*) AS n FROM t WHERE a >= :since_ms" }, 0)).toThrow(/NAMED STOP \[ROW_SHAPE\]/);
  });

  it("reads the Spry Labs sites from the one site list, never Time-2-Read or a client", () => {
    const d = spryLabsDomains(read("src/shared/boss/searchReadiness/sites.json"));
    expect(d.length).toBeGreaterThan(5);
    expect(d).not.toContain("time-2-read.com");
    expect(d).not.toContain("horselegalguide.com");
  });

  it("the Worker refuses a run that claims Paused without a recorded pause, or carries a pause action", () => {
    const id = SC.rows[0].id;
    expect(runProblems({ week: "2026-11-02", results: [{ id, state: "Paused", record: { history: [] } }] }).join(" ")).toMatch(/no recorded pause/);
    expect(runProblems({ week: "2026-11-02", results: [{ id, state: "Trying version B", actions: [{ kind: "pause" }], record: { history: [] } }] }).join(" ")).toMatch(/waits on her tap/);
    expect(runProblems({ week: "2026-11-02", results: [{ id, state: "Pause proposed", actions: [{ kind: "proposePause" }], record: { history: [] } }] })).toEqual([]);
  });

  it("her tap wins over the Mac's run, and only Boss OS mints a tap link", () => {
    const line = (week: string) => ({ week, state: "Pause proposed", first: 1, real: 0, note: "" });
    const prev = { state: "Trying version B", note: "You kept it running", next: "2027-02-01", record: { tapAt: 200, keptOn: "2027-01-02", bOn: "2027-01-02", history: [line("2026-12-28")] } };
    const mac = { id: "x", state: "Pause proposed", note: "proposed", record: { tapAt: 100, pauseProposedOn: "2026-12-28", history: [line("2026-12-28"), line("2027-01-04")], decisionToken: "scforged" } };
    const kept = mergeRow(prev, mac, "2027-01-04");
    expect(kept.kept).toBe(true);
    expect(kept.row.state).toBe("Trying version B");
    expect(kept.row.record.keptOn).toBe("2027-01-02");
    expect(kept.row.record.history.map((h: any) => h.week)).toEqual(["2026-12-28", "2027-01-04"]);
    const fresh = mergeRow(undefined, { ...mac, record: { ...mac.record, tapAt: undefined } }, "2027-01-04");
    expect(fresh.kept).toBe(false);
    expect(fresh.row.record.decisionToken).toMatch(/^sc[a-f0-9]{36}$/); // minted here, never the Mac's
    expect(fresh.row.record.decisionTokenOn).toBe("2027-01-04");
    const nextWeek = mergeRow(fresh.row, { ...mac, record: { ...fresh.row.record } }, "2027-01-11");
    expect(nextWeek.row.record.decisionToken).not.toBe(fresh.row.record.decisionToken); // a week old: fresh link
    const sameWeek = mergeRow(fresh.row, { ...mac, record: { ...fresh.row.record } }, "2027-01-06");
    expect(sameWeek.row.record.decisionToken).toBe(fresh.row.record.decisionToken);
    const prevApproved = { state: "Pause proposed", note: "", next: null, record: { pauseApprovedOn: "2027-01-05", tapAt: 100, history: [] } };
    const approved = mergeRow(prevApproved, { ...mac, record: { tapAt: 100, history: [] } }, "2027-01-06");
    expect(approved.row.record.decisionToken).toBeNull(); // approved: no second decision link
    expect(approved.row.record.pauseApprovedOn).toBe("2027-01-05"); // Boss OS's, kept
    const forged = mergeRow(undefined, { ...mac, record: { pauseApprovedOn: "2027-01-05", pausedOn: "2027-01-05", history: [] } }, "2027-01-06");
    expect(forged.row.record.pauseApprovedOn).toBeNull(); // the Mac can never approve a pause itself
    expect(forged.row.record.pausedOn).toBeNull();
  });

  it("the Worker refuses a run that names an unknown row, carries an address, or records nothing", () => {
    expect(runProblems({ week: "2026-11-02", results: [] }).join(" ")).toMatch(/no results/);
    expect(runProblems({ week: "2026-11-02", results: [{ id: "nope", state: "On track", record: {} }] }).join(" ")).toMatch(/unknown row/);
    expect(runProblems({ week: "2026-11-02", results: [{ id: SC.rows[0].id, state: "On track", note: "a@b.com", record: {} }] }).join(" ")).toMatch(/address/);
    expect(runProblems({ week: "2026-11-02", results: [{ id: SC.rows[0].id, state: "On track", record: { history: [] } }] })).toEqual([]);
  });
});

describe("the Monday email section", () => {
  const links = (row: any) => ({ open: `https://boss.example/?tab=scorecard&row=${row.id}`, restart: row.id === "t" ? "https://boss.example/tap/sc123" : null, decide: row.id === "t" ? "https://boss.example/tap/sc456" : null });
  it("a quiet week is one line", () => {
    const res = [judge({ row: ROW, record: null, reading: R(1, 1), today: "2026-11-02" })];
    const s = emailSection(res, [ROW], { today: "2026-11-02", links });
    expect(s.title).toBe("📊 Scorecard: 0 on track");
    expect(s.lines).toHaveLength(1);
  });

  it("lists switches, proposed pauses and rows with no number — each with its one-tap link — and nothing on track", () => {
    const miss = judge({ row: ROW, record: null, reading: R(4, 0), today: "2026-12-01" });
    const paused = judge({ row: ROW, record: AFTER_B(miss.record), reading: R(4, 0), today: "2026-12-01" });
    const none = judge({ row: { ...ROW, id: "u", initiative: "Other" }, record: null, reading: R(null, 0, "NAMED STOP [KEY_MISSING] X_KEY missing"), today: "2026-12-01" });
    const fine = judge({ row: { ...ROW, id: "v", initiative: "Fine one" }, record: null, reading: R(20, 0), today: "2026-12-01" });
    const s = emailSection([paused, none, fine], [ROW, { ...ROW, id: "u", initiative: "Other" }, { ...ROW, id: "v", initiative: "Fine one" }], { today: "2026-12-01", links });
    expect(s.title).toBe("📊 Scorecard: 1 on track, 2 need a look");
    const text = JSON.stringify(s.lines);
    expect(text).toContain("Your call · Test feed");
    expect(text).toContain("Pause it or keep it");
    expect(text).toContain("Sent to repairs");
    expect(text).not.toContain("Fine one");
    expect(s.lines.map((l: any) => (typeof l === "string" ? l : l.text)).join(" ")).not.toMatch(/NAMED STOP|X_KEY|\[/);
    const newlyPaused = { id: "t", state: "Paused", note: "Paused on Dec 29 at your word; nothing deleted.", actions: [], record: { pausedOn: "2026-12-29", history: [] } };
    const pausedMail = JSON.stringify(emailSection([newlyPaused], [ROW], { today: "2027-01-04", links }).lines);
    expect(pausedMail).toContain("Restart it"); // the week it was paused, her email carries the restart link
    expect(JSON.stringify(emailSection([{ ...newlyPaused, record: { pausedOn: "2026-12-01", history: [] } }], [ROW], { today: "2027-01-04", links }).lines)).not.toContain("Restart it");
    const switched = emailSection([miss], [ROW], { today: "2026-12-01", links });
    expect(JSON.stringify(switched.lines)).toMatch(/Making version B · Test feed: 4 visits a week \(floor 10\)/);
    expect(JSON.stringify(s.lines)).toMatch(/expert review did not finish this week/); // no review yet: said so, never silent
    const reviewed = { ...paused, record: { ...paused.record, review: { recommendation: "keep", skeptic: "s", cause: "c", keepCost: "Keeping it costs nothing.", pauseLoss: "Pausing loses 4 visits a week.", forProposal: paused.record.pauseProposedOn } } };
    const withReview = JSON.stringify(emailSection([reviewed], [ROW], { today: "2026-12-01", links }).lines);
    expect(withReview).toMatch(/The review suggests keeping it\. Keeping it: Keeping it costs nothing\. Pausing: Pausing loses 4 visits a week\./);
    const stale = { ...reviewed, record: { ...reviewed.record, review: { ...reviewed.record.review, forProposal: "2026-09-01" } } };
    expect(JSON.stringify(emailSection([stale], [ROW], { today: "2026-12-01", links }).lines)).not.toMatch(/The review suggests/); // an old proposal's review is never shown
    const hers = { ...ROW, versionB: { ...ROW.versionB, hers: "contacts" } };
    expect(JSON.stringify(emailSection([judge({ row: hers, record: null, reading: R(4, 0), today: "2026-12-01" })], [hers], { today: "2026-12-01", links }).lines)).toMatch(/Your call · Test feed/);
  });

  it("many rows with no number are one line, and the rest is counted as it is (23 Nov 2026 live read)", () => {
    const rows = ["a", "b", "c", "d"].map((id) => ({ ...ROW, id, initiative: `Row ${id}` }));
    const blind = rows.map((row) => judge({ row, record: null, reading: R(null, 0, "NAMED STOP [KEY_MISSING] X_KEY missing"), today: "2026-12-01" }));
    const early = judge({ row: { ...ROW, id: "e", initiative: "Young" }, record: null, reading: R(1, 1), today: "2026-11-02" });
    const s = emailSection([...blind, early], [...rows, { ...ROW, id: "e", initiative: "Young" }], { today: "2026-12-01", links });
    const texts = s.lines.map((l: any) => (typeof l === "string" ? l : l.text));
    expect(texts.filter((t: string) => /No number/.test(t))).toHaveLength(1);
    expect(texts.join(" ")).toMatch(/4 rows/);
    expect(texts.join(" ")).not.toMatch(/on track/);
    const two = emailSection(blind.slice(0, 2), rows.slice(0, 2), { today: "2026-12-01", links });
    expect(two.lines.filter((l: any) => /No number/.test(l.text ?? l))).toHaveLength(2);
  });

  it("the closing line counts the other rows as they are, and the counts add up to the rows (23 Nov 2026)", () => {
    const miss = judge({ row: ROW, record: null, reading: R(4, 0), today: "2026-12-01" });
    const paused = judge({ row: ROW, record: AFTER_B(miss.record), reading: R(4, 0), today: "2026-12-01" });
    const mk = (id: string, reading: any, today: string) => ({ row: { ...ROW, id, initiative: `Row ${id}` }, res: judge({ row: { ...ROW, id, initiative: `Row ${id}` }, record: null, reading, today }) });
    const fine = ["f1", "f2"].map((id) => mk(id, R(20, 0), "2026-12-01"));
    const young = ["y1", "y2", "y3"].map((id) => mk(id, R(1, 1), "2026-11-02"));
    const lineOf = (xs: typeof fine) => {
      const s = emailSection([paused, ...xs.map((x) => x.res)], [ROW, ...xs.map((x) => x.row)], { today: "2026-12-01", links });
      return s.lines.map((l: any) => (typeof l === "string" ? l : l.text)).find((t: string) => /Scorecard page/.test(t)) ?? "";
    };
    const both = /Of the other (\d+), (\d+) are on track and (\d+) are too early to judge\./.exec(lineOf([...fine, ...young]));
    expect(both?.slice(1).map(Number)).toEqual([5, 2, 3]);
    expect(/The other (\d+) are too early to judge\./.exec(lineOf(young))?.[1]).toBe("3");
    expect(lineOf([mk("y9", R(1, 1), "2026-11-02")])).toMatch(/^The other row is too early to judge\./);
  });

  it("reaches Simone's morning email as one line with its counts and a link, not dropped (one line each since 21 Dec 2026)", () => {
    const miss = judge({ row: ROW, record: null, reading: R(4, 0), today: "2026-12-01" });
    const s = emailSection([miss], [ROW], { today: "2026-12-01", links });
    const now = Date.parse("2026-12-01T12:30:00Z");
    const day = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, morning: { scorecard: { section: "scorecard", at: new Date(now).toISOString(), title: s.title, lines: s.lines } } }, now);
    expect(day.text).toMatch(/Weekly checks\n- [^\n]*(?:Scorecard: 0 on track, 1 needs a look|Making version B · Test feed)[^\n]*https:/);
  });
});

describe("Kendra's stray sweep", () => {
  it("finds a Mac job or a repo run with no Schedule row, and nothing that is covered", () => {
    const covered = SCHEDULE.rows.find((r: any) => r.trigger?.launchd)!;
    const wf = SCHEDULE.rows.find((r: any) => r.trigger?.repo && r.trigger?.file)!;
    const strays = findStrays({ schedule: SCHEDULE, scorecard: SC, labels: [covered.trigger.launchd[0], "com.seq.stray-job"], repoFiles: [{ repo: wf.trigger.repo, files: [{ file: wf.trigger.file }, { file: ".github/workflows/new-loop.yml" }] }] });
    expect(strays.map((s) => s.key)).toEqual(["launchd:com.seq.stray-job", `cron:${wf.trigger.repo}:.github/workflows/new-loop.yml`]);
    const sc = clone(SC); delete sc.exempt[Object.keys(sc.exempt)[0]!];
    expect(findStrays({ schedule: SCHEDULE, scorecard: sc }).length).toBe(1);
  });
});

describe("a missed Monday is judged on the next morning (9 Nov 2026: the Mac was off at 06:10)", () => {
  it("mondayOnOrBefore gives the week's Monday, across a month boundary", () => {
    expect(mondayOnOrBefore("2026-11-09")).toBe("2026-11-09");
    expect(mondayOnOrBefore("2026-11-10")).toBe("2026-11-09");
    expect(mondayOnOrBefore("2026-11-15")).toBe("2026-11-09");
    expect(mondayOnOrBefore("2026-12-02")).toBe("2026-11-30");
  });
  it("judges on Monday, and on a later day only when its week was never recorded", () => {
    expect(judgeReason("2026-11-09", "2026-11-09")).toBe("monday");
    expect(judgeReason("2026-11-09", "2026-11-02")).toBe("monday");
    // this week recorded (on Monday, or by an earlier catch-up day): no second judging
    expect(judgeReason("2026-11-10", "2026-11-09")).toBeNull();
    expect(judgeReason("2026-11-12", "2026-11-10")).toBeNull();
    // Monday missed: the next day judges, whatever day it is
    expect(judgeReason("2026-11-10", "2026-11-02")).toBe("missed");
    expect(judgeReason("2026-11-15", "2026-11-02")).toBe("missed");
    expect(judgeReason("2026-12-01", "2026-11-23")).toBe("missed");
    // never recorded at all
    expect(judgeReason("2026-11-11", null)).toBe("missed");
    expect(judgeReason("2026-11-11", undefined)).toBe("missed");
  });
});

describe("a posting row while posting is held: no version B card", () => {
  const PINS = SC.rows.find((r: any) => r.id === "spry-pinterest");
  const ok = (post: boolean) => async () => ({ ok: true, status: 200, json: async () => ({ v: 1, post, held: [] }) });
  // One Monday: read the switch, judge the real Pinterest row below its floor, open whatever cards that asks for.
  const monday = async (today: string, get: any, record: any = null) => {
    const posting = await readPosting(PINS, get);
    const j = holdVersionB(judge({ row: PINS, record, reading: R(1, 0), today }), PINS, posting);
    const cards: string[] = [];
    const api = { post: async (_p: string, body: any) => { cards.push(body.title); } };
    await versionBWork(api, [j], [PINS], { liveSeats: new Set(["emp_chief"]), fix: async (_a: any, c: any) => { cards.push(c.title); return null; } });
    return { ...j, cards };
  };

  it("held: no card, the reason is on the row, and the ask is made once posting is back on", async () => {
    const held = await monday("2026-12-07", ok(false));
    expect(held.cards).toEqual([]);
    expect(held.note).toMatch(/social posting is held on your word/);
    expect(held.record.bAskedOn).toBeNull();
    const on = await monday("2026-12-14", ok(true), held.record);
    expect(on.cards).toEqual([expect.stringMatching(/make version B live/)]);
    expect(on.record.bAskedOn).toBe("2026-12-14");
  });

  it("the morning email never counts a held row as making version B", async () => {
    const links = (row: any) => ({ open: `https://boss.example/?tab=scorecard&row=${row.id}` });
    const asked = await monday("2026-12-07", ok(true));
    const said = async (get: any) => JSON.stringify(emailSection([await monday("2026-12-14", get, asked.record)], [PINS], { today: "2026-12-14", links }));
    expect(await said(ok(false))).toMatch(/1 waiting on posting/);
    expect(await said(ok(false))).not.toMatch(/making version B/);
    expect(await said(ok(true))).toMatch(/1 making version B/);
    expect(await said(ok(true))).not.toMatch(/waiting on posting/);
  });

  it("held with an ask already open: no late repair, and it is asked afresh later", async () => {
    const asked = await monday("2026-12-07", ok(true));
    const held = await monday("2026-12-28", ok(false), asked.record);
    expect(held.cards).toEqual([]);
    expect(held.record.bAskedOn).toBeNull();
    expect((await monday("2027-01-04", ok(true), held.record)).cards).toHaveLength(1);
  });

  it("an unreadable switch is not on: no card, said plainly, and an open ask is kept", async () => {
    const bad = [
      async () => { throw new Error("network"); },
      async () => ({ ok: false, status: 500, json: async () => ({ error: "unreadable" }) }),
      async () => ({ ok: true, status: 200, json: async () => ({}) }),
    ];
    for (const get of bad) {
      const r = await monday("2026-12-07", get);
      expect(r.cards).toEqual([]);
      expect(r.note).toMatch(/posting switch could not be read/);
    }
    const asked = await monday("2026-12-07", ok(true));
    const r = await monday("2026-12-28", bad[0], asked.record);
    expect(r.cards).toEqual([]);
    expect(r.record.bAskedOn).toBe("2026-12-07");
  });

  it("any one sender held holds the row; a row that does not post asks the switch nothing", async () => {
    const one = async (url: string) => ok(!url.endsWith("dream-wedding-pins"))();
    expect(await readPosting(PINS, one)).toBe("held");
    expect(await readPosting(ROW, async () => { throw new Error("not called"); })).toBeNull();
    for (const [id, names] of Object.entries(POSTING_SENDERS)) {
      expect(SC.rows.map((r: any) => r.id)).toContain(id);
      for (const n of names) expect(Object.keys(POSTERS)).toContain(n);
    }
  });
});
