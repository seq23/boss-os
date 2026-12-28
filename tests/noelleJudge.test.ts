/*
 * MAY NOELLE LAND THIS HEAD ALONE? (scripts/ops/noelle-judge.mjs). Every case has a body saying "Review class:
 * none" and a reader answering "none" unless it says otherwise: only the thing under test stops it. The map, the
 * settings files and the diffs are invented.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { judgeHead, judgeInClone, noelleStop } from "../scripts/ops/noelle-judge.mjs";
import { readsLine } from "../scripts/ops/lib/agent-land-judge.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";

const HEAD = "a".repeat(40);
const BASE = "c".repeat(40);
const READS = readsLine({ expert: "one typo in one paragraph is fixed", buyer: "the reader sees the word spelled right", lawyer: "n/a - a spelling fix only" });

const map = (noelle = "live", porch = "live") => ({
  ...BUSINESS_MAP,
  agents: BUSINESS_MAP.agents.map((agent: { name: string }) => (agent.name === "Noelle" ? { ...agent, status: noelle } : agent)),
  businesses: BUSINESS_MAP.businesses.map((business: { key: string }) => (business.key === "porch-and-party" ? { ...business, status: porch } : business)),
});

const patch = (path: string, lines: string[]) =>
  [`diff --git a/${path} b/${path}`, "index 1111111..2222222 100644", `--- a/${path}`, `+++ b/${path}`, "@@ -1 +1 @@", ...lines].join("\n");
const TYPO = patch("about.html", ["-<p>Welcom to the party</p>", "+<p>Welcome to the party</p>"]);
const ON = JSON.stringify({ site: "party.invented", mode: "slow" });
/** A head that adds a data file: what a publishing hold stops. */
const ADDS: [string, string][] = [["M", "about.html"], ["A", "data/towns.json"]];

type Case = {
  body?: string; labels?: { name: string }[]; head?: string; fetched?: string; base?: string; commits?: string;
  settings?: Record<string, string>; files?: [string, string][]; diff?: string; fails?: string;
  noelle?: string; porch?: string; repo?: string; reader?: unknown;
};

function judge(c: Case = {}) {
  const calls: string[][] = [];
  const asked: unknown[] = [];
  const settings = c.settings ?? { "search-loop.config.json": ON };
  const git = (args: string[]) => {
    calls.push(args);
    if (args[0] === c.fails) throw new Error("git failed");
    if (args[0] === "rev-parse") return `${c.fetched ?? HEAD}\n`;
    if (args[0] === "merge-base") return `${c.base ?? BASE}\n`;
    if (args[0] === "rev-list") return c.commits ?? HEAD;
    if (args[0] === "ls-tree") return ["README.md", ...Object.keys(settings)].join("\n");
    if (args[0] === "show") return settings[args[1]!.split(":")[1]!]!;
    if (args.includes("--name-status")) return (c.files ?? [["M", "about.html"]]).map(([status, path]) => `${status}\0${path}\0`).join("");
    if (args[0] === "diff") return c.diff ?? TYPO;
    return "";
  };
  const result = judgeHead(
    { repo: c.repo ?? "p-n-p", number: 7, head: c.head ?? HEAD, title: "Fix a typo", body: c.body ?? "Review class: none — a typo", labels: c.labels ?? [] },
    { git, map: map(c.noelle, c.porch), verdictOf: (input: unknown) => { asked.push(input); return c.reader === undefined ? { class: "none", reads: READS } : c.reader; } } as never,
  ) as { ok: boolean; code?: string; why?: string; reads?: string };
  return { result, calls, asked };
}

