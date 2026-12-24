import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, apiJson } from "./helpers";
import schedule from "../../src/shared/boss/schedule/manifest.json";
import { NEVER_WORKFLOWS, parseKey, seeOnly, targetsOf } from "../../src/shared/boss/switches/flip.mjs";
import { MAKERS, listedSites, makerIds, makerKey, makersOf, noPauseReason, ownSites, pageRows } from "../../src/shared/boss/switches/pages.mjs";
import { pauseShort, pauseWords } from "../../src/shared/boss/searchWatch/effects.mjs";
import { loadWants, macWork } from "../../src/worker/boss/switches/flip";

const db = () => (env as any).DB as D1Database;
const NOW = Date.parse("2026-12-24T18:00:00Z");
const ghKey = (id: string) => `gh:${id.replace("/", "/.github/workflows/")}`;
const read = (ids: string[], state: string, at: number) => new Map(ids.map((id) => [ghKey(id), { v: { state }, at }]));
const want = (id: string, holder: string) => ({ key: makerKey(id), holder, lifted_at: null });
const row = (domain: string, reads = new Map(), wants: any[] = [], now = NOW) => pageRows({ reads, wants, now }).find((r) => r.domain === domain)!;
const TIG = "theindustryguides.com";
const tap = (domain: string, what: "off" | "on", body: unknown = { confirm: true }) => apiJson(`/api/switches/pages/${domain}/${what}`, { method: "POST", body });
const seen = async (ids: string[], state: string) => {
  for (const id of ids) await db().prepare(`INSERT OR REPLACE INTO switch_reads (key, value, read_at) VALUES (?,?,?)`).bind(ghKey(id), JSON.stringify({ state }), Date.now()).run();
};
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

  it("also holds a job that serves only the fallen site, and lets it go on release", async () => {
    const held = await publish("keepmyproof.com", "hold");
    expect(held.body.data.also).toEqual(["the reposting to WordPress.com"]);
    expect(await openKeys()).toEqual(["workflow:keepmyproof/syndicate.yml watch:keepmyproof.com"]);
    await publish("keepmyproof.com", "release");
    expect(await openKeys()).toEqual([]);
  });

  it("never stops a job other sites share", async () => {
    const held = await publish("weddingplannerfree.com", "hold");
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
