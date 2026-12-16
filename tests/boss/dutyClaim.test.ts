import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { claimErrand, settleErrand, claimKey } from "../../src/worker/boss/duties/claim";
import { claimTtlMinutes } from "../../src/shared/boss/schedule/runner.mjs";
import schedule from "../../src/shared/boss/schedule/manifest.json";
import { apiJson, row } from "./helpers";

vi.setConfig({ testTimeout: 60_000 });

/**
 * ONE ERRAND, ONE RUNNER, over the real migration (0416). Her decision, 16 Dec 2026: "cloud first, with the Mac
 * job kept as backup ... a per-errand claim, so the Mac and the cloud never both run the same errand."
 * The how-it-breaks list: both runners take the same period; a failure that never gives it back (the backup never
 * runs); a dead claimant holding it for ever; an ok that leaves the period open (it runs twice); a run settling
 * another duty's claim.
 */
const E = env as any;
const T0 = Date.now();
const claimRow = (key: string) => row<any>(`SELECT * FROM duty_claims WHERE claim_key = ?`, key);
const dueOf = async (id: string) => (await row<{ next_due_at: number | null }>(`SELECT next_due_at FROM standing_duties WHERE id = ?`, id))?.next_due_at ?? null;

// Each test starts from the migrated database (isolated storage), so each sets up the claims it needs.
const cloudHolds = async (at = T0) => (await claimErrand(E, "legal-watch.mjs", "cloud", at)) as { key: string; claimed: boolean };

describe("the claim statement (duties/claim.ts)", () => {
  it("first claimant wins; the second is refused by name; the winner cannot take it twice", async () => {
    const first = await cloudHolds();
    expect(first.claimed).toBe(true);
    expect(first.key).toBe(claimKey("duty_legal_watch", await dueOf("duty_legal_watch")));
    expect(first.key).toMatch(/^duty_legal_watch@\d+$/);

    const second = await claimErrand(E, "legal-watch.mjs", "mac", T0 + 60_000);
    expect(second).toMatchObject({ claimed: false, key: first.key, held_by: "cloud", state: "claimed", since: T0 });

    const again = await claimErrand(E, "legal-watch.mjs", "cloud", T0 + 120_000);
    expect(again.claimed).toBe(false);
    expect((await claimRow(first.key))?.attempts).toBe(1);
  });

  it("a failure gives the period back, and the backup can take it", async () => {
    const { key } = await cloudHolds();
    expect(await settleErrand(E, key, "mac", "failed", T0 + 1)).toBe(false); // only the holder can end it
    expect(await settleErrand(E, key, "cloud", "failed", T0 + 2)).toBe(true);
    expect(await claimRow(key)).toMatchObject({ state: "released", outcome: "failed" });

    const backup = await claimErrand(E, "legal-watch.mjs", "mac", T0 + 3);
    expect(backup).toMatchObject({ claimed: true, key, runner: "mac", attempts: 2 });
    expect(await claimRow(key)).toMatchObject({ runner: "mac", state: "claimed", outcome: null, settled_at: null });
  });

  it("a claim whose runner died expires and can be retaken; not one moment before", async () => {
    const { key } = await cloudHolds();
    const r = await claimRow(key);
    const ttl = claimTtlMinutes(schedule, "duty_legal_watch") * 60_000;
    expect(r.expires_at).toBe(T0 + ttl);

    expect((await claimErrand(E, "legal-watch.mjs", "mac", r.expires_at - 1)).claimed).toBe(false);
    const late = await claimErrand(E, "legal-watch.mjs", "mac", r.expires_at);
    expect(late).toMatchObject({ claimed: true, key, runner: "mac", attempts: 2 });

    // The dead runner's late report no longer decides the claim it lost.
    expect(await settleErrand(E, key, "cloud", "ok", r.expires_at + 1)).toBe(false);
    expect(await claimRow(key)).toMatchObject({ runner: "mac", state: "claimed" });
  });

  it("ok ends the period: the other runner is refused and told it is done, even past any expiry", async () => {
    const { key } = await cloudHolds();
    expect(await settleErrand(E, key, "cloud", "ok", T0 + 6)).toBe(true);
    expect(await claimRow(key)).toMatchObject({ state: "done", outcome: "ok" });
    const after = await claimErrand(E, "legal-watch.mjs", "mac", T0 + 2 * 3600_000);
    expect(after).toMatchObject({ claimed: false, key, held_by: "cloud", state: "done" });
  });

  it("a script no duty names, or a runner that is not one, is refused rather than guessed", async () => {
    await expect(claimErrand(E, "no-such-job.mjs", "cloud", T0)).rejects.toThrow(/No standing duty/);
    await expect(claimErrand(E, "legal-watch.mjs", "laptop" as any, T0)).rejects.toThrow(/not a runner/);
  });
});

