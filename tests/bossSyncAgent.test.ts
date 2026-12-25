import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocal, enqueue, syncOnce, status, backoffMs, runSeatWorkCycle } from "../scripts/sync-agent/agent.mjs";
import { buildSeatReport, defaultClearStaleDelivers, reportSeatProbes } from "../scripts/sync-agent/runner.mjs";
import { createSeatExhaustion } from "../scripts/sync-agent/seatExhaustion.mjs";

/**
 * Batch 5 — the private-side sync agent.
 *
 * IT LIVES IN THE CHASSIS SUITE, NOT tests/boss, and the reason is mechanical: the agent uses
 * node:sqlite for its local replica, and tests/boss runs inside workerd where that does not exist.
 * The code under test is a Node process on the private machine, so a Node test is the honest place
 * for it.
 *
 * The cloud is stubbed. What matters here is not that a happy path works but that an OUTAGE does
 * not lose anything, because losing a capture during an outage is the one failure an agent exists
 * to prevent and the one nobody notices for months.
 */
let dir: string;
let db: any;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "boss-agent-"));
  db = openLocal(join(dir, "local.db"));
});
afterEach(() => {
  try { db?.close?.(); } catch { /* already closed */ }
  rmSync(dir, { recursive: true, force: true });
});

const reply = (data: unknown, ok = true, httpOk = true) =>
  ({ ok: httpOk, status: httpOk ? 200 : 500, json: async () => (ok ? { ok: true, data } : { ok: false, error: "no" }), headers: new Headers() }) as any;

function cloud(handlers: Record<string, (body: any) => any>) {
  const seen: string[] = [];
  const fetchImpl = async (url: string, init: any = {}) => {
    const path = new URL(url).pathname;
    seen.push(path);
    const body = init.body ? JSON.parse(init.body) : {};
    const h = Object.entries(handlers).find(([p]) => path.startsWith(p));
    if (!h) return reply({});
    return h[1](body);
  };
  return { fetchImpl, seen };
}

const opts = (fetchImpl: any) => ({ origin: "https://boss.test", deviceId: "dev_mac", fetchImpl, now: 1_000_000 });

