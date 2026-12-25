import { test, expect } from "@playwright/test";
import { unlock, tab, expectNoSidewaysScroll } from "./support/boss";

/**
 * THE ORDERS BEHIND A REFERRAL PAYOUT (25 Dec 2026). Payouts are paid by hand after each order is looked
 * up in Stripe, so the Outreach screen lists them. The ledger's answer is stubbed with invented rows (no
 * partner is created from a screen); a long payment id must wrap, never push the page sideways.
 */
const LONG = `pi_${"x".repeat(60)}`;
const ledger = {
  partners: [{ id: "rfp_test", business_key: "weddingchecklist", email: "planner@example.com", name: "Test Planner", code: "WED-TEST22", share_bps: 3000, created_at: 0 }],
  payouts: [
    { partner_id: "rfp_test", period: "2026-11", amount_cents: 270, conversions: 1, state: "computed", lines: JSON.stringify([{ order_ref: LONG, cents: 360 }, { order_ref: "pi_refunded_test", cents: -90 }]) },
    { partner_id: "rfp_test", period: "2026-10", amount_cents: 300, conversions: 1, state: "surfaced", lines: null },
  ],
  conversions: [],
};

for (const width of [320, 390]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`a payout shows its orders (${width} px, ${scheme})`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: scheme });
      await unlock(page);
      await page.route("**/api/boss/outreach/referrals", (route) => route.fulfill({ json: { ok: true, data: ledger } }));
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await tab(page, "Team");
      await page.getByRole("button", { name: "Outreach", exact: true }).click();
      await expect(page.getByText(`2026-11 · $2.70 · ${LONG} $3.60 · pi_refunded_test -$0.90`)).toBeVisible();
      // The partner's brand by name, never its internal key.
      await expect(page.getByText("Wedding Checklist PDF · 30% of first-year revenue", { exact: true })).toBeVisible();
      // A brand whose partner sales are not tracked says why it is held (25 Dec 2026).
      const why = page.getByText("partner links for ApprovalPrep are not tracked yet");
      await expect(why).toBeVisible();
      await expect(page.getByText("2026-10 · $3.00", { exact: true })).toBeVisible();
      await expectNoSidewaysScroll(page);
      expect(errors).toEqual([]);
      // The picture a reviewer opens: e2e.yml keeps test-results PNGs as a run artifact.
      if (width === 390) await page.locator(".row").filter({ hasText: "WED-TEST22" }).screenshot({ path: info.outputPath(`payout-list-390-${scheme}.png`) });
      if (width === 390) await page.locator(".row").filter({ has: why }).last().screenshot({ path: info.outputPath(`held-brand-390-${scheme}.png`) });
    });
  }
}
