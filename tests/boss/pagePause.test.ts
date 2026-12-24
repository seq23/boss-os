import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, apiJson } from "./helpers";
import schedule from "../../src/shared/boss/schedule/manifest.json";
import { NEVER_WORKFLOWS, parseKey, seeOnly, targetsOf } from "../../src/shared/boss/switches/flip.mjs";
import { GLOBAL_MODE, MAKERS, listedSites, makerIds, makerKey, makersOf, noPauseReason, ownSites, pageRows, readSettings, settingsFiles, settingsOf, settingsReadKey } from "../../src/shared/boss/switches/pages.mjs";
import { pauseShort, pauseWords } from "../../src/shared/boss/searchWatch/effects.mjs";
import { loadWants, macWork } from "../../src/worker/boss/switches/flip";

const db = () => (env as any).DB as D1Database;
const NOW = Date.parse("2026-12-24T18:00:00Z");
const ghKey = (id: string) => `gh:${id.replace("/", "/.github/workflows/")}`;
/** Every engine's settings file as read at `at`, saying `mode` for every site, and the one shared setting. */
const settings = (at: number, mode = "on", shared = "normal"): [string, { v: any; at: number }][] => [
  ...settingsFiles().map((f): [string, { v: any; at: number }] => {
    const sites = ownSites().map((d) => settingsOf(d)).filter((s) => s && s.repo === f.repo && s.file === f.file).map((s) => [s!.names, mode]);
    return [settingsReadKey(f.repo, f.file), { v: { sites: Object.fromEntries(sites) }, at }];
  }),
  [settingsReadKey(GLOBAL_MODE.repo, GLOBAL_MODE.file), { v: { mode: shared }, at }],
];
const read = (ids: string[], state: string, at: number) => new Map<string, { v: any; at: number }>([...ids.map((id): [string, { v: any; at: number }] => [ghKey(id), { v: { state }, at }]), ...settings(at)]);
const want = (id: string, holder: string) => ({ key: makerKey(id), holder, lifted_at: null });
const row = (domain: string, reads = new Map(), wants: any[] = [], now = NOW) => pageRows({ reads, wants, now }).find((r) => r.domain === domain)!;
const TIG = "theindustryguides.com";
const tap = (domain: string, what: "off" | "on", body: unknown = { confirm: true }) => apiJson(`/api/switches/pages/${domain}/${what}`, { method: "POST", body });
const put = (key: string, value: unknown) => db().prepare(`INSERT OR REPLACE INTO switch_reads (key, value, read_at) VALUES (?,?,?)`).bind(key, JSON.stringify(value), Date.now()).run();
const seen = async (ids: string[], state: string) => {
  for (const id of ids) await put(ghKey(id), { state });
  for (const [key, r] of settings(Date.now())) await put(key, r.v);
};

/** GitHub as each site's settings file: an object is the file, a number the status it refuses with, none is 404. */
const github = (files: Record<string, object | number>) => {
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = String(url).replace("https://api.github.com/repos/seq23/", "").replace("/contents", "");
    const file = files[path];
    if (typeof file !== "object") return new Response("{}", { status: file ?? 404 });
    if (init?.method === "PUT") {
      writes.push(atob(JSON.parse(String(init.body)).content));
      return new Response("{}");
    }
    return Response.json({ content: btoa(JSON.stringify(file)), sha: "abc" });
  });
  (env as any).GITHUB_SEQ23_PAT = "test-key";
  return writes;
};
const KMP = "keepmyproof.com";
const KMP_FILE = "keepmyproof/search-loop.config.json";
const EXTRA = "workflow:keepmyproof/syndicate.yml watch:keepmyproof.com";
const mark = { since: "2026-12-01", previous_mode: "normal", previous_reason: null };
const running = { site: KMP, mode: "normal" };
const offByHand = { site: KMP, mode: "off" };
const offByWatch = { site: KMP, mode: "off", search_watch_hold: mark };
const changedByHand = { site: KMP, mode: "normal", search_watch_hold: mark };
afterEach(() => {
  vi.unstubAllGlobals();
  delete (env as any).GITHUB_SEQ23_PAT;
});
const openKeys = async () => (await loadWants(db())).filter((w) => w.lifted_at == null).map((w) => `${w.key} ${w.holder}`).sort();

beforeEach(async () => {
  await db().prepare(`DELETE FROM switch_wants`).run();
  await db().prepare(`DELETE FROM switch_reads`).run();
});

