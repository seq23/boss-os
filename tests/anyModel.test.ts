import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agySeat, agyUsage, apiCredit, claudeSeat, codexSeat, PRODUCTION_LANES, readAnyModel, resetAnyModel } from "../scripts/ops/lib/any-model.mjs";
import { CHAINS, chainFor, stepUpFor } from "../src/shared/models/chains.mjs";
import { onMac, planSeatEnv } from "../scripts/ops/lib/seat-env.mjs";

// Model plan draft 3, her yes 4 Dec 2026 ("ok yes go with draft 3"). The order lives in src/shared/models/chains.json.
const input = { worker: "toni", instruction: "Classify.", source: "a message", maxOutputTokens: 64 } as any;
const ALL = ["claude_seat", "agy_claude", "agy_gemini", "codex_seat", "gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free", "claude_api"];

/** Fake lanes: each answers what `answers` says (text, "unsure", or nothing) and records `lane:model`. */
function fake(answers: Record<string, string | null | "unsure"> = {}, o: { mac?: boolean; agy?: Record<string, number> | null; clock?: { t: number } } = {}) {
  const calls: string[] = [];
  const logs: string[] = [];
  const lanes = Object.fromEntries(ALL.map((lane) => [lane, async (step: any) => {
    calls.push(step.model ? `${lane}:${step.model}` : lane);
    const a = answers[step.model ? `${lane}:${step.model}` : lane] ?? answers[lane];
    if (a === "unsure") return { unsure: true };
    return a ? { text: a } : { why: `${lane} down` };
  }]));
  const clock = o.clock ?? { t: 1_000_000 };
  return {
    calls, logs, clock,
    deps: {
      lanes, now: () => clock.t, mac: o.mac ?? true,
      agyUsage: () => (o.agy === undefined ? { "Gemini Models": 40, "Claude and GPT models": 40 } : o.agy),
      log: (lane: string, reason: string, next: string | null) => logs.push(`${lane} | ${reason} | ${next ?? "none"}`),
    },
  };
}

beforeEach(() => resetAnyModel());

