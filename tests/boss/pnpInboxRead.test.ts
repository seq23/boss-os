/**
 * The two cloud reads behind the weekly Porch & Party inbox test (30 Dec 2026):
 *   - GET /api/morning/sections?section=pnp_inbox returns the row even after the email told it, or the
 *     job would lose its history every Monday and could never reach three weeks in a row;
 *   - Noelle's context carries the line, and a week the test did not run is never read as last week's result.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson } from "./helpers";
import { noelleContext } from "../../src/worker/boss/growth/noelle";

const NOW = Date.parse("2027-01-18T20:00:00Z"); // Monday 18 Jan 2027, 14:00 Central
const LINE = "Porch & Party email: a TEST sent 2027-01-17 went to spam (one Gmail inbox, not every customer).";
const HISTORY = [{ week: "2027-01-11", day: "2027-01-17", result: "spam" }];
const store = () => apiJson("/api/morning/sections", {
  method: "POST",
  body: { section: "pnp_inbox", job: "pnp-inbox-test", mode: "replace", body: { at: new Date().toISOString(), lines: [LINE], history: HISTORY } },
});
const put = (day: string, body: string) => env.DB.prepare(
  `INSERT OR REPLACE INTO morning_sections (section, job, day, status, body, created_at, updated_at) VALUES ('pnp_inbox', 'pnp-inbox-test', ?, 'told', ?, ?, ?)`,
).bind(day, body, NOW, NOW).run();

beforeEach(async () => { await env.DB.prepare(`DELETE FROM morning_sections`).run(); });

describe("reading one section", () => {
  it("returns the told row with its history; the plain list still leaves it out", async () => {
    expect((await store()).status).toBe(201);
    expect((await apiJson("/api/morning/sections/told", { method: "POST", body: { sections: ["pnp_inbox"] } })).status).toBe(200);
    const all = (await apiJson("/api/morning/sections")).body.data;
    expect(all.rows).toEqual([]);
    expect(all.section).toBeUndefined();
    const one = (await apiJson("/api/morning/sections?section=pnp_inbox")).body.data;
    expect(one.section).toBe("pnp_inbox");
    expect(one.rows).toHaveLength(1);
    expect(one.rows[0].body.history).toEqual(HISTORY);
  });

  it("a section name that does not exist is refused", async () => {
    expect((await apiJson("/api/morning/sections?section=nope")).status).toBe(400);
  });
});

describe("Noelle's context", () => {
  const line = async () => (await noelleContext(env, NOW)).pnpInbox;

  it("no result yet is NOT READ", async () => {
    expect(await line()).toMatch(/^NOT READ: .*no result yet/);
  });

  it("carries the week's line, up to eight days old", async () => {
    await put("2027-01-17", JSON.stringify({ lines: [LINE] }));
    expect(await line()).toBe(LINE);
    await put("2027-01-10", JSON.stringify({ lines: [LINE] }));
    expect(await line()).toBe(LINE);
  });

  it("an older result is NOT READ this week, never this week's", async () => {
    await put("2027-01-09", JSON.stringify({ lines: [LINE] }));
    expect(await line()).toBe(`NOT READ this week: the weekly inbox test last wrote on 2027-01-09. It said: ${LINE}`);
  });

  it("a row with no line is NOT READ", async () => {
    await put("2027-01-17", "{not json");
    expect(await line()).toMatch(/^NOT READ: .*holds no line/);
    await put("2027-01-17", JSON.stringify({ lines: [] }));
    expect(await line()).toMatch(/^NOT READ: .*holds no line/);
  });
});
