/**
 * THE AI KEYS MAP (her ask, 11 Dec 2026: "a page nearby where our login accounts ... sits and u can
 * check 1 per qtr"). The public file holds no key value, last characters or project ID; every AI key
 * in the vault is on it and every row is in the vault (names only); the quarterly check acts on the
 * right day and reads a refusal as dead and an outage as unknown, never as works.
 * Module: src/shared/boss/maps/aiKeys.mjs · job: scripts/ops/ai-keys-check.mjs · page: Maps.tsx.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  aiKeyNames, aiKeyShapeProblems, checkDecision, coverageProblems, firstBusinessDayOfQuarter, mismatches, publicSafetyProblems, reportProblems,
} from "../src/shared/boss/maps/aiKeys.mjs";
import { probeRow, PROBERS } from "../scripts/ops/ai-keys-check.mjs";

const j = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const map = () => j("src/shared/boss/maps/ai-keys.json");
const repoNames = new Set<string>(j("src/shared/boss/maps/repos.json").rows.map((r: any) => r.repo));
/** The vault's names as the repo records them: the sync aborts on any vault key missing here. */
const mapping = j("scripts/vault/cloudflare-mapping.json");
const vaultNames: string[] = [...mapping.secret_names, ...Object.keys(mapping.not_synced)];

describe("the real AI keys map", () => {
  it("is whole: every row complete and every repo on the Repos map", () => {
    expect(map().rows.length).toBeGreaterThan(20);
    expect(aiKeyShapeProblems(map(), repoNames)).toEqual([]);
  });
  it("holds no key value, no last characters, no project ID or number (the repo is public)", () => {
    expect(publicSafetyProblems(map())).toEqual([]);
  });
  it("names every AI key in the vault, and only keys the vault holds", () => {
    expect(aiKeyNames(vaultNames).length).toBeGreaterThan(20);
    expect(coverageProblems(map(), vaultNames)).toEqual([]);
  });
  it("is what the Maps page renders, beside Accounts", () => {
    const page = readFileSync("src/client/boss/pages/Maps.tsx", "utf8");
    expect(page).toContain('from "@shared/boss/maps/ai-keys.json"');
    const shell = readFileSync("src/client/boss/components/Shell.tsx", "utf8");
    expect(shell).toMatch(/"accounts", "aikeys"/);
  });
});

describe("the guards catch what they claim", () => {
  it("a key value, a last 4, a project number and a project ID", () => {
    for (const [field, value] of [
      ["notes", "key AIzaSyA1234567890abcdefghijklmnop"],
      ["notes", "ends …ZZ-Z"],
      ["notes", "last 4 is wxyz"],
      ["project", "Boss OS 123456789012"],
      ["project", "gen-lang-client-0123"],
    ] as const) {
      const m = map(); m.rows[0][field] = value;
      expect(publicSafetyProblems(m).length, `${field}=${value}`).toBeGreaterThan(0);
    }
    const m = map(); m.rows[0].last4 = "abcd";
    expect(publicSafetyProblems(m).join()).toMatch(/last4/);
  });
  it("an AI key in the vault not on the map, and a row whose key is not in the vault", () => {
    expect(coverageProblems(map(), [...vaultNames, "NEW_GEMINI_API_KEY"])).toEqual(["NEW_GEMINI_API_KEY is in the vault but not on the AI keys map"]);
    expect(coverageProblems(map(), vaultNames.filter((n) => n !== "DW_GEMINI_API_KEY"))).toEqual(["DW_GEMINI_API_KEY is on the AI keys map but not in the vault"]);
  });
  it("an unknown tier, a repo not on the Repos map, a yes with no reason", () => {
    const m = map(); m.rows[0].tier = "gold"; m.rows[1].repos = ["no-such-repo"]; delete m.rows[2].private_why;
    const p = aiKeyShapeProblems(m, repoNames).join("\n");
    expect(p).toMatch(/tier gold/); expect(p).toMatch(/no-such-repo/); expect(p).toMatch(/says why/);
  });
});

describe("the quarterly day", () => {
  it("is the first business day of Jan, Apr, Jul and Oct (1 Jan and weekends skipped)", () => {
    expect(firstBusinessDayOfQuarter("2027-01-15")).toBe("2027-01-04"); // 1 Jan 2027 is a Friday holiday
    expect(firstBusinessDayOfQuarter("2028-04-02")).toBe("2028-04-03"); // 1 Apr 2028 is a Saturday
    expect(firstBusinessDayOfQuarter("2027-07-01")).toBe("2027-07-01");
    expect(firstBusinessDayOfQuarter("2027-10-01")).toBe("2027-10-01");
  });
  it("runs on it, catches up on a later wake that quarter, and skips every other wake", () => {
    expect(checkDecision("2027-01-04", null)).toMatchObject({ run: true, reason: "FIRST_BUSINESS_DAY" });
    expect(checkDecision("2027-01-01", null)).toMatchObject({ run: false, reason: "BEFORE_FIRST_BUSINESS_DAY", next: "2027-01-04" });
    expect(checkDecision("2027-01-05", "2026-10-01")).toMatchObject({ run: true, reason: "CATCH_UP" });
    expect(checkDecision("2027-01-05", "2027-01-04")).toMatchObject({ run: false, reason: "ALREADY_CHECKED_THIS_QUARTER", next: "2027-04-01" });
    expect(checkDecision("2027-02-01", null)).toMatchObject({ run: false, reason: "NOT_QUARTER_MONTH", next: "2027-04-01" });
    expect(checkDecision("2027-12-01", "2027-10-01")).toMatchObject({ run: false, next: "2028-01-03" });
  });
  it("a check forced before the first business day does not stop that day's check", () => {
    expect(checkDecision("2027-01-04", "2027-01-01")).toMatchObject({ run: true });
  });
});