describe("which of her sites can be paused", () => {
  it("lists every own site with its page jobs, or says why it has none", () => {
    expect([...listedSites()].sort()).toEqual([...ownSites()].sort());
    for (const site of ownSites()) expect(Boolean(makersOf(site).length) !== Boolean(noPauseReason(site)), site).toBe(true);
  });

  it("names only jobs her Mac may switch: hers, a real workflow key, never a backup or customer job", () => {
    const never = new Set((schedule as any).rows.filter((r: any) => NEVER_WORKFLOWS.includes(r.id) && r.trigger?.repo).map((r: any) => `${r.trigger.repo}/${String(r.trigger.file).split("/").pop()}`));
    for (const id of makerIds()) {
      expect(parseKey(makerKey(id))?.id, id).toBe(id);
      expect(seeOnly(id.split("/")[0]!), id).toBe(false);
      expect(never.has(id), id).toBe(false);
    }
    for (const site of ownSites()) for (const id of makersOf(site)) expect(MAKERS[id], id).toBeDefined();
  });
});

describe("what a site's row may say", () => {
  const ids = makersOf(TIG);
  const held = ids.map((id) => want(id, `pages:${TIG}`));

  it("never read, or read more than two hours ago, is not checked", () => {
    expect(row(TIG).state).toBe("unchecked");
    expect(row(TIG, read(ids, "disabled_manually", NOW - 3 * 3600_000)).state).toBe("unchecked");
  });

  it("is paused only when every job was read off; asked and not read back is pausing", () => {
    expect(row(TIG, read(ids, "disabled_manually", NOW), held).state).toBe("paused");
    expect(row(TIG, new Map(), held).state).toBe("pausing");
    const half = read(ids, "disabled_manually", NOW);
    half.set(ghKey(ids[1]!), { v: { state: "active" }, at: NOW });
    expect(row(TIG, half, held).state).toBe("pausing");
    expect(row(TIG, half).state).toBe("on");
  });

  it("one job held by another site's pause is not this site paused", () => {
    const wedding = makersOf("weddingplannerfree.com");
    const r = row("weddingplannerfree.com", read(wedding, "active", NOW), [want(wedding[0]!, "pages:elsewhere.example")]);
    expect(r.state).toBe("on");
  });
});

describe("an engine its own settings file switches off", () => {
  const HPC = "billionairehighperformancecoach.com";
  const ids = makersOf(HPC);
  const reads = (mode: string, shared = "normal") => new Map([...read(ids, "active", NOW), ...settings(NOW, mode, shared)]);

  it("is off and says who set it, though its workflow is on; a pause can still be asked", () => {
    const r = row(HPC, reads("off"));
    expect(r.state).toBe("off");
    expect(r.makers[0]!.own).toBe(true);
    expect(r.note).toContain("set by hand");
    expect(r.pausable).toBe(true);
    expect(r.resumable).toBe(false);
  });

  it("is never on when the settings were not read, went stale, or do not name the site", () => {
    const flows: [string, { v: any; at: number }][] = ids.map((id) => [ghKey(id), { v: { state: "active" }, at: NOW }]);
    expect(row(HPC, new Map(flows)).state).toBe("unchecked");
    expect(row(HPC, new Map([...flows, ...settings(NOW - 3 * 3600_000)])).state).toBe("unchecked");
    const { repo, file } = settingsOf(HPC)!;
    for (const v of [{ sites: null }, { sites: { "another.example": "on" } }]) {
      expect(row(HPC, new Map([...flows, ...settings(NOW), [settingsReadKey(repo, file), { v, at: NOW }]])).state).toBe("unchecked");
    }
  });

  it("is off when the one shared setting is off, and runs when it is only slow", () => {
    expect(row(HPC, reads("on", "off")).state).toBe("off");
    expect(row(HPC, reads("on", "off")).note).toContain("one shared setting");
    expect(row(HPC, reads("on", "slow")).state).toBe("on");
  });

  it("offers Resume for the watch's pause on the site its file names, and names that site elsewhere", () => {
    expect(row(HPC, reads("watch")).resumable).toBe(true);
    expect(row(HPC, reads("watch")).note).toContain("Resume gives it back");
    const shared = makersOf("weddingseatingchartmaker.com");
    const sibling = row("weddingseatingchartmaker.com", new Map([...read(shared, "active", NOW), ...settings(NOW, "watch")]));
    expect(sibling.resumable).toBe(false);
    expect(sibling.note).toContain("Resume weddingplannerfree.com");
  });

  it("reads off, slow, frozen and the watch's mark, and nothing from a file it cannot parse", () => {
    expect(readSettings(JSON.stringify({ site: "a.example", mode: "slow" }))).toEqual({ "a.example": "on" });
    expect(readSettings(JSON.stringify({ site: "a.example", mode: "off" }))).toEqual({ "a.example": "off" });
    expect(readSettings(JSON.stringify({ site: "a.example", mode: "off", search_watch_hold: {} }))).toEqual({ "a.example": "watch" });
    expect(readSettings(JSON.stringify({ mode: "normal", sites: [{ site: "a.example", frozen: "duplicate" }, { site: "b.example" }] }))).toEqual({ "a.example": "off", "b.example": "on" });
    expect(readSettings("not json")).toBeNull();
    expect(readSettings("on: workflow_dispatch")).toBeNull();
    expect(settingsOf("aplayermode.com")!.file).toBe("search-loop.aplayermode.config.json");
    expect(settingsOf("weddingtimelinetemplate.com")!.names).toBe("weddingplannerfree.com");
    expect(settingsOf("levels.time-2-read.com")!.names).toBe("learn.levels.time-2-read.com");
  });
});

