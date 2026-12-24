import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, apiJson } from "./helpers";
import schedule from "../../src/shared/boss/schedule/manifest.json";
import { targetsOf } from "../../src/shared/boss/switches/flip.mjs";
import { OWNER_DUTY_PAUSE_REASON, SIMONE_DUTY_PAUSE_REASON } from "../../src/worker/boss/duties/ownerEdits";
import { reconcileWants, loadWants, macWork } from "../../src/worker/boss/switches/flip";
import { switchView } from "../../src/worker/boss/routes/switches";
import { runStopRead } from "../../src/worker/boss/index";

/**
 * OFF REALLY STOPS A JOB (24 Dec 2026, On and off step 2). Her words: "i feel like the other session wp xmas
 * blitz 1 can just do 1-4 and u do the rest". Each case is a way a tap could say "off" for a job that still
 * runs, or put back a job she had off. Nothing here leaves the machine: the Mac is a posted report.
 */
const ROWS = (schedule as { rows: any[] }).rows;
const KDP = "kdp-publish";
const DUTY = "duty_kdp_publish";
const LABEL = "com.seq.kdp-publish";
const db = () => (env as any).DB as D1Database;
const setting = (key: string, value: string, at = Date.now()) =>
  db().prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(key, value, at).run();
const duty = () => db().prepare(`SELECT suspended, suspended_reason FROM standing_duties WHERE id = ?`).bind(DUTY).first<{ suspended: number; suspended_reason: string | null }>();
const setDuty = (suspended: number, reason: string | null) => db().prepare(`UPDATE standing_duties SET suspended = ?, suspended_reason = ? WHERE id = ?`).bind(suspended, reason, DUTY).run();
const macSees = (loaded: boolean, more: Record<string, unknown> = {}) => api("/api/switches/report", { method: "POST", body: { launchd: [{ label: LABEL, loaded, ...more }] } });
/** Moves the Turn on into the past, so a read posted now is plainly after it. Reads already taken move with it:
 * a read from before the Turn on stays before it. */
const askedAgo = async (ms: number) => {
  await db().prepare(`UPDATE switch_wants SET lifted_at = lifted_at - ? WHERE lifted_at IS NOT NULL`).bind(ms).run();
  await db().prepare(`UPDATE switch_reads SET read_at = read_at - ?`).bind(ms).run();
};
const DAY = 24 * 3600_000;
const ALARM = `output:switch_restore:${LABEL}`;
const alarm = () => db().prepare(`SELECT text, task_id, status FROM system_alarms WHERE alarm_key = ?`).bind(ALARM).first<{ text: string; task_id: string | null; status: string }>();
const macKeys = async () => (await loadWants(db())).filter((w) => w.key === `launchd:${LABEL}`).length;
const tap = (row: string, what: "off" | "on", body: unknown = { confirm: true }) => apiJson(`/api/switches/${row}/${what}`, { method: "POST", body });

beforeEach(async () => {
  await db().prepare(`DELETE FROM switch_wants`).run();
  await db().prepare(`DELETE FROM switch_reads`).run();
  await db().prepare(`DELETE FROM system_alarms WHERE alarm_key = ?`).bind(ALARM).run();
  await db().prepare(`DELETE FROM settings WHERE key IN ('owner_operating_stop','noelle_control','stop_everything_keeps_search')`).run();
  await setDuty(0, null);
});

describe("the migration", () => {
  it("has its table from migration 0434", async () => {
    expect(await db().prepare(`SELECT migration FROM schema_version WHERE migration = '0434_boss_switch_wants'`).first()).toEqual({ migration: "0434_boss_switch_wants" });
    await db().prepare(`SELECT key, holder, at, was_on, lifted_at FROM switch_wants LIMIT 1`).all();
  });
});

describe("a tap is checked before anything is asked", () => {
  it("an unknown row is a 404, and Off without the second tap is a 400 that asks for nothing", async () => {
    expect((await tap("no-such-job", "off")).status).toBe(404);
    expect((await tap(KDP, "off", {})).status).toBe(400);
    expect((await apiJson(`/api/switches/${KDP}/off`, { method: "POST" })).status).toBe(400);
    expect((await tap(KDP, "off", { confirm: "yes" })).status).toBe(400);
    expect(await loadWants(db())).toEqual([]);
    expect((await duty())?.suspended).toBe(0);
  });

  it("a job with no switch here, or one that is not hers, is a 409 and asks for nothing", async () => {
    const view = await switchView(env as any);
    const ghOnly = view.items.find((i) => i.owner === "yours" && ROWS.some((r) => r.id === i.id && targetsOf(r).reach.length === 0))!;
    const theirs = view.items.find((i) => i.owner !== "yours" && ROWS.some((r) => r.id === i.id))!;
    expect(ghOnly && theirs).toBeTruthy();
    for (const id of [ghOnly.id, theirs.id]) {
      expect((await tap(id, "off")).status, id).toBe(409);
      expect((await tap(id, "on")).status, id).toBe(409);
    }
    expect(await loadWants(db())).toEqual([]);
  });

  it("a forged holder, key or label in the body is ignored: the holder is always her tap and the keys the Schedule's", async () => {
    const r = await tap(KDP, "off", { confirm: true, holder: "stop:everything", key: "duty:duty_other", keys: ["launchd:com.seq.post-land-check"], label: "com.seq.other", was_on: 0 });
    expect(r.status).toBe(200);
    const wants = await loadWants(db());
    expect(new Set(wants.map((w) => w.holder))).toEqual(new Set(["owner"]));
    expect(wants.map((w) => w.key).sort()).toEqual([`duty:${DUTY}`, `launchd:${LABEL}`]);
  });
});

