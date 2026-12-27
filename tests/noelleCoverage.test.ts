/**
 * EVERY LIVE BUSINESS NOELLE LEADS IS WIRED INTO EVERY LIST SHE READS (5 Dec 2026, the Noelle hostile review: We Keep
 * You Spry was a focus bet missing from her brains, playbook seeds, read grid and repo lists, so her code refused it).
 * The business map (src/shared/boss/business-map.json) is the one place that says what is live and who leads it. This
 * test reads it and fails, by name, when a live business or unit led by Noelle is missing from:
 *   - NOELLE_BRAINS (scripts/ops/noelle.mjs): the brains she may read;
 *   - PLAYBOOK_SEEDS (same file): where her playbook file is seeded from;
 *   - REPOS (scripts/ops/lib/noelle-reads.mjs): her read grid (Search Console and the sites she grows);
 *   - REPO_BUSINESS and HER_REPOS (scripts/ops/noelle-guard.mjs): the repos her receipts may open a PR on.
 * Entries that are paused, parked or off are accepted as not live; the day the map turns one live, this fails until
 * it is wired. The few live entries wired another way are named in COVERED_ELSEWHERE with the reason, and an
 * exemption that no longer matches a live entry is itself a failure.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import MAP from "../src/shared/boss/business-map.json" with { type: "json" };
// @ts-expect-error plain .mjs script, no types
import { NOELLE_BRAINS, PLAYBOOK_SEEDS, SECTION_ONLY } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs script, no types
import { REPOS } from "../scripts/ops/lib/noelle-reads.mjs";
// @ts-expect-error plain .mjs script, no types
import { HER_REPOS, REPO_BUSINESS } from "../scripts/ops/noelle-guard.mjs";
// @ts-expect-error plain .mjs script, no types
import { OPEN_BUSINESSES, PRIVATE_BUSINESSES } from "../scripts/ops/lib/noelle-tasks.mjs";
import { focusConfigProblems, weeklyFocusCheck } from "../src/shared/boss/growth/focus.mjs";

type Entry = { key: string; brain?: string; status: string; lead?: string; parent?: string; channels?: string[] };
const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** Every business and unit on the map. */
function entries(map: any = MAP): Entry[] {
  return (map.businesses ?? []).flatMap((b: any) => [b, ...(b.units ?? []).map((u: any) => ({ ...u, parent: b.key }))]);
}

/** Live entries led by Noelle that are wired some other way, each with why. */
const COVERED_ELSEWHERE: Record<string, string> = {
  spry: "the Spry Labs umbrella: its brain is hers (shared rulings), and each of its units is checked on its own",
  friends: "the friends brain holds friends' client work, so it is never hers; its sites are wired one by one (hicks, horse, wpp-llm)",
  "local-girl-23": "hands-off: it runs on its own until Sep 2027 and Noelle acts only when Sequoia asks (spry brain, 4 Dec 2026; standing.md)",
};

/** What is missing for one entry, as named lines (empty when it is wired everywhere). */
function gaps(e: Entry, lists = { brains: NOELLE_BRAINS, seeds: PLAYBOOK_SEEDS, repos: REPOS, repoBusiness: REPO_BUSINESS, herRepos: HER_REPOS }): string[] {
  const out: string[] = [];
  const brain = e.brain ?? e.key;
  if (!lists.brains.includes(brain)) out.push(`${e.key}: brain "${brain}" is not in NOELLE_BRAINS`);
  if (!lists.seeds.some(([k, b]: string[]) => k === e.key && b === brain)) out.push(`${e.key}: no PLAYBOOK_SEEDS entry from the "${brain}" brain`);
  const repos: string[] = Object.hasOwn(lists.repos, e.key) ? lists.repos[e.key] : [];
  if (!repos.length) out.push(`${e.key}: not in the read grid (noelle-reads REPOS)`);
  for (const r of repos) {
    if (!lists.herRepos.includes(r)) out.push(`${e.key}: repo ${r} is not in HER_REPOS`);
    if (!(lists.repoBusiness[r] ?? []).includes(e.key)) out.push(`${e.key}: repo ${r} does not name it in REPO_BUSINESS`);
  }
  return out;
}

