// The AI and accounts map: real sources are clean, every way the map could drift is caught, the live
// read never turns a failure into a number, and the committed page equals a fresh render.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NOT_READ, buildModel, callsModel, openrouterUsage, renderHtml, renderMarkdown, todayCell, workersUsage } from "../scripts/ops/lib/ai-map.mjs";
import { loadSources, renderModel, wranglerAi } from "../scripts/ops/lib/ai-map-sources.mjs";
import { CASES, problemsFor, selfTest } from "../scripts/ops/lib/ai-map-selftest.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const real = loadSources(root);
const clone = <T,>(x: T): T => structuredClone(x);

describe("ai map: the real sources", () => {
  it("are clean", () => {
    expect(problemsFor(real)).toEqual([]);
  });
  it("read something (a guard that sees nothing is a fail)", () => {
    expect(real.files.length).toBeGreaterThan(100);
    expect(Object.keys(real.chains.lanes).length).toBeGreaterThan(5);
    expect(Object.keys(real.snapshot.repos).length).toBeGreaterThan(10);
    expect(real.m.accounts.length).toBeGreaterThanOrEqual(6);
  });
  it("the committed page and markdown equal a fresh render", () => {
    const model = renderModel(real);
    expect(read("docs/AI_AND_ACCOUNTS_MAP.md")).toBe(renderMarkdown(model));
    expect(read("docs/ai-accounts-map.html")).toBe(renderHtml(model));
  });
  it("the self-test passes", async () => {
    const r = await selfTest(root);
    expect(r.failures).toEqual([]);
    expect(r.ok).toBe(true);
  });
});

describe("ai map: every way it could drift is caught", () => {
  const clean = () => ({ ...real, chains: clone(real.chains), m: clone(real.m), kindsText: clone(real.kindsText), snapshot: clone(real.snapshot), files: [...real.files], workflowSecrets: [...real.workflowSecrets], bindings: [...real.bindings] });
  for (const [name, mutate, want] of CASES as Array<[string, (s: any) => void, string]>) {
    it(name, () => {
      const s = clean();
      mutate(s);
      expect(problemsFor(s).some((p: string) => p.includes(want))).toBe(true);
    });
  }
});