describe("Off asks, the read back says", () => {
  it("pauses the duty at once but shows Turning off, never off, until the Mac read agrees", async () => {
    await macSees(true);
    const off = await tap(KDP, "off");
    expect(off.status).toBe(200);
    expect((await duty())?.suspended).toBe(1);
    expect(off.body.data.flip.turning_off).toBe(true);
    const item = (await switchView(env as any)).items.find((i) => i.id === KDP)!;
    expect(item.state).not.toBe("off");
    expect(await macWork(env as any)).toEqual({ off: [{ label: LABEL, holders: ["owner"] }], restore: [], workflows: { off: [], restore: [] } });
    await macSees(false);
    const after = (await switchView(env as any)).items.find((i) => i.id === KDP)!;
    expect(after.state).toBe("off");
    expect((after as any).flip.turning_off).toBe(false);
  });

  it("On puts back only what was on: the duty at once, the Mac label when its read shows it loaded again", async () => {
    await macSees(true);
    await tap(KDP, "off");
    await macSees(false);
    const on = await tap(KDP, "on");
    expect(on.status).toBe(200);
    expect((await duty())?.suspended).toBe(0);
    expect(await macWork(env as any)).toEqual({ off: [], restore: [LABEL], workflows: { off: [], restore: [] } });
    // Until the Mac reads it loaded and not paused, the ask to put it back stays.
    await reconcileWants(env as any);
    expect((await loadWants(db())).map((w) => w.key)).toEqual([`launchd:${LABEL}`]);
    await askedAgo(1000);
    await macSees(true);
    await reconcileWants(env as any);
    expect(await loadWants(db())).toEqual([]);
  });

  it("a job that was already off before the tap is never switched on by Undo", async () => {
    await setDuty(1, SIMONE_DUTY_PAUSE_REASON);
    await macSees(false);
    await tap(KDP, "off");
    await tap(KDP, "on");
    expect(await duty()).toEqual({ suspended: 1, suspended_reason: SIMONE_DUTY_PAUSE_REASON });
    expect(await macWork(env as any)).toEqual({ off: [], restore: [], workflows: { off: [], restore: [] } });
    expect(await loadWants(db())).toEqual([]);
  });

  it("a duty she paused by hand is not resumed by a lift unless this page paused it", async () => {
    await macSees(true);
    await tap(KDP, "off");
    await setDuty(1, "Paused by someone else");
    await tap(KDP, "on");
    expect(await duty()).toEqual({ suspended: 1, suspended_reason: "Paused by someone else" });
  });

  it("tapped Off while her Mac was asleep, Turn on still brings the Mac job back", async () => {
    await tap(KDP, "off");
    // Nothing read yet: the Mac wakes, pauses it, and reports that.
    await macSees(false, { paused: { why: "Boss OS switch: owner" } });
    await tap(KDP, "on");
    expect(await macWork(env as any)).toEqual({ off: [], restore: [LABEL], workflows: { off: [], restore: [] } });
  });
});

describe("a Mac job asked back on is kept until it is read back", () => {
  const offThenOn = async () => {
    await macSees(true);
    await tap(KDP, "off");
    await tap(KDP, "on");
  };

  it("a loaded read taken before Turn on is not a read back", async () => {
    await offThenOn();
    await reconcileWants(env as any);
    expect(await macKeys()).toBe(1);
    expect(await macWork(env as any)).toEqual({ off: [], restore: [LABEL], workflows: { off: [], restore: [] } });
  });

  it("a silent Mac: a day later an alarm, never a give-up, and no repair a Mac asleep cannot use", async () => {
    await offThenOn();
    await askedAgo(DAY - 60_000);
    await reconcileWants(env as any);
    expect(await alarm()).toBeNull();
    await askedAgo(120_000);
    await reconcileWants(env as any);
    expect(await macKeys()).toBe(1);
    expect(await macWork(env as any)).toEqual({ off: [], restore: [LABEL], workflows: { off: [], restore: [] } });
    expect(await alarm()).toMatchObject({ status: "open", task_id: null });
    expect((await alarm())?.text).toContain("has not reported on it since");
  });

  it("a Mac that answers and still shows it paused gets a repair, and the alarm closes on the read back", async () => {
    await offThenOn();
    await askedAgo(DAY + 1000);
    await macSees(false, { paused: { why: "Boss OS switch: owner" } });
    await reconcileWants(env as any);
    expect(await macKeys()).toBe(1);
    const open = await alarm();
    expect(open?.text).toContain("still paused");
    expect(open?.task_id).toBeTruthy();
    await macSees(true);
    await reconcileWants(env as any);
    expect(await loadWants(db())).toEqual([]);
    expect((await alarm())?.status).toBe("closed");
  });

  it("switching it Off again closes the alarm: it is asked off, not asked back", async () => {
    await offThenOn();
    await askedAgo(DAY + 1000);
    await reconcileWants(env as any);
    expect((await alarm())?.status).toBe("open");
    await tap(KDP, "off");
    expect((await alarm())?.status).toBe("closed");
  });

  it("paused by someone else by then: not this page's to resume, the ask is let go", async () => {
    await offThenOn();
    await askedAgo(1000);
    await macSees(false, { paused: { why: "paused by hand" } });
    await reconcileWants(env as any);
    expect(await loadWants(db())).toEqual([]);
  });

  it("a job never seen on that this Mac cannot load is let go; one whose file is there is kept", async () => {
    await tap(KDP, "off");
    await tap(KDP, "on");
    await askedAgo(1000);
    await macSees(false, { returns: true });
    await reconcileWants(env as any);
    expect(await macKeys()).toBe(1);
    await macSees(false);
    await reconcileWants(env as any);
    expect(await loadWants(db())).toEqual([]);
    expect(await alarm()).toBeNull();
  });
});

