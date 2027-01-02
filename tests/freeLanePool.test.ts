import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { readWorkerSource, resetFreeLanes, freeLanesFor } from "../src/worker/boss/router/freeModel";
import { GEMINI_KEY_POOL } from "../src/shared/models/chains.mjs";

// Model plan draft 3 (her yes 4 Dec 2026): the 8 per-business Gemini keys are one pool rotated on 429; OpenRouter's
// :free models follow Workers AI; the main Cloudflare account is not reached without the month's Cloudflare total.
const input = { worker: "toni", instruction: "Read.", source: "s", maxOutputTokens: 50 } as const;
const googleAnswer = { candidates: [{ content: { parts: [{ text: "yes" }] } }] };
const spent = () => Response.json({ error: { message: "GenerateRequestsPerDay" } }, { status: 429 });
const keyOf = (call: any[]) => (call[1]?.headers as Record<string, string>)["x-goog-api-key"];
const pool = { GEMINI_API_KEY: "k1", AP_GEMINI_API_KEY: "k2", KMP_GEMINI_API_KEY: "k3", WP_GEMINI_API_KEY: "k1" };
let warn: MockInstance<typeof console.warn>;

beforeEach(() => { resetFreeLanes(); warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); warn.mockRestore(); });

describe("the Gemini key pool", () => {
  it("is the vault's free-tier Gemini names, the shared file's list", () => {
    expect(GEMINI_KEY_POOL).toEqual(["GEMINI_API_KEY", "APM_GEMINI_API_KEY", "AP_GEMINI_API_KEY", "DW_GEMINI_API_KEY",
      "KMP_GEMINI_API_KEY", "PBS_FREE_GEMINI_API_KEY", "WP_GEMINI_API_KEY"]);
    // PBS_GEMINI_API_KEY and T2R_GEMINI_API_KEY are on billed projects (Tier 2, her AI Studio screenshots 11 Dec 2026): never in a free pool.
    expect(GEMINI_KEY_POOL).not.toContain("PBS_GEMINI_API_KEY");
    expect(GEMINI_KEY_POOL).not.toContain("T2R_GEMINI_API_KEY");
    expect(freeLanesFor(3)).toEqual(["gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free"]);
    expect(freeLanesFor(4)).toEqual(["gemini_free", "openrouter_free", "workers_ai_cf2"]);
    // A kind whose plan seats come first keeps its free lanes as a fallback the Worker never jumps to (her ask 14 Dec 2026).
    for (const k of [1, 2, 5, "first_read", "agents"]) expect(freeLanesFor(k), String(k)).toEqual([]);
  });

  it("spreads reads over every key, so one key is never hammered (a duplicate value counts once)", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(googleAnswer));
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 6; i++) await expect(readWorkerSource(input, pool)).resolves.toMatchObject({ status: "ok", provider: "gemini" });
    expect(fetch.mock.calls.map(keyOf)).toEqual(["k1", "k2", "k3", "k1", "k2", "k3"]);
  });

  it("a key that answers 429 cools and the read moves to the next key at once, with one line saying so", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(spent()).mockImplementation(async () => Response.json(googleAnswer));
    vi.stubGlobal("fetch", fetch);
    await expect(readWorkerSource(input, pool)).resolves.toMatchObject({ status: "ok", provider: "gemini" });
    expect(fetch.mock.calls.map(keyOf)).toEqual(["k1", "k2"]);
    expect(warn.mock.calls.map(([l]) => String(l))).toContainEqual(expect.stringMatching(/^\[model-chain\] gemini_free key GEMINI_API_KEY failed: gemini 429: .* -> next: gemini_free key AP_GEMINI_API_KEY$/));
    // The cooled key is passed over by the next reads until its 10 minutes are up.
    for (let i = 0; i < 4; i++) await readWorkerSource(input, pool);
    expect(fetch.mock.calls.slice(2).map(keyOf)).not.toContain("k1");
  });

  it("every key cooling is a spent lane (no call); after the cooldown the keys are tried again", async () => {
    let t = 0;
    resetFreeLanes(() => t);
    const fetch = vi.fn<typeof globalThis.fetch>(async () => spent());
    vi.stubGlobal("fetch", fetch);
    const gemini = { GEMINI_API_KEY: "k1", AP_GEMINI_API_KEY: "k2" };
    await expect(readWorkerSource(input, gemini)).resolves.toEqual({ status: "allowance-exhausted", provider: "gemini" });
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect(readWorkerSource(input, gemini)).resolves.toEqual({ status: "allowance-exhausted", provider: "gemini" });
    expect(fetch).toHaveBeenCalledTimes(2);
    t += 10 * 60_000 + 1;
    fetch.mockImplementation(async () => Response.json(googleAnswer));
    await expect(readWorkerSource(input, gemini)).resolves.toMatchObject({ status: "ok" });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("the other free lanes", () => {
  it("OpenRouter's :free models follow Workers AI, priced at zero", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ error: "busy" }, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "yes" } }], usage: { cost: 0 } }));
    vi.stubGlobal("fetch", fetch);
    await expect(readWorkerSource(input, { OPENROUTER_API_KEY: "or" })).resolves.toMatchObject({ status: "ok", provider: "openrouter", text: "yes" });
    const bodies = fetch.mock.calls.map(([, o]) => JSON.parse(String(o?.body)));
    expect(bodies.map((b) => b.model)).toEqual(["nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-super-vl:free"]);
    expect(bodies.every((b) => b.provider.max_price.prompt === 0 && b.provider.max_price.completion === 0)).toBe(true);
    expect(fetch.mock.calls.every(([u]) => String(u) === "https://openrouter.ai/api/v1/chat/completions")).toBe(true);
  });

  it("reaches the main Cloudflare account only through its own binding with the month's total to hand, and says why not by name", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const binding = { run: vi.fn() };
    // The main account's names and binding, with no ledger (D1) to read the month's total from: never reached.
    const main = { AI: binding, CLOUDFLARE_ACCOUNT_ID: "8d147e242033699dd37c6f5a451f48d2", CLOUDFLARE_API_TOKEN: "t" } as never;
    await expect(readWorkerSource(input, main)).resolves.toEqual({ status: "unavailable" });
    await readWorkerSource(input, main);
    // No binding at all (the Mac): skipped by name, never a REST call on the main account's token.
    await readWorkerSource(input, { CLOUDFLARE_ACCOUNT_ID: "8d147e242033699dd37c6f5a451f48d2", CLOUDFLARE_API_TOKEN: "t" } as never);
    expect(fetch).not.toHaveBeenCalled();
    expect(binding.run).not.toHaveBeenCalled();
    const skips = warn.mock.calls.map(([l]) => String(l)).filter((l) => l.startsWith("[model-chain] workers_ai_main"));
    expect(skips).toEqual([
      "[model-chain] workers_ai_main failed: skipped (workers_ai_main: no ledger here holds the month's Cloudflare total) -> next: openrouter_free",
      "[model-chain] workers_ai_main failed: skipped (workers_ai_main: no main-account AI binding here) -> next: openrouter_free",
    ]);
  });

  it("every free lane down is unavailable with the last lane's cause, one line per lane, never ok", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}, { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    const all = { GEMINI_API_KEY: "k1", CF2_ACCOUNT_ID: "1".repeat(32), CF2_WORKERS_AI_TOKEN: "c", OPENROUTER_API_KEY: "or" };
    const r = await readWorkerSource(input, all);
    expect(r.status).toBe("unavailable");
    expect((r as any).why).toMatch(/^openrouter 503/);
    const lines = warn.mock.calls.map(([l]) => String(l));
    expect(lines.filter((l) => /^\[model-chain\] gemini_free failed: gemini 503.* -> next: workers_ai_cf2$/.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /^\[model-chain\] workers_ai_cf2 failed: workers-ai 503.* -> next: workers_ai_main$/.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /^\[model-chain\] openrouter_free failed: openrouter 503.* -> next: none$/.test(l))).toHaveLength(1);
  });
});
