import { describe, it, expect } from "vitest";
import { landArgs, withSignIn } from "../scripts/ops/signin-record.mjs";

const base = JSON.stringify({ _about: "x", signedIn: [{ platform: "linkedin", what: "alias profile", date: "2026-12-05" }] }, null, 2) + "\n";
describe("signin:record (her words 5 Dec 2026: 'hopefully u only need my sign in once')", () => {
  it("adds a new platform once", () => {
    const next = withSignIn(base, { platform: "TikTok", what: "the persona account", date: "2026-12-06" });
    expect(JSON.parse(next!).signedIn.map((r: { platform: string }) => r.platform)).toEqual(["linkedin", "tiktok"]);
  });
  it("a platform already recorded is not added again", () => {
    expect(withSignIn(base, { platform: "LinkedIn", what: "again", date: "2026-12-06" })).toBeNull();
  });
  it("refuses account names, addresses and secrets in a public file", () => {
    expect(() => withSignIn(base, { platform: "tiktok", what: "someone@gmail.com", date: "d" })).toThrow();
    expect(() => withSignIn(base, { platform: "tiktok", what: "the cryptoclearr profile", date: "d" })).toThrow();
    expect(() => withSignIn(base, { platform: "bad/name", what: "ok", date: "d" })).toThrow();
  });
  it("hands land-after the three reads it refuses to land without (2 Jan 2027: no record could land)", () => {
    const args = landArgs("1370", "Google Play");
    expect(args[0]).toBe("1370");
    const reads = args.find((a: string) => a.startsWith("--reads=")) ?? "";
    for (const who of ["expert:", "buyer:", "lawyer:"]) expect(reads).toContain(who);
    expect(reads).not.toMatch(/(expert|buyer): n\/a/); // land-after takes n/a from the lawyer only
    expect(args.slice(-2)).toEqual(["--task", "signin-google-play"]);
  });
});
