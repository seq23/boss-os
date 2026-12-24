/**
 * ONE ALARM A FALL, WITH A NAMED OWNER (owner, 23 Dec 2026). POST /api/search-watch/falls turns one told
 * fall of her own site into one open Systems alarm: Danielle (emp_repo) for a technical cause, Noelle
 * (emp_growth) for the rest, and Simone (emp_chief) holding it while Noelle is off. It never raises for a
 * client or friend, never reopens an alarm closed by hand or by recovery, and never trusts a caller.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { fallAlarm } from "../../src/worker/boss/routes/searchWatch";
import { siteInfo } from "../../src/shared/boss/searchWatch/sites.mjs";
import { fallKey } from "../../src/shared/boss/searchWatch/alarm.mjs";
import SITES from "../../src/shared/boss/searchReadiness/sites.json";

const E = env as any;
const rows = SITES.grid_repos as { domain: string; category: string }[];
const OWN = rows.find((r) => { const s = siteInfo(r.domain); return s.tell && s.act && s.repo; })!.domain;
const CLIENT = rows.find((r) => r.category === "client")!.domain;
const HANDS_OFF = "wekeepyouspry.com";
const OPENED = "2026-12-20";
const NOW = Date.parse("2026-12-23T15:00:00Z");
const row = (domain: string, opened = OPENED) => E.DB.prepare(`SELECT * FROM system_alarms WHERE alarm_key = ?`).bind(fallKey(domain, opened)).first();
const count = async (domain: string) => (await E.DB.prepare(`SELECT COUNT(*) AS n FROM system_alarms WHERE subject_id = ?`).bind(domain).first()).n as number;
const raise = (domain: string, more: any = {}, noelleOff = false) =>
  fallAlarm(E, { action: "raise", domain, opened: OPENED, from: 203, to: 123, ...more }, NOW, noelleOff);

describe("who owns a fall", () => {
  it("a growth fall is Noelle's", async () => {
    const r = await raise(OWN);
    expect(r).toMatchObject({ done: true, why: "opened", owner: "Noelle" });
    const a = await row(OWN);
    expect(a).toMatchObject({ status: "open", owner: "emp_growth", kind: "output_floor", subject_id: OWN });
    expect(a.text).toContain("Noelle's.");
    expect(a.text).toContain("from 203 a day to 123");
    expect(a.task_id).toBeNull(); // the owner is the repair; no second repair task
  });

  it("a technical fall on a site we may change is Danielle's, and says its cause", async () => {
    const r = await raise(OWN, { technical: true, cause: "a technical fault: the home page answers 500" }, false);
    expect(r.owner).toBe("Danielle");
    const a = await row(OWN);
    expect(a.owner).toBe("emp_repo");
    expect(a.text).toContain("Danielle's.");
    expect(a.text).toContain("answers 500");
  });

  it("a technical flag on a hands-off site is never Danielle's (the caller cannot choose the owner)", async () => {
    const r = await raise(HANDS_OFF, { technical: true });
    expect(r.owner).toBe("Noelle");
    expect((await row(HANDS_OFF)).owner).toBe("emp_growth");
  });

  it("while Noelle is off Simone holds it, and the text says so", async () => {
    const r = await raise(OWN, {}, true);
    expect(r.owner).toBe("Simone");
    const a = await row(OWN);
    expect(a.owner).toBe("emp_chief");
    expect(a.text).toContain("held by Simone while Noelle is off");
  });

  it("a fall with no known later number is said without one, never as nought", async () => {
    await raise(OWN, { to: null });
    const a = await row(OWN);
    expect(a.text).toContain("from 203 a day (fall seen");
    expect(a.text).not.toMatch(/to 0\b/);
  });
});

describe("one alarm, never two", () => {
  it("the same fall raised again keeps one open alarm", async () => {
    await raise(OWN);
    await raise(OWN);
    const r = await raise(OWN);
    expect(r.why).toBe("kept");
    expect(await count(OWN)).toBe(1);
  });

  it("a later fall on the same site is its own alarm", async () => {
    await raise(OWN);
    await fallAlarm(E, { action: "raise", domain: OWN, opened: "2026-12-28", from: 90, to: 5 }, NOW, false);
    expect(await count(OWN)).toBe(2);
  });

  it("recovery closes it with a reason, and the same fall is never reopened afterwards", async () => {
    await raise(OWN);
    expect(await fallAlarm(E, { action: "clear", domain: OWN, opened: OPENED }, NOW, false)).toEqual({ done: true, why: "closed" });
    const a = await row(OWN);
    expect(a.status).toBe("closed");
    expect(a.closed_reason).toContain("back");
    expect(await raise(OWN)).toEqual({ done: true, why: "closed" });
    expect((await row(OWN)).status).toBe("closed");
  });

  it("an alarm someone closed by hand stays closed", async () => {
    await raise(OWN);
    await E.DB.prepare(`UPDATE system_alarms SET status='closed', closed_at=?, closed_reason='cause written: a plugin update' WHERE alarm_key=?`).bind(NOW, fallKey(OWN, OPENED)).run();
    await raise(OWN);
    const a = await row(OWN);
    expect(a.status).toBe("closed");
    expect(a.closed_reason).toContain("cause written");
  });

  it("clearing what is not open says so and changes nothing", async () => {
    expect(await fallAlarm(E, { action: "clear", domain: OWN, opened: OPENED }, NOW, false)).toEqual({ done: true, why: "nothing open" });
  });
});

describe("the caller is not trusted", () => {
  it("a client's site is refused and nothing is written", async () => {
    expect(await raise(CLIENT)).toEqual({ done: false, why: "not a site named here" });
    expect(await count(CLIENT)).toBe(0);
  });

  it("an unlisted domain is refused", async () => {
    expect(await raise("not-ours.example")).toEqual({ done: false, why: "not a site named here" });
  });

  it.each([
    ["no action", { action: undefined }],
    ["an unknown action", { action: "delete" }],
    ["a domain that is a path", { domain: "../../x" }],
    ["a domain that is not text", { domain: 5 }],
    ["a day that is not a day", { opened: "yesterday" }],
    ["a negative number", { from: -4 }],
    ["a number that is not one", { from: "lots" }],
    ["a later number that is not one", { to: "lots" }],
  ])("%s is refused", async (_n, more) => {
    await expect(fallAlarm(E, { action: "raise", domain: OWN, opened: OPENED, from: 10, to: 1, ...more }, NOW, false)).rejects.toThrow("bad");
    expect(await count(OWN)).toBe(0);
  });

  it("an owner sent by the caller is ignored", async () => {
    await raise(OWN, { owner: "emp_chief", owner_seat: "emp_chief" });
    expect((await row(OWN)).owner).toBe("emp_growth");
  });
});