describe("ai map: what it derives", () => {
  const modelWith = (chains: any) => buildModel({ chains, m: real.m, wpos: real.wpos, kindsText: real.kindsText, snapshot: real.snapshot, live: null, workflowSecretsBy: real.workflowSecretsBy, bindings: real.bindings });
  const sharers = (model: any, id: string) => model.accounts.find((a: any) => a.id === id).sharedBy.map((x: any) => x.id);
  it("Search Loop is on the second Cloudflare account and Alex on the main one, from chains.json", () => {
    const model = modelWith(real.chains);
    expect(sharers(model, "cf2")).toContain("search-loop");
    expect(sharers(model, "cf_main")).not.toContain("search-loop");
    expect(sharers(model, "cf_main")).toContain("alex");
  });
  it("adding the main account to the Search Loop kind moves Search Loop onto it", () => {
    const chains = clone(real.chains);
    chains.kinds["4"].order.push({ lane: "workers_ai_main" });
    expect(sharers(modelWith(chains), "cf_main")).toContain("search-loop");
  });
  it("removing the second account from the Search Loop kind takes Search Loop off it", () => {
    const chains = clone(real.chains);
    chains.kinds["4"].order = chains.kinds["4"].order.filter((o: any) => o.lane !== "workers_ai_cf2");
    expect(sharers(modelWith(chains), "cf2")).not.toContain("search-loop");
  });
  it("every masked-only step prints \"(masked text only)\" on the page, from chains.json and the West Peek OS order", () => {
    const md = renderMarkdown(renderModel(real));
    const html = renderHtml(renderModel(real));
    const lp = md.split("\n").find((l) => l.startsWith("- **West Peek OS LP:**")) || "";
    for (const lane of ["gemini_free", "workers_ai_main", "openrouter_free"]) expect(lp).toContain(`\`${lane}\` (masked text only)`);
    expect(lp).not.toMatch(/`(claude_seat|claude_api|codex_seat|agy_gemini)` \(masked/);
    expect(md).toContain("gemini_free (masked text only) [");
    expect(html).toContain("<code>gemini_free</code> (masked text only)");
  });
  it("a step flagged maskedOnly in chains.json is printed masked", () => {
    const chains = clone(real.chains);
    chains.kinds["4"].order[0].maskedOnly = true;
    const first = chains.kinds["4"].order[0].lane;
    expect(renderMarkdown(modelWith(chains))).toMatch(new RegExp(`1\\. \`${first}\` \\(masked text only\\)`));
  });
  it("the model-call scan knows Perplexity and Fireworks", () => {
    expect(callsModel("fetch('https://api.perplexity.ai/chat/completions')")).toBe(true);
    expect(callsModel("fetch('https://api.fireworks.ai/inference/v1/chat')")).toBe(true);
    expect(callsModel("fetch('https://example.com/x')")).toBe(false);
  });
});

describe("ai map: the live read never turns a failure into a number", () => {
  const now = new Date("2026-12-23T03:00:00Z");
  const ok = (body: unknown, status = 200) => (async () => ({ status, json: async () => body })) as any;
  const row = (date: string, n: number) => ({ count: 2, sum: { totalNeurons: n }, dimensions: { modelId: "m", date } });

  it("Cloudflare: rows come back with whole neurons", async () => {
    const r = await workersUsage({ account: "a", token: "t", now, fetchImpl: ok({ data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [row("2026-12-23", 199.4)] }] } } }) });
    expect(r.rows).toEqual([{ date: "2026-12-23", model: "m", calls: 2, neurons: 199 }]);
  });
  it("Cloudflare: no token is not read", async () => {
    expect((await workersUsage({ account: "a", now })).notRead).toMatch(/no key/);
    expect((await workersUsage({ token: "t", now })).notRead).toMatch(/no key/);
  });
  it("Cloudflare: a network error is not read", async () => {
    const r = await workersUsage({ account: "a", token: "t", now, fetchImpl: (async () => { throw new Error("offline"); }) as any });
    expect(r.notRead).toMatch(/network/);
    expect(r.rows).toBeUndefined();
  });
  it("Cloudflare: a GraphQL error or an HTTP 403 is not read, never zero", async () => {
    const e = await workersUsage({ account: "a", token: "t", now, fetchImpl: ok({ errors: [{ message: "not authorized" }], data: null }) });
    expect(e.notRead).toMatch(/not authorized/);
    const h = await workersUsage({ account: "a", token: "t", now, fetchImpl: ok(null, 403) });
    expect(h.notRead).toMatch(/403/);
    expect(h.rows).toBeUndefined();
  });
  it("OpenRouter: used and limit come back", async () => {
    expect(await openrouterUsage({ key: "k", fetchImpl: ok({ data: { free_model_daily_requests: { used: 2, limit: 1000 } } }) })).toEqual({ used: 2, limit: 1000 });
  });
  it("OpenRouter: no key, a network error, an HTTP error and a missing count are all not read", async () => {
    expect((await openrouterUsage({})).notRead).toMatch(/no key/);
    expect((await openrouterUsage({ key: "k", fetchImpl: (async () => { throw new Error("offline"); }) as any })).notRead).toMatch(/network/);
    expect((await openrouterUsage({ key: "k", fetchImpl: ok({ error: "x" }, 401) })).notRead).toMatch(/401/);
    expect((await openrouterUsage({ key: "k", fetchImpl: ok({ data: { free_model_daily_requests: { used: "2" } } }) })).notRead).toBeTruthy();
  });
  it("the Today cell is never blank and says not read without a live answer", () => {
    for (const a of real.m.accounts) {
      expect(todayCell(a, null, real.m, "2026-12-23")).toContain(NOT_READ);
      expect(todayCell(a, { [a.id]: { notRead: "HTTP 403" } }, real.m, "2026-12-23")).toContain("HTTP 403");
      expect(todayCell(a, { [a.id]: {} }, real.m, "2026-12-23")).toContain(NOT_READ);
    }
  });
  it("the Today cell sums only today's rows against the free allowance", () => {
    const a = real.m.accounts.find((x: any) => x.live);
    const rows = [{ date: "2026-12-22", model: "m", calls: 1, neurons: 9500 }, { date: "2026-12-23", model: "m", calls: 1, neurons: 100 }, { date: "2026-12-23", model: "n", calls: 1, neurons: 150 }];
    const cell = todayCell(a, { [a.id]: { rows } }, real.m, "2026-12-23");
    expect(cell).toContain("250 of 10,000");
    expect(cell).toContain("3%");
  });
  it("the committed page reads not read for every account", () => {
    expect(read("docs/ai-accounts-map.html")).toContain(NOT_READ);
    expect(read("docs/AI_AND_ACCOUNTS_MAP.md")).toContain(NOT_READ);
  });
});

describe("ai map: a public repo keeps no secret, email or full account id", () => {
  const files = ["docs/AI_AND_ACCOUNTS_MAP.md", "docs/ai-accounts-map.html", "src/shared/aiMap/siblings.json", "src/shared/aiMap/manifest.json"];
  for (const f of files) {
    it(`${f} holds no email address and no 32-character id`, () => {
      const text = read(f);
      expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
      expect(text).not.toMatch(/\b[0-9a-f]{32}\b/);
    });
  }
  it("a wrangler account id is cut to its first 6 characters", () => {
    const r = wranglerAi("wrangler.toml", 'account_id = "0123456789abcdef0123456789abcdef"\n[ai]\nbinding = "AI"\n');
    expect(JSON.stringify(r)).toContain("012345");
    expect(JSON.stringify(r)).not.toContain("0123456789abcdef0123");
  });
});

describe("ai map: linked and wired", () => {
  it("the README links both pages and says a new lane goes in the same PR", () => {
    const readme = read("README.md");
    expect(readme).toContain("docs/AI_AND_ACCOUNTS_MAP.md");
    expect(readme).toContain("docs/ai-accounts-map.html");
    expect(readme).toMatch(/in the same PR/);
  });
  it("the check is in the validator chain and has its npm scripts", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts["validate:scans"]).toContain("validate:ai-map");
    expect(pkg.scripts["validate:ai-map"]).toContain("ai-map.mjs --check");
    expect(pkg.scripts["validate:ai-map"]).toContain("ai-map.mjs --self-test");
    expect(pkg.scripts["ai-map"]).toBe("node scripts/ops/ai-map.mjs");
    expect(pkg.scripts["ai-map:check"]).toBe("node scripts/ops/ai-map.mjs --check");
  });
});
