/** Every service has one seat that looks after it, and what it costs is saved behind the sign-in. Invented amounts only. */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import accounts from "../../src/shared/boss/maps/accounts.json";
import { departmentOfSeat } from "../../src/shared/boss/departments.mjs";
import { costSummary, costWords } from "../../src/shared/boss/maps/serviceCosts.mjs";
import worker from "../../src/worker/boss/index";
import { all, apiJson } from "./helpers";

const row = (over: Record<string, unknown> = {}) => ({ service_id: "github", amount_cents: 1200, every: "month", proof: "receipt", charged_on: "2026-12-01", renews_on: null, source: "TEST", checked_on: "2027-01-01", ...over });
const save = (rows: unknown) => apiJson("/api/service-costs", { method: "POST", body: JSON.stringify({ rows }) });
const stored = () => all<{ service_id: string; amount_cents: number }>("SELECT service_id, amount_cents FROM service_costs ORDER BY service_id");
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
    expect((await save([row({ amount_cents: 1500 })])).status).toBe(200);
    expect(await stored()).toEqual([{ service_id: "github", amount_cents: 1500 }, { service_id: "namecheap", amount_cents: 500 }]);
    const got = await apiJson("/api/service-costs");
    expect(got.body.data.rows.map((r: any) => r.service_id)).toEqual(["github", "namecheap"]);
  });

  it("refuses every row when one is wrong", async () => {
    for (const bad of [{ service_id: "made-up" }, { amount_cents: 12.5 }, { amount_cents: -1 }, { every: "weekly" }, { every: "free" }, { proof: "guess" }, { checked_on: "" }, { renews_on: "soon" }])
      expect((await save([row({ service_id: "namecheap" }), row(bad)])).status, JSON.stringify(bad)).toBe(400);
    expect((await save([])).status).toBe(400);
    expect(await stored()).toEqual([]);
  });

  it("is closed to anyone not signed in", async () => {
    for (const method of ["GET", "POST"]) {
      const res = await worker.fetch(new Request("https://boss.test/api/service-costs", { method, ...(method === "POST" ? { body: JSON.stringify({ rows: [row()] }) } : {}) }), env as any, { waitUntil() {}, passThroughOnException() {} } as any);
      expect([401, 403]).toContain(res.status);
    }
    expect(await stored()).toEqual([]);
  });

  it("never reads an unknown cost as free, and keeps unproven amounts out of the total", () => {
    expect(costWords(undefined)).toMatch(/not tracked/i);
    const rows = [row(), row({ service_id: "a", every: "year" }), row({ service_id: "b", every: "usage", amount_cents: 900 }), row({ service_id: "c", proof: "stated", amount_cents: 99900 })] as any;
    const words = costSummary(rows, 10);
    expect(words).toContain("$13.00 a month");
    expect(words).toContain("$9.00");
    expect(words).toContain("6 of 10");
    expect(costWords(rows[3])).toMatch(/no receipt/i);
  });
});
