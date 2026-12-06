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

describe("WKYS never writes to California, New Jersey or Maine (her yes 5 Dec 2026)", () => {
  beforeEach(async () => {
    await env.DB.prepare(`DELETE FROM outreach_prospects`).run();
  });

  it("the barred states are exactly CA, NJ and ME, each a named stop", () => {
    expect(Object.keys(WKYS_NO_OUTREACH_STATES).sort()).toEqual(["CA", "ME", "NJ"]);
    for (const why of Object.values(WKYS_NO_OUTREACH_STATES)) expect(why).toMatch(/^NAMED STOP \[WKYS_STATE_BLOCKED\] /);
  });

  it("a WKYS entry is barred by its brand even when it forgets the field", () => {
    expect(WKYS().noOutreachStates).toBeUndefined();
    expect(noOutreachStatesOf(WKYS())).toEqual(WKYS_NO_OUTREACH_STATES);
    // Any one sign of the brand is enough: key, site, sending address or offer link.
    const bare = { key: "x", domain: "other.example", sender: "a@other.example", offerUrl: "https://other.example/" };
    expect(isWkys(bare)).toBe(false);
    expect(isWkys({ ...bare, key: "wkys" })).toBe(true);
    expect(isWkys({ ...bare, domain: "www.wekeepyouspry.com" })).toBe(true);
    expect(isWkys({ ...bare, sender: "We Keep You Spry <Hello@WeKeepYouSpry.com>" })).toBe(true);
    expect(isWkys({ ...bare, offerUrl: "https://wekeepyouspry.com/ai-opportunity-assessment" })).toBe(true);
    expect(isWkys({ ...bare, domain: "notwekeepyouspry.com" })).toBe(false);
    // A business that both carries its own list and is WKYS keeps both.
    const both = { ...WKYS(), noOutreachStates: PI_NO_OUTREACH_STATES };
    expect(Object.keys(noOutreachStatesOf(both)!).sort()).toEqual(["CA", "CO", "FL", "KY", "ME", "MI", "NJ", "RI", "TX"]);
  });

  it("every metro touching CA or NJ is refused with the named stop; the rest may be written to", () => {
    expect(outreachStateBlock(WKYS(), "la")).toMatch(/Los Angeles is in CA\. NAMED STOP \[WKYS_STATE_BLOCKED\] California/);
    expect(outreachStateBlock(WKYS(), "la:q3")).toMatch(/WKYS_STATE_BLOCKED/);
    expect(outreachStateBlock(WKYS(), "New York City")).toMatch(/New York City is in NJ\. NAMED STOP \[WKYS_STATE_BLOCKED\] New Jersey/);
    for (const ok of ["chicago", "Dallas", "houston", "memphis"]) expect(outreachStateBlock(WKYS(), ok), ok).toBeNull();
    expect(metrosFor(WKYS()).map((m) => m.key)).toEqual(["chicago", "dallas", "houston"]);
  });

  it("a prospect whose state cannot be placed is refused, never sent", () => {
    for (const unknown of [null, undefined, "", "Portland", "maine"]) {
      expect(outreachStateBlock(WKYS(), unknown), String(unknown)).toMatch(/^NAMED STOP \[WKYS_STATE_BLOCKED\] .*cannot be checked/);
    }
  });

  it("queued WKYS prospects in a barred or unknown state leave the queue, each logged with the stop", async () => {
    const la = await addProspect("owner@la-agency.example", "la:q1");
    const nyc = await addProspect("owner@nyc-agency.example", "nyc", "in_sequence");
    const nowhere = await addProspect("owner@nowhere-agency.example", null);
    const dallas = await addProspect("owner@dallas-agency.example", "dallas");
    expect(await dropStateBlocked(env.DB, NOW)).toBe(3);
    for (const id of [la, nyc, nowhere]) {
      expect(await env.DB.prepare(`SELECT state, next_due_at FROM outreach_prospects WHERE id = ?`).bind(id).first()).toMatchObject({ state: "done", next_due_at: null });
      const logged = await env.DB.prepare(`SELECT detail FROM system_events WHERE event = 'prospect_state_blocked' AND entity_id = ?`).bind(id).first<any>();
      expect(JSON.parse(logged.detail).reason).toMatch(/NAMED STOP \[WKYS_STATE_BLOCKED\]/);
    }
    expect((await env.DB.prepare(`SELECT state FROM outreach_prospects WHERE id = ?`).bind(dallas).first<any>()).state).toBe("new");
  });

  it("no real catalog entry on the WKYS brand escapes the bar", () => {
    for (const b of BUSINESSES.filter((x) => isWkys(x))) expect(outreachStateBlock(b, "la"), b.key).toMatch(/WKYS_STATE_BLOCKED/);
  });
});
