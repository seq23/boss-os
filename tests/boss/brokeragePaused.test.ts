import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

/**
 * BROKERAGE PAUSED (her ruling 4 Dec 2026: "brokerage ... we can pause all of that until further notice").
 * Migration 0394 switches the brokerage duties off through their own flag (suspended = 1) and leaves the fund's
 * LP work on (it moves into West Peek OS). Read from the database the migrations built, never from the SQL text.
 */
const PAUSED = [
  "duty_deal_grid", "duty_inbound_supply", "duty_ledger_hunt", "duty_buyer_hunt", "duty_seller_hunt",
  "duty_preseed_watch", "duty_mailbox_sweep", "duty_eightraise_budget", "duty_interest_nudge",
  "duty_people_worth_a_call", "duty_brokerage_sourcing", "duty_filing_research",
];
const KEPT_ON = ["duty_lp_daily", "duty_lp8_drip", "duty_prospects", "duty_prospect_discovery", "duty_catchups"];

async function states(ids: string[]) {
  const { results } = await env.DB.prepare(
    `SELECT id, suspended, suspended_reason FROM standing_duties WHERE id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).all<{ id: string; suspended: number; suspended_reason: string | null }>();
  return results ?? [];
}

describe("brokerage paused (migration 0394)", () => {
  it("every brokerage duty is suspended, with the ruling as its reason, and none was deleted", async () => {
    const rows = await states(PAUSED);
    expect(rows.map((r) => r.id).sort()).toEqual([...PAUSED].sort());
    for (const r of rows) {
      expect(r.suspended, r.id).toBe(1);
      expect(r.suspended_reason, r.id).toMatch(/Brokerage paused/);
    }
  });

  it("the fund's LP duties stay on (they move into West Peek OS)", async () => {
    const rows = await states(KEPT_ON);
    expect(rows.map((r) => r.id).sort()).toEqual([...KEPT_ON].sort());
    for (const r of rows) expect(r.suspended, r.id).toBe(0);
  });
});
