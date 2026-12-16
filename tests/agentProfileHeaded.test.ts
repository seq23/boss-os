/** Google revokes a session opened by a headless Chrome (15 Dec 2026: Simone's sign-in was undone one minute
 * later by our own headless check). Agent profiles therefore always open headed, placed off-screen; other
 * profiles keep headless unless the caller asks for a window. No automation-hiding flag is ever added. */
import { describe, expect, it } from "vitest";
// @ts-ignore: a plain .mjs script with no type file
import { launchOptions, agentProfiles, hiddenWindow } from "../scripts/ops/browser.mjs";

describe("agent profiles never run headless", () => {
  it("simone-web is an agent profile and opens headed, minimized", () => {
    expect(agentProfiles().has("simone-web")).toBe(true);
    const o = launchOptions("simone-web", {});
    expect(o.headless).toBe(false);
    expect(hiddenWindow("simone-web", {})).toBe(true);
    expect(JSON.stringify(o)).not.toMatch(/AutomationControlled/);
  });
  it("agent profiles read the real keychain her sign-in window sealed the cookies with", () => {
    expect(launchOptions("simone-web", {}).ignoreDefaultArgs).toEqual(["--use-mock-keychain", "--password-store=basic"]);
    expect(launchOptions("kdp", {}).ignoreDefaultArgs).toBeUndefined();
  });
  it("no automation-hiding flag is ever dropped, and no caller can drop one", () => {
    for (const name of ["simone-web", "noelle-web", "kdp"]) {
      for (const headed of [false, true]) {
        expect(launchOptions(name, { headed }).ignoreDefaultArgs ?? []).not.toContain("--enable-automation");
      }
    }
    expect(() => launchOptions("simone-web", { ignoreDefaultArgs: ["--enable-automation"] })).toThrow(/DEFAULT_ARGS_FIXED/);
    expect(() => launchOptions("kdp", { ignoreDefaultArgs: true })).toThrow(/DEFAULT_ARGS_FIXED/);
  });
  it("extra options are kept", () => {
    expect(launchOptions("simone-web", { acceptDownloads: false }).acceptDownloads).toBe(false);
  });
  it("a headed sign-in window stays in view", () => {
    expect(launchOptions("simone-web", { headed: true }).headless).toBe(false);
    expect(hiddenWindow("simone-web", { headed: true })).toBe(false);
  });
  it("other profiles keep headless by default", () => {
    expect(launchOptions("kdp", {}).headless).toBe(true);
    expect(hiddenWindow("kdp", {})).toBe(false);
  });
});