describe("Batch 5 — the local sync agent", () => {
  it("drains the outbox when the cloud applies what it sent", async () => {
    const id = enqueue(db, { entity: "tasks", recordId: "t1" });
    const { fetchImpl } = cloud({
      "/api/boss/sync/push": () => reply({ results: [{ mutation_id: id, status: "APPLIED", seq: 1, version: 1 }] }),
      "/api/boss/sync/pull": () => reply({ mutations: [], next_seq: 0 }),
    });
    const h = await syncOnce(db, opts(fetchImpl));
    expect(h.pushed).toBe(1);
    expect(status(db).outbox).toBe(0);
    expect(status(db).last_success_at).toBeTruthy();
  });

  /** The case that matters. */
  it("keeps everything through an outage, backs off, and drops nothing", async () => {
    enqueue(db, { entity: "tasks", recordId: "t1" });
    enqueue(db, { entity: "tasks", recordId: "t2" });
    const { fetchImpl } = cloud({ "/api/boss/sync/push": () => { throw new Error("ECONNREFUSED"); } });

    const h = await syncOnce(db, opts(fetchImpl));
    expect(h.kept).toBe(2);
    expect(h.error).toMatch(/ECONNREFUSED/);
    expect(status(db).outbox).toBe(2);
    expect(status(db).last_error).toMatch(/ECONNREFUSED/);

    const rows = db.prepare("SELECT attempts, next_try_at FROM agent_outbox").all();
    for (const r of rows) {
      expect(r.attempts).toBe(1);
      expect(r.next_try_at).toBeGreaterThan(1_000_000);
    }
  });

  it("moves a conflict out of the outbox so the queue can still drain", async () => {
    const id = enqueue(db, { entity: "tasks", recordId: "t1", baseVersion: 1 });
    const { fetchImpl } = cloud({
      "/api/boss/sync/push": () => reply({ results: [{ mutation_id: id, status: "CONFLICT", currentVersion: 3 }] }),
      "/api/boss/sync/pull": () => reply({ mutations: [], next_seq: 0 }),
    });
    const h = await syncOnce(db, opts(fetchImpl));
    expect(h.conflicts).toBe(1);
    const s = status(db);
    expect(s.outbox).toBe(0);
    expect(s.conflicts).toBe(1);
    expect(db.prepare("SELECT reason FROM agent_conflict").get().reason).toMatch(/base 1 vs current 3/);
  });

  it("records a refusal and never retries it into a different answer", async () => {
    const id = enqueue(db, { entity: "dream_entries", recordId: "d1" });
    const { fetchImpl } = cloud({
      "/api/boss/sync/push": () => reply({ results: [{ mutation_id: id, status: "REFUSED", reason: "LOCAL_ONLY — NOTHING TRANSMITTED" }] }),
      "/api/boss/sync/pull": () => reply({ mutations: [], next_seq: 0 }),
    });
    const h = await syncOnce(db, opts(fetchImpl));
    expect(h.refused).toBe(1);
    expect(status(db).outbox).toBe(0);
    expect(db.prepare("SELECT reason FROM agent_conflict").get().reason).toMatch(/NOTHING TRANSMITTED/);
  });

  /**
   * Acknowledging before the rows are durable would advance the cursor past mutations this machine
   * never stored, and nothing would send them again — silent and permanent.
   */
  it("stores what it pulled BEFORE it acknowledges, and only then moves the cursor", async () => {
    const { fetchImpl, seen } = cloud({
      "/api/boss/sync/pull": () => reply({ mutations: [{ seq: 7, mutation_id: "m1", entity: "tasks", record_id: "t9", result_version: 2 }], next_seq: 7 }),
      "/api/boss/sync/ack": () => reply({ last_seq: 7 }),
    });
    const h = await syncOnce(db, opts(fetchImpl));
    expect(h.pulled).toBe(1);
    expect(seen.indexOf("/api/boss/sync/pull")).toBeLessThan(seen.indexOf("/api/boss/sync/ack"));
    expect(status(db).cursor).toBe(7);
    expect(status(db).received).toBe(1);
  });

  it("does not advance the cursor when the pull fails", async () => {
    const { fetchImpl } = cloud({ "/api/boss/sync/pull": () => { throw new Error("gone"); } });
    const h = await syncOnce(db, opts(fetchImpl));
    expect(h.error).toMatch(/gone/);
    expect(status(db).cursor).toBe(0);
  });

  it("backs off exponentially and stops at five minutes", () => {
    expect(backoffMs(1)).toBe(2000);
    expect(backoffMs(3)).toBe(8000);
    expect(backoffMs(30)).toBe(300_000);
  });
});

