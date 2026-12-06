/**
 * THE RULES REGISTRY (her yes 6 Dec 2026: one list of working rules; CLAUDE.md and the bird's-eye page are
 * generated from it). Every code link inside this repo must still hold its marker; links into ~/bin are
 * checked on her Mac by `npm run rules:check`.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs module
import { check, load } from "../scripts/rules/rules.mjs";

describe("the rules registry", () => {
  it("passes its own self-test (a removed marker, a duplicate id, an unknown checkpoint are caught)", () => {
    expect(execFileSync("node", ["scripts/rules/rules.mjs", "--self-test"]).toString()).toContain("SELF-TEST OK");
  });
  it("every code link inside this repo still holds its marker, and at least one is read", () => {
    const res = check(load()).filter((x: { state: string }) => x.state !== "absent");
    expect(res.filter((x: { state: string }) => x.state === "missing" && !/~\//.test((x as { why?: string }).why ?? ""))).toEqual([]);
    expect(res.filter((x: { state: string }) => x.state === "ok").length).toBeGreaterThan(0);
  });
});