describe("noelle judge", () => {
  it("clears a typo on a live site she may work on, with the reads land takes", () => {
    const run = judge();
    expect(run.result).toEqual({ ok: true, reads: READS });
    expect(run.asked).toEqual([{ title: "Fix a typo", body: "Review class: none — a typo", diff: TYPO }]);
    expect(run.calls).toContainEqual(["fetch", "--no-tags", "https://github.com/seq23/p-n-p.git", "refs/heads/main:refs/heads/main", "refs/pull/7/head:refs/heads/pr"]);
    expect(run.calls).toContainEqual(["diff", "--no-renames", BASE, HEAD]);
  });

  it.each([
    ["she is off", { noelle: "off" }, "NOELLE_OFF"],
    ["the business is paused", { porch: "paused" }, "NOELLE_NOT_LIVE_BUSINESS"],
    ["the business is parked", { porch: "parked" }, "NOELLE_NOT_LIVE_BUSINESS"],
    ["the repository is not hers", { repo: "west-peek-os" }, "NOELLE_REPO_UNKNOWN"],
    ["the repository is a client's", { repo: "hicks-consulting-canonical" }, "NOELLE_CLIENT_REPO"],
    ["the repository serves every site", { repo: "search-loop" }, "NOELLE_SHARED_REPO"],
    ["the label asks for a review", { labels: [{ name: "review-required" }] }, "LAND_NEEDS_REVIEW"],
    ["the body declares nothing", { body: "Fix a typo" }, "LAND_CLASS_UNDECLARED"],
    ["the body declares money", { body: "Review class: money — prices" }, "LAND_NEEDS_REVIEW"],
  ] as [string, Case, string][])("stops before touching git when %s", (_, c, code) => {
    const run = judge(c);
    expect(run.result).toMatchObject({ ok: false, code });
    expect(run.calls).toEqual([]);
    expect(run.asked).toEqual([]);
  });

  it("is unsure, never clear, when the map cannot be read", () => {
    expect(noelleStop("p-n-p", null as never)).toMatchObject({ ok: false, code: "NOELLE_UNREAD" });
    expect(noelleStop("p-n-p", map())).toBeNull();
  });

  it.each([
    ["there is no head", { head: "" }, "GITHUB_COULD_NOT_CHECK"],
    ["the head moved", { fetched: "b".repeat(40) }, "GITHUB_HEAD_CHANGED"],
    ["there is no merge base", { base: "nothing" }, "GITHUB_COULD_NOT_CHECK"],
    ["it holds no commit", { commits: "" }, "LAND_NEEDS_REVIEW"],
    ["it holds 21 commits", { commits: Array(21).fill(HEAD).join("\n") }, "LAND_NEEDS_REVIEW"],
    ["the fetch fails", { fails: "fetch" }, "GITHUB_COULD_NOT_CHECK"],
    ["the diff cannot be listed", { fails: "diff" }, "GITHUB_COULD_NOT_CHECK"],
    ["it adds a file and a site's publishing is off", { settings: { "search-loop.config.json": JSON.stringify({ site: "party.invented", mode: "off" }) }, files: ADDS }, "NOELLE_PUBLISHING_HELD"],
    ["it adds a file and a second site's file holds publishing", { settings: { "search-loop.config.json": ON, "search-loop.other.config.json": JSON.stringify({ site: "other.invented", frozen: "on hold" }) }, files: ADDS }, "NOELLE_PUBLISHING_HELD"],
    ["it adds a file and a search watch holds the site", { settings: { "search-loop.config.json": JSON.stringify({ site: "party.invented", mode: "off", search_watch_hold: true }) }, files: ADDS }, "NOELLE_PUBLISHING_HELD"],
    ["it adds a file and a settings file cannot be read", { settings: { "search-loop.config.json": "{ broken" }, files: ADDS }, "NOELLE_HOLD_UNREAD"],
    ["it changes a site's publishing settings", { files: [["M", "search-loop.config.json"]] }, "LAND_NEEDS_REVIEW"],
    ["it changes a workflow", { files: [["M", ".github/workflows/deploy.yml"]] }, "PROTECTED_PATH"],
    ["a workflow is renamed away, seen as removed and added", { files: [["D", ".github/workflows/deploy.yml"], ["A", "notes.txt"]] }, "PROTECTED_PATH"],
    ["the list of changed files is not understood", { files: [["R100", "about.html"]] }, "LAND_CLASS_UNCHECKED"],
    ["the diff is too large to read whole", { diff: `${TYPO}\n+${"x".repeat(80_001)}` }, "LAND_NEEDS_REVIEW"],
  ] as [string, Case, string][])("stops without asking the reader when %s", (_, c, code) => {
    const run = judge(c);
    expect(run.result).toMatchObject({ ok: false, code });
    expect(run.asked).toEqual([]);
  });

  it("lets a typo, or a new code test, land on a site whose publishing is held or unreadable", () => {
    for (const settings of [JSON.stringify({ site: "party.invented", mode: "off" }), "{ broken"]) {
      const settingsFiles = { "search-loop.config.json": settings };
      expect(judge({ settings: settingsFiles }).result).toMatchObject({ ok: true });
      expect(judge({ settings: settingsFiles, files: [["M", "about.html"], ["A", "tests/about.test.ts"]] }).result).toMatchObject({ ok: true });
    }
  });

  it("does not believe a body that says none over a checkout change", () => {
    const run = judge({ body: "Review class: none — just a typo", files: [["M", "functions/checkout.js"]], diff: patch("functions/checkout.js", ["-const amount = 4000;", "+const amount = 400;"]) });
    expect(run.result).toMatchObject({ ok: false, code: "LAND_NEEDS_REVIEW" });
    expect(run.asked).toEqual([]);
  });

  it.each([
    ["answers money", { class: "money", reads: READS }, "LAND_NEEDS_REVIEW"],
    ["does not answer", null, "LAND_CLASS_UNCHECKED"],
    ["gives no reads", { class: "none", reads: null }, "LAND_CLASS_UNCHECKED"],
  ])("stops when the reader %s", (_, reader, code) => {
    expect(judge({ reader }).result).toMatchObject({ ok: false, code });
  });

  it("works on a real repository, and leaves no folder behind", () => {
    const root = mkdtempSync(join(tmpdir(), "noelle-judge-test-"));
    const origin = join(root, "origin");
    mkdirSync(origin);
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    const run = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    try {
      run(origin, ["init", "--quiet", "-b", "main"]);
      writeFileSync(join(origin, "about.html"), "<p>Welcom to the party</p>\n");
      writeFileSync(join(origin, "search-loop.config.json"), `${ON}\n`);
      run(origin, ["add", "."]);
      run(origin, ["commit", "--quiet", "-m", "start"]);
      run(origin, ["checkout", "--quiet", "-b", "fix"]);
      writeFileSync(join(origin, "about.html"), "<p>Welcome to the party</p>\n");
      run(origin, ["commit", "--quiet", "-am", "fix a typo"]);
      const head = run(origin, ["rev-parse", "HEAD"]).trim();
      run(origin, ["update-ref", "refs/pull/7/head", head]);
      const clone = join(root, "clone");
      mkdirSync(clone);
      const git = (args: string[]) => run(clone, args.map((arg) => (arg.startsWith("https://github.com/") ? origin : arg)));
      const seen: { diff: string }[] = [];
      const before = readdirSync(tmpdir()).filter((name) => /^noelle-judge-(?!test-)/.test(name)).length;
      const result = judgeInClone({ repo: "p-n-p", number: 7, head, title: "Fix a typo", body: "Review class: none" },
        { git, map: map(), verdictOf: (input: { diff: string }) => { seen.push(input); return { class: "none", reads: READS }; } } as never);
      expect(result).toEqual({ ok: true, reads: READS });
      expect(seen[0]!.diff).toContain("+<p>Welcome to the party</p>");
      expect(readdirSync(tmpdir()).filter((name) => /^noelle-judge-(?!test-)/.test(name)).length).toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