describe("a stop and her own tap share one hold", () => {
  it("Stop everything holds the duty; her Off then On leaves it held; lifting the stop puts it back", async () => {
    await macSees(true);
    await setting("owner_operating_stop", "stopped");
    await reconcileWants(env as any);
    expect((await duty())?.suspended).toBe(1);
    expect((await loadWants(db())).some((w) => w.holder === "stop:everything" && w.key === `duty:${DUTY}`)).toBe(true);

    await tap(KDP, "off");
    const on = await tap(KDP, "on");
    expect(on.body.data.still_held_by).toEqual(["Stop everything"]);
    expect((await duty())?.suspended).toBe(1);

    await setting("owner_operating_stop", "running");
    await reconcileWants(env as any);
    expect((await duty())?.suspended).toBe(0);
    expect(OWNER_DUTY_PAUSE_REASON).toBeTruthy();
  });

  it("Stop everything asks her Mac to switch off GitHub jobs, and keeps asking them back on until GitHub reads them on", async () => {
    const ID = "approvalprep/pinterest-refill.yml";
    const sees = (state: string) => db().prepare(`INSERT INTO switch_reads (key, value, read_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, read_at = excluded.read_at`).bind("gh:approvalprep/.github/workflows/pinterest-refill.yml", JSON.stringify({ state }), Date.now()).run();
    const held = async () => (await loadWants(db())).filter((w) => w.key === `workflow:${ID}`);
    await sees("active");
    await setting("owner_operating_stop", "stopped");
    await reconcileWants(env as any);
    expect((await held()).map((w) => [w.holder, w.was_on])).toEqual([["stop:everything", 1]]);
    expect((await macWork(env as any)).workflows.off).toContain(ID);
    expect((await macWork(env as any)).workflows.off.filter((id) => id.startsWith("WPP-llm/"))).toEqual([]);

    await sees("disabled_manually");
    await setting("owner_operating_stop", "running");
    await reconcileWants(env as any);
    expect((await macWork(env as any)).workflows.restore).toContain(ID);
    expect((await held()).length).toBe(1);

    await askedAgo(1000);
    await sees("active");
    await reconcileWants(env as any);
    expect(await held()).toEqual([]);
  });

  it("the cron's read-back wrapper reconciles first, so a lifted hold is put back without a tap", async () => {
    await db().prepare(`INSERT INTO switch_wants (key, holder, at, was_on, lifted_at) VALUES (?,?,?,?,?)`).bind(`duty:${DUTY}`, "owner", Date.now() - 5000, 1, Date.now() - 1000).run();
    await setDuty(1, OWNER_DUTY_PAUSE_REASON);
    await runStopRead(env as any);
    expect((await duty())?.suspended).toBe(0);
    expect(await loadWants(db())).toEqual([]);
  });

  it("a reconcile that fails is logged and never stops the read back", async () => {
    await db().prepare(`ALTER TABLE switch_wants RENAME TO switch_wants_away`).run();
    try {
      await expect(runStopRead(env as any)).resolves.toEqual({ ran: false, failed: [] });
    } finally {
      await db().prepare(`ALTER TABLE switch_wants_away RENAME TO switch_wants`).run();
    }
  });
});

describe("the words before a stop", () => {
  it("name what stays on first, and Search stays on unless her setting says no", async () => {
    const yes = await apiJson("/api/stop-state/confirm");
    expect(yes.status).toBe(200);
    expect(yes.body.data.keeps_search).toBe(true);
    expect(yes.body.data.everything.startsWith("Stays on:")).toBe(true);
    expect(yes.body.data.everything).toMatch(/Search jobs/);
    await setting("stop_everything_keeps_search", "no");
    const no = await apiJson("/api/stop-state/confirm");
    expect(no.body.data.keeps_search).toBe(false);
    expect(no.body.data.everything).not.toMatch(/Search jobs/);
  });
});
