/**
 * THE TIKTOK ACCOUNT MAP (combined plan A5, 1 Jan 2027: one data file for every TikTok account of ours).
 * Only a live row exists; a planned row is never loaded to. The repo is public, so no address goes in it.
 * No account count is pinned: she has not ruled one.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MAP from "../src/shared/boss/growth/tiktokAccounts.json" with { type: "json" };
import SOCIAL from "../src/shared/boss/socialMap/manifest.json" with { type: "json" };

type Account = {
  code: string; business: string; language: string; state: string; posting: string;
  bufferAccount: string | null; channelId: string | null; owner: string; poster: string; profileApprovedBySequoia: string; stream?: string; hold?: string;
};
const rows = MAP.accounts as Account[];
const live = rows.filter((r) => r.state === "live");
const by = (code: string) => rows.find((r) => r.code === code)!;

/** A row may say these things and no others: free text is where a username written without "@" would slip in. */
const KEYS = ["code", "business", "language", "state", "posting", "bufferAccount", "channelId", "profileApprovedBySequoia", "owner", "poster", "stream", "note", "hold"];
const HOLDS = [
  "no posts, and no new name, before TikTok's business check is approved",
  "live accounts start only after the rehearsal passes",
  "paused until Noelle restarts",
  "a fluent Spanish read before its first post",
];
const NOTES = ["one voice for every app"];
const OWNERS = ["Claude until Noelle is on, then Noelle"];
const POSTERS = ["none", "none while social posting is off", "P&P Studio, paused until Noelle restarts"];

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

  it("the accounts she has today are live, and no live account that is not posting is without a hold", () => {
    for (const code of ["W1", "MARGOT", "PNP", "B1", "B2"]) expect(live.map((r) => r.code), code).toContain(code);
    expect(by("PNP").posting).toBe("paused");
    for (const r of live) if (r.posting !== "posting") expect(r.hold, r.code).toBeTruthy();
  });

  it("the two Spanish accounts on her list are Spanish and wait for a Spanish read", () => {
    for (const code of ["H1", "M5"]) {
      expect(by(code).language, code).toBe("es");
      expect(by(code).hold, code).toBe("a fluent Spanish read before its first post");
    }
    expect(rows.filter((r) => r.language === "es").map((r) => r.code)).toEqual(["H1", "M5"]);
  });

  it("every live account has its one row on the Social Map", () => {
    const social = (SOCIAL.rows as { platform: string; account_code?: string }[]).filter((r) => r.platform === "TikTok" && r.account_code);
    expect(social.map((r) => r.account_code).sort()).toEqual(live.map((r) => r.code).sort());
  });

  it("holds no username, email address or key: the repo is public", () => {
    const text = readFileSync(new URL("../src/shared/boss/growth/tiktokAccounts.json", import.meta.url), "utf8");
    // every address has an @ in it; a username may not, so the keys and the free text are a fixed list
    expect(text).not.toContain("@");
    for (const r of rows as (Account & { note?: string })[]) {
      expect(KEYS, `${r.code}: a key outside the list`).toEqual(expect.arrayContaining(Object.keys(r)));
      for (const [value, allowed] of [[r.hold, HOLDS], [r.note, NOTES], [r.owner, OWNERS], [r.poster, POSTERS]] as const) {
        if (value !== undefined) expect(allowed, r.code).toContain(value);
      }
    }
  });

  it("no Buffer sign-in holds more than the free plan's 3 channels", () => {
    const per = new Map<string, number>();
    for (const r of rows) if (r.bufferAccount) per.set(r.bufferAccount, (per.get(r.bufferAccount) ?? 0) + 1);
    expect(per.size).toBeGreaterThan(0);
    for (const [account, n] of per) expect(n, account).toBeLessThanOrEqual(3);
  });

  it("a Buffer sign-in holding a faith account holds only faith accounts", () => {
    const faith = new Set(rows.filter((r) => r.stream === "faith").map((r) => r.bufferAccount));
    expect(faith.size).toBeGreaterThan(0);
    for (const r of rows) if (faith.has(r.bufferAccount)) expect(r.stream, r.code).toBe("faith");
    // the one mixed account, Bible plus manifesting, is never on a faith sign-in
    expect(by("S4").stream).toBe("bible-manifesting");
    expect(faith.has(by("S4").bufferAccount)).toBe(false);
  });

  it("Noelle's standing orders point at the map and at the private file of names and sign-ins", () => {
    const standing = readFileSync(new URL("../scripts/ops/noelle/standing.md", import.meta.url), "utf8");
    expect(standing).toContain("src/shared/boss/growth/tiktokAccounts.json");
    expect(standing).toContain("~/Work/noelle/tiktok-signins.csv");
    expect(MAP._about).toContain("~/Work/noelle/tiktok-signins.csv");
  });
});
