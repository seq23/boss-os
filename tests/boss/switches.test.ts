import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, apiJson } from "./helpers";
import schedule from "../../src/shared/boss/schedule/manifest.json";
import socialMap from "../../src/shared/boss/socialMap/manifest.json";
import { findEntry } from "../../src/shared/boss/businessMap.mjs";
import { BUFFER_ACCOUNTS, readSwitches } from "../../src/worker/boss/switches/read";
import { switchView } from "../../src/worker/boss/routes/switches";

/**
 * ON AND OFF READS WHERE THE JOBS RUN, AND NEVER GUESSES (23 Dec 2026).
 *
 * Her words: "social posts should not be running bc noelle is off?!!!!". A page that says "off" while a job
 * runs is worse than no page, so every test here is a way that could happen: a reader that is down, a half
 * answer, a report that names nothing, a job nobody listed.
 */

const ROWS = (schedule as { rows: any[] }).rows;
/** A real Schedule row that only GitHub starts. */
const GH = ROWS.find((r) => r.trigger?.file?.startsWith(".github/workflows/") && r.trigger.clock !== "worker" && !r.trigger.launchd && !r.trigger.duty && r.system !== "west-peek-os" && !r.trigger.wpos && r.system !== "cloudflare")!;
const MAC = ROWS.find((r) => r.trigger?.launchd?.length === 1 && !r.trigger.file?.startsWith(".github/") && r.trigger.clock !== "worker" && r.system !== "west-peek-os" && !r.trigger.wpos && r.system !== "cloudflare")!;

/** Every repo the Schedule names a workflow in: a key given all of them lists all of them. */
const REPOS: string[] = [...new Set<string>(ROWS.filter((r) => r.trigger?.file?.startsWith(".github/workflows/") && r.trigger.repo).map((r) => r.trigger.repo))];

const keys = Object.fromEntries(BUFFER_ACCOUNTS.map((a) => [a.env, `key-${a.env}`]));
const withKeys = () => ({ ...env, ...keys, GITHUB_SEQ23_PAT: "gh-test" }) as any;

type Call = { url: string; method: string; body: string };
type Fake = { github?: () => Response | null; buffer?: (query: string) => Response | null };

function fakeFetch(over: Fake = {}) {
  const calls: Call[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  const impl = async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: String(init?.body ?? "") });
    if (url.startsWith("https://api.github.com")) {
      const broken = over.github?.();
      if (broken) return broken;
      if (url.includes("/user/repos")) return json(REPOS.map((name) => ({ name, owner: { login: "seq23" } })));
      if (url.includes("/actions/workflows")) {
        if (!url.includes(`/repos/seq23/${GH.trigger.repo}/`)) return json({ total_count: 0, workflows: [] });
        return json({ total_count: 3, workflows: [
          { name: "Listed", path: GH.trigger.file, state: "active" },
          { name: "New timed job", path: ".github/workflows/brand-new.yml", state: "active" },
          { name: "Pressed by hand", path: ".github/workflows/by-hand.yml", state: "active" },
        ] });
      }
      if (url.includes("brand-new.yml") || url.includes(GH.trigger.file)) return new Response("on:\n  schedule:\n    - cron: '0 5 * * *'\n");
      return new Response("on: workflow_dispatch\n");
    }
    if (url.startsWith("https://api.buffer.com")) {
      const { query } = JSON.parse(String(init?.body));
      const broken = over.buffer?.(query);
      if (broken) return broken;
      if (query.includes("organizations")) return json({ data: { account: { organizations: [{ id: "org" }] } } });
      if (query.includes("channels(")) return json({ data: { channels: [{ id: "chan", name: "test channel", service: "instagram", isQueuePaused: false }] } });
      return json({ data: { posts: { edges: [{ node: { channelId: "chan", status: "scheduled" } }], pageInfo: { hasNextPage: false, endCursor: null } } } });
    }
    return new Response(`<rss><item><pubDate>${new Date().toUTCString()}</pubDate></item></rss>`);
  };
  return { impl, calls };
}

const stored = async (key: string) =>
  (await env.DB.prepare(`SELECT value FROM switch_reads WHERE key = ?`).bind(key).first<{ value: string }>())?.value;
const itemFor = async (id: string) => (await switchView(env as any)).items.find((i: any) => i.id === id) as any;

