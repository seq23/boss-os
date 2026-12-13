import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WE KEEP YOU SPRY NEVER WRITES TO A PROSPECT IN CALIFORNIA, NEW JERSEY OR MAINE (her yes 5 Dec 2026;
 * wkys brain, Settled decisions). WKYS has no outreach entry yet; this suite adds a synthetic one that
 * FORGETS `noOutreachStates`, so the bar is proven to come from the brand, not from a field someone
 * must remember. Every address here is invented (.example).
 */
const WKYS_FIXTURE = vi.hoisted(() => ({
  key: "wkys_fixture",
  domain: "wekeepyouspry.com",
  brand: "We Keep You Spry",
  kind: "direct",
  sender: "hello@wekeepyouspry.com",
  offerUrl: "https://wekeepyouspry.com/",
  offer: "TEST fixture",
  segments: [{ key: "agencies", label: "Agencies", osm: [] }],
  steps: [],
  nextStep: "TEST fixture",
}));

vi.mock("../../src/worker/boss/outreach/catalog", async (orig) => {
  const real = await orig<typeof import("../../src/worker/boss/outreach/catalog")>();
  const BUSINESSES = [...real.BUSINESSES, WKYS_FIXTURE as unknown as (typeof real.BUSINESSES)[number]];
  return { ...real, BUSINESSES, businessByKey: (k: string) => BUSINESSES.find((b) => b.key === k) };
});

import {
  BUSINESSES, PI_NO_OUTREACH_STATES, WKYS_NO_OUTREACH_STATES, businessByKey, isWkys, metrosFor, noOutreachStatesOf, outreachStateBlock,
} from "../../src/worker/boss/outreach/catalog";
import { dropStateBlocked } from "../../src/worker/boss/outreach/engine";

const NOW = Date.UTC(2026, 11, 8, 16, 0, 0);
const WKYS = () => businessByKey("wkys_fixture")!;

async function addProspect(email: string, metro: string | null, state = "new") {
  const id = `opr_wkys_${email}`;
  await env.DB.prepare(
    `INSERT INTO outreach_prospects (id, business_key, email, email_domain, org_name, segment, metro, website, source, source_url,
       mx_verified_at, state, step, next_due_at, thread_id, unsub_token, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(id, "wkys_fixture", email, email.split("@")[1], "TEST Agency", "agencies", metro, "https://agency.example",
    "openstreetmap+website", "https://www.openstreetmap.org/node/1", NOW, state, 0, NOW, null, `tok_${email}`, NOW, NOW).run();
  return id;
}

describe("WKYS outreach allows all 50 states under the 1-rule policy (her yes 7 Dec 2026)", () => {
  beforeEach(async () => {
    await env.DB.prepare(`DELETE FROM outreach_prospects`).run();
  });

  it("WKYS has no geographic state bans (CA, NJ, ME block removed)", () => {
    expect(Object.keys(WKYS_NO_OUTREACH_STATES)).toEqual([]);
  });

  it("isWkys still identifies the brand and noOutreachStatesOf returns null unless the entry sets its own list", () => {
    expect(WKYS().noOutreachStates).toBeUndefined();
    expect(noOutreachStatesOf(WKYS())).toBeNull();
    const bare = { key: "x", domain: "other.example", sender: "a@other.example", offerUrl: "https://other.example/" };
    expect(isWkys(bare)).toBe(false);
    expect(isWkys({ ...bare, key: "wkys" })).toBe(true);
    expect(isWkys({ ...bare, domain: "www.wekeepyouspry.com" })).toBe(true);
    expect(isWkys({ ...bare, sender: "We Keep You Spry <Hello@WeKeepYouSpry.com>" })).toBe(true);
    expect(isWkys({ ...bare, offerUrl: "https://wekeepyouspry.com/ai-opportunity-assessment" })).toBe(true);
    expect(isWkys({ ...bare, domain: "notwekeepyouspry.com" })).toBe(false);
    // Explicit legal-bar lists (like attorney directory rules) still apply when set on an entry.
    const withOwnList = { ...WKYS(), noOutreachStates: PI_NO_OUTREACH_STATES };
    expect(Object.keys(noOutreachStatesOf(withOwnList)!).sort()).toEqual(Object.keys(PI_NO_OUTREACH_STATES).sort());
  });

  it("CA, NJ, ME and all other US metros are allowed for WKYS", () => {
    for (const ok of ["la", "la:q3", "New York City", "chicago", "Dallas", "houston", "memphis", "Portland", "maine", null]) {
      expect(outreachStateBlock(WKYS(), ok), String(ok)).toBeNull();
    }
    expect(metrosFor(WKYS()).map((m) => m.key)).toEqual(["nyc", "la", "chicago", "dallas", "houston"]);
  });

  it("queued WKYS prospects in CA, NJ, and other states stay in the queue", async () => {
    const la = await addProspect("owner@la-agency.example", "la:q1");
    const nyc = await addProspect("owner@nyc-agency.example", "nyc", "in_sequence");
    const dallas = await addProspect("owner@dallas-agency.example", "dallas");
    expect(await dropStateBlocked(env.DB, NOW)).toBe(0);
    expect((await env.DB.prepare(`SELECT state FROM outreach_prospects WHERE id = ?`).bind(la).first<any>()).state).toBe("new");
    expect((await env.DB.prepare(`SELECT state FROM outreach_prospects WHERE id = ?`).bind(nyc).first<any>()).state).toBe("in_sequence");
    expect((await env.DB.prepare(`SELECT state FROM outreach_prospects WHERE id = ?`).bind(dallas).first<any>()).state).toBe("new");
  });

  it("no real catalog entry on the WKYS brand is blocked in CA", () => {
    for (const b of BUSINESSES.filter((x) => isWkys(x))) expect(outreachStateBlock(b, "la"), b.key).toBeNull();
  });
});
