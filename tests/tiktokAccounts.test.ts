/**
 * THE TIKTOK ACCOUNT MAP (combined plan A5, 1 Jan 2027: one data file for every TikTok account of ours).
 * Only a live row exists; a planned row is never loaded to. The repo is public, so no address goes in it.
 * No account count is pinned: she has not ruled one.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MAP from "../src/shared/boss/growth/tiktokAccounts.json" with { type: "json" };

type Account = {
  code: string; business: string; language: string; state: string; posting: string;
  bufferAccount: string | null; channelId: string | null; owner: string; poster: string; profileApprovedBySequoia: string; stream?: string; hold?: string;
};
const rows = MAP.accounts as Account[];
const live = rows.filter((r) => r.state === "live");
const by = (code: string) => rows.find((r) => r.code === code)!;

describe("the TikTok account map", () => {
  it("every row is complete and is either live or planned, not opened", () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      for (const f of ["code", "business", "language", "state", "posting", "owner", "poster"] as const) expect(r[f], `${r.code}: ${f}`).toBeTruthy();
      expect(["live", "planned, not opened"], `${r.code}: state`).toContain(r.state);
      // her approval of the profile's name, picture, bio and link is recorded per row, never assumed
      expect(["yes", "no"], `${r.code}: profileApprovedBySequoia`).toContain(r.profileApprovedBySequoia);
      if (r.state === "live") {
        expect(["no posts", "posting", "paused"], `${r.code}: posting`).toContain(r.posting);
      } else {
        // a planned row has nothing to load to: no channel, not opened
        expect([r.channelId, r.posting], r.code).toEqual([null, "not opened"]);
      }
    }
    expect(new Set(rows.map((r) => r.code)).size).toBe(rows.length);
  });

  it("the accounts she has today are live; Porch & Party is paused and We Keep You Spry is held", () => {
    for (const code of ["W1", "MARGOT", "PNP", "B1", "B2"]) expect(live.map((r) => r.code), code).toContain(code);
    expect(by("PNP")).toMatchObject({ posting: "paused", hold: expect.stringContaining("Noelle") });
    expect(by("W1").hold).toMatch(/business check/);
  });

  it("holds no username, email address or key: the repo is public", () => {
    const text = readFileSync(new URL("../src/shared/boss/growth/tiktokAccounts.json", import.meta.url), "utf8");
    // every username and every address has an @ in it
    expect(text).not.toContain("@");
    expect(Object.keys(Object.assign({}, ...rows)).join(" ")).not.toMatch(/handle|username|email|login|password|token|secret/i);
  });

  it("no Buffer sign-in holds more than the free plan's 3 channels", () => {
    const per = new Map<string, number>();
    for (const r of rows) if (r.bufferAccount) per.set(r.bufferAccount, (per.get(r.bufferAccount) ?? 0) + 1);
    expect(per.size).toBeGreaterThan(0);
    for (const [account, n] of per) expect(n, account).toBeLessThanOrEqual(3);
  });

  it("Bible plus manifesting (S4) never shares a Buffer sign-in with a faith account", () => {
    const s4 = by("S4");
    expect(s4.stream).toBe("bible-manifesting");
    expect(rows.some((r) => r.stream === "faith")).toBe(true);
    for (const r of rows) if (r.bufferAccount === s4.bufferAccount) expect(r.stream, r.code).not.toBe("faith");
  });

  it("Noelle's standing orders point at the map", () => {
    const standing = readFileSync(new URL("../scripts/ops/noelle/standing.md", import.meta.url), "utf8");
    expect(standing).toContain("src/shared/boss/growth/tiktokAccounts.json");
  });
});