const claim = (runner: string, extra: Record<string, unknown> = {}, localJob = "life-review.mjs") =>
  apiJson("/api/duties/claim", { method: "POST", body: { local_job: localJob, runner, ...extra } });

describe("POST /api/duties/claim and the claim /ran settles", () => {
  it("claim, refuse, run ok through /ran: the claim is done and the clock moves to a new period", async () => {
    const before = await dueOf("duty_life_review");
    const c = await claim("cloud");
    expect(c.status).toBe(200);
    expect(c.body.data).toMatchObject({ claimed: true, key: claimKey("duty_life_review", before) });
    const key = c.body.data.key;

    const refused = await claim("mac");
    expect(refused.status).toBe(200);
    expect(refused.body.data).toMatchObject({ claimed: false, held_by: "cloud" });

    const ran = await apiJson("/api/duties/ran", { method: "POST", body: {
      local_job: "life-review.mjs", outcome: "ok", exit_code: 0, output_count: 2, output_metric: "items", claim_key: key, runner: "cloud",
    } });
    expect(ran.status).toBe(201);
    expect(ran.body.data.claim).toEqual({ key, settled: true });
    expect(await claimRow(key)).toMatchObject({ state: "done", outcome: "ok" });
    const after = await dueOf("duty_life_review");
    expect(after).not.toBe(before);

    // The next period is a new errand: free to claim, with nothing cleared.
    const next = await claim("mac");
    expect(next.body.data).toMatchObject({ claimed: true, key: claimKey("duty_life_review", after) });
  });

  it("a failed run through /ran gives the claim back; NAMED WAIT gives it back through release", async () => {
    const held = (await claim("mac")).body.data;
    expect(held.claimed).toBe(true);
    const ran = await apiJson("/api/duties/ran", { method: "POST", body: {
      local_job: "life-review.mjs", outcome: "failed", reason: "NAMED STOP [TEST] the reader was down", claim_key: held.key, runner: "mac",
    } });
    expect(ran.body.data.claim).toEqual({ key: held.key, settled: true });
    expect(await claimRow(held.key)).toMatchObject({ state: "released", outcome: "failed" });

    const cloud = (await claim("cloud")).body.data;
    expect(cloud).toMatchObject({ claimed: true, key: held.key });
    const rel = await claim("cloud", { action: "release", key: held.key });
    expect(rel.body.data).toMatchObject({ released: true });
    expect(await claimRow(held.key)).toMatchObject({ state: "released", outcome: "wait" });
  });

  it("a key for another duty is never settled by this duty's run; a bad runner is a 400", async () => {
    const lw = (await claim("cloud", {}, "legal-watch.mjs")).body.data;
    expect(lw.claimed).toBe(true);
    const ran = await apiJson("/api/duties/ran", { method: "POST", body: {
      local_job: "life-review.mjs", outcome: "failed", reason: "NAMED STOP [TEST] forged key", claim_key: lw.key, runner: "cloud",
    } });
    expect(ran.status).toBe(201);
    expect(ran.body.data.claim).toBeNull();
    expect(await claimRow(lw.key)).toMatchObject({ state: "claimed", runner: "cloud" });

    expect((await claim("laptop")).status).toBe(400);
  });
});