describe("Resume on a site the search watch paused", () => {
  const holdIt = async () => {
    github({ [KMP_FILE]: running });
    await apiJson("/api/search-watch/publishing", { method: "POST", body: { domain: KMP, action: "hold", date: "2026-12-24" } });
    await seen(makersOf(KMP), "active");
  };
  const cfgRow = () => db().prepare(`SELECT value FROM switch_reads WHERE key = ?`).bind(settingsReadKey("keepmyproof", "search-loop.config.json")).first();

  it("asks the watch's undo, lifts the extra job, and no longer trusts the old settings read", async () => {
    await holdIt();
    const writes = github({ [KMP_FILE]: offByWatch });
    const r = await tap(KMP, "on", {});
    expect(JSON.parse(writes[0]!).mode).toBe("normal");
    expect(r.body.data.engine).toBeNull();
    expect(await openKeys()).toEqual([]);
    expect(await cfgRow()).toBeNull();
    expect(r.body.data.site.makers.find((m: any) => m.id.endsWith("search-loop.yml")).state).toBe("unread");
  });

  it("says plainly when the undo failed, and keeps what the watch switched off", async () => {
    await holdIt();
    const writes = github({ [KMP_FILE]: 500 });
    const r = await tap(KMP, "on", {});
    expect(writes).toEqual([]);
    expect(r.body.data.engine).toContain("could not be checked or lifted (GitHub refused the read (500))");
    expect(await openKeys()).toEqual([EXTRA]);
    expect(await cfgRow()).not.toBeNull();
  });

  it("never changes a mode a person set by hand", async () => {
    await tap(KMP, "off");
    const writes = github({ [KMP_FILE]: offByHand });
    const r = await tap(KMP, "on", {});
    expect(writes).toEqual([]);
    expect(r.body.data.engine).toBeNull();
    expect(await openKeys()).toEqual([]);
  });

  it("says a mode changed by hand under the watch's pause was left as it is", async () => {
    await holdIt();
    const writes = github({ [KMP_FILE]: changedByHand });
    const r = await tap(KMP, "on", {});
    expect(JSON.parse(writes[0]!).mode).toBe("normal");
    expect(r.body.data.engine).toContain("changed by hand");
    expect(await openKeys()).toEqual([]);
  });
});

describe("the pause and resume taps", () => {
  it("needs the second tap, and only a site of hers that has page jobs", async () => {
    expect((await tap(TIG, "off", {})).status).toBe(400);
    expect((await tap("not-hers.example", "off")).status).toBe(404);
    const none = await tap("howweknowdeep.com", "off");
    expect(none.status).toBe(409);
    expect(await openKeys()).toEqual([]);
  });

  it("holds every job of the site, hands them to her Mac, and says paused only once read off", async () => {
    const ids = makersOf(TIG);
    await seen(ids, "active");
    const off = await tap(TIG, "off");
    expect(off.status).toBe(200);
    expect(off.body.data.site.state).toBe("pausing");
    expect((await macWork(env as any)).workflows.off.sort()).toEqual([...ids].sort());
    await seen(ids, "disabled_manually");
    const page = await apiJson("/api/switches");
    expect(page.body.data.pages.find((p: any) => p.domain === TIG).state).toBe("paused");

    expect((await tap(TIG, "on", {})).status).toBe(200);
    expect(await openKeys()).toEqual([]);
    expect((await macWork(env as any)).workflows.restore.sort()).toEqual([...ids].sort());
  });

  it("resuming one site does not undo the pause of a site that shares the job", async () => {
    await tap("uscisexam.com", "off");
    const r = await tap("dentistryguides.com", "on", {});
    expect(r.body.data.still_held_by).toEqual(["the page pause on uscisexam.com"]);
    expect((await macWork(env as any)).workflows.off).toEqual(makersOf("uscisexam.com"));
  });

  it("is not undone by the job's own On button on the Schedule list", async () => {
    const id = "keepmyproof/search-loop.yml";
    const own = (schedule as any).rows.find((r: any) => targetsOf(r).reach.some((t) => t.id === id));
    await tap("keepmyproof.com", "off");
    const on = await apiJson(`/api/switches/${own.id}/on`, { method: "POST", body: {} });
    expect(on.body.data.still_held_by).toContain("the page pause on keepmyproof.com");
  });
});

