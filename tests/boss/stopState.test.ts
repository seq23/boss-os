import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, apiJson } from "./helpers";
import schedule from "../../src/shared/boss/schedule/manifest.json";
import { JOBS } from "../../src/shared/boss/switches/cover.mjs";
import { stopStateView } from "../../src/worker/boss/routes/stopState";
import { asked, coveredRepos, runStopRead } from "../../src/worker/boss/switches/stopRead";

/**
 * AFTER A STOP, BOSS OS LOOKS AGAIN (23 Dec 2026). "Stop everything" closes the Worker's hourly branch, so
 * without this read nothing would ever check that the channels really went quiet. These tests use a fake
 * GitHub, Buffer and feed: nothing is switched and nothing leaves the machine.
 */
const MIN = 60_000;
const ROWS = (schedule as { rows: { id: string; trigger: { repo?: string; file?: string } }[] }).rows;
const SENDER = ROWS.find((r) => JOBS.marketing.includes(r.id) && r.trigger.repo && r.trigger.file?.startsWith(".github/workflows/"))!;

const withToken = () => ({ ...env, GITHUB_SEQ23_PAT: "gh-test" }) as any;
const db = () => (env as any).DB as D1Database;
const stored = async (key: string) => {
  const r = await db().prepare(`SELECT value, read_at FROM switch_reads WHERE key = ?`).bind(key).first<{ value: string; read_at: number }>();
  return r ? { v: JSON.parse(r.value), at: r.read_at } : undefined;
};
const setting = (key: string, value: string, at: number) =>
  db().prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(key, value, at).run();

function fakeFetch(runs: (url: string) => unknown = () => ({ total_count: 0, workflow_runs: [] })) {
  const calls: { url: string; method: string }[] = [];
  const impl = async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET" });
    if (url.includes("/actions/runs")) {
      const body = runs(url);
      return body instanceof Response ? body : new Response(JSON.stringify(body));
    }
    return new Response("{}", { status: 503 });
  };
  return { impl, calls };
}
const runCalls = (f: ReturnType<typeof fakeFetch>) => f.calls.filter((c) => c.url.includes("/actions/runs"));

beforeEach(async () => {
  await db().prepare(`DELETE FROM switch_reads`).run();
  await db().prepare(`DELETE FROM settings WHERE key IN ('owner_operating_stop','noelle_control','stop_everything_keeps_search')`).run();
});

describe("the read after a stop", () => {
  it("does nothing when she has not asked for a stop", async () => {
    await setting("owner_operating_stop", "running", Date.now());
    const f = fakeFetch();
    expect(await runStopRead(withToken(), Date.now(), f.impl)).toEqual({ ran: false, failed: [] });
    expect(f.calls).toEqual([]);
  });

  it("reads the runs still going for every covered repo, and only reads", async () => {
    const now = Date.now();
    await setting("owner_operating_stop", "stopped", now - MIN);
    const f = fakeFetch((url) => (url.includes(`/${SENDER.trigger.repo}/`) && url.includes("status=queued")
      ? { total_count: 1, workflow_runs: [{ path: `${SENDER.trigger.file}@refs/heads/main` }] }
      : { total_count: 0, workflow_runs: [] }));
    const out = await runStopRead(withToken(), now, f.impl);
    expect(out).toEqual({ ran: true, failed: [] });
    expect(coveredRepos().length).toBeGreaterThan(0);
    expect((await stored(`run:${SENDER.trigger.repo}`))?.v.files).toEqual([SENDER.trigger.file]);
    expect([...new Set(f.calls.map((c) => c.method))]).toEqual(["GET"]);
    const view = await stopStateView(env as any, now + MIN);
    expect(view.everything?.channels.find((c) => c.id === SENDER.id)?.state).toBe("still_on");
    expect(view.everything?.stopped).toBe(false);
  });

  it("writes nothing for a repo GitHub would not answer for, or answered only in part", async () => {
    const now = Date.now();
    await setting("owner_operating_stop", "stopped", now - MIN);
    const [down, long] = coveredRepos();
    const f = fakeFetch((url) => {
      if (url.includes(`/${down}/`)) return new Response("no", { status: 502 });
      if (url.includes(`/${long}/`)) return { total_count: 101, workflow_runs: [] };
      return { total_count: 0, workflow_runs: [] };
    });
    const out = await runStopRead(withToken(), now, f.impl);
    expect(out.failed).toEqual([down, long]);
    expect(await stored(`run:${down}`)).toBeUndefined();
    expect(await stored(`run:${long}`)).toBeUndefined();
  });

  it("names every repo as not read when there is no GitHub key", async () => {
    await setting("owner_operating_stop", "stopped", Date.now() - MIN);
    const f = fakeFetch();
    expect((await runStopRead({ ...env, GITHUB_SEQ23_PAT: "" } as any, Date.now(), f.impl)).failed).toEqual(coveredRepos());
    expect(runCalls(f)).toEqual([]);
  });

  it("looks every few minutes at first, then hourly, and at once after a new ask", async () => {
    const t0 = Date.now();
    await setting("owner_operating_stop", "stopped", t0);
    const ran = async (at: number) => (await runStopRead(withToken(), at, fakeFetch().impl)).ran;
    expect(await ran(t0 + MIN)).toBe(true);
    expect(await ran(t0 + 3 * MIN)).toBe(false);
    expect(await ran(t0 + 6 * MIN)).toBe(true);
    expect(await ran(t0 + 40 * MIN)).toBe(false);
    expect(await ran(t0 + 62 * MIN)).toBe(true);
    await setting("noelle_control", JSON.stringify({ state: "stopped", at: t0 + 63 * MIN }), t0 + 63 * MIN);
    expect(await ran(t0 + 63 * MIN)).toBe(true);
  });

  it("takes a control row it cannot parse as Noelle stopped", async () => {
    await setting("noelle_control", "not json", 5_000);
    expect(await asked(db())).toEqual({ noelle: 5_000, everything: null, keepsSearch: true });
  });

  it("answers per command, and only for what she asked", async () => {
    const now = Date.now();
    await setting("noelle_control", JSON.stringify({ state: "run", at: now }), now);
    expect(await stopStateView(env as any, now)).toMatchObject({ noelle: null, everything: null, keeps_search: true });
    await setting("noelle_control", JSON.stringify({ state: "stopped", at: now }), now);
    await setting("stop_everything_keeps_search", "no", now);
    const view = await stopStateView(env as any, now);
    expect(view).toMatchObject({ everything: null, keeps_search: false, noelle: { stopped: false, command: "noelle" } });
    expect(view.noelle!.totals.total).toBeGreaterThan(0);
  });

  it("is served as a read and nothing else", async () => {
    const got = await apiJson<any>("/api/stop-state");
    expect(got.status).toBe(200);
    expect((got.body.data ?? got.body)).toHaveProperty("keeps_search");
    expect((await api("/api/stop-state", { method: "POST", body: {} })).status).toBe(404);
  });
});
