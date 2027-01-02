/** Every service has one seat that looks after it, and what it costs is saved behind the sign-in. Invented amounts only. */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import accounts from "../../src/shared/boss/maps/accounts.json";
import { departmentOfSeat } from "../../src/shared/boss/departments.mjs";
import { costShort, costSummary, costWords } from "../../src/shared/boss/maps/serviceCosts.mjs";
import worker from "../../src/worker/boss/index";
import { all, apiJson } from "./helpers";

const row = (over: Record<string, unknown> = {}) => ({ service_id: "github", amount_cents: 1200, every: "month", proof: "receipt", charged_on: "2026-12-01", renews_on: null, source: "TEST", checked_on: "2027-01-01", ...over });
const save = (rows: unknown) => apiJson("/api/service-costs", { method: "POST", body: { rows } });
const stored = () => all<{ service_id: string; every: string; amount_cents: number }>("SELECT service_id, every, amount_cents FROM service_costs ORDER BY service_id, every");
beforeEach(async () => { await (env as any).DB.prepare("DELETE FROM service_costs").run(); });

describe("who looks after each service", () => {
  it("is one real seat with a name she knows, on every row", () => {
    const names = accounts.answerers as Record<string, string>;
    expect(accounts.rows.length).toBeGreaterThan(50);
    expect(accounts.rows.filter((r) => !names[r.answers_for] || !departmentOfSeat(r.answers_for)).map((r) => r.id)).toEqual([]);
  });
});

describe("what each service costs", () => {
  it("is saved, read back, and replaced by a newer figure without touching the others", async () => {
    expect((await save([row(), row({ service_id: "namecheap", amount_cents: 500 })])).status).toBe(200);
    expect((await save([row({ every: "year", amount_cents: 1500 }), row({ every: "usage", amount_cents: 70 })])).status).toBe(200);
    expect(await stored()).toEqual([{ service_id: "github", every: "usage", amount_cents: 70 }, { service_id: "github", every: "year", amount_cents: 1500 }, { service_id: "namecheap", every: "month", amount_cents: 500 }]);
    expect((await apiJson("/api/service-costs")).body.data.rows.map((r: any) => `${r.service_id} ${r.every}`)).toEqual(["github usage", "github year", "namecheap month"]);
  });

  it("can be cleared back to not tracked, and a service that left the map is not read back", async () => {
    await save([row(), row({ service_id: "namecheap" })]);
    await (env as any).DB.prepare("UPDATE service_costs SET service_id = 'left-the-map' WHERE service_id = 'namecheap'").run();
    expect((await apiJson("/api/service-costs")).body.data.rows.map((r: any) => r.service_id)).toEqual(["github"]);
    expect((await apiJson("/api/service-costs/github", { method: "DELETE" })).body.data.cleared).toBe(1);
    expect((await apiJson("/api/service-costs")).body.data.rows).toEqual([]);
  });

  it("refuses every row when one is wrong", async () => {
    await save([row({ service_id: "namecheap", amount_cents: 5 })]);
    for (const bad of [{ service_id: "made-up" }, { amount_cents: 12.5 }, { amount_cents: -1 }, { amount_cents: 1e300 }, { amount_cents: 100_000_001 }, { every: "weekly" }, { every: "free" }, { proof: "guess" }, { checked_on: "" }, { renews_on: "soon" }, { renews_on: "2026-13-45" }, { renews_on: "2027-02-31" }])
      expect((await save([row({ service_id: "namecheap" }), row(bad)])).status, JSON.stringify(bad)).toBe(400);
    expect((await save([row(), row()])).status).toBe(400);
    expect((await save([])).status).toBe(400);
    expect(await stored()).toEqual([{ service_id: "namecheap", every: "month", amount_cents: 5 }]);
  });

  it("is closed to anyone not signed in", async () => {
    await save([row()]);
    for (const [method, path] of [["GET", ""], ["POST", ""], ["DELETE", "/github"]]) {
      const res = await worker.fetch(new Request(`https://boss.test/api/service-costs${path}`, { method, ...(method === "POST" ? { body: JSON.stringify({ rows: [row({ amount_cents: 1 })] }) } : {}) }), env as any, { waitUntil() {}, passThroughOnException() {} } as any);
      expect([401, 403]).toContain(res.status);
    }
    expect(await stored()).toEqual([{ service_id: "github", every: "month", amount_cents: 1200 }]);
  });

  it("totals only what a receipt proves, and names everything it leaves out", () => {
    const words = costSummary([row(), row({ service_id: "a", every: "year" }), row({ service_id: "a", every: "usage", amount_cents: 900 }), row({ service_id: "b", every: "once", amount_cents: 300 }), row({ service_id: "c", proof: "stated", amount_cents: 99900 })] as any, 10);
    for (const part of ["$13.00 a month", "use-based bills came to $9.00", "One-time bills came to $3.00", "1 service has a price but no receipt", "6 of 10", "may be higher"]) expect(words).toContain(part);
    expect(words).not.toContain("999");
  });

  it("never gives a zero total when nothing is known, and doubts the total only when something is left out", () => {
    for (const rows of [[], [row({ proof: "stated" })], [row({ every: "once" })], [row({ every: "usage" })]]) {
      expect(costSummary(rows as any, 3)).toMatch(/^No set prices with a receipt yet/);
      expect(costSummary(rows as any, 3)).not.toContain("$0.00");
    }
    expect(costSummary([row()] as any, 1)).not.toMatch(/higher|not tracked/);
  });

  it("says what is known about one bill, its age, and when a renewal day has passed", () => {
    const say = (over: Record<string, unknown>) => costWords(row(over) as any, "2027-01-02");
    expect(say({ every: "year", renews_on: "2027-09-16" })).toMatch(/a year.*paid up until Sep 16, 2027.*checked Jan 1, 2027/);
    expect(say({ renews_on: "2026-06-01" })).toContain("was due to renew Jun 1, 2026");
    expect(say({ proof: "stated", note: "Cancelling soon" })).toMatch(/Cancelling soon.*no receipt seen/);
    expect(say({ every: "free", amount_cents: 0, proof: "stated" })).toMatch(/^Free, as far as we know/);
    expect(costShort([row({ every: "year" }), row({ every: "usage", amount_cents: 70 })] as any)).toBe("$12.00 a year + $0.70 on the last use-based bill");
    expect(costShort([])).toMatch(/not tracked/i);
  });
});