beforeEach(async () => {
  await env.DB.prepare(`DELETE FROM switch_reads`).run();
});

describe("the hourly read", () => {
  it("reads each search engine's own settings, and keeps the last read of a file it could not fetch", async () => {
    const repo = "sprylabs-hpc-site";
    const file = `/repos/seq23/${repo}/contents/search-loop.config.json`;
    const whole = fakeFetch().impl;
    const settingsAre = (body: string, status = 200) => async (url: string, init?: RequestInit) => {
      if (url.includes("/user/repos")) return new Response(JSON.stringify([...REPOS, repo, "search-loop"].map((name) => ({ name, owner: { login: "seq23" } }))));
      if (url.endsWith(file)) return new Response(body, { status });
      if (url.endsWith("/contents/control/mode.json")) return new Response('{"mode":"slow"}');
      return whole(url, init);
    };
    await readSwitches(withKeys(), Date.now(), settingsAre('{"site":"billionairehighperformancecoach.com","mode":"off"}'));
    expect(JSON.parse((await stored(`cfg:${repo}/search-loop.config.json`))!)).toEqual({ sites: { "billionairehighperformancecoach.com": "off" } });
    expect(JSON.parse((await stored("cfg:search-loop/control/mode.json"))!)).toEqual({ mode: "slow" });
    const later = await readSwitches(withKeys(), Date.now() + 3_700_000, settingsAre("{}", 500));
    expect(later.errors.github).toContain(`${repo}/search-loop.config.json`);
    expect(JSON.parse((await stored(`cfg:${repo}/search-loop.config.json`))!).sites).toEqual({ "billionairehighperformancecoach.com": "off" });
  });

  it("has its table from migration 0432", async () => {
    expect(await env.DB.prepare(`SELECT migration FROM schema_version WHERE migration = '0432_boss_switch_reads'`).first()).toEqual({ migration: "0432_boss_switch_reads" });
  });

  it("only reads: GitHub with GET, Buffer with queries", async () => {
    const f = fakeFetch();
    await readSwitches(withKeys(), Date.now(), f.impl);
    const gh = f.calls.filter((c) => c.url.startsWith("https://api.github.com"));
    const buffer = f.calls.filter((c) => c.url.startsWith("https://api.buffer.com"));
    expect(gh.length).toBeGreaterThan(2);
    expect(gh.every((c) => c.method === "GET")).toBe(true);
    expect(buffer.length).toBeGreaterThan(2);
    expect(buffer.every((c) => JSON.parse(c.body).query.startsWith("query"))).toBe(true);
  });

  it("shows an active workflow as on, and a timed workflow nobody listed as not on the list", async () => {
    await readSwitches(withKeys(), Date.now(), fakeFetch().impl);
    expect((await itemFor(GH.id)).state).toBe("on");
    const view = await switchView(env as any);
    expect(view.unlisted.map((u: any) => u.name)).toEqual(["New timed job"]);
    expect(view.unlisted_complete).toBe(true);
  });

  it("a listed job whose timer was taken out of its file reads off, with no next run", async () => {
    const whole = fakeFetch().impl;
    const impl = (url: string, init?: RequestInit) => (url.includes(GH.trigger.file) ? Promise.resolve(new Response("on: workflow_dispatch\n")) : whole(url, init));
    await readSwitches(withKeys(), Date.now(), impl);
    const item = await itemFor(GH.id);
    expect(item).toMatchObject({ state: "off", when: "" });
    expect(item.reasons.map((r: any) => r.why)).toContain("Its timer was taken out of its file.");
  });

  it("a repo full of other jobs never leaves a Schedule job's timer unread", async () => {
    const order = [...REPOS.filter((r) => r !== GH.trigger.repo), GH.trigger.repo];
    const many = Array.from({ length: 200 }, (_, n) => ({ name: `Job ${n}`, path: `.github/workflows/job-${n}.yml`, state: "active" }));
    const whole = fakeFetch().impl;
    const answer = (v: unknown) => Promise.resolve(new Response(JSON.stringify(v)));
    const impl = (url: string, init?: RequestInit) => {
      if (url.includes("/user/repos")) return answer(order.map((name) => ({ name, owner: { login: "seq23" } })));
      if (url.includes(`/repos/seq23/${order[0]}/actions/workflows?`)) return answer({ total_count: 200, workflows: url.includes("page=1") ? many.slice(0, 100) : url.includes("page=2") ? many.slice(100) : [] });
      if (url.includes(GH.trigger.file)) return Promise.resolve(new Response("on: workflow_dispatch\n"));
      return whole(url, init);
    };
    await readSwitches(withKeys(), Date.now(), impl);
    expect((await itemFor(GH.id)).state).toBe("off");
  });

  it("a repo on the Schedule that the key was never given is named, not left silent", async () => {
    const missing = REPOS.find((r) => r !== GH.trigger.repo)!;
    const whole = fakeFetch().impl;
    const impl = (url: string, init?: RequestInit) => (url.includes("/user/repos") ? Promise.resolve(new Response(JSON.stringify(REPOS.filter((r) => r !== missing).map((name) => ({ name, owner: { login: "seq23" } }))))) : whole(url, init));
    const out = await readSwitches(withKeys(), Date.now(), impl);
    expect(out.errors.github).toBe(`Could not read ${missing}.`);
    expect((await switchView(env as any)).places.find((p: any) => p.label === "GitHub")).toMatchObject({ ok: false });
  });

  it("a job file that would not open leaves the count of unlisted jobs open", async () => {
    const whole = fakeFetch().impl;
    const impl = (url: string, init?: RequestInit) => (url.includes("brand-new.yml") ? Promise.resolve(new Response("", { status: 500 })) : whole(url, init));
    await readSwitches(withKeys(), Date.now(), impl);
    expect((await switchView(env as any)).unlisted_complete).toBe(false);
  });

  it("a refused GitHub key is Not checked, never off", async () => {
    const out = await readSwitches(withKeys(), Date.now(), fakeFetch({ github: () => new Response("{}", { status: 401 }) }).impl);
    expect(out.errors.github).toContain("401");
    expect((await itemFor(GH.id)).state).toBe("unknown");
    const place = (await switchView(env as any)).places.find((p: any) => p.label === "GitHub")!;
    expect(place.ok).toBe(false);
    expect((await switchView(env as any)).unlisted_complete).toBe(false);
  });

  it("an old read stops counting: what was off yesterday is Not checked today", async () => {
    await env.DB.prepare(`INSERT INTO switch_reads (key, value, read_at) VALUES (?,?,?)`)
      .bind(`gh:${GH.trigger.repo}/${GH.trigger.file}`, JSON.stringify({ state: "disabled_manually" }), Date.now() - 3 * 3600_000).run();
    expect(await itemFor(GH.id)).toMatchObject({ state: "unknown", was: "off" });
  });

  it("lists every pin feed the Social Map names, under its business", async () => {
    const feedRows = socialMap.rows.flatMap((r) => (r.posts.check?.kind === "feed" ? [{ business: r.business, paused: r.status === "paused", feeds: r.posts.check.feeds ?? [] }] : []));
    expect(feedRows.length).toBeGreaterThan(0);
    const out = await readSwitches(withKeys(), Date.now(), fakeFetch().impl);
    expect(out.errors.pins).toBeUndefined();
    const items = (await switchView(env as any)).items as any[];
    for (const row of feedRows) {
      expect(row.feeds.length).toBeGreaterThan(0);
      for (const feed of row.feeds) {
        // A feed still publishing for an account the Social Map lists as paused is flagged, not just "on".
        expect(items.find((i) => i.id === `pin:${feed}`), feed).toMatchObject({ state: "on", business: findEntry(row.business)!.label, said_off: row.paused });
        expect(items.find((i) => i.id === `pin:${feed}`).reasons.map((x: any) => x.from), feed).toEqual(row.paused ? ["The Social Map"] : []);
      }
    }
  });

  it("a workflow whose file is gone leaves the count whole, but only when the repo's files can be read", async () => {
    const whole = fakeFetch().impl;
    const gone = (rootStatus: number) => (url: string, init?: RequestInit) => {
      if (url.includes("brand-new.yml")) return Promise.resolve(new Response("", { status: 404 }));
      if (url.endsWith("/contents")) return Promise.resolve(new Response("[]", { status: rootStatus }));
      return whole(url, init);
    };
    await readSwitches(withKeys(), Date.now(), gone(200));
    expect(await switchView(env as any)).toMatchObject({ unlisted: [], unlisted_complete: true });
    await env.DB.prepare(`DELETE FROM switch_reads`).run();
    await readSwitches(withKeys(), Date.now(), gone(404));
    expect((await switchView(env as any)).unlisted_complete).toBe(false);
  });

  it("asks the database for a handful of things, however many workflows GitHub lists", async () => {
    const many = Array.from({ length: 200 }, (_, n) => ({ name: `Job ${n}`, path: `.github/workflows/job-${n}.yml`, state: "active" }));
    const whole = fakeFetch().impl;
    const impl = (url: string, init?: RequestInit) => (url.includes(`/repos/seq23/${GH.trigger.repo}/actions/workflows?`) ? Promise.resolve(new Response(JSON.stringify({ total_count: 200, workflows: url.includes("page=1") ? many.slice(0, 100) : url.includes("page=2") ? many.slice(100) : [] }))) : whole(url, init));
    let queries = 0;
    const counted = (statement: any): any => ({
      real: statement,
      bind: (...args: unknown[]) => counted(statement.bind(...args)),
      run: () => (queries++, statement.run()),
      first: () => (queries++, statement.first()),
      all: () => (queries++, statement.all()),
    });
    // D1 counts a batch as one query (developers.cloudflare.com/d1/platform/limits).
    const DB = { prepare: (sql: string) => counted(env.DB.prepare(sql)), batch: (list: any[]) => (queries++, env.DB.batch(list.map((s) => s.real))) };
    await readSwitches({ ...withKeys(), DB }, Date.now(), impl);
    expect(queries).toBeLessThan(60);
    expect(await stored("timed:" + GH.trigger.repo + "/.github/workflows/job-0.yml")).toBeDefined();
  });

  it("a Buffer account that lists no organization is a failed read, and keeps what was last seen", async () => {
    const now = Date.now();
    await readSwitches(withKeys(), now, fakeFetch().impl);
    const none = (query: string) => (query.includes("organizations") ? new Response(JSON.stringify({ data: { account: { organizations: [] } } })) : null);
    const out = await readSwitches(withKeys(), now + 3_600_000, fakeFetch({ buffer: none }).impl);
    expect(out.errors.buffer).toBeTruthy();
    expect(await stored("buffer:chan")).toBeDefined();
  });

  const oneKey = () => ({ ...env, BUFFER_ACCESS_TOKEN: "k", GITHUB_SEQ23_PAT: "gh-test" }) as any;

  it("an account with no key on the server says it could not check, never off and never nothing", async () => {
    await readSwitches({ ...env, GITHUB_SEQ23_PAT: "gh-test" } as any, Date.now(), fakeFetch().impl);
    const view = await switchView(env as any);
    expect(view.buffer).toEqual({ listed: BUFFER_ACCOUNTS.length, checked: 0 });
    for (const a of BUFFER_ACCOUNTS) {
      expect(await itemFor(`bufacct:${a.env}`)).toMatchObject({ state: "unknown", name: `Buffer account: ${a.label}`, what: "Could not check: this page has no key for this account." });
    }
    expect(view.places.find((p) => p.label === "Buffer")?.error).toBe("The Buffer keys are not on the server yet.");
  });

  it("a key taken away turns that account's queue Not checked at once, with what was last seen", async () => {
    const now = Date.now();
    await readSwitches(oneKey(), now - 3_600_000, fakeFetch().impl);
    expect(await itemFor("buffer:chan")).toMatchObject({ state: "on" });
    expect((await switchView(env as any)).buffer).toEqual({ listed: BUFFER_ACCOUNTS.length, checked: 1 });
    await readSwitches({ ...oneKey(), BUFFER_ACCESS_TOKEN: undefined }, now, fakeFetch().impl);
    expect(await itemFor("buffer:chan")).toMatchObject({ state: "unknown", was: "on" });
  });

  it("a channel of the shared brands account is filed under the brand the Social Map gives it, not Spry Labs", async () => {
    const two = (query: string) => query.includes("channels(")
      ? new Response(JSON.stringify({ data: { channels: [
          { id: "dw", name: "dreamweddingbuilder", service: "instagram", isQueuePaused: false },
          { id: "cg", name: "dreamweddingbuilder", service: "tiktok", isQueuePaused: false },
          { id: "other", name: "nobody-listed", service: "instagram", isQueuePaused: false },
        ] } }))
      : null;
    await readSwitches({ ...oneKey(), BUFFER_ACCESS_TOKEN: undefined, BUFFER_BRANDS_ACCESS_TOKEN: "k" }, Date.now(), fakeFetch({ buffer: two }).impl);
    expect(await itemFor("buffer:dw")).toMatchObject({ business: "Dream Wedding" });
    expect(await itemFor("buffer:cg")).toMatchObject({ business: "The coder-girl persona" });
    expect(await itemFor("buffer:other")).toMatchObject({ business: "Spry Labs (the side businesses)" });
  });

  it("an account Buffer refuses is named by its account, never by the name of its key", async () => {
    const refused = () => new Response("{}", { status: 401 });
    const out = await readSwitches(withKeys(), Date.now(), fakeFetch({ buffer: refused }).impl);
    expect(out.errors.buffer).toContain("Maya Reyes (Buffer answered 401)");
    expect(out.errors.buffer).not.toContain("BUFFER_");
    expect(await itemFor("bufacct:BUFFER_API_KEY_MAYA_REYES")).toMatchObject({ state: "unknown", what: "Could not check: Buffer did not answer for this account." });
  });

  it("writes no queue from a half answer", async () => {
    const half = (query: string) => (query.includes("posts(") ? new Response(JSON.stringify({ data: { posts: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } }, errors: [{ message: "limit" }] })) : null);
    const out = await readSwitches(withKeys(), Date.now(), fakeFetch({ buffer: half }).impl);
    expect(out.errors.buffer).toBeTruthy();
    expect(await stored("buffer:chan")).toBeUndefined();
  });

  it("does not repeat a read inside the hour", async () => {
    const now = Date.now();
    await readSwitches(withKeys(), now, fakeFetch().impl);
    const again = fakeFetch();
    expect((await readSwitches(withKeys(), now + 60_000, again.impl)).ran).toBe(false);
    expect(again.calls).toEqual([]);
  });
});

