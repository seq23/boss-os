/**
 * THE MODEL LEDGER, MAC SIDE (model plan draft 3; "claude api fallback is last resort but cap it"). HOW IT BREAKS:
 *   - ai-run offline from Boss OS: spend is queued and posted later; the gate reads the last known total PLUS what is
 *     not yet posted; a total older than 6 hours, from last month, or never read refuses (never open);
 *   - ai-run's own spend is its usage log's claude-credit lines: a run that started with no cost counts $1, never $0;
 *   - the vault hands the key to a credit child only after the gate; at the cap no other vault child gets the key;
 *   - the month and the cap's edges: Central's calendar month, $199.99 goes, $200.00 stops, and no setting or old flag lifts it.
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiRunRows, macLedger } from "../scripts/ops/lib/model-ledger.mjs";
import { creditGate, isCreditChild, withoutKeyAtCap } from "../scripts/vault/credit-gate.mjs";
import { CAP_DOLLARS_SETTINGS, aiRunLineLane, capDecision, capFromSetting, ledgerMonth, poolDecision, weeklyUsageLine } from "../src/shared/models/ledger.mjs";

const NOW = Date.parse("2026-12-10T18:00:00Z");
const LOG = [
  "2026-12-03T18:49:35-0600\trole=brain\tengine=claude-credit\tcaller=post-land-check\texit=0\tcost_usd=0.082587\tkey_source=ANTHROPIC_API_KEY\tprompt=restarted\tbytes=2002\tsecs=15",
  "2026-12-03T19:00:00-0600\trole=worker\tengine=codex\tcaller=ci-sweep\texit=0\tbytes=10\tsecs=3",
  "2026-12-04T09:00:00-0600\trole=brain\tengine=claude-credit\tcaller=talk\texit=76\tstop=CREDIT_STOP\tcredit=NO_ANSWER\tcost_usd=unknown\tbytes=2751\tsecs=3573",
  "2026-12-04T09:05:00-0600\trole=brain\tengine=claude-credit\tcaller=test\texit=76\tstop=CLAUDE_LIMIT\tcredit=NO_ANSWER",
  "not a log line",
].join("\n");

let dir: string;
let paths: { dir: string; state: string; queue: string; aiRunLog: string; log: string };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "model-ledger-"));
  paths = { dir, state: join(dir, "state.json"), queue: join(dir, "queue.jsonl"), aiRunLog: join(dir, "ai-run.log"), log: join(dir, "model-ledger.log") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fakeApi = (total: number | null) => {
  const posts: { path: string; rows: any[] }[] = [];
  return {
    posts,
    get: vi.fn(async () => ({ month: ledgerMonth(NOW), totalCents: total })),
    post: vi.fn(async (path: string, body: any) => { posts.push({ path, rows: body.rows }); return {}; }),
  };
};
const down = { get: vi.fn(async () => { throw new Error("fetch failed"); }), post: vi.fn(async () => { throw new Error("fetch failed"); }) };

describe("the cap's rules", () => {
  it("$199.99 goes, $200.00 stops, and no old off flag lifts it; an unread ledger always stops", () => {
    expect(capDecision({ totalCents: 19999.99 }).allow).toBe(true);
    expect(capDecision({ totalCents: 20000 })).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP" });
    // The switch is gone: a caller that still hands one in is ignored.
    expect(capDecision({ totalCents: 25000, enforced: false } as any)).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP" });
    expect(capDecision({ totalCents: null })).toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD" });
    expect(capDecision({ totalCents: 15000 }).warn).toBe(true);
    expect(capDecision({ totalCents: 14999 }).warn).toBe(false);
  });

  it("her budget is a setting: \"300\" moves the stop to $300 and the warn to $250; a typo falls back to the default, never higher", () => {
    expect(capFromSetting("300")).toEqual({ stopCents: 30000, warnCents: 25000, capFrom: "setting" });
    for (const bad of [null, undefined, "", "abc", "0", "-5", "5000"]) expect(capFromSetting(bad).capFrom).toBe("default");
    const cap = capFromSetting("300");
    expect(capDecision({ totalCents: 29999, ...cap }).allow).toBe(true);
    expect(capDecision({ totalCents: 30000, ...cap })).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP" });
    expect(capDecision({ totalCents: 25000, ...cap }).warn).toBe(true);
    expect(capDecision({ totalCents: 24999, ...cap }).warn).toBe(false);
  });

  it("the month is the credit month: it starts at 00:00 Central on the 27th, through both clock changes and the year's end", () => {
    expect(ledgerMonth(Date.parse("2026-12-27T05:59:59Z"))).toBe("2026-11"); // 23:59:59 CST on the 26th
    expect(ledgerMonth(Date.parse("2026-12-27T06:00:00Z"))).toBe("2026-12"); // 00:00 CST on the 27th
    expect(ledgerMonth(Date.parse("2027-01-10T18:00:00Z"))).toBe("2026-12"); // January before the 27th: December's credit month
    expect(ledgerMonth(Date.parse("2027-01-01T05:59:59Z"))).toBe("2026-12"); // the calendar month's edge is no edge
    expect(ledgerMonth(Date.parse("2027-04-27T04:59:59Z"))).toBe("2027-03"); // 23:59:59 CDT on the 26th
    expect(ledgerMonth(Date.parse("2027-04-27T05:00:00Z"))).toBe("2027-04");
    expect(ledgerMonth(Date.parse("2027-02-27T06:00:00Z"))).toBe("2027-02"); // February has a 27th too
  });

  it("agy runs are counted on their lane: ai-run logs them as agy:<model>", () => {
    expect(aiRunLineLane({ engine: "agy:gemini-4-neon-high" })).toBe("agy_gemini");
    expect(aiRunLineLane({ engine: "agy:claude-sonnet-5-5-high" })).toBe("agy_claude");
    expect(aiRunLineLane({ engine: "agy:gpt-5-high" })).toBe("agy_claude");
    expect(aiRunLineLane({ engine: "agy:mystery" })).toBeNull();
    expect(aiRunLineLane({ engine: "codex" })).toBe("codex_seat");
  });

  it("an empty week says the count itself needs a look, never a quiet zero", () => {
    expect(weeklyUsageLine([]).text).toMatch(/no calls were recorded/);
  });
});

describe("ai-run's usage log", () => {
  it("a credit run's reported cost counts; one that started with no cost counts $1; one that never started counts nothing", () => {
    const { spend, calls } = aiRunRows(LOG);
    expect(spend.map((r) => [r.source, r.caller, r.cents, r.costKnown])).toEqual([["ai-run", "post-land-check", 8.26, true], ["talk", "talk", 100, false]]);
    expect(calls.map((c) => c.lane)).toEqual(["claude_api", "codex_seat"]);
    // The same line always has the same id, so a line posted twice counts once.
    expect(aiRunRows(LOG).spend[0]!.id).toBe(spend[0]!.id);
    expect(aiRunRows(LOG, Date.parse("2026-12-04T14:59:59Z")).spend.map((r) => r.caller)).toEqual(["talk"]);
  });

  it("an Antigravity lane ai-run skipped without calling it is not a call; one it called and that fell is", () => {
    const skipped = "2026-12-04T19:06:10-0600\trole=brain\tengine=agy:claude-opus-5-5-high\tcaller=x\texit=0\tstop=AGY_LIMIT_TO_AGY\tlane=agy:claude-opus-5-5-high\tnext=agy:gemini-4-neon-xhigh\twhy=agy usage shows Claude and GPT models Weekly Limit Remaining 0%, resets 2026-12-09T17:00:09Z — skipped, not called\tbytes=3\tsecs=0";
    const called = "2026-12-04T19:06:11-0600\trole=brain\tengine=agy:gemini-4-neon-xhigh\tcaller=x\texit=0\tstop=AGY_LIMIT_TO_CODEX\tlane=agy:gemini-4-neon-xhigh\tnext=codex\twhy=agy refused: error: Individual quota reached\tbytes=3\tsecs=4";
    expect(aiRunRows(`${skipped}\n${called}\n`).calls.map((c) => c.lane)).toEqual(["agy_gemini"]);
  });
});

describe("West Peek's Claude is counted apart from her seat (her words 24 Dec 2026: \"mine can be last\")", () => {
  // ai-run's row shape: time, then role, engine, caller, exit, the lane's own extras, bytes, secs; tabs between.
  const row = (engine: string, caller: string, extra = "", role = "brain") =>
    [`2026-12-24T17:59:41-0600`, `role=${role}`, `engine=${engine}`, `caller=${caller}`, "exit=0", ...(extra ? extra.split("|") : []), "bytes=2914", "secs=13"].join("\t");
  const lanesOf = (...lines: string[]) => aiRunRows(lines.join("\n")).calls.map((c) => c.lane);

  it("each real shape of row lands on its own lane", () => {
    expect(lanesOf(row("claude-wp", "night-repair-partner", "seat=westpeek"))).toEqual(["wp_claude_seat"]);
    expect(lanesOf(row("claude", "ci-sweep.sh", "seat=seq.taylor-token"))).toEqual(["claude_seat"]);
    expect(lanesOf(row("claude", "talk", "seat=login:seq.taylor"))).toEqual(["claude_seat"]);
    expect(lanesOf(row("codex", "post-land-check"))).toEqual(["codex_seat"]);
    expect(lanesOf(row("agy:gemini-4-neon-high", "post-land-check"))).toEqual(["agy_gemini"]);
    expect(lanesOf(row("agy:claude-opus-5-5-high", "post-land-check"))).toEqual(["agy_claude"]);
  });

  it("a claude row on West Peek's login or on a West Peek caller's token is West Peek's, never her seat", () => {
    expect(lanesOf(row("claude", "anything", "seat=login:west-peek"))).toEqual(["wp_claude_seat"]);
    expect(lanesOf(row("claude", "night-repair-partner", "seat=caller-token"))).toEqual(["wp_claude_seat"]);
    expect(lanesOf(row("claude", "scooter-watch-run-fix.sh", "seat=caller-token"))).toEqual(["wp_claude_seat"]);
    // Another caller's own token is not known to be West Peek's, and a West Peek caller on her token spent her seat.
    expect(lanesOf(row("claude", "some-new-job", "seat=caller-token"))).toEqual(["claude_seat"]);
    expect(lanesOf(row("claude", "night-repair-partner", "seat=seq.taylor-token"))).toEqual(["claude_seat"]);
    // Only the Claude plan seat moves: the same callers' credit and Codex runs stay where they ran.
    expect(lanesOf(row("claude-credit", "night-repair-partner", "seat=caller-token"), row("codex", "scooter-watch-run-fix.sh", "seat=caller-token"))).toEqual(["claude_api", "codex_seat"]);
  });

  it("a Claude skipped in a cooldown ran nothing: it is not counted on either seat", () => {
    const skip = (engine: string, seat: string, who: string) =>
      row(engine, "night-repair-partner", `seat=${seat}|stop=CLAUDE_LIMIT_TO_CODEX|lane=claude|next=codex|why=cached cooldown (resets unknown) — skipped without calling ${who}.`);
    expect(lanesOf(skip("claude-wp", "westpeek", "West Peek's Claude"), skip("claude", "seq.taylor-token", "Claude"), row("codex", "night-repair-partner"))).toEqual(["codex_seat"]);
  });

  it("the Monday line names West Peek's Claude beside her seat, each with its own count", () => {
    const rows = aiRunRows([row("claude-wp", "night-repair-partner", "seat=westpeek"), row("claude", "talk", "seat=seq.taylor-token")].join("\n")).calls
      .map((c) => ({ lane: c.lane, kind: c.kind, calls: c.lane === "wp_claude_seat" ? 7 : 2 }));
    expect(weeklyUsageLine(rows).text).toBe("Models last week: 9 calls, 0 of them reached the Claude API (West Peek's Claude brain 7; claude_seat brain 2).");
  });
});

describe("no spend is lost between syncs", () => {
  const A = "2026-12-04T19:06:10-0600\trole=brain\tengine=claude-credit\tcaller=a\texit=0\tcost_usd=0.40";
  const B = "2026-12-04T19:06:10-0600\trole=brain\tengine=claude-credit\tcaller=b\texit=0\tcost_usd=3.10";

  it("a line written in the same second as the last posted one is posted, and the posted one is not counted twice", async () => {
    writeFileSync(paths.aiRunLog, `${A}\n`);
    const api = fakeApi(0);
    const ledger = macLedger({}, { api, paths, now: () => NOW });
    await ledger.sync();
    appendFileSync(paths.aiRunLog, `${B}\n`);
    expect(ledger.pendingCents()).toBe(310);
    await ledger.sync();
    const spends = api.posts.filter((p) => p.path.endsWith("/spend")).map((p) => p.rows.map((r: any) => [r.caller, r.cents]));
    expect(spends).toEqual([[["a", 40]], [["b", 310]]]);
    await ledger.sync();
    expect(api.posts.filter((p) => p.path.endsWith("/spend"))).toHaveLength(2);
    expect(ledger.pendingCents()).toBe(0);
  });

  it("an overlapping sync never drops a row another process queued meanwhile", async () => {
    const row = (id: string) => ({ type: "spend", row: { id, at: NOW - 1000, source: "any-model", model: "claude-haiku-5-5", cents: 5 } });
    writeFileSync(paths.queue, `${JSON.stringify(row("mac:first-row"))}\n`);
    const other = macLedger({}, { api: fakeApi(0), paths, now: () => NOW });
    let once = false;
    const api = fakeApi(0);
    api.post = vi.fn(async (path: string, body: any) => {
      api.posts.push({ path, rows: body.rows });
      // While this sync posts, another one posts and clears the same row, then a new row is queued.
      if (!once) { once = true; await other.sync(); appendFileSync(paths.queue, `${JSON.stringify(row("mac:late-row"))}\n`); }
      return {};
    });
    await macLedger({}, { api, paths, now: () => NOW }).sync();
    expect(readFileSync(paths.queue, "utf8")).toContain("mac:late-row");
    expect(readFileSync(paths.queue, "utf8")).not.toContain("mac:first-row");
  });

  it("the queue's lock: a stale one (its process died) is broken; a live one is never rewritten past", async () => {
    mkdirSync(`${paths.queue}.lock`, { recursive: true });
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(`${paths.queue}.lock`, old, old);
    const off = macLedger({}, { api: down, paths, now: () => NOW });
    expect(await off.spend({ source: "any-model", model: "claude-haiku-5-5", cents: 7, at: NOW })).toBe("queued");
    expect(existsSync(`${paths.queue}.lock`)).toBe(false);
    // A live lock (another process inside its rewrite): the sync posts but leaves the queue as it is.
    mkdirSync(`${paths.queue}.lock`);
    await macLedger({}, { api: fakeApi(0), paths, now: () => NOW }).sync();
    expect(readFileSync(paths.queue, "utf8")).toContain('"cents":7');
    rmSync(`${paths.queue}.lock`, { recursive: true });
    await macLedger({}, { api: fakeApi(0), paths, now: () => NOW }).sync();
    expect(readFileSync(paths.queue, "utf8")).toBe("");
  });
});

describe("the gate on the Mac", () => {
  it("reads Boss OS's total plus what is not posted yet, and keeps it for the offline case", async () => {
    writeFileSync(paths.aiRunLog, LOG);
    const api = fakeApi(19890);
    const g = await macLedger({}, { api, paths, now: () => NOW }).gate();
    // The log's spend was posted by the sync, so nothing is pending and $198.90 goes.
    expect(g).toMatchObject({ allow: true, from: "boss-os" });
    expect(api.posts.find((p) => p.path.endsWith("/spend"))!.rows).toHaveLength(2);
    expect(JSON.parse(readFileSync(paths.state, "utf8")).gate).toMatchObject({ totalCents: 19890 });
    expect(readFileSync(paths.log, "utf8")).toMatch(/sync posted spend=2 calls=2\n.*gate from=boss-os allow=true total_cents=19890\n$/);
    // Boss OS now says $200: refused by name.
    expect(await macLedger({}, { api: fakeApi(20000), paths, now: () => NOW }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP" });
  });

  it("offline: spend is queued, the last total plus the queue decides, and the next sync posts it once", async () => {
    writeFileSync(paths.state, JSON.stringify({ gate: { at: NOW - 3_600_000, month: ledgerMonth(NOW), totalCents: 19950 }, aiRunSyncedThrough: NOW }));
    const off = macLedger({}, { api: down, paths, now: () => NOW });
    expect(await off.gate()).toMatchObject({ allow: true, from: "last-known" });
    expect(await off.spend({ source: "any-model", model: "claude-haiku-5-5", cents: 60, at: NOW - 1000 })).toBe("queued");
    // $199.50 known + $0.60 queued = $200.10: refused, though Boss OS never saw the $0.60.
    expect(await off.gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP", from: "last-known" });
    const api = fakeApi(19950);
    const back = macLedger({}, { api, paths, now: () => NOW });
    await back.sync();
    expect(api.posts).toEqual([{ path: "/model-ledger/claude-api/spend", rows: [expect.objectContaining({ cents: 60, source: "any-model" })] }]);
    expect(readFileSync(paths.queue, "utf8")).toBe("");
    await back.sync();
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("a Boss OS answer or a saved total that still carries the old off flag stops at $200 all the same", async () => {
    const old = { get: vi.fn(async () => ({ month: ledgerMonth(NOW), totalCents: 20000, enforced: false })), post: vi.fn(async () => ({})) };
    expect(await macLedger({}, { api: old, paths, now: () => NOW }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP", from: "boss-os" });
    writeFileSync(paths.state, JSON.stringify({ gate: { at: NOW - 60_000, month: ledgerMonth(NOW), totalCents: 20000, enforced: false } }));
    expect(await macLedger({}, { api: down, paths, now: () => NOW }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP", from: "last-known" });
  });

  it("offline with no total from the last 6 hours, from last month, or ever: refused", async () => {
    const gate = () => macLedger({}, { api: down, paths, now: () => NOW }).gate();
    expect(await gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD" });
    writeFileSync(paths.state, JSON.stringify({ gate: { at: NOW - 7 * 3_600_000, month: ledgerMonth(NOW), totalCents: 0 } }));
    expect(await gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD" });
    writeFileSync(paths.state, JSON.stringify({ gate: { at: NOW - 60_000, month: "2026-10", totalCents: 0 } }));
    expect(await gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD" });
  });
});

describe("the vault's credit gate", () => {
  const refusing = { gate: vi.fn(async () => ({ allow: false, line: "NAMED STOP [CLAUDE_API_CAP] used up" })) };
  it("a credit child is refused at the cap and never gets the key; any other run is not asked", async () => {
    expect(isCreditChild(["/Users/x/bin/ai-run", "--credit-child", "/tmp/d"])).toBe(true);
    expect(isCreditChild(["--credit-child"])).toBe(false);
    expect(await creditGate(["/bin/ai-run", "--credit-child", "/tmp/d"], {}, refusing as any)).toBe("NAMED STOP [CLAUDE_API_CAP] used up");
    expect(await creditGate(["node", "scripts/ops/risk-watch.mjs"], {}, refusing as any)).toBeNull();
    expect(refusing.gate).toHaveBeenCalledTimes(1);
  });

  it("at the cap, every other vault child runs without ANTHROPIC_API_KEY, old off flag or not; under it, with it", async () => {
    const at = (totalCents: number, old: object = {}) => writeFileSync(paths.state, JSON.stringify({ gate: { at: NOW, month: ledgerMonth(NOW), totalCents, ...old } }));
    const env = { ANTHROPIC_API_KEY: "sk-test", BOSS_MODEL_LEDGER_DIR: dir, OTHER: "kept" };
    at(20000);
    expect(await withoutKeyAtCap(env, NOW)).toEqual({ BOSS_MODEL_LEDGER_DIR: dir, OTHER: "kept" });
    at(19999);
    expect((await withoutKeyAtCap(env, NOW)).ANTHROPIC_API_KEY).toBe("sk-test");
    at(25000, { enforced: false });
    expect((await withoutKeyAtCap(env, NOW)).ANTHROPIC_API_KEY).toBeUndefined();
    expect(existsSync(paths.queue)).toBe(false);
  });

  it("vault:run asks both gates before it spawns anything (the safety shape, read off the source)", () => {
    const src = readFileSync(join(__dirname, "../scripts/vault/vault.mjs"), "utf8");
    const run = src.slice(src.indexOf('case "run":'), src.indexOf('case "remove":'));
    const spawnAt = run.indexOf("spawn(");
    expect(spawnAt).toBeGreaterThan(0);
    expect(run.indexOf("if (refused) fail(refused)")).toBeGreaterThan(0);
    expect(run.indexOf("if (refused) fail(refused)")).toBeLessThan(spawnAt);
    expect(run.indexOf("delete secrets.ANTHROPIC_API_KEY")).toBeGreaterThan(0);
    expect(run.indexOf("delete secrets.ANTHROPIC_API_KEY")).toBeLessThan(spawnAt);
    expect(run.indexOf("delete process.env.ANTHROPIC_API_KEY")).toBeLessThan(spawnAt);
  });
});

describe("the two-key pool's rules (her ask 9 Dec 2026: her own $200 key and West Peek's $100 key)", () => {
  const d = (key: string, totalCents: number | null, creditOut = false) => capDecision({ totalCents, key, creditOut });

  it("each key stops at its own cap: hers at $200, West Peek's at $100; out of credit stops either", () => {
    expect(d("westpeek", 9999)).toMatchObject({ allow: true, key: "westpeek" });
    expect(d("westpeek", 10000)).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP" });
    expect(d("seq", 10000)).toMatchObject({ allow: true });
    expect(capDecision({ totalCents: 0, key: "westpeek", creditOut: true })).toMatchObject({ allow: false, stop: "CLAUDE_API_CREDIT_OUT" });
    expect(() => capDecision({ totalCents: 0, key: "free" })).toThrow(/UNKNOWN_KEY/);
  });

  it("Boss OS uses her key, and at its stop is refused: the West Peek key is never chosen for it", () => {
    expect(poolDecision({ scope: "boss-os", decisions: { seq: d("seq", 0), westpeek: d("westpeek", 0) } })).toMatchObject({ allow: true, key: "seq", failover: null });
    const full = poolDecision({ scope: "boss-os", decisions: { seq: d("seq", 20000), westpeek: d("westpeek", 0) } });
    expect(full).toMatchObject({ allow: false, key: null, stop: "CLAUDE_API_CAP", unreachable: ["westpeek"] });
    expect(full.line).toMatch(/CLAUDE_API_KEY_UNREACHABLE/);
  });

  it("West Peek uses its key first, then hers as a named failover (cap, credit-out or unread) only while her emergency switch is on, and refuses when both are off", () => {
    expect(poolDecision({ scope: "west-peek", decisions: { westpeek: d("westpeek", 0), seq: d("seq", 0) } })).toMatchObject({ allow: true, key: "westpeek", stop: null });
    // Her ask 26 Dec 2026: with the switch off, West Peek never reaches her key.
    expect(poolDecision({ scope: "west-peek", decisions: { westpeek: d("westpeek", 10000), seq: d("seq", 0) } })).toMatchObject({ allow: false, key: null, failover: null });
    for (const [off, why] of [[d("westpeek", 10000), "CLAUDE_API_CAP"], [d("westpeek", 0, true), "CLAUDE_API_CREDIT_OUT"], [d("westpeek", null), "CLAUDE_API_LEDGER_UNREAD"]] as const) {
      const p = poolDecision({ scope: "west-peek", decisions: { westpeek: off, seq: d("seq", 0) }, emergency: true });
      expect(p).toMatchObject({ allow: true, key: "seq", stop: "CLAUDE_API_KEY_FAILOVER", failover: { from: "westpeek", to: "seq", why } });
      expect(p.line).toMatch(/^NAMED STOP \[CLAUDE_API_KEY_FAILOVER\]/);
    }
    expect(poolDecision({ scope: "west-peek", decisions: { westpeek: d("westpeek", 10000), seq: d("seq", 20000) }, emergency: true })).toMatchObject({ allow: false, key: null, stop: "CLAUDE_API_CAP" });
    // A key with no decision is unread, never allowed; an unknown scope never borrows another's order.
    expect(poolDecision({ scope: "west-peek", decisions: {} })).toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD" });
    expect(poolDecision({ scope: "everyone", decisions: { seq: d("seq", 0) } })).toMatchObject({ allow: false, stop: "CLAUDE_API_UNKNOWN_SCOPE" });
  });

  it("each key has its own month (hers from the 27th, West Peek's from the 9th, in Central) and its own budget setting", () => {
    expect(ledgerMonth(Date.parse("2026-12-09T05:59:00Z"), "westpeek")).toBe("2026-11");
    expect(ledgerMonth(Date.parse("2026-12-09T06:00:00Z"), "westpeek")).toBe("2026-12");
    expect(ledgerMonth(Date.parse("2026-12-09T06:00:00Z"), "seq")).toBe("2026-11");
    expect(ledgerMonth(Date.parse("2027-01-09T06:00:00Z"), "westpeek")).toBe("2027-01");
    expect(ledgerMonth(Date.parse("2027-01-09T05:59:00Z"), "westpeek")).toBe("2026-12");
    expect(CAP_DOLLARS_SETTINGS).toEqual({ claude_api_cap_dollars: "seq", claude_api_cap_dollars_westpeek: "westpeek" });
    expect(capFromSetting("80", "westpeek")).toEqual({ stopCents: 8000, warnCents: 5500, capFrom: "setting" });
    // West Peek's budget can never be set past its $100 credit.
    expect(capFromSetting("150", "westpeek").capFrom).toBe("default");
  });

  it("the Mac takes Boss OS's no (a key out of credit) even when its own count says yes, online and offline", async () => {
    const api = { get: vi.fn(async () => ({ month: ledgerMonth(NOW), totalCents: 10, creditOut: true, allow: false, stop: "CLAUDE_API_CREDIT_OUT", line: "NAMED STOP [CLAUDE_API_CREDIT_OUT] out" })), post: vi.fn(async () => ({})) };
    expect(await macLedger({}, { api, paths, now: () => NOW }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CREDIT_OUT" });
    expect(await macLedger({}, { api: down, paths, now: () => NOW + 60_000 }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CREDIT_OUT", from: "last-known" });
    // Any other no from Boss OS (a pool stop the Mac's own count cannot see) stands too.
    const pool = { get: vi.fn(async () => ({ month: ledgerMonth(NOW), totalCents: 10, allow: false, stop: "CLAUDE_API_KEY_UNREACHABLE", line: "NAMED STOP [CLAUDE_API_KEY_UNREACHABLE] x" })), post: vi.fn(async () => ({})) };
    expect(await macLedger({}, { api: pool, paths, now: () => NOW }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_KEY_UNREACHABLE" });
    // A no that names no stop is still a no.
    const bare = { get: vi.fn(async () => ({ month: ledgerMonth(NOW), totalCents: 10, allow: false })), post: vi.fn(async () => ({})) };
    expect(await macLedger({}, { api: bare, paths, now: () => NOW }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_REFUSED" });
    writeFileSync(paths.state, JSON.stringify({ gate: { at: NOW, month: ledgerMonth(NOW), totalCents: 10, creditOut: true } }));
    // And no other vault child gets the key while it is out of credit.
    const env = { ANTHROPIC_API_KEY: "sk-test", BOSS_MODEL_LEDGER_DIR: dir };
    expect((await withoutKeyAtCap(env, NOW)).ANTHROPIC_API_KEY).toBeUndefined();
  });
});

// This suite is also run from the immutable published snapshot by model-ledger-proof.mjs.
describe("configured Mac limits", () => {
  const configured = (totalCents: number, stopCents = 30000, warnCents = 25000) => ({
    get: async () => ({ month: ledgerMonth(NOW), totalCents, stopCents, warnCents }),
    post: async () => ({}),
  });
  it("lower stop", async () => {
    expect(await macLedger({}, { api: configured(10000, 10000, 5000), paths, now: () => NOW }).gate())
      .toMatchObject({ allow: false, stop: "CLAUDE_API_CAP", from: "boss-os" });
  });
  it("higher stop", async () => {
    for (const [total, allow] of [[20000, true], [29999, true], [30000, false]] as const) {
      expect(await macLedger({}, { api: configured(total), paths, now: () => NOW }).gate()).toMatchObject({ allow, from: "boss-os" });
    }
  });
  it("warn boundaries", async () => {
    for (const [total, warn] of [[24999, false], [25000, true]] as const) {
      expect(await macLedger({}, { api: configured(total), paths, now: () => NOW }).gate()).toMatchObject({ allow: true, warn });
    }
  });
  it("cached stop and warn", async () => {
    for (const [total, stop, warn, allow, warned] of [
      [9999, 10000, 5000, true, true], [10000, 10000, 5000, false, true],
      [24999, 30000, 25000, true, false], [25000, 30000, 25000, true, true], [30000, 30000, 25000, false, true],
    ] as const) {
      await macLedger({}, { api: configured(total, stop, warn), paths, now: () => NOW }).gate();
      expect(await macLedger({}, { api: down, paths, now: () => NOW + 60000 }).gate())
        .toMatchObject({ allow, warn: warned, from: "last-known" });
    }
  });
  it("pending costs after failed sync", async () => {
    const api = { ...configured(9800, 10000, 5000), post: down.post };
    const ledger = macLedger({}, { api, paths, now: () => NOW });
    await ledger.spend({ source: "synthetic-proof", cents: 100, at: NOW });
    writeFileSync(paths.aiRunLog, "2026-12-10T12:00:00-0600\tengine=claude-credit\tcaller=test\texit=0\tcost_usd=1\n");
    expect(await ledger.gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CAP", from: "boss-os" });
    expect(await macLedger({}, { api: down, paths, now: () => NOW + 60000 }).gate())
      .toMatchObject({ allow: false, stop: "CLAUDE_API_CAP", from: "last-known" });
    expect(existsSync(paths.queue)).toBe(true);
  });
  it("stale cache", async () => {
    await macLedger({}, { api: configured(10), paths, now: () => NOW }).gate();
    expect(await macLedger({}, { api: down, paths, now: () => NOW + 6 * 3600000 + 1 }).gate())
      .toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD", from: "none" });
  });
  it("absent cache", async () => {
    expect(await macLedger({}, { api: down, paths, now: () => NOW }).gate())
      .toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD", from: "none" });
  });
  it("unreadable cache", async () => {
    writeFileSync(paths.state, "invalid JSON");
    expect(await macLedger({}, { api: down, paths, now: () => NOW }).gate())
      .toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD", from: "none" });
  });
  it("wrong month cache", async () => {
    writeFileSync(paths.state, JSON.stringify({ gate: { at: NOW, month: "2025-01", totalCents: 0, stopCents: 30000, warnCents: 25000 } }));
    expect(await macLedger({}, { api: down, paths, now: () => NOW }).gate())
      .toMatchObject({ allow: false, stop: "CLAUDE_API_LEDGER_UNREAD", from: "none" });
  });
  it("credit out overrides configured allowance", async () => {
    const api = { ...configured(0), get: async () => ({ ...(await configured(0).get()), creditOut: true }) };
    expect(await macLedger({}, { api, paths, now: () => NOW }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CREDIT_OUT" });
    expect(await macLedger({}, { api: down, paths, now: () => NOW + 60000 }).gate()).toMatchObject({ allow: false, stop: "CLAUDE_API_CREDIT_OUT" });
  });
});