describe("seat availability reporting from her Mac (5 Dec 2026, migration 0400)", () => {
  it("a cycle with NO usable seat still reports to /backends/claim with no backend_id, carrying reason, until and bounded fields", async () => {
    const now = 1_700_000_000_000;
    const exhaustion = createSeatExhaustion({ now: () => now });
    const spentUntil = exhaustion.mark("bk_claude_code", 2 * 3600);
    const posted: Array<{ path: string; body: any }> = [];
    const fetchImpl = async (url: string, init: any = {}) => {
      const path = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : {};
      posted.push({ path, body });
      return reply({ run: null, reason: "No usable seat was offered on this machine; seat availability was recorded." });
    };

    const longDetail = "OPENAI_API_KEY is set. " + "x".repeat(400);
    const out = await runSeatWorkCycle({
      origin: "https://boss.test",
      deviceId: "dev_mac",
      preflightResults: [
        { backend_id: "bk_claude_code", ok: true, detail: "ok" },
        { backend_id: "bk_codex", ok: false, detail: longDetail },
      ],
      exhaustion,
      now,
      fetchImpl: fetchImpl as any,
    });

    expect(out.claimed).toBe(false);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.path).toBe("/api/boss/backends/claim");
    expect(posted[0]!.body.device_id).toBe("dev_mac");
    expect(posted[0]!.body.backend_id).toBeUndefined();
    expect(posted[0]!.body.seats.usable).toEqual([]);
    expect(posted[0]!.body.seats.unusable).toHaveLength(2);
    const claudeEntry = posted[0]!.body.seats.unusable.find((u: any) => u.backend_id === "bk_claude_code");
    const codexEntry = posted[0]!.body.seats.unusable.find((u: any) => u.backend_id === "bk_codex");
    expect(claudeEntry).toEqual({ backend_id: "bk_claude_code", why: "local memory holds this seat out of usage", until: spentUntil });
    expect(codexEntry.why.length).toBe(300);
    expect(codexEntry.until).toBeUndefined();
  });

  it("bounds until to at most 7 days ahead and derives fallback_from from the same unusable list on a normal claim", async () => {
    const now = 1_700_000_000_000;
    const report = buildSeatReport({
      preflightResults: [
        { backend_id: "bk_claude_code", ok: true, detail: "ok" },
        { backend_id: "bk_codex", ok: true, detail: "ok" },
      ],
      exhaustion: { activeUntil: (id) => (id === "bk_codex" ? now + 30 * 86_400_000 : null) },
      now,
    });
    expect(report.usable).toEqual(["bk_claude_code"]);
    expect(report.unusable).toHaveLength(1);
    expect(report.unusable[0]!.until).toBe(now + 7 * 86_400_000);

    const posted: any[] = [];
    const fetchImpl = async (_url: string, init: any = {}) => {
      posted.push(JSON.parse(init.body));
      return reply({ run: null });
    };
    await runSeatWorkCycle({
      origin: "https://boss.test",
      deviceId: "dev_mac",
      preflightResults: [
        { backend_id: "bk_claude_code", ok: true, detail: "ok" },
        { backend_id: "bk_codex", ok: false, detail: "not signed in" },
      ],
      now,
      fetchImpl: fetchImpl as any,
    });
    expect(posted).toHaveLength(1);
    expect(posted[0].backend_id).toBe("bk_claude_code");
    expect(posted[0].fallback_from).toEqual(["bk_codex"]);
    expect(posted[0].seats).toEqual({
      usable: ["bk_claude_code"],
      unusable: [{ backend_id: "bk_codex", why: "not signed in" }],
    });
  });

  it("reportSeatProbes posts live/dead seat probes to /api/boss/credentials/probe with no '@' in detail", async () => {
    const sent: Array<{ path: string; body: any }> = [];
    const fetchImpl = async (url: string, init: any = {}) => {
      sent.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
      return reply({ applied: [{ id: "cred_seat_claude_code", state: "live" }, { id: "cred_seat_codex", state: "dead" }] });
    };
    const res = await reportSeatProbes(
      [
        { backend_id: "bk_claude_code", ok: true, detail: "signed in" },
        { backend_id: "bk_codex", ok: false, detail: "session expired for user@example.com" },
      ],
      { origin: "https://boss.test", fetchImpl: fetchImpl as any },
    );
    expect(res.posted).toBe(2);
    expect(sent[0]!.path).toBe("/api/boss/credentials/probe");
    expect(sent[0]!.body.probes).toEqual([
      { id: "cred_seat_claude_code", state: "live", detail: "signed in" },
      { id: "cred_seat_codex", state: "dead", detail: "session expired for user at example.com" },
    ]);
  });
});

describe("a killed briefing run leaves nothing for the next one", () => {
  it("clears the private reader file and the other step files before a run starts", async () => {
    const ws = mkdtempSync(join(tmpdir(), "boss-ws-"));
    try {
      const left = ["READER.md", "LAST_ISSUE.md", "GRADE.json"].map((f) => join(ws, f));
      for (const f of left) writeFileSync(f, "invented");
      expect(await defaultClearStaleDelivers(ws)).toBe(false);
      expect(left.filter((f) => existsSync(f))).toEqual([]);
    } finally { rmSync(ws, { recursive: true, force: true }); }
  });
});
