/**
 * Simone reads the operating map in her own runs (owner, 16 Dec 2026: her goal is to keep the whole system together).
 * The queue consumer that hands other employees their brain block never runs her task, so her claim carries it: her
 * Mac claim with private spans (her Claude seat keeps them, every other lane gets them cut by the runner), a cloud
 * claim without them.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { BUSINESS_SLUGS } from "../../src/shared/boss/brains/brain.mjs";

const NOW = Date.UTC(2026, 11, 16, 18);
const MAP = "Simone keeps the whole system together. Boss OS runs her day; West Peek OS stays closed to it.\n\n<!-- confidential -->Fixture private line<!-- /confidential -->";

async function seedMap() {
  await env.DB.prepare(`INSERT INTO brains (slug, title, body_md, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET body_md = excluded.body_md`)
    .bind("operating-map", "Operating map", MAP, NOW).run();
}

describe("Simone's claim carries her brains, the operating map among them", () => {
  it("her Mac claim has the operating map with its private span (the runner's lanes: tests/simoneOperatingMap.test.ts)", async () => {
    await seedMap();
    await fileSimoneMessage(env as never, { source: "boss_page", subject: "Message to Simone", body: "Plan my week" });
    const call = (await claimSimone(env as never))!;
    expect(call.brains).toContain("Simone keeps the whole system together");
    expect(call.brains).toContain("Fixture private line");
  });

  it("a cloud claim never carries a private span", async () => {
    await seedMap();
    await fileSimoneMessage(env as never, { source: "boss_page", subject: "Message to Simone", body: "Plan my day" });
    // A cloud claim takes only a message the Mac has left for 30 minutes.
    const call = (await claimSimone(env as never, Date.now() + 31 * 60_000, true))!;
    expect(call.brains).toContain("Simone keeps the whole system together");
    expect(call.brains).not.toContain("Fixture private line");
  });
  it("the block for her other lanes is cut before the summary, so a span that crosses sections never leaks", async () => {
    // The opening mark sits in Numbers, which the summary leaves out; the closing mark and the private line sit in
    // Priorities, which it keeps. Cutting the summary afterwards would see only the closing mark; cutting first takes
    // the whole span, the Priorities heading with it.
    const body = [
      "# Fixture business", "## Company", "Fixture company line.",
      "## Numbers", "Fixture numbers line. <!-- confidential -->Fixture numbers private",
      "## Priorities", "Fixture crossing private<!-- /confidential --> Fixture priority line.",
    ].join("\n");
    await env.DB.prepare(`INSERT INTO brains (slug, title, body_md, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET body_md = excluded.body_md`)
      .bind(BUSINESS_SLUGS[0], "Fixture business", body, NOW).run();
    await fileSimoneMessage(env as never, { source: "boss_page", subject: "Message to Simone", body: "Plan my month" });
    const call = (await claimSimone(env as never))!;
    expect(call.brains).toContain("Fixture crossing private");
    expect(call.brainsPublic).toContain("Fixture company line.");
    expect(call.brainsPublic).not.toContain("Fixture crossing private");
    expect(call.brainsPublic).not.toContain("Fixture numbers private");
  });
});
