import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { heldReasonOf } from "../../src/worker/boss/duties/held";
import { dutyStaleness, type DutyStalenessRow } from "../../src/worker/boss/duties/staleness";

/**
 * Hostile review 18 Dec 2026: a duty whose Schedule row is held (switched off on purpose) read OVERDUE on
 * Team and fired the stale-duty alert, while a real problem (the brief partial eight days running) was
 * invisible. The manifest `paused` sentence is the record of the hold.
 */
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("spa") },
} as unknown as Env;

const ROWS = [
  { id: "a", paused: "Held on the Mac's paused list.", trigger: { duty: "duty_held_one" } },
  { id: "b", trigger: { duty: "duty_live_one" } },
  { id: "c", paused: "   ", trigger: { duty: "duty_blank" } },
];

describe("heldReasonOf", () => {
  it("returns the row's sentence for a held duty, null for a live, blank or unknown one", () => {
    expect(heldReasonOf("duty_held_one", ROWS)).toBe("Held on the Mac's paused list.");
    expect(heldReasonOf("duty_live_one", ROWS)).toBeNull();
    expect(heldReasonOf("duty_blank", ROWS)).toBeNull();
    expect(heldReasonOf("duty_nobody", ROWS)).toBeNull();
    expect(heldReasonOf("", ROWS)).toBeNull();
  });
  it("an unreadable row list means not known to be held, never held", () => {
    expect(heldReasonOf("duty_held_one", null)).toBeNull();
    expect(heldReasonOf("duty_held_one", "oops")).toBeNull();
  });
  it("the real Schedule holds duty_scooter_sheet and does not hold duty_exec_intel", () => {
    expect(heldReasonOf("duty_scooter_sheet")).toMatch(/paused list/);
    expect(heldReasonOf("duty_exec_intel")).toBeNull();
  });
});

describe("a held duty is not stale; a live one still is", () => {
  const base: DutyStalenessRow = {
    id: "duty_scooter_sheet", name: "Scooter sheet", cadence: "weekly", weekday: 2, weekdays: null, local_hour: 7, local_minute: 30,
    timezone: "America/Chicago", suspended: 0, last_run_at: null, created_at: Date.UTC(2026, 9, 25, 18, 0),
  };
  const now = Date.UTC(2026, 11, 18, 12, 0);
  it("held: not stale, reason says held on purpose", () => {
    const s = dutyStaleness(base, now);
    expect(s.stale).toBe(false);
    expect(s.reason).toMatch(/^Held on purpose:/);
  });
  it("NEGATIVE: the same clock on a duty the Schedule does not hold is stale", () => {
    expect(dutyStaleness({ ...base, id: "duty_exec_intel" }, now).stale).toBe(true);
  });
});

describe("/employees/roster", () => {
  it("/roster: a held duty reads state held with its reason and is never overdue; a live overdue duty still is", async () => {
    // Both duties are overdue by their own clock: next_due_at far in the past.
    await env.DB.prepare(`UPDATE standing_duties SET suspended = 0, next_due_at = 1000 WHERE id IN ('duty_scooter_sheet', 'duty_exec_intel')`).run();
    const unlock = await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/auth/unlock", {
      method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.10" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE }),
    }), outer);
    const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0]!;
    const res = await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/employees/roster", { headers: { cookie } }), outer);
    expect(res.status).toBe(200);
    const body = await res.json<any>();
    const duties = ((body.data ?? body).roster ?? (body.data ?? body)).flatMap((e: any) => e.duties ?? []);
    const held = duties.find((d: any) => d.id === "duty_scooter_sheet");
    const live = duties.find((d: any) => d.id === "duty_exec_intel");
    expect(held).toMatchObject({ state: "held", overdue: false });
    expect(held.held_reason).toMatch(/paused list/);
    expect(live.overdue).toBe(true);
    expect(live.held_reason).toBeNull();
  });
});
