import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daysBefore, runGuard, TRIAL_ZONE } from "../scripts/ops/agent-search-guard.mjs";

const TODAY = "2026-12-15";
type Opts = {
  usage?: "ok" | "error" | "errorWithData" | "twoAccounts" | "missingDataset";
  sem?: number; ft?: number; tok?: number;
  instances?: { id: string; paused: boolean; zone?: string }[] | "refuse" | "partial";
  zoneSetting?: "on" | "off";
  failPause?: boolean; failZone?: boolean;
};

/** A fake Cloudflare: records every write. */
function cloud(o: Opts = {}) {
  const calls: string[] = [];
  const inst = Array.isArray(o.instances) ? o.instances.map((i) => ({ ...i })) : [];
  let zone = o.zoneSetting ?? "on";
  const json = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url: string, init: any = {}) => {
    const method = init.method ?? "GET";
    const p = url.replace("https://api.cloudflare.com/client/v4", "");
    calls.push(`${method} ${p}`);
    if (p === "/graphql") {
      if (o.usage === "error") return json(200, { errors: [{ message: "denied" }], data: null });
      if (o.usage === "errorWithData") return json(200, { errors: [{ message: "partial" }], data: { viewer: { accounts: [{ sem: [], ft: [], ing: [] }] } } });
      const g = (n: number) => (n ? [{ count: n, sum: { tokens: n } }] : []);
      const one = { sem: g(o.sem ?? 0), ft: g(o.ft ?? 0), ing: g(o.tok ?? 0) };
      if (o.usage === "missingDataset") return json(200, { data: { viewer: { accounts: [{ sem: [], ft: [] }] } } });
      return json(200, { data: { viewer: { accounts: o.usage === "twoAccounts" ? [one, one] : [one] } } });
    }
    if (p.startsWith("/accounts/acct/ai-search/instances?")) {
      if (o.instances === "refuse") return json(403, { success: false, errors: [] });
      const body = { success: true, result: inst.map((i) => ({ id: i.id, paused: i.paused, source: i.zone ?? i.id })), result_info: { total_count: o.instances === "partial" ? 250 : inst.length } };
      return json(200, body);
    }
    const m = p.match(/^\/accounts\/acct\/ai-search\/instances\/(.+)$/);
    if (m && method === "PUT") {
      if (!o.failPause) inst.find((i) => i.id === m[1])!.paused = true;
      return json(200, { success: true, result: {} });
    }
    if (p.startsWith("/zones?name=")) return json(200, { success: true, result: [{ id: "zone1" }] });
    if (p === "/zones/zone1/settings/search_for_agents") {
      if (method === "PATCH") { if (!o.failZone) zone = "off"; return json(200, { success: true, result: { value: "off" } }); }
      return json(200, { success: true, result: { value: zone } });
    }
    return json(404, { success: false });
  };
  return { fetchImpl, calls, inst, zone: () => zone };
}

function run(o: Opts, extra: { env?: Record<string, string>; dir?: string; today?: string; notice?: (k: string, t: string) => Promise<void> } = {}) {
  const dir = extra.dir ?? mkdtempSync(join(tmpdir(), "as-guard-"));
  const c = cloud(o);
  const said: string[] = [];
  const notices: string[] = [];
  const env = extra.env ?? { CLOUDFLARE_AI_SEARCH_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "acct" };
  const p = runGuard({
    fetchImpl: c.fetchImpl as any, env, stateDir: dir, today: extra.today ?? TODAY,
    notice: extra.notice ?? (async (k) => { notices.push(k); }), say: (s) => said.push(s),
  });
  return p.then((rc) => ({ rc, said: said.join("\n"), notices, c, dir }));
}
const writes = (calls: string[]) => calls.filter((x) => x.startsWith("PUT") || x.startsWith("PATCH"));

