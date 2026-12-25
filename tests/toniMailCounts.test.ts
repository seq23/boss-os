/**
 * TONI'S COUNTS REACH THE DAILY CHECK (27 Nov 2026, #584 Not built). Her billing and lock jobs keep each day's
 * listed and handled counts in their own state files; the generic worker check reads them, so her rows show
 * real numbers instead of "couldn't check". An unread mailbox, a missing state file or a day with no run is
 * "unknown", never a pass.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countsLine, mailCounts } from "../scripts/ops/lib/toni-mail.mjs";
import { readMailCounts, workerChecks } from "../scripts/ops/lib/worker-checks.mjs";
import manifest from "../src/shared/boss/schedule/manifest.json";

const NOW = Date.parse("2026-11-26T16:40:00Z"); // 10:40 Central, the day's risk watch
const box = (id: string, count: number, handled: number, why: string | null = null) => ({ id, count, handled, why });

describe("mailCounts", () => {
  it("sums both mailboxes for the day, names an unread one, and keeps eight days", () => {
    const old = { "2026-11-10": { source: 1, handled: 1, unread: [] }, "2026-11-20": { source: 2, handled: 2, unread: [] } };
    const counts = mailCounts([box("spry", 4, 4), box("personal", 3, 1, "authorization failed")], old, NOW);
    expect(counts["2026-11-26"]).toEqual({ source: 7, handled: 5, unread: ["personal"] });
    expect(counts["2026-11-20"]).toBeDefined();
    expect(counts["2026-11-10"]).toBeUndefined();
  });

  it("5 Dec 2026: a mailbox Google slowed is named on the day and the run-log line, never read as full coverage", () => {
    const counts = mailCounts([box("spry", 176, 176), { ...box("personal", 1702, 396), slowed: true }], {}, NOW);
    expect(counts["2026-11-26"]).toEqual({ source: 1878, handled: 572, unread: [], slowed: ["personal"] });
    expect(countsLine("outside-locks", counts, NOW)).toBe("TONI-COUNTS outside-locks 2026-11-26: listed 1878, handled 572, slowed: personal");
    expect(mailCounts([box("spry", 1, 1)], {}, NOW)["2026-11-26"]).not.toHaveProperty("slowed");
  });
});

// The counting is under test, not whether she has the job paused this week (outside-locks is held since 14 Dec 2026).
const running = { ...manifest, rows: manifest.rows.map((r) => ({ ...r, paused: undefined })) };
function check(states: Record<string, unknown> | null, day = "2026-11-26") {
  const dir = mkdtempSync(join(tmpdir(), "toni-counts-"));
  for (const [name, state] of Object.entries(states ?? {})) writeFileSync(join(dir, `${name}.json`), JSON.stringify(state));
  return readMailCounts(day, manifest, { BOSS_OS_STATE_DIR: dir }).then((mailCounts) => {
    const rows = workerChecks(running as any, { duties: [], workerEvidence: { day, mailCounts } }, { disabled: new Set(), activity: {} });
    return { risk: rows.find((r) => r.id === "worker-check:risk-watch")!, locks: rows.find((r) => r.id === "worker-check:outside-locks")! };
  });
}

describe("the daily check reads Toni's counts", () => {
  it("real numbers: handled all is verified, with the counts in the evidence", async () => {
    const { risk } = await check({ "risk-watch": { counts: { "2026-11-26": { source: 12, handled: 12, unread: [] } } } });
    expect(risk).toMatchObject({ state: "verified", evidence: "2026-11-26: handled 12 of 12 source items." });
  });

  it("fewer handled than listed is missing", async () => {
    const { risk } = await check({ "risk-watch": { counts: { "2026-11-26": { source: 12, handled: 9, unread: [] } } } });
    expect(risk).toMatchObject({ state: "missing", evidence: "2026-11-26: handled 9 of 12 source items.", work: { owed: 12, done: 9 } });
  });

  it("zero listed with both mailboxes read is a reading: nothing to handle", async () => {
    const { risk } = await check({ "risk-watch": { counts: { "2026-11-26": { source: 0, handled: 0, unread: [] } } } });
    expect(risk).toMatchObject({ state: "nothing_due", work: { owed: 0, done: 0 } });
  });

  it("an unread mailbox (free reader down, allowance spent) is unknown, never verified", async () => {
    const { risk } = await check({ "risk-watch": { counts: { "2026-11-26": { source: 5, handled: 5, unread: ["personal"] } } } });
    expect(risk).toMatchObject({ state: "unknown" });
    expect(risk).not.toHaveProperty("work");
  });

  it("no state file, or no run that day, is unknown", async () => {
    expect((await check(null)).risk.state).toBe("unknown");
    expect((await check({ "risk-watch": { counts: { "2026-11-25": { source: 1, handled: 1, unread: [] } } } })).risk.state).toBe("unknown");
  });

  it("the weekly lock check reads its own file on its Friday", async () => {
    const { locks } = await check({ "outside-locks": { counts: { "2026-11-27": { source: 3, handled: 3, unread: [] } } } }, "2026-11-27");
    expect(locks).toMatchObject({ state: "verified", evidence: "2026-11-27: handled 3 of 3 source items." });
  });
});

describe("a log's date proves only the day it names (21 Dec 2026)", () => {
  const plumbing = { rows: [{ id: "sync", name: "Sync", what: "x", slots: ["daily 05:00"], trigger: { launchd: ["com.seq.sync"] } }],
    workerJobs: { sync: { owner: "Kendra", kind: "plumbing" } } };
  const read = (wrote: string[]) => (workerChecks(plumbing as any, { duties: [], workerEvidence: { day: "2026-12-20", runs: {}, workflows: {}, worker: {} } } as any,
    { disabled: new Set(), activity: { "com.seq.sync": new Set(wrote) } } as any) as any[]).find((r) => r.id === "worker-check:sync");
  it("written that day is a run; written only since is no proof, never verified", () => {
    expect(read(["2026-12-20"])).toMatchObject({ state: "verified" });
    expect(read(["2026-12-21"])).toMatchObject({ state: "no_proof" });
  });

  it("a job with no count says when it did run, so Simone can tell that from no record at all", () => {
    const uncounted = { rows: plumbing.rows, workerJobs: { sync: { owner: "Kendra", kind: "reads-meaning", source: { count: "unavailable" }, handled: { count: "unavailable" } } } };
    const at = (wrote: string[]) => (workerChecks(uncounted as any, { duties: [], workerEvidence: { day: "2026-12-20", runs: {}, workflows: {}, worker: {} } } as any,
      { disabled: new Set(), activity: { "com.seq.sync": new Set(wrote) } } as any) as any[])[0];
    expect(at(["2026-12-20"])).toMatchObject({ state: "no_proof", ran: true });
    expect(at([]).ran).toBeUndefined();
  });
});

describe("a due Mac job that never wrote is missing, not a standing gap", () => {
  const rows = [{ id: "sync", name: "Sync", what: "x", slots: ["daily 05:00"], trigger: { launchd: ["com.seq.sync"] } }];
  const schedule = (kind: string) => ({ rows, workerJobs: { sync: kind === "plumbing" ? { kind } : { kind, source: { count: "unavailable" }, handled: { count: "unavailable" } } } });
  const read = (kind: string, wrote: string[]) => (workerChecks(schedule(kind) as any, { duties: [], workerEvidence: { day: "2026-12-21", runs: {}, workflows: {}, worker: {} } },
    { disabled: new Set(), logged: new Set(["com.seq.sync"]), activity: { "com.seq.sync": new Set(wrote) } } as any) as any[])[0];
  it("says missing when its own log holds nothing that day or since, and keeps a later write as no proof", () => {
    for (const kind of ["plumbing", "scan"]) {
      expect(read(kind, [])).toMatchObject({ state: "missing" });
      expect(read(kind, ["2026-12-20"])).toMatchObject({ state: "missing" });
    }
    expect(read("plumbing", ["2026-12-22"])).toMatchObject({ state: "no_proof" });
  });
});
