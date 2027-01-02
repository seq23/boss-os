/**
 * THE WORKER'S OWN READ OF THE MONTH'S CLOUDFLARE CHARGES (2 Jan 2027): the budget gate no longer waits on her Mac.
 * Proven on the real D1 against an invented Cloudflare: a month read whole opens the gate; anything refused,
 * unreachable or without its key stores nothing and leaves the gate closed, and an old total goes stale after 2 days.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCloudflareRead } from "../../src/worker/boss/index";
import { cloudflareMonth, mayOptionalCloudflareWorkRun } from "../../src/worker/boss/router/modelLedger";
import { readCloudflareSpend } from "../../src/worker/boss/router/cloudflareRead";
import { toBossEnv } from "../../src/worker/bossMount";
import type { Env } from "../../src/worker/env";

// Mid bill month, so the two days of staleness below stay inside one.
const NOW = Date.parse("2026-12-20T18:00:00Z");
const HOUR = 3_600_000;
const KEYS = { CLOUDFLARE_ACCOUNT_ID: "invented-main", CLOUDFLARE_ANALYTICS_READ_TOKEN: "invented-read", CF2_ACCOUNT_ID: "invented-two", CF2_WORKERS_AI_TOKEN: "invented-ai" };
const withKeys = (over: Record<string, string | undefined> = {}) => ({ DB: env.DB, ...KEYS, ...over });

/** An invented Cloudflare: every dataset answers empty but Workers AI; `refuse` picks the ones that do not answer. */
function cloudflare(refuse: (dataset: string, account: string) => Response | null = () => null) {
  return vi.fn(async (_url: unknown, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init!.body)) as { query: string; variables: { a: string; e: string } };
    const dataset = /x:(\w+)\(/.exec(query)![1]!;
    const rows = dataset === "aiInferenceAdaptiveGroups" ? [{ sum: { totalNeurons: 100_000 }, dimensions: { date: variables.e } }] : [];
    return refuse(dataset, variables.a) ?? Response.json({ data: { viewer: { accounts: [{ x: rows }] } } });
  });
}

beforeEach(async () => { await env.DB.prepare(`DELETE FROM cloudflare_month`).run(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("the Worker reads the month's Cloudflare charges itself", () => {
  it("a month read whole is stored and opens the gate, through the lane the hourly tick calls", async () => {
    expect((await mayOptionalCloudflareWorkRun(env.DB, NOW)).run).toBe(false);
    const fake = cloudflare();
    vi.stubGlobal("fetch", fake);
    const chassis = { WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, ...KEYS } as unknown as Env;
    const r = await runCloudflareRead(toBossEnv(chassis), NOW);
    expect(r).toMatchObject({ read: true, stored: true, unread: [] });
    const held = await cloudflareMonth(env.DB, NOW);
    expect(held?.readAt).toBe(NOW);
    expect(held!.usedCents).toBeGreaterThan(0);
    expect(await mayOptionalCloudflareWorkRun(env.DB, NOW)).toEqual({ run: true, why: null });
    // Both accounts, each with its own token.
    const asked = fake.mock.calls.map(([, init]) => [JSON.parse(String(init!.body)).variables.a, (init!.headers as Record<string, string>).authorization]);
    expect(new Set(asked.map((a) => a.join(" ")))).toEqual(new Set(["invented-main Bearer invented-read", "invented-two Bearer invented-ai"]));
  });

  it.each([
    ["one dataset refused", cloudflare((d) => (d === "aiInferenceAdaptiveGroups" ? Response.json({ errors: [{ message: "not authorized" }] }, { status: 403 }) : null)), {}],
    ["Cloudflare unreachable", vi.fn(async () => { throw new Error("network down"); }), {}],
    ["the second account's key missing", cloudflare(), { CF2_WORKERS_AI_TOKEN: undefined }],
  ])("%s: nothing is stored and the gate stays closed", async (_name, fake, over) => {
    const r = await readCloudflareSpend(withKeys(over), NOW, fake as unknown as typeof fetch);
    expect(r).toMatchObject({ read: true, stored: false });
    expect(r.read && r.unread.length).toBeGreaterThan(0);
    expect(await cloudflareMonth(env.DB, NOW)).toBeNull();
    expect((await mayOptionalCloudflareWorkRun(env.DB, NOW)).run).toBe(false);
  });

  it.each(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_ANALYTICS_READ_TOKEN"])("without %s nothing is asked or stored", async (name) => {
    const fake = cloudflare();
    const r = await readCloudflareSpend(withKeys({ [name]: undefined }), NOW, fake as unknown as typeof fetch);
    expect(r).toMatchObject({ read: false });
    expect(fake).not.toHaveBeenCalled();
    expect(await cloudflareMonth(env.DB, NOW)).toBeNull();
  });

  it("a total under 20 hours old is left alone; at 20 hours it is read again; an unreadable Cloudflare closes the gate after 2 days", async () => {
    const good = cloudflare();
    await readCloudflareSpend(withKeys(), NOW, good as unknown as typeof fetch);
    good.mockClear();
    expect(await readCloudflareSpend(withKeys(), NOW + 20 * HOUR - 1, good as unknown as typeof fetch)).toMatchObject({ read: false });
    expect(good).not.toHaveBeenCalled();
    expect(await readCloudflareSpend(withKeys(), NOW + 20 * HOUR, good as unknown as typeof fetch)).toMatchObject({ read: true, stored: true });
    const readAt = NOW + 20 * HOUR;
    const down = vi.fn(async () => { throw new Error("network down"); }) as unknown as typeof fetch;
    await readCloudflareSpend(withKeys(), readAt + 48 * HOUR, down);
    expect((await cloudflareMonth(env.DB, readAt))?.readAt).toBe(readAt);
    expect((await mayOptionalCloudflareWorkRun(env.DB, readAt + 48 * HOUR)).run).toBe(true);
    expect((await mayOptionalCloudflareWorkRun(env.DB, readAt + 48 * HOUR + 1)).run).toBe(false);
  });
});