describe("one check's report", () => {
  const whole = () => map().rows.map((r: any) => ({ name: r.name, probe: "live", last4: "ab12", observed_tier: null, detail: null }));
  it("is refused when it is empty, drops a key, or carries more than a last 4", () => {
    expect(reportProblems(map(), [])).toHaveLength(1);
    expect(reportProblems(map(), whole().slice(1)).join()).toMatch(/did not report it/);
    const long = whole(); long[0].last4 = "ab123";
    expect(reportProblems(map(), long).join()).toMatch(/exactly 4/);
    const leak = whole(); leak[0].detail = "key AIzaSyA1234567890abcdefghij";
    expect(reportProblems(map(), leak).join()).toMatch(/holds a key/);
    const forged = whole(); forged.push({ name: "NOT_ON_MAP_KEY", probe: "live", last4: null, observed_tier: null, detail: null });
    expect(reportProblems(map(), forged).join()).toMatch(/report it as unmapped/);
    expect(reportProblems(map(), whole())).toEqual([]);
  });
  it("raises paid-now-free, dead, missing and unmapped, and never unknown or skipped", () => {
    const r = whole();
    const at = (n: string) => r.find((x: any) => x.name === n);
    at("GEMINI_WKYS_API_KEY").observed_tier = "free";
    at("DW_GEMINI_API_KEY").probe = "dead";
    at("KMP_GEMINI_API_KEY").probe = "missing";
    at("RUNWARE_API_KEY").probe = "skipped";
    at("TAVUS_API_KEY").probe = "unknown";
    r.push({ name: "NEW_OPENAI_API_KEY", probe: "unmapped", last4: null, observed_tier: null, detail: null });
    expect(mismatches(map(), r).map((m) => m.name).sort()).toEqual(["DW_GEMINI_API_KEY", "GEMINI_WKYS_API_KEY", "KMP_GEMINI_API_KEY", "NEW_OPENAI_API_KEY"]);
    expect(mismatches(map(), whole())).toEqual([]);
  });
});

describe("a probe never reads an outage as works", () => {
  const row = (name: string) => map().rows.find((r: any) => r.name === name);
  const answer = (status: number, body: unknown) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  const down = async () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } }); };
  const run = (name: string, fetchImpl: any, env: Record<string, string> = { [name]: "x".repeat(30) + "TT7T" }) =>
    probeRow(row(name), { env, vaultNames: new Set([name]), fetchImpl });

  it("a network failure and a 500 are unknown; a refusal is dead; a 200 is live with its last 4", async () => {
    expect(await run("PBS_GEMINI_API_KEY", down)).toMatchObject({ probe: "unknown", detail: "network: ENOTFOUND" });
    expect(await run("OPENAI_API_KEY", answer(500, "oops"))).toMatchObject({ probe: "unknown", detail: "HTTP 500" });
    expect(await run("PBS_GEMINI_API_KEY", answer(400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }))).toMatchObject({ probe: "dead" });
    expect(await run("PBS_GEMINI_API_KEY", answer(200, { models: [] }))).toMatchObject({ probe: "live", last4: "TT7T" });
  });
  it("a sign-in token the models list refuses is unknown, never dead", async () => {
    expect(await run("ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN", answer(401, { error: { type: "authentication_error" } }))).toMatchObject({ probe: "unknown" });
    expect(await run("ANTHROPIC_WKYS_API_KEY", answer(401, { error: { type: "authentication_error" } }))).toMatchObject({ probe: "dead" });
  });
  it("OpenRouter's own word on its tier is recorded", async () => {
    expect(await run("T2R_OPENROUTER_API_KEY", answer(200, { data: { is_free_tier: true } }))).toMatchObject({ probe: "live", observed_tier: "free" });
  });
  it("a key not in the vault is missing; a West Peek key is skipped by name; an empty one is unknown", async () => {
    expect(await probeRow(row("DW_GEMINI_API_KEY"), { env: {}, vaultNames: new Set(), fetchImpl: down })).toMatchObject({ probe: "missing" });
    expect(await probeRow(row("WP_GEMINI_API_KEY"), { env: {}, vaultNames: new Set(["WP_GEMINI_API_KEY"]), fetchImpl: down })).toMatchObject({ probe: "skipped" });
    expect(await probeRow(row("DW_GEMINI_API_KEY"), { env: {}, vaultNames: new Set(["DW_GEMINI_API_KEY"]), fetchImpl: down })).toMatchObject({ probe: "unknown" });
  });
  it("a provider with no free read-only call is skipped and never called", async () => {
    let called = 0;
    const r = await run("PERPLEXITY_API_KEY", async () => { called += 1; return new Response("{}"); });
    expect(r).toMatchObject({ probe: "skipped" });
    expect(called).toBe(0);
  });
  it("every probe is a GET: nothing billed is ever sent", async () => {
    const methods: string[] = [];
    const spy = async (_u: string, init: any) => { methods.push(init?.method ?? "GET"); return new Response("{}", { status: 503 }); };
    for (const [p, fn] of Object.entries(PROBERS)) await (fn as any)("k".repeat(30), spy, p === "anthropic" ? "X_API_KEY" : "X", {});
    expect(methods.length).toBeGreaterThan(9);
    expect(new Set(methods)).toEqual(new Set(["GET"]));
  });
});
