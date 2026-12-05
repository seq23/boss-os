import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { writeBet, betTab } from "../../src/worker/boss/growth/bets";

// Noelle's bet log through the real D1 table (migration 0395). TEST map: one live business, one paused.
const MAP = { businesses: [
  { key: "test-live", label: "TEST Live", brain: "friends", status: "live", lead: "Noelle" },
  { key: "test-paused", label: "TEST Paused", brain: "friends", status: "paused", until: null, trigger: "until she says", lead: "Noelle" },
] };
const DAY = Date.parse("2026-12-07T18:00:00Z"); // Monday 7 Dec 2026, Central
const LATER = DAY + 28 * 86_400_000;
const PB = "pb:test-live:0123456789ab";
const open = (extra: any = {}) => ({ action: "open", run: "noelle-test-run", business: "test-live", channel: "pinterest", number: "TEST visits a week", floor: "beat the 4 weeks before", playbook: PB, ...extra });
const cols = [{ key: "business", label: "Business" }, { key: "verdict", label: "Verdict" }];

describe("Noelle's bet log (growth_bets)", () => {
  it("opens one bet per business, refuses a second, a paused business and a missing version, and judges only from the judge date", async () => {
    expect(await writeBet(env as any, { ...open(), playbook: undefined }, DAY, MAP)).toMatchObject({ written: false, why: expect.stringContaining("[NO_PLAYBOOK_VERSION]") });
    expect(await writeBet(env as any, { ...open(), playbook: "pb:other:0123456789ab" }, DAY, MAP)).toMatchObject({ written: false, why: expect.stringContaining("[NO_PLAYBOOK_VERSION]") });
    expect(await writeBet(env as any, open({ business: "test-paused", playbook: "pb:test-paused:0123456789ab" }), DAY, MAP)).toMatchObject({ written: false, why: expect.stringContaining("[PLAYBOOK_HELD]") });
    expect(await writeBet(env as any, { ...open(), run: "someone-else" }, DAY, MAP)).toMatchObject({ written: false });

    const first = await writeBet(env as any, open(), DAY, MAP);
    expect(first).toMatchObject({ written: true, judge_day: "2027-01-04" });
    expect(await writeBet(env as any, open({ channel: "search" }), DAY, MAP)).toMatchObject({ written: false, why: expect.stringContaining("[BET_OPEN]") });

    const judge = (extra: any) => writeBet(env as any, { action: "judge", run: "noelle-test-run", id: (first as any).id, playbook: PB, ...extra }, LATER - 86_400_000, MAP);
    expect(await judge({ verdict: "stop", reading: "12", lesson: "TEST lesson" })).toMatchObject({ written: false, why: expect.stringContaining("[TOO_EARLY]") });
    // An unread number holds it open, never a pass; a closing verdict on an unread number is refused.
    expect(await judge({ verdict: "held", reading: "not read: TEST reader down" })).toMatchObject({ written: true, verdict: "held" });
    const tab = await betTab(env as any, cols, DAY, MAP);
    expect(tab).toMatchObject({ state: "live", rows: [{ business: "TEST Live", verdict: "held: not read" }] });

    const onTime = (extra: any) => writeBet(env as any, { action: "judge", run: "noelle-test-run", id: (first as any).id, playbook: PB, ...extra }, LATER, MAP);
    expect(await onTime({ verdict: "changed", reading: "not read: still down", lesson: "x" })).toMatchObject({ written: false, why: expect.stringContaining("[BET_SHAPE]") });
    expect(await onTime({ verdict: "changed", reading: "3 a week", lesson: "" })).toMatchObject({ written: false, why: expect.stringContaining("one-line lesson") });
    expect(await onTime({ verdict: "changed", reading: "3 a week", lesson: "TEST: pins without a face drew nothing" })).toMatchObject({ written: true, verdict: "changed" });

    // The one changed version, then it cannot be changed again.
    const second = await writeBet(env as any, open({ changed_of: (first as any).id }), LATER, MAP);
    expect(second).toMatchObject({ written: true });
    const again = await writeBet(env as any, { action: "judge", run: "noelle-test-run", id: (second as any).id, playbook: PB, verdict: "changed", reading: "4", lesson: "TEST" }, LATER + 28 * 86_400_000, MAP);
    expect(again).toMatchObject({ written: false, why: expect.stringContaining("[SECOND_CHANGE]") });
    const rows = (await env.DB.prepare("SELECT verdict, playbook_version, changed_of FROM growth_bets WHERE business = 'test-live' ORDER BY created_at").all<any>()).results;
    expect(rows).toEqual([
      { verdict: "changed", playbook_version: PB, changed_of: null },
      { verdict: null, playbook_version: PB, changed_of: (first as any).id },
    ]);
  });

  it("a bet log that cannot be read says so on the tab, never 'no bets'", async () => {
    const broken = { DB: { prepare: () => { throw new Error("TEST D1 down"); } } };
    expect(await betTab(broken as any, cols, DAY, MAP)).toMatchObject({ state: "unread", rows: [], why: expect.stringContaining("could not be read") });
  });
});