describe("the report from her Mac", () => {
  const label = () => MAC.trigger.launchd[0];

  it("is believed only for jobs the Schedule lists", async () => {
    const res = await api("/api/switches/report", { method: "POST", body: { launchd: [{ label: label(), loaded: true }, { label: "com.seq.made-up", loaded: false }] } });
    expect(res.status).toBe(200);
    expect(await stored(`launchd:${label()}`)).toBeTruthy();
    expect(await stored("launchd:com.seq.made-up")).toBeUndefined();
    expect((await itemFor(MAC.id)).state).toBe("on");
  });

  it("an empty report is refused and writes nothing", async () => {
    const res = await api("/api/switches/report", { method: "POST", body: { launchd: [] } });
    expect(res.status).toBe(400);
    expect(await stored("reader:mac")).toBeUndefined();
  });

  it("keeps Cloudflare's answer and failure apart from her Mac's", async () => {
    const cf = ROWS.find((r) => r.system === "cloudflare")!;
    const report = { cloudflare: [{ repo: cf.trigger.repo, file: cf.trigger.file, crons: [], missing: true }] };
    expect((await api("/api/switches/report", { method: "POST", body: report })).status).toBe(200);
    expect(await stored("reader:cloudflare")).toBeTruthy();
    expect(await stored("reader:mac")).toBeUndefined();
    const item = await itemFor(cf.id);
    expect(item).toMatchObject({ state: "off", said_off: false });
    expect(item.reasons.map((r: any) => r.why)).toContain("Its Worker is not on Cloudflare.");

    await env.DB.prepare(`DELETE FROM switch_reads`).run();
    const res = await api("/api/switches/report", { method: "POST", body: { cloudflare_error: "Cloudflare not read: Cloudflare answered 403" } });
    expect(res.status).toBe(200);
    const places = (await switchView(env as any)).places;
    expect(places.find((p: any) => p.label === "Cloudflare timers")!.error).toContain("403");
    expect(await stored("reader:mac")).toBeUndefined();
  });

  it("is read back as one page", async () => {
    const { status, body } = await apiJson<any>("/api/switches");
    expect(status).toBe(200);
    const page = body.data ?? body;
    expect(page.items.map((i: any) => i.id)).toEqual(expect.arrayContaining(ROWS.map((r) => r.id)));
    expect(page.groups).toHaveLength(6);
  });
});
