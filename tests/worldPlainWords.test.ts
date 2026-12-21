import { describe, expect, it } from "vitest";
import { plainFault, plainVerdict, toHer, withoutCodes } from "../src/shared/boss/world/plainWords.mjs";
import { itemVerdict } from "../src/shared/boss/agents/measured.mjs";
import { BUSINESS_MAP, reasonOf } from "../src/shared/boss/businessMap.mjs";
import { foldMornings, pastInvite } from "../src/worker/boss/today/waiting";

/** World in her words. The inputs are what her live page showed on 21 Dec 2026. */
const MACHINE = /NAMED STOP|\[[A-Z_]{4,}\]|\w+\/\w+\/|[0-9a-f]{12,}|\bshe\b/;

describe("what World says", () => {
  it("a stop's code and file path never reach her, and its meaning does", () => {
    const map = plainFault("NAMED STOP [WHERE_MAP_DRIFT] 1 of 71 places on the map are not on this Mac: fix the map (src/shared/boss/maps/where.json) or the Mac");
    expect(map).not.toMatch(MACHINE); expect(map).toMatch(/Mac/);
    const other = plainFault("NAMED STOP [SOME_NEW_CODE] the bank refused the sign-in (400) (src/a/b.ts)");
    expect(other).toBe("Last run failed: the bank refused the sign-in");
    expect(plainFault(null)).toMatch(/no reason recorded/);
    expect(plainFault("word ".repeat(80))).toMatch(/word…$/);
  });
  it("a verdict made by the real measuring code is a sentence", () => {
    const none = { runs: 0, made: 0, ok_zero: 0, unknown: 0, failed: 0, redone: 0 };
    const why = itemVerdict({ duty: "d", what: "the tools report", count: 1, per: "week" }, 1, none).why;
    expect(plainVerdict(`the tools report: ${why}`)).toBe("the tools report: it was due and did not run");
    expect(plainVerdict("made 14 of 9 owed")).toBe("everything due was done");
    expect(plainVerdict("made 2 of 9 owed")).toBe("2 of 9 due were done");
  });
  it("every business that is not live speaks to her, not about her", () => {
    for (const b of (BUSINESS_MAP as any).businesses.filter((x: any) => x.status !== "live")) expect(toHer(reasonOf(b)), b.key).not.toMatch(MACHINE);
  });
  it("a task title loses its commit id and keeps its name", () => {
    expect(withoutCodes("Live outcome repair for seq23/seq-bin#334 at e3d002eefccfbab0e491b67167456a5fd84c9cac")).toBe("Live outcome repair for seq-bin change 334");
  });
  it("a Go? card stops waiting the day after its meeting, across a new year too", () => {
    const go = (body: string, first: string) => ({ key: "invite:x:first", body, first });
    expect(pastInvite(go("Thu 3 Dec, 12 pm Central", "2026-12-02"), "2026-12-21")).toBe(true);
    expect(pastInvite(go("Mon 21 Dec, 3 pm Central", "2026-12-19"), "2026-12-21")).toBe(false);
    expect(pastInvite(go("Mon 4 Jan, 3 pm Central", "2026-12-19"), "2026-12-21")).toBe(false);
    expect(pastInvite(go("Mon 4 Jan, 3 pm Central", "2026-12-19"), "2027-01-05")).toBe(true);
    expect(pastInvite({ key: "domain:x", body: "Thu 3 Dec", first: "2026-12-02" }, "2026-12-21")).toBe(false);
  });
});

describe("a money alert that is fine again", () => {
  const card = { id: "decide-cf", key: "risk:cf", title: "Cloudflare is heading past your $10 this month", body: "b" };
  it("leaves Today and World the morning its own check says so, and can come back", () => {
    const old = { day: "2026-12-07", decide: [card], still: [] };
    const other = { ...card, id: "decide-x", title: "Renew example.com?" };
    const fine = { day: "2026-12-22", decide: [], still: [], settled: [card.title] };
    expect([...foldMornings([{ ...old, decide: [card, other] }, fine]).keys()]).toEqual(["decide-x"]);
    const again = foldMornings([old, fine, { day: "2026-12-24", decide: [card], still: [] }]).get("decide-cf");
    expect(again?.first).toBe("2026-12-24");
  });
});