describe("the chain file is the plan page's order (draft 3)", () => {
  const order = (k: string | number) => chainFor(k).map((s) => (s.model ? `${s.lane}:${s.model}` : s.lane));
  it("holds every kind first → last, word for word with the plan", () => {
    expect(order(1)).toEqual(["claude_seat:opus", "agy_claude:claude_opus", "agy_gemini:neon_high", "codex_seat", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:opus"]);
    expect(order(2)).toEqual(["claude_seat:sonnet", "codex_seat", "agy_gemini:carbon", "agy_claude:claude_sonnet", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:sonnet"]);
    expect(order(3)).toEqual(["gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free", "agy_gemini:hydrogen", "claude_seat:haiku", "claude_api:haiku"]);
    expect(order(4)).toEqual(["gemini_free", "openrouter_free", "workers_ai_cf2", "agy_gemini:carbon", "claude_seat:sonnet", "claude_api:sonnet"]);
    expect(order(5)).toEqual(["claude_seat:opus", "agy_claude:claude_opus", "agy_gemini:neon_high", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:sonnet"]);
    expect(order("first_read")).toEqual(["claude_seat:sonnet", "agy_claude:claude_sonnet", "agy_gemini:neon_high", "codex_seat", "workers_ai_cf2", "openrouter_free", "gemini_free", "workers_ai_main", "claude_api:sonnet"]);
    expect(order("wpos_lp")).toEqual(["claude_seat:opus", "codex_seat", "agy_gemini:neon_high", "gemini_free", "workers_ai_cf2", "openrouter_free", "claude_api:opus"]);
    expect(chainFor("wpos_lp").filter((s) => s.maskedOnly).map((s) => s.lane)).toEqual(["gemini_free", "workers_ai_cf2", "openrouter_free"]);
    // Every chain holds the capped Claude API, always last (her ruling 11 Dec 2026: the last resort): a two-key pool (her ask 9 Dec 2026). Her own key warns at $150 and stops
    // at $200 from the 27th; West Peek's warns at $75 and stops at $100 (its $100 monthly credit). Boss OS uses hers first,
    // West Peek its own, each moving to the other; Boss OS never holds the West Peek key.
    for (const k of Object.keys(CHAINS.kinds)) {
      if (k === "agents") continue; // the agents' own order holds plan lanes only (her ask 9 Dec 2026), tested below
      if (k === "private_free") continue; // customer details: Workers AI only, no API (freeFallback.test.ts)
      if (k === "directory_refresh") continue; // a plan seat or nothing: no free model, no API (freeFallback.test.ts)
      expect(chainFor(k).some((s) => s.lane === "claude_api"), k).toBe(true);
      expect(chainFor(k).at(-1)!.lane, k).toBe("claude_api");
    }
    // Claude answers the first read first (her ruling 9 Dec 2026); a free lane comes only after every plan seat
    // (her ask 14 Dec 2026: every kind falls back to the free models).
    const fr = chainFor("first_read").map((s) => CHAINS.lanes[s.lane as keyof typeof CHAINS.lanes].pay);
    expect(fr.indexOf("free")).toBeGreaterThan(fr.lastIndexOf("plan"));
    expect(CHAINS.lanes[chainFor("first_read")[0]!.lane as keyof typeof CHAINS.lanes].company).toBe("anthropic");
    const pool = CHAINS.claudeApiPool;
    expect(pool.keys.seq).toMatchObject({ secret: "ANTHROPIC_API_KEY", warnCents: 15000, stopCents: 20000, cycleStartDay: 27, heldBy: ["boss-os", "west-peek"] });
    expect(pool.keys.westpeek).toMatchObject({ secret: "WP_ANTHROPIC_API_KEY", warnCents: 7500, stopCents: 10000, heldBy: ["west-peek", "network-os"] });
    expect(pool.order).toEqual({ "boss-os": ["seq", "westpeek"], "west-peek": ["westpeek", "seq"], "network-os": ["westpeek"] });
    expect(stepUpFor(3).map((s) => `${s.lane}:${s.model}`)).toEqual(["claude_seat:sonnet"]);
    expect(stepUpFor(3, { deal: true }).map((s) => (s.model ? `${s.lane}:${s.model}` : s.lane))).toEqual(["claude_seat:sonnet", "agy_claude:claude_sonnet", "codex_seat", "claude_api:sonnet"]);
    // Every step resolves to a real model id, and the retired gemini-2.5-flash is nowhere in the file.
    for (const k of Object.keys(CHAINS.kinds)) for (const s of chainFor(k)) if (s.lane !== "codex_seat") expect(s.modelId, `${k} ${s.lane}`).toBeTruthy();
    expect(JSON.stringify(CHAINS)).not.toContain("gemini-2.5-flash");
  });
});

describe("readAnyModel walks the kind's order", () => {
  it("a caller that passes no kind gets kind 3, and every lane failing is a named stop with one line per lane", async () => {
    const f = fake();
    const result = await readAnyModel(input, {}, undefined, f.deps);
    expect(f.calls).toEqual(["gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free", "agy_gemini:hydrogen", "claude_seat:haiku", "claude_api:haiku"]);
    expect(result).toEqual({ status: "unavailable", why: "NO_MODEL: every kind 3 lane failed (last: claude_api: claude_api down)" });
    expect(f.logs).toEqual([
      "gemini_free | gemini_free down | workers_ai_cf2",
      "workers_ai_cf2 | workers_ai_cf2 down | workers_ai_main",
      "workers_ai_main | workers_ai_main down | openrouter_free",
      "openrouter_free | openrouter_free down | agy_gemini",
      "agy_gemini | agy_gemini down | claude_seat",
      "claude_seat | claude_seat down | claude_api",
      "claude_api | claude_api down | none",
    ]);
  });

  it("walks kinds 1, 2, 4 and 5 in their own order, and refuses an unknown kind without a call", async () => {
    for (const [kind, want] of [
      [1, ["claude_seat:opus", "agy_claude:claude_opus", "agy_gemini:neon_high", "codex_seat", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:opus"]],
      [2, ["claude_seat:sonnet", "codex_seat", "agy_gemini:carbon", "agy_claude:claude_sonnet", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:sonnet"]],
      ["public_bulk", ["gemini_free", "openrouter_free", "workers_ai_cf2", "agy_gemini:carbon", "claude_seat:sonnet", "claude_api:sonnet"]],
      [5, ["claude_seat:opus", "agy_claude:claude_opus", "agy_gemini:neon_high", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:sonnet"]],
    ] as const) {
      const f = fake();
      await readAnyModel({ ...input, kind }, {}, undefined, f.deps);
      expect(f.calls, `kind ${kind}`).toEqual(want);
    }
    const f = fake({ gemini_free: "yes" });
    expect(await readAnyModel({ ...input, kind: 9 }, {}, undefined, f.deps)).toEqual({ status: "refused" });
    expect(await readAnyModel({ ...input, kind: "deals" }, {}, undefined, f.deps)).toEqual({ status: "refused" });
    expect(f.calls).toEqual([]);
  });

  it("stops at the first lane that answers and records that read once", async () => {
    const f = fake({ openrouter_free: "yes", claude_api: "no" });
    const recorded: any[] = [];
    expect(await readAnyModel(input, {}, (r: any) => { recorded.push(r); }, f.deps)).toMatchObject({ status: "ok", provider: "openrouter_free", text: "yes" });
    expect(f.calls).toEqual(["gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free"]);
    expect(recorded).toHaveLength(1);
    const api = fake({ claude_api: "yes" });
    expect(await readAnyModel(input, {}, undefined, api.deps)).toMatchObject({ status: "ok", provider: "anthropic-api" });
    expect(api.calls.at(-1)).toBe("claude_api:haiku");
  });

  it("an unsure answer steps up once to Claude Sonnet; a deal read also gets the capped API's Sonnet", async () => {
    const plain = fake({ gemini_free: "unsure", "claude_seat:sonnet": "yes" });
    expect(await readAnyModel(input, {}, undefined, plain.deps)).toMatchObject({ status: "ok", provider: "claude-seat", text: "yes" });
    expect(plain.calls).toEqual(["gemini_free", "claude_seat:sonnet"]);

    // The seat is out: an ordinary read walks on down its chain; a deal read asks the capped API's Sonnet first.
    const walkOn = fake({ gemini_free: "unsure", workers_ai_cf2: "yes" });
    expect(await readAnyModel(input, {}, undefined, walkOn.deps)).toMatchObject({ provider: "workers_ai_cf2" });
    expect(walkOn.calls).toEqual(["gemini_free", "claude_seat:sonnet", "workers_ai_cf2"]);
    const deal = fake({ gemini_free: "unsure", "claude_api:sonnet": "yes" });
    expect(await readAnyModel({ ...input, deal: true }, {}, undefined, deal.deps)).toMatchObject({ provider: "anthropic-api" });
    // A deal's step-up tries every private plan lane (seat, Antigravity Claude, Codex) before the capped API (11 Dec 2026).
    expect(deal.calls).toEqual(["gemini_free", "claude_seat:sonnet", "agy_claude:claude_sonnet", "codex_seat", "claude_api:sonnet"]);

    // Only once per read: a second unsure lane does not step up again, and the caller hears "uncertain".
    const twice = fake({ gemini_free: "unsure", workers_ai_cf2: "unsure" });
    expect(await readAnyModel(input, {}, undefined, twice.deps)).toEqual({ status: "uncertain" });
    expect(twice.calls.filter((c) => c === "claude_seat:sonnet")).toHaveLength(1);
  });

  it("an answer the caller cannot use is unsure, by JSON shape, required keys or its own check", async () => {
    const asked = { ...input, json: { name: "v", schema: { type: "object", required: ["verdict"] } } };
    const f = fake({ gemini_free: '{"answer":"keep"}', "claude_seat:sonnet": '{"verdict":"keep"}' });
    expect(await readAnyModel(asked, {}, undefined, f.deps)).toMatchObject({ provider: "claude-seat" });
    const picky = fake({ gemini_free: "maybe", "claude_seat:sonnet": "yes" });
    expect(await readAnyModel({ ...input, accept: (t: string) => t === "yes" }, {}, undefined, picky.deps)).toMatchObject({ provider: "claude-seat" });
  });

  it("a failed lane cools for 10 minutes, then is tried again (never dropped for the whole run)", async () => {
    const clock = { t: 0 };
    const f = fake({ workers_ai_cf2: "yes" }, { clock });
    await readAnyModel(input, {}, undefined, f.deps);
    await readAnyModel(input, {}, undefined, f.deps);
    expect(f.calls).toEqual(["gemini_free", "workers_ai_cf2", "workers_ai_cf2"]);
    expect(f.logs).toContain("gemini_free | skipped (cooling down after a failure) | workers_ai_cf2");
    clock.t += 10 * 60_000 + 1;
    await readAnyModel(input, {}, undefined, f.deps);
    expect(f.calls.slice(3)).toEqual(["gemini_free", "workers_ai_cf2"]);
  });

  it("an Antigravity group at 0% (or unreadable) is skipped by name without a call", async () => {
    const zero = fake({}, { agy: { "Gemini Models": 0, "Claude and GPT models": 0 } });
    await readAnyModel({ ...input, kind: 1 }, {}, undefined, zero.deps);
    expect(zero.calls).toEqual(["claude_seat:opus", "codex_seat", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:opus"]);
    expect(zero.logs).toContain('agy_claude | skipped ("Claude and GPT models" weekly allowance at 0%) | agy_gemini');
    expect(zero.logs).toContain('agy_gemini | skipped ("Gemini Models" weekly allowance at 0%) | codex_seat');
    const unread = fake({}, { agy: null });
    await readAnyModel({ ...input, kind: 1 }, {}, undefined, unread.deps);
    expect(unread.calls.some((c) => c.startsWith("agy_"))).toBe(false);
    expect(unread.logs).toContain('agy_gemini | skipped (agy usage unreadable for "Gemini Models") | codex_seat');
  });

  it("off the Mac, the agy and Codex lanes are skipped by name, the rest run, and the API is never reached past them", async () => {
    const f = fake({}, { mac: false });
    const r = await readAnyModel({ ...input, kind: 1 }, {}, undefined, f.deps);
    // The Claude API is the last resort (her ruling 11 Dec 2026): the Mac's plan lanes were not tried, so they are not
    // out; the run stops on MAC_LANES_FIRST and the API is never called.
    expect(f.calls).toEqual(["claude_seat:opus", "workers_ai_cf2", "openrouter_free", "gemini_free"]); // the free lanes run anywhere (her ask 14 Dec 2026)
    expect(r).toMatchObject({ status: "unavailable" });
    expect((r as any).why).toContain("MAC_LANES_FIRST");
    expect(f.logs).toEqual(expect.arrayContaining([
      "agy_claude | skipped (off the Mac) | agy_gemini", "agy_gemini | skipped (off the Mac) | codex_seat", "codex_seat | skipped (off the Mac) | workers_ai_cf2",
    ]));
    expect(f.logs.some((l) => l.startsWith("claude_api | skipped (NAMED STOP [MAC_LANES_FIRST]"))).toBe(true);
    // Off the Mac a kind with no Mac lane before the API (none today) would still reach it; on the Mac with every lane
    // out, the API answers last.
    const on = fake({ claude_api: "yes" });
    expect(await readAnyModel({ ...input, kind: 1 }, {}, undefined, on.deps)).toMatchObject({ status: "ok", provider: "anthropic-api" });
    expect(on.calls).toEqual(["claude_seat:opus", "agy_claude:claude_opus", "agy_gemini:neon_high", "codex_seat", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api:opus"]);
    expect(onMac({}, "darwin")).toBe(true);
    expect(onMac({ GITHUB_ACTIONS: "true" }, "darwin")).toBe(false);
    expect(onMac({ BOSS_RUNNER: "container" }, "darwin")).toBe(false);
    expect(onMac({}, "linux")).toBe(false);
  });

  it("sends a web-search read to free Gemini alone (only it searches)", async () => {
    const f = fake({ claude_api: "yes" });
    await readAnyModel({ ...input, worker: "monique", webSearch: true }, {}, undefined, f.deps);
    expect(f.calls).toEqual(["gemini_free"]);
  });
});

describe("the seats run on her plans, never bill and never get a tool", () => {
  const ok = (seen: any) => (_bin: string, args: string[], opts: any) => { seen.args = args; seen.opts = opts; return { status: 0, stdout: `${JSON.stringify({ type: "result", result: "answer" })}\n` }; };

  it("on the Mac, Claude runs one tool-less turn on her plan token, never the API key", () => {
    const seen: any = {};
    const env = { ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "plan", HOME: "/tmp" };
    expect(claudeSeat("p", { env, run: ok(seen), model: "sonnet", mac: true })).toEqual({ text: "answer" });
    expect(seen.args).toEqual(expect.arrayContaining(["--max-turns", "1", "--permission-mode", "dontAsk", "--model", "sonnet"]));
    expect(seen.args.join(" ")).toContain("text-only-permissions.json");
    expect(Object.keys(seen.opts.env).filter((k) => /ANTHROPIC/.test(k))).toEqual([]);
    expect(seen.opts.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("plan");
    expect(seen.opts.input).toBe("p");
  });

  it("off the Mac, Claude reaches her plan through the plan token and never the API key", () => {
    const seen: any = {};
    const env = { ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "plan-token", ANTHROPIC_BASE_URL: "https://x", PATH: "/bin" };
    expect(claudeSeat("p", { env, run: ok(seen), mac: false })).toEqual({ text: "answer" });
    expect(seen.opts.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("plan-token");
    expect(Object.keys(seen.opts.env).filter((k) => /ANTHROPIC/.test(k))).toEqual([]);
    let ran = false;
    expect(claudeSeat("p", { env: { PATH: "/bin" }, run: () => { ran = true; return { status: 0 }; }, mac: false })).toMatchObject({ skipped: true });
    expect(ran).toBe(false);
    // On the Mac too the token wins over the login (her words 9 Dec 2026: "Boss OS on the seq.taylor token").
    expect(planSeatEnv({ CLAUDE_CODE_OAUTH_TOKEN: "t" }, { mac: true })).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: "t" });
  });

  it("on the Mac with no plan token, Claude falls back to the Mac login, still without the API key", () => {
    const env = { ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "plan-token", PATH: "/bin" };
    const login: any = {};
    expect(claudeSeat("p", { env: { ANTHROPIC_API_KEY: "sk-test", PATH: "/bin" }, run: ok(login), mac: true })).toEqual({ text: "answer" });
    expect(login.opts.env).toEqual({ PATH: "/bin" });
    // A failed run names which account it ran on.
    expect(claudeSeat("p", { env, run: () => ({ status: 1, stdout: "" }), mac: true }).why).toMatch(/plan token/);
  });

  it("a failed or refused Claude run says why", () => {
    expect(claudeSeat("p", { env: { PATH: "/bin" }, run: () => ({ status: 1, stdout: "" }), mac: true })).toEqual({ why: "exit 1 (seat: Mac login)" });
    expect(claudeSeat("p", { env: { PATH: "/bin" }, run: () => ({ error: Object.assign(new Error("x"), { code: "ENOENT" }) }), mac: true })).toEqual({ why: "could not start (ENOENT) (seat: Mac login)" });
  });

  it("agy runs read-only in plan mode, bounded so it can never hang a run, credentials stripped", () => {
    const seen: any = {};
    const out = agySeat("p", { env: { GEMINI_API_KEY: "k", PATH: "/bin" }, model: "gemini-4-hydrogen-medium", run: (_b: string, args: string[], opts: any) => { seen.args = args; seen.opts = opts; return { status: 0, stdout: "OK\n" }; } });
    expect(out).toEqual({ text: "OK" });
    expect(seen.args).toEqual([`--gemini_dir=${seen.opts.cwd}/home`, "-p=p", "--model", "gemini-4-hydrogen-medium", "--mode", "plan", "--output-format", "text", "--print-timeout", "150s", "--settings", '{"useG1Credits":false}']);
    // Google AI credits are for Google Flow only: every agy call says so itself, never trusting agy's settings file.
    expect(JSON.parse(seen.args[seen.args.indexOf("--settings") + 1])).toEqual({ useG1Credits: false });
    expect(seen.opts.timeout).toBe(165_000);
    expect(seen.opts.env.GEMINI_API_KEY).toBeUndefined();
    // A one-question read runs on its own empty settings folder, gone after the run: never her rules, skills or history.
    let own = "";
    agySeat("p", { env: {}, model: "m", run: (_b: string, args: string[], o: { cwd: string }) => { own = args.find((x) => x.startsWith("--gemini_dir="))!.slice(13); expect(own.startsWith(o.cwd)).toBe(true); return { status: 0, stdout: "ok" }; } });
    expect(own).not.toContain("/.gemini");
    expect(existsSync(own)).toBe(false);
    expect(agySeat("p", { run: () => ({ error: Object.assign(new Error("t"), { code: "ETIMEDOUT" }) }), model: "m" })).toEqual({ why: "timed out" });
  });

  it("reads agy usage's weekly percentages, and an unreadable usage is unknown", () => {
    const real = "Gemini Models\tWeekly Limit Remaining\t0%\t2026-12-09T13:08:57Z\nGemini Models\tFive Hour Limit Remaining\tdisabled\t\nClaude and GPT models\tWeekly Limit Remaining\t35%\t2026-12-09T17:00:09Z\n";
    expect(agyUsage({ run: () => ({ status: 0, stdout: real }) })).toEqual({ "Gemini Models": 0, "Claude and GPT models": 35 });
    expect(agyUsage({ run: () => ({ status: 1, stdout: "" }) })).toBeNull();
    expect(agyUsage({ run: () => ({ status: 0, stdout: "signed out" }) })).toBeNull();
  });

  it("runs Codex only on the subscription, read-only, with credentials stripped", () => {
    let ran = false;
    expect(codexSeat("p", { usable: () => ({ ok: false }), run: () => { ran = true; return { status: 0 }; } })).toMatchObject({ skipped: true });
    expect(ran).toBe(false);
    const seen: any = {};
    expect(codexSeat("p", { env: { OPENAI_API_KEY: "sk-test", PATH: "/bin" }, usable: () => ({ ok: true }), run: (_b: string, args: string[], opts: any) => { seen.args = args; seen.opts = opts; return { status: 1 }; } })).toEqual({ why: "exit 1" });
    expect(seen.args).toEqual(expect.arrayContaining(["--sandbox", "read-only", "--ephemeral"]));
    expect(seen.opts.env.OPENAI_API_KEY).toBeUndefined();
  });

  it("at the cap, or with no ledger, no request leaves; the default ledger in a test refuses", async () => {
    const post = vi.fn(async () => new Response("{}", { status: 200 })) as any;
    const capped = { gate: async () => ({ allow: false, line: "NAMED STOP [CLAUDE_API_CAP] the Claude API has used $200.00 of its $200.00 this credit month; it stays off until the 27th" }), spend: vi.fn() } as any;
    expect(await apiCredit(input, { ANTHROPIC_API_KEY: "k" }, post, undefined, capped)).toEqual({ why: expect.stringContaining("CLAUDE_API_CAP"), skipped: true });
    expect(await apiCredit(input, { ANTHROPIC_API_KEY: "k" }, post)).toEqual({ why: expect.stringContaining("CLAUDE_API_LEDGER_UNREAD"), skipped: true });
    expect(post).not.toHaveBeenCalled();
    expect(capped.spend).not.toHaveBeenCalled();
  });

  it("never calls the API without the key; a refused call says why; the model comes from the chain file", async () => {
    let body: any = null;
    const post = (async (_u: string, o: any) => { body = JSON.parse(o.body); return new Response(JSON.stringify({ content: [{ type: "text", text: "yes" }], usage: { input_tokens: 10, output_tokens: 2 } }), { status: 200 }); }) as any;
    const spends: any[] = [];
    const open = { gate: async () => ({ allow: true }), spend: async (r: any) => { spends.push(r); return "posted"; } } as any;
    expect(await apiCredit(input, {}, post, undefined, open)).toMatchObject({ skipped: true });
    expect(body).toBeNull();
    const spent = (async () => new Response('{"error":{}}', { status: 400 })) as any;
    expect(await apiCredit(input, { ANTHROPIC_API_KEY: "k" }, spent, undefined, open)).toEqual({ why: "HTTP 400" });
    expect(spends).toEqual([]);
    expect(await apiCredit(input, { ANTHROPIC_API_KEY: "k" }, post, undefined, open, "3")).toEqual({ text: "yes", inTokens: 10, outTokens: 2 });
    expect(body.model).toBe(CHAINS.models.claude_api.haiku);
    // Every answered call is written to the ledger: 10 in × $0.10/M + 2 out × $0.50/M rounds up to 0.01 cent.
    expect(spends).toEqual([expect.objectContaining({ source: "any-model", kind: "3", model: CHAINS.models.claude_api.haiku, inTokens: 10, outTokens: 2, cents: 0.01 })]);
    expect(body.temperature).toBeUndefined();
  });
});

/** Kind 1's second opinion (chains.json kinds.1.secondOpinion): a lane of another company checks the answer. */
describe("kind 1: a top model from another company checks the answer before it goes out", () => {
  /** Lanes that answer the job with `answer`, and a check (json schema second_opinion) with `verdict`. */
  function checked(verdict: string | null, o: { mac?: boolean; down?: string[] } = {}) {
    const calls: string[] = [];
    const logs: string[] = [];
    const lanes = Object.fromEntries(ALL.map((lane) => [lane, async (step: any, inp: any) => {
      const isCheck = inp.json?.name === "second_opinion";
      calls.push(`${isCheck ? "check:" : ""}${lane}`);
      if (o.down?.includes(lane)) return { why: `${lane} down` };
      if (!isCheck) return { text: "Send the wire on Friday." };
      return verdict === null ? { why: "no verdict" } : { text: verdict };
    }]));
    return {
      calls, logs,
      deps: {
        lanes, now: () => 1_000_000, mac: o.mac ?? true,
        agyUsage: () => ({ "Gemini Models": 40, "Claude and GPT models": 40 }),
        log: (lane: string, reason: string, next: string | null) => logs.push(`${lane} | ${reason} | ${next ?? "none"}`),
      },
    };
  }
  const k1 = { ...input, kind: 1 };

  it("the plan names a second opinion on kind 1", () => {
    expect(CHAINS.kinds["1"].secondOpinion).toMatch(/another company/);
  });

  it("an answer from Claude is checked by the first lane of another company, and only 'agrees' marks it checked", async () => {
    const f = checked('{"verdict":"agrees","why":"The source says Friday."}');
    const r: any = await readAnyModel(k1, {}, undefined, f.deps);
    expect(r).toMatchObject({ status: "ok", provider: "claude-seat", text: "Send the wire on Friday.", checked: "checked", checkedBy: "agy_gemini" });
    expect(f.calls).toEqual(["claude_seat", "check:agy_gemini"]); // agy_claude is the same company: never the checker
  });

  it("a checker that disagrees makes the read uncertain: the answer does not go out", async () => {
    const f = checked('{"verdict":"disagrees","why":"The source says Monday."}');
    const r: any = await readAnyModel(k1, {}, undefined, f.deps);
    expect(r).toEqual({ status: "uncertain", checked: "disagreed", checkedBy: "agy_gemini", checkWhy: "The source says Monday." });
    expect(r.text).toBeUndefined();
  });

  it("a checker outage walks to the next other-company lane, and with none left the answer is unchecked, never checked", async () => {
    const next = checked('{"verdict":"agrees","why":"ok"}', { down: ["agy_gemini"] });
    expect(await readAnyModel(k1, {}, undefined, next.deps)).toMatchObject({ checked: "checked", checkedBy: "codex_seat" });
    const none = checked(null);
    const r: any = await readAnyModel(k1, {}, undefined, none.deps);
    expect(r).toMatchObject({ status: "ok", checked: "unchecked" });
    expect(r.checkWhy).toMatch(/anthropic/);
    expect(none.calls).toEqual(["claude_seat", "check:agy_gemini", "check:codex_seat"]);
    const garbled = checked("looks fine to me");
    expect(await readAnyModel(k1, {}, undefined, garbled.deps)).toMatchObject({ status: "ok", checked: "unchecked" });
    const offMac = checked('{"verdict":"agrees","why":"ok"}', { mac: false, down: [] });
    // Off the Mac the only kind-1 lane is her seat token (the API is held behind the untried Mac lanes): no other company can check.
    expect(await readAnyModel(k1, { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "x" }, undefined, offMac.deps)).toMatchObject({ checked: "unchecked" });
  });

  it("other kinds get no second opinion", async () => {
    const f = checked('{"verdict":"disagrees","why":"no"}');
    const r: any = await readAnyModel({ ...input, kind: 2 }, {}, undefined, f.deps);
    expect(r).toMatchObject({ status: "ok", provider: "claude-seat" });
    expect(r.checked).toBeUndefined();
    expect(f.calls).toEqual(["claude_seat"]);
  });

  it("a build (kind 2) starts on Claude's plan off the Mac too, with no Mac lane in front of it (her ruling 15 Dec 2026)", async () => {
    const offMac = checked('{"verdict":"agrees","why":"ok"}', { mac: false });
    const r: any = await readAnyModel({ ...input, kind: 2 }, { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "x" }, undefined, offMac.deps);
    expect(r).toMatchObject({ status: "ok", provider: "claude-seat" });
    expect(offMac.calls).toEqual(["claude_seat"]);
  });
});

describe("a private read never reaches a free lane (rule private-data-routes, her ruling 16 Dec 2026: \"No, keep them off\")", () => {
  it("PRIVATE_TEXT_READ walks the first-read plan lanes, Antigravity Gemini included, the capped API last, and no free lane", async () => {
    const { PRIVATE_TEXT_READ } = await import("../scripts/ops/lib/any-model.mjs");
    expect(PRIVATE_TEXT_READ).toEqual({ kind: "first_read", private: true });
    const f = fake({ claude_api: "yes" });
    expect(await readAnyModel({ ...input, ...PRIVATE_TEXT_READ }, {}, undefined, f.deps)).toMatchObject({ status: "ok", provider: "anthropic-api" });
    expect(f.calls).toEqual(["claude_seat:sonnet", "agy_claude:claude_sonnet", "agy_gemini:neon_high", "codex_seat", "claude_api:sonnet"]);
  });

  it("every kind with private: true skips each free lane by name, even when every free lane would answer", async () => {
    for (const kind of [1, 2, 3, 4, 5, "first_read", "agents"] as const) {
      const lines: string[] = [];
      const f = fake({ gemini_free: "free", workers_ai_cf2: "free", workers_ai_main: "free", openrouter_free: "free" });
      const r: any = await readAnyModel({ ...input, kind, private: true }, {}, undefined, { ...f.deps, log: (lane: string, why: string) => lines.push(`${lane}: ${why}`) });
      expect(r.status, String(kind)).not.toBe("ok");
      expect(f.calls.filter((c: string) => /^(gemini_free|workers_ai_cf2|workers_ai_main|openrouter_free)/.test(c)), String(kind)).toEqual([]);
      expect(lines.some((l) => l.endsWith("skipped (private text never goes to a free lane)")), String(kind)).toBe(true);
    }
  });
});

// The lane runner itself, not a stand-in: the walk's own `onlyLanes` setting reached the free lane's strict input check,
// so a read limited to free lanes was always refused (seen on a real call, 30 Dec 2026).
describe("a read limited to one free lane reaches it", () => {
  it("makes one call to the second Cloudflare account and returns its answer", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ success: true, result: { response: "a sound verdict" } }));
    vi.stubGlobal("fetch", fetch);
    try {
      const secondAccount = "2".repeat(32);
      const r = await readAnyModel({ ...input, kind: "agents", onlyLanes: ["workers_ai_cf2"] }, { CF2_ACCOUNT_ID: secondAccount, CF2_WORKERS_AI_TOKEN: "t" }, undefined, { lanes: PRODUCTION_LANES, log: () => {}, mac: true, ledger: { call: async () => {} } } as any);
      expect(r).toMatchObject({ status: "ok", text: "a sound verdict" });
      expect(fetch.mock.calls.map(([u]) => String(u).includes(secondAccount))).toEqual([true]);
    } finally { vi.unstubAllGlobals(); }
  });
});
