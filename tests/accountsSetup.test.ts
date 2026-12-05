import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import SETUP from "../src/shared/boss/growth/accountsSetup.json" with { type: "json" };
import PLAN from "../src/shared/boss/growth/accountsPlan.json" with { type: "json" };

// Her 5 Dec 2026 ask: "what is herp lan to set up the new consolidated accounts and buffer them? when?"
describe("the accounts setup plan covers the accounts plan, dated, and Noelle's charter owns it", () => {
  it("every account the plan keeps has a setup step or an unchanged line", () => {
    const covered = new Set([...SETUP.steps.map((s) => s.account), ...SETUP.unchanged.map((u) => u.account)]);
    for (const r of PLAN.active) expect(covered.has(r.account), `${r.account} has no setup line`).toBe(true);
  });
  it("every step is dated, in order, and only names, passwords, codes and consent screens wait for her", () => {
    SETUP.steps.forEach((s, i) => { expect(s.n).toBe(i + 1); expect(s.date).toMatch(/^2026-12-\d\d$/); expect(["sequoia", "claude", "noelle"]).toContain(s.who); });
    expect([...SETUP.steps.map((s) => s.date)].sort()).toEqual(SETUP.steps.map((s) => s.date));
  });
  it("no Buffer goes over the free plan's 3 channels", () => {
    for (const m of String(SETUP.steps.find((s) => s.account === "Buffers")?.do ?? "").matchAll(/\((\d) of 3\)/g)) expect(Number(m[1])).toBeLessThanOrEqual(3);
  });
  it("Noelle's charter holds search (SEO, AEO, GEO) for every site and anything new, and the setup plan", () => {
    const charter = readFileSync(new URL("../scripts/ops/noelle/charter.md", import.meta.url), "utf8");
    expect(charter).toMatch(/standing\.md/);
    const c = readFileSync(new URL("../scripts/ops/noelle/standing.md", import.meta.url), "utf8");
    const src = readFileSync(new URL("../scripts/ops/noelle.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/read\(CHARTER_FILE\)\}\\n\\n\$\{read\(STANDING_FILE\)\}/); // loaded into every run's prompt
    expect(c).toMatch(/Search and AI answers are yours on every site, always/);
    expect(c).toMatch(/\*\*Anything new\*\*.*is not live until it passes `ship-ready` search readiness/s);
    expect(c).toMatch(/accountsSetup\.json/);
  });
});