describe("agent-search guard (moved to the cloud runner, 15 Dec 2026)", () => {
  it("daysBefore is the UTC window start", () => {
    expect(daysBefore("2026-12-15", 30)).toBe("2026-11-15");
    expect(daysBefore("2026-03-01", 1)).toBe("2026-02-28");
  });

  it("under the limit: exit 0, OUTPUT 1, nothing written to Cloudflare, no notice", async () => {
    const r = await run({ sem: 10, ft: 20, tok: 1000 });
    expect(r.rc).toBe(0);
    expect(r.said).toMatch(/^OUTPUT 1 usage read/m);
    expect(r.said).toContain("GUARD UNDER");
    // container-job.sh counts only `OUTPUT <n> <1-80 characters>` (15 Dec 2026: a longer line failed the first cloud run)
    const census = (said: string) => said.split("\n").filter((l) => /^OUTPUT [0-9]{1,9} .{1,80}$/.test(l));
    expect(census(r.said)).toHaveLength(1);
    const unread = await run({ usage: "error" });
    expect(census(unread.said)).toHaveLength(1);
    expect(writes(r.c.calls)).toEqual([]);
    expect(r.notices).toEqual([]);
  });

  it("boundary: 799 queries is under, 800 switches off (each of the three counters)", async () => {
    expect((await run({ sem: 799, ft: 799, tok: 3_999_999 })).said).toContain("GUARD UNDER");
    for (const o of [{ sem: 800 }, { ft: 800 }, { tok: 4_000_000 }] as Opts[]) {
      const r = await run({ ...o, instances: [{ id: "search-for-agents-a", paused: false, zone: "a.test" }] });
      expect(r.said).toContain("GUARD SWITCHED-OFF");
    }
  });

  it("over the limit: pauses every search-for-agents instance and the zone, each read back, one notice, exit 0", async () => {
    const r = await run({ sem: 900, instances: [
      { id: "search-for-agents-a", paused: false, zone: "a.test" }, { id: "search-for-agents-b", paused: false, zone: "b.test" }] });
    expect(r.rc).toBe(0);
    expect(r.c.inst.every((i) => i.paused)).toBe(true);
    expect(r.c.zone()).toBe("off");
    expect(r.said).toContain("GUARD SWITCHED-OFF");
    expect(r.notices).toEqual([`agent-search:off:${TODAY}`]);
  });

  it("never pauses an instance it does not own; names it, and says so when it is the one still running", async () => {
    const r = await run({ sem: 900, zoneSetting: "off", instances: [
      { id: "search-for-agents-a", paused: true, zone: "a.test" }, { id: "someone-elses", paused: false, zone: "other.test" }] });
    expect(r.c.calls.filter((x) => x.startsWith("PUT"))).toEqual([]);
    expect(r.rc).toBe(2);
    expect(r.said).toContain("NAMED STOP [USAGE_NOT_FROM_TRIAL]");
    expect(r.notices).toEqual([`agent-search:elsewhere:${TODAY}`]);
  });

  it("already all off and over the limit: ALL-OFF, one notice a month, exit 0", async () => {
    const r = await run({ sem: 900, zoneSetting: "off", instances: [{ id: "search-for-agents-a", paused: true }] });
    expect(r.rc).toBe(0);
    expect(r.said).toContain("GUARD ALL-OFF");
    expect(r.notices).toEqual(["agent-search:all-off:2026-12"]);
  });

  it("a pause that does not read back as paused is stuck: NAMED STOP, exit 2, never 'switched off'", async () => {
    const r = await run({ sem: 900, failPause: true, instances: [{ id: "search-for-agents-a", paused: false, zone: "a.test" }] });
    expect(r.rc).toBe(2);
    expect(r.said).toContain("NAMED STOP [GUARD_COULDNT_SWITCH_OFF]");
    expect(r.said).not.toContain("SWITCHED-OFF");
    expect(r.notices).toEqual([`agent-search:stuck:${TODAY}`]);
  });

  it("a zone setting that does not read back as off is stuck", async () => {
    const r = await run({ sem: 900, failZone: true, instances: [{ id: "search-for-agents-a", paused: true }] });
    expect(r.rc).toBe(2);
    expect(r.said).toContain("NAMED STOP [GUARD_COULDNT_SWITCH_OFF]");
  });

  it("an instance list it cannot read whole (refused, or more than one page) is never 'all paused'", async () => {
    for (const instances of ["refuse", "partial"] as const) {
      const r = await run({ sem: 900, instances });
      expect(r.rc).toBe(2);
      expect(r.said).toContain("NAMED STOP [GUARD_COULDNT_SWITCH_OFF]");
    }
  });

  it("an unreadable usage is never 'under': day 1 exit 1, OUTPUT 0, no switch-off yet, one notice", async () => {
    for (const usage of ["error", "errorWithData", "twoAccounts", "missingDataset"] as const) {
      const r = await run({ usage });
      expect(r.rc).toBe(1);
      expect(r.said).toMatch(/^OUTPUT 0 usage read: COULDNT-CHECK/m);
      expect(r.said).not.toContain("GUARD UNDER");
      expect(writes(r.c.calls)).toEqual([]);
      expect(r.notices).toEqual([`agent-search:unread:${TODAY}`]);
    }
  });

  it("a network failure is unreadable too, never a pass", async () => {
    const dir = mkdtempSync(join(tmpdir(), "as-guard-"));
    const said: string[] = [];
    const rc = await runGuard({ fetchImpl: (async () => { throw new Error("offline"); }) as any, env: { CLOUDFLARE_AI_SEARCH_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "acct" }, stateDir: dir, today: TODAY, notice: async () => {}, say: (s) => said.push(s) });
    expect(rc).toBe(1);
    expect(said.join("\n")).toContain("COULDNT-CHECK");
  });

  it("second unread day running switches everything off; the same day twice is still day one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "as-guard-"));
    const inst = [{ id: "search-for-agents-a", paused: false, zone: "a.test" }];
    const same = await run({ usage: "error", instances: inst }, { dir, today: "2026-12-14" });
    expect(writes(same.c.calls)).toEqual([]);
    const again = await run({ usage: "error", instances: inst }, { dir, today: "2026-12-14" });
    expect(writes(again.c.calls)).toEqual([]);
    const next = await run({ usage: "error", instances: inst }, { dir, today: "2026-12-15" });
    expect(next.rc).toBe(1); // COULDNT-CHECK stays a failed slot even though it was switched off
    expect(next.c.inst[0]?.paused).toBe(true);
    expect(next.c.zone()).toBe("off");
    expect(next.said).toContain("GUARD SWITCHED-OFF");
  });

  it("a good read clears the unread streak", async () => {
    const dir = mkdtempSync(join(tmpdir(), "as-guard-"));
    await run({ usage: "error" }, { dir, today: "2026-12-14" });
    expect(existsSync(join(dir, "guard-fails"))).toBe(true);
    await run({ sem: 1 }, { dir, today: "2026-12-15" });
    expect(existsSync(join(dir, "guard-fails"))).toBe(false);
  });

  it("a missing token or account fails closed: unreadable, NAMED STOP [ACCOUNT], no call made", async () => {
    for (const env of [{ CLOUDFLARE_ACCOUNT_ID: "acct" }, { CLOUDFLARE_AI_SEARCH_TOKEN: "t" }, {}] as Record<string, string>[]) {
      const r = await run({ sem: 1 }, { env });
      expect(r.rc).toBe(1);
      expect(r.said).toContain("[ACCOUNT]");
      expect(r.c.calls).toEqual([]);
    }
  });

  it("a Notices line is written once per key: a second run the same day writes nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "as-guard-"));
    const o: Opts = { sem: 900, zoneSetting: "off", instances: [{ id: "search-for-agents-a", paused: true }] };
    expect((await run(o, { dir })).notices).toHaveLength(1);
    expect((await run(o, { dir })).notices).toEqual([]);
  });

  it("a Notices line that cannot be written is a NAMED STOP (exit 2), and is retried the next run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "as-guard-"));
    const o: Opts = { sem: 900, zoneSetting: "off", instances: [{ id: "search-for-agents-a", paused: true }] };
    const failing = await run(o, { dir, notice: async () => { throw new Error("store down"); } });
    expect(failing.rc).toBe(2);
    expect(failing.said).toContain("NAMED STOP [NOTICE_UNWRITTEN]");
    expect(readdirSync(dir).filter((f) => f.startsWith("notice-"))).toEqual([]);
    expect((await run(o, { dir })).notices).toHaveLength(1);
  });

  it("holds the trial zone name and no secret in its source", () => {
    const src = readFileSync("scripts/ops/agent-search-guard.mjs", "utf8");
    expect(TRIAL_ZONE).toBe("weddingseatingchartmaker.com");
    expect(src).not.toMatch(/\/Users\/|\$HOME/);
    expect(src).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);
  });
});