const live = entries().filter((e) => e.lead === "Noelle" && e.status === "live");

describe("every live business Noelle leads is in every list she reads", () => {
  it("the map has live Noelle businesses to check (never a pass over nothing), WKYS among them", () => {
    expect(live.length).toBeGreaterThanOrEqual(6);
    expect(live.map((e) => e.key)).toContain("we-keep-you-spry");
  });

  it("each one is in NOELLE_BRAINS, PLAYBOOK_SEEDS, the read grid, HER_REPOS and REPO_BUSINESS", () => {
    const missing = live.filter((e) => !Object.hasOwn(COVERED_ELSEWHERE, e.key)).flatMap((e) => gaps(e));
    expect(missing).toEqual([]);
  });

  it("a business missing from any one list fails by name", () => {
    const wkys = live.find((e) => e.key === "we-keep-you-spry")!;
    const base = { brains: NOELLE_BRAINS, seeds: PLAYBOOK_SEEDS, repos: REPOS, repoBusiness: REPO_BUSINESS, herRepos: HER_REPOS };
    expect(gaps(wkys, { ...base, brains: NOELLE_BRAINS.filter((b: string) => b !== "wkys") })).toEqual(['we-keep-you-spry: brain "wkys" is not in NOELLE_BRAINS']);
    expect(gaps(wkys, { ...base, seeds: PLAYBOOK_SEEDS.filter(([k]: string[]) => k !== "we-keep-you-spry") })[0]).toMatch(/no PLAYBOOK_SEEDS entry/);
    const { "we-keep-you-spry": _r, ...repos } = REPOS;
    expect(gaps(wkys, { ...base, repos })[0]).toMatch(/not in the read grid/);
    expect(gaps(wkys, { ...base, herRepos: HER_REPOS.filter((r: string) => r !== "WKYS") })[0]).toMatch(/WKYS is not in HER_REPOS/);
    const { WKYS: _b, ...repoBusiness } = REPO_BUSINESS;
    expect(gaps(wkys, { ...base, repoBusiness })[0]).toMatch(/does not name it in REPO_BUSINESS/);
  });

  it("a new live business on the map with no wiring fails; turning a paused one live fails until it is wired", () => {
    const map = structuredClone(MAP) as any;
    map.businesses.find((b: any) => b.key === "spry").units.push({ key: "new-app", brain: "new-app", status: "live", lead: "Noelle" });
    const hwk = map.businesses.find((b: any) => b.key === "spry").units.find((u: any) => u.key === "how-we-know");
    hwk.status = "live";
    const found = entries(map).filter((e) => e.lead === "Noelle" && e.status === "live" && !Object.hasOwn(COVERED_ELSEWHERE, e.key)).flatMap((e) => gaps(e));
    expect(found.some((g) => g.startsWith("new-app:"))).toBe(true);
    expect(found.some((g) => g.startsWith("how-we-know:"))).toBe(true);
  });

  it("each exemption is a live Noelle entry today, and the friends' sites are in the read grid", () => {
    for (const key of Object.keys(COVERED_ELSEWHERE)) expect(live.map((e) => e.key), key).toContain(key);
    for (const k of ["hicks", "horse", "wpp-llm"]) expect(Object.keys(REPOS)).toContain(k);
    expect(NOELLE_BRAINS).toContain("spry");
    expect(read("scripts/ops/noelle/standing.md")).toMatch(/@Local_girl_23 YouTube channel is yours from your restart/);
  });
});