describe("the search watch's pause", () => {
  const publish = (domain: string, action: string) => apiJson("/api/search-watch/publishing", { method: "POST", body: { domain, action, date: "2026-12-24" } });

  const eased = { site: KMP, mode: "slow", search_watch_hold: { ...mark, eased: "2026-12-01" } };
  const holdIt = async () => {
    github({ [KMP_FILE]: running });
    const held = await publish(KMP, "hold");
    expect(await openKeys()).toEqual([EXTRA]);
    return held;
  };

  it("also holds a job that serves only the fallen site, and lets it go on release", async () => {
    expect((await holdIt()).body.data.also).toEqual(["the reposting to WordPress.com"]);
    github({ [KMP_FILE]: eased });
    expect((await publish(KMP, "release")).body.data.why).toBe("publishing back");
    expect(await openKeys()).toEqual([]);
  });

  it("holds nothing more when the engine's own hold did not happen", async () => {
    for (const file of [offByHand, 404, 500]) {
      github({ [KMP_FILE]: file });
      const r = await publish(KMP, "hold");
      expect(r.body.data.done, JSON.stringify(file)).toBe(false);
      expect(r.body.data.also, JSON.stringify(file)).toEqual([]);
      expect(await openKeys(), JSON.stringify(file)).toEqual([]);
    }
  });

  it("lets the extra job go when the watch lets go of the site without publishing it back", async () => {
    for (const [action, file, why] of [["ease", changedByHand, "changed by hand, left as it is"], ["ease", offByHand, "not paused by Boss OS"], ["release", running, "not paused by Boss OS"]] as const) {
      await holdIt();
      github({ [KMP_FILE]: file });
      expect((await publish(KMP, action)).body.data.why).toBe(why);
      expect(await openKeys(), why).toEqual([]);
    }
  });

  it("keeps the extra job held while the watch still holds the site", async () => {
    await holdIt();
    for (const [action, file] of [["release", offByWatch], ["release", 500], ["undo", 500], ["ease", offByWatch]] as const) {
      github({ [KMP_FILE]: file });
      await publish(KMP, action);
      expect(await openKeys(), `${action} ${JSON.stringify(file)}`).toEqual([EXTRA]);
    }
  });

  it("writes the site's own settings file where one repo serves several sites", async () => {
    const writes = github({ "sprylabs-hpc-site/search-loop.aplayermode.config.json": { site: "aplayermode.com", mode: "normal" } });
    expect((await publish("aplayermode.com", "hold")).body.data.done).toBe(true);
    expect(JSON.parse(writes[0]!).mode).toBe("off");
  });

  it("never stops a job other sites share", async () => {
    github({ "dream-wedding-builder/search-loop.config.json": { site: "weddingplannerfree.com", mode: "normal" } });
    const held = await publish("weddingplannerfree.com", "hold");
    expect(held.body.data.done).toBe(true);
    expect(held.body.data.also).toEqual([]);
    expect(await openKeys()).toEqual([]);
  });

  it("does not say new pages are paused while another job still adds them", () => {
    const paused = { done: true, why: "paused" };
    for (const words of [pauseWords(paused, "weddingplannerfree.com"), pauseShort(paused, "weddingplannerfree.com")]) {
      expect(words).toContain("the daily guide publisher");
      expect(words).not.toMatch(/^New pages are paused\./);
    }
    expect(pauseWords({ ...paused, also: ["the reposting to WordPress.com"] }, "keepmyproof.com")).toContain("being switched off: the reposting to WordPress.com");
    expect(pauseWords({ done: false, why: "no_switch" }, "professionalresourcelibrary.com")).toContain("Still running");
    expect(pauseWords(paused, "approvalprep.com")).toBe("New pages are paused.");
  });
});
