/**
 * A BROKEN NIGHTLY COPY REACHES HER NOTICES THE SAME DAY (4 Dec 2026). From 6 Nov to 3 Dec the Boss OS
 * copy failed or stuck every night and only its own table and the event log knew. Kendra's hourly
 * check now judges each evening window: failed, stuck, missing or near-empty is one Notices line in the
 * morning email (once a day while it lasts) and an open alarm; a good copy closes it.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { vaultBackupCheck, runKendraChecks, VAULT_ALARM_KEY } from "../../src/worker/boss/alarms/kendra";
import { takeSnapshot } from "../../src/worker/boss/routes/vault";
import { zonedTime } from "../../src/shared/boss/timezone";
import type { Env } from "../../src/worker/boss/env";

const WINDOW = zonedTime(2026, 12, 4, 20); // the evening window opens 20:00 Central
const AT_2130 = WINDOW + 90 * 60_000;

async function snap(id: string, ts: number, status: string, bytes = 0) {
  await env.DB.prepare(`INSERT INTO vault_snapshots (id, ts, label, status, bytes) VALUES (?,?,?,?,?)`).bind(id, ts, "daily", status, bytes).run();
}
async function notices(): Promise<{ key?: string; text: string }[]> {
  const r = await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'notices'`).first<{ body: string }>();
  return r ? (JSON.parse(r.body).lines ?? []) : [];
}
async function alarm() {
  return env.DB.prepare(`SELECT status, text FROM system_alarms WHERE alarm_key = ?`).bind(VAULT_ALARM_KEY).first<{ status: string; text: string }>();
}

describe("the nightly backup alarm", () => {
  it("a failed copy is told in Notices the same evening, with its reason, once a day", async () => {
    await snap("snp_good_old", zonedTime(2026, 11, 5, 21), "complete", 900_000);
    await snap("snp_fail", WINDOW + 60 * 60_000, "failed");
    await env.DB.prepare(`INSERT INTO system_events (id, ts, level, scope, event, entity_id, detail) VALUES ('evt_t1', ?, 'error', 'vault', 'snapshot_failed', 'snp_fail', ?)`)
      .bind(WINDOW + 61 * 60_000, JSON.stringify({ message: "D1_ERROR: D1 query result exceeded the maximum response size limit of 50 MB" })).run();

    expect(await vaultBackupCheck(env, AT_2130)).toBe("told");
    const lines = await notices();
    expect(lines).toHaveLength(1);
    expect(lines[0]!.text).toContain("NOT WORKING");
    expect(lines[0]!.text).toContain("maximum response size");
    expect(lines[0]!.text).toContain("2026-11-05"); // the newest good copy, named
    expect((await alarm())?.status).toBe("open");

    expect(await vaultBackupCheck(env, AT_2130 + 3600_000)).toBe("already told");
    expect(await notices()).toHaveLength(1);
  });

  it("a complete copy of 0 bytes is a broken copy, never a backup", async () => {
    await snap("snp_zero", WINDOW + 60 * 60_000, "complete", 0);
    expect(await vaultBackupCheck(env, AT_2130)).toBe("told");
    expect((await notices())[0]!.text).toContain("only 0 bytes");
  });

  it("a copy that started and never finished is told after 45 minutes; one still running is not", async () => {
    await snap("snp_run", WINDOW + 60 * 60_000, "pending");
    await snap("snp_lastnight", WINDOW - 86_400_000 + 3600_000, "complete", 900_000);
    expect(await vaultBackupCheck(env, WINDOW + 70 * 60_000)).toBe("ok");
    expect(await vaultBackupCheck(env, WINDOW + 110 * 60_000)).toBe("told");
    expect((await notices())[0]!.text).toContain("never finished");
  });

  it("no copy yet is judged on last night inside the grace, and told once the grace is over", async () => {
    await snap("snp_lastnight", WINDOW - 86_400_000 + 3600_000, "complete", 900_000);
    expect(await vaultBackupCheck(env, WINDOW + 3600_000)).toBe("ok");
    expect(await notices()).toEqual([]);
    expect(await vaultBackupCheck(env, WINDOW + 5 * 3600_000)).toBe("told");
    expect((await notices())[0]!.text).toContain("no copy was taken");
  });

  it("a good copy (or an unchanged day) closes the alarm and says nothing", async () => {
    await snap("snp_fail", WINDOW + 60 * 60_000, "failed");
    expect(await vaultBackupCheck(env, AT_2130)).toBe("told");
    await snap("snp_ok", WINDOW + 80 * 60_000, "complete", 900_000);
    expect(await vaultBackupCheck(env, AT_2130)).toBe("ok");
    expect((await alarm())?.status).toBe("closed");
  });

  it("end to end: a forced R2 outage in the real snapshot reaches Notices through Kendra's hourly run", async () => {
    const deadVault = new Proxy(env.VAULT, {
      get(target, prop) {
        if (prop === "put" || prop === "createMultipartUpload") return async () => { throw new Error("R2 unavailable (forced)"); };
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const now = Date.now();
    await expect(takeSnapshot({ ...env, VAULT: deadVault } as unknown as Env, "daily", { now })).rejects.toThrow(/forced/);
    const out = await runKendraChecks(env, now + 60_000).catch(() => null);
    // runKendraChecks may stop later on an empty duty list; the backup check runs first either way.
    const lines = await notices();
    expect(lines.some((l) => l.text.includes("NOT WORKING") && l.text.includes("R2 unavailable"))).toBe(true);
    if (out) expect(out.vault).toBe("told");
  });
});