describe("WKYS: her playbook only, and never a free lane", () => {
  it("the wkys brain is held to its Growth section, and WKYS material is private under both names", () => {
    expect(SECTION_ONLY).toEqual({ wkys: "Growth", "wkys-growth": "Growth" });
    expect(PRIVATE_BUSINESSES).toEqual(expect.arrayContaining(["wkys", "we-keep-you-spry"]));
    expect(OPEN_BUSINESSES).not.toContain("we-keep-you-spry");
    expect(read("scripts/ops/noelle/sites.md")).toMatch(/WKYS client data never goes to a free model/);
  });
});

describe("paused today, accepted as paused: the YouTube channels", () => {
  it("the group and all three channels are paused on the map, and her remit names them as paused until Sequoia turns them on", () => {
    const all = entries();
    const yt = all.find((e) => e.key === "youtube-channels")!;
    expect(yt.status).toBe("paused");
    expect(yt.channels).toEqual(["how-we-know", "whisper-almanac", "lghm"]);
    for (const k of yt.channels!) expect(all.find((e) => e.key === k)?.status, k).toBe("paused");
    expect(live.map((e) => e.key)).not.toContain("youtube-channels");
    expect(read("scripts/ops/noelle/sites.md")).toMatch(/Paused until Sequoia turns them back on: LGHM YT channel, How We Know Deep YT channel and Whisper Almanac YT channel/);
    expect(read("scripts/ops/noelle/standing.md")).toMatch(/LGHM YT channel, How We Know Deep YT channel and Whisper Almanac YT channel join your search grid when she turns them back on/);
  });
});

describe("Porch & Party and Time-2-Read are autopilot only (her ruling, 5 Dec 2026)", () => {
  const ruling = "time-2-read and PNP never have to be a 'focus' for Noelle unless i reverse that";
  it("the map holds both as autopilot only, neither is in a focus slot or the queue, and the config is sound", () => {
    const c = (MAP as any).growthFocus;
    expect([...c.autopilotOnly].sort()).toEqual(["porch-and-party", "time-2-read"]);
    const ranked = [...c.focus.map((f: any) => f.key), ...c.queue];
    expect(ranked).not.toContain("porch-and-party");
    expect(ranked).not.toContain("time-2-read");
    expect(focusConfigProblems()).toEqual([]);
  });

  it("putting either one in a focus slot or the queue is a named problem", () => {
    const map = structuredClone(MAP) as any;
    map.growthFocus.queue.push("porch-and-party");
    map.growthFocus.focus[0].key = "time-2-read";
    const p = focusConfigProblems(map);
    expect(p.filter((x: string) => /autopilot only/.test(x))).toHaveLength(2);
  });

  it("a saved rotation holding either one drops it, and never fills a slot with it", async () => {
    const config = { ...(MAP as any).growthFocus, slots: 2 };
    const saved = { focus: [{ key: "porch-and-party", since: "2026-12-06", versions: 1 }], queue: ["time-2-read", "a-player-mode"], numbers: {}, history: [] };
    const playbooks = { "porch-and-party": { text: "x" }, "time-2-read": { text: "x" }, "a-player-mode": { text: "x" } };
    const r = await weeklyFocusCheck({ state: saved, config, today: "2026-12-13", playbooks, summaries: [], queues: {}, seasons: {}, judge: async () => null });
    const keys = r.state.focus.map((f: any) => f.key);
    expect(keys).toEqual(["a-player-mode"]);
    expect(r.state.queue).toEqual([]);
    expect(r.lines.filter((l: string) => /autopilot only/.test(l))).toHaveLength(2);
    expect(r.lines.join("\n")).toMatch(/never porch-and-party or time-2-read/);
    expect(r.run.filter((x: any) => x.focus).map((x: any) => x.key)).toEqual(["a-player-mode"]);
  });

  it("standing.md and sites.md carry her words and the rule", () => {
    for (const f of ["scripts/ops/noelle/standing.md", "scripts/ops/noelle/sites.md"]) {
      const t = read(f).replace(/\s+/g, " ");
      expect(t, f).toContain(ruling);
      expect(t, f).toMatch(/never (?:make either one|a focus business)/);
    }
  });
});
