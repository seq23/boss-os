// Old container images are listed, and deleted only by hand against a list that was read. Nothing in use is
// touched, and an unread or short answer deletes nothing. scripts/ops/image-cleanup.mjs against an invented
// Cloudflare account.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain Node script
import { APPLICATIONS, KEEP_NEWEST, main } from "../scripts/ops/image-cleanup.mjs";

const ACCOUNT = "acct0000";
const JOBS = "boss-jobs-runner-jobrunner";
const AGENT = "boss-jobs-runner-agentrunner";
const ref = (repo: string, tag: string) => `registry.cloudflare.com/${ACCOUNT}/${repo}:${tag}`;
const tags = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `v${from + i}`);

// v1 is the oldest; the newest ten of the job runner are v5 to v14. It runs v2 and ran v3 before that.
const REPOS: Record<string, string[]> = {
  [JOBS]: tags(1, 14),
  [AGENT]: ["a1"],
  "someone-elses-image": ["x1"],
};

interface World {
  fail?: (url: string) => number | undefined;
  repos?: Record<string, string[]>;
  apps?: unknown[];
  rollouts?: unknown[];
  manifest?: (tag: string) => unknown;
  config?: (tag: string) => unknown;
  /** Two tags of one image. */
  same?: Record<string, string>;
}

const app = (id: string, name: string, image?: string) => ({ id, name, configuration: image ? { image } : {} });
const APPS = [app("j", JOBS, ref(JOBS, "v2")), app("g", AGENT, ref(AGENT, "a1"))];
const rollout = (status: string, day: number, from: string, to: string) => ({
  status, created_at: `2027-01-0${day}T00:00:00Z`,
  current_configuration: { image: ref(JOBS, from) }, target_configuration: { image: ref(JOBS, to) },
});

function cloudflare(world: World = {}) {
  const signedWith = new Set<string>();
  const repos = world.repos ?? REPOS;
  const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers });
  const fetchFn = async (input: string, init?: { headers?: Record<string, string> }) => {
    const url = String(input);
    if (url.includes("api.cloudflare.com")) signedWith.add(init?.headers?.authorization ?? "");
    const failed = world.fail?.(url);
    if (failed) return json({}, {}, failed);
    if (url.endsWith("/containers/applications")) return json({ success: true, result: world.apps ?? APPS });
    if (url.endsWith("/rollouts")) return json({ success: true, result: url.includes("/applications/j/") ? world.rollouts ?? [rollout("completed", 1, "v3", "v2")] : [] });
    if (url.endsWith("/credentials")) return json({ success: true, result: { password: "pw" } });
    if (url.includes("/v2/_catalog")) {
      const names = Object.keys(repos);
      // Two pages, so a reader that stops at the first misses most of the account.
      const second = url.includes("last=");
      const page = second ? names.slice(1) : names.slice(0, 1);
      return json({ repositories: Object.fromEntries(page.map((n) => [`${ACCOUNT}/${n}`, repos[n]])) },
        second ? {} : { link: `</v2/_catalog?tags=true&last=${JOBS}>; rel="next"` });
    }
    const manifest = url.match(/\/([^/]+)\/manifests\/([^/]+)$/);
    if (manifest) {
      const tag = world.same?.[manifest[2]!] ?? manifest[2]!;
      return json(world.manifest?.(tag) ?? { config: { digest: `sha256:c-${tag}`, size: 10 }, layers: [{ digest: "sha256:base", size: 1e9 }, { digest: `sha256:l-${tag}`, size: 1e8 }] },
        { "docker-content-digest": `sha256:m-${tag}` });
    }
    const blob = url.match(/\/blobs\/sha256:c-(.+)$/);
    if (blob) return json(world.config?.(blob[1]!) ?? { created: `2026-12-${String(Number(blob[1]!.slice(1))).padStart(2, "0")}T00:00:00Z` });
    return json({}, {}, 404);
  };
  return { fetchFn, signedWith };
}

async function run(world: World = {}, argv: string[] = [], more: Record<string, unknown> = {}) {
  const { fetchFn, signedWith } = cloudflare(world);
  const lines: string[] = [];
  const removed: string[] = [];
  const envs: Array<Record<string, string>> = [];
  const code = await main({
    argv, fetchFn,
    env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: "general" },
    log: (line: string) => lines.push(line),
    remove: (image: string, env: Record<string, string>) => { removed.push(image); envs.push(env); },
    ...more,
  });
  const named = (word: string) => lines.filter((l) => l.startsWith(word)).map((l) => l.replace(word, "").trim().split("  ")[0]);
  return { code, lines, removed, envs, signedWith, named, text: lines.join("\n") };
}

/** The dry run a person reads, then the delete that is handed that text. */
async function deleteAfterReading(now: World = {}, then: World = {}, edit = (text: string) => text) {
  const list = await run(then);
  return run(now, ["--delete", "--checked", "list.txt"], { readFile: () => edit(list.text) });
}

const refused = (out: Awaited<ReturnType<typeof run>>) => {
  expect(out.removed).toEqual([]);
  expect(out.code).toBe(3);
  expect(out.lines).toHaveLength(1);
  expect(out.text).toMatch(/^NAMED STOP \[IMAGE_CLEANUP_UNREAD\] .+ Nothing was deleted\.$/);
};

const names = (...versions: string[]) => versions.map((v) => `${JOBS}:${v}`);

describe("old container images", () => {
  it("lists only, keeping what runs, what ran before it and the newest ten of each repository", async () => {
    const out = await run();
    expect(KEEP_NEWEST).toBe(10);
    expect(out.code).toBe(0);
    expect(out.removed).toEqual([]);
    expect(out.named("WOULD DELETE")).toEqual(names("v1", "v4"));
    expect(out.named("KEEP")).toEqual([...names("v2", "v3", ...tags(5, 14)), `${AGENT}:a1`]);
    expect(out.text).toContain(`${JOBS}:v2  sha256:m-v2  built 2026-12-02 00:00Z  in use`);
    expect(out.text).toContain(`${JOBS}:v3  sha256:m-v3  built 2026-12-03 00:00Z  ran before this one`);
    expect(out.named("LEFT ALONE")).toEqual(["someone-elses-image"]);
    expect(out.text).toContain("Cloudflare does not say which image an older Worker version runs");
    expect(out.text).toContain("LIST ONLY: nothing was deleted. 2 would go, freeing about 0.20 GB.");
    expect(out.text).not.toContain(ACCOUNT);
  });

  it("finds the image that ran before even when a later rollout changed only settings", async () => {
    const out = await run({ rollouts: [rollout("completed", 1, "v3", "v2"), rollout("completed", 2, "v2", "v2")] });
    expect(out.named("WOULD DELETE")).toEqual(names("v1", "v4"));
  });

  it("keeps both ends of a rollout that has not finished", async () => {
    const out = await run({ rollouts: [rollout("progressing", 2, "v1", "v4"), rollout("completed", 1, "v3", "v2")] });
    expect(out.code).toBe(0);
    // v1 and v4 are the two ends; v3, from the finished rollout before them, is the one left to go.
    expect(out.named("WOULD DELETE")).toEqual(names("v3"));
    expect(out.text).toContain(`${JOBS}:v4  sha256:m-v4  built 2026-12-04 00:00Z  rolling out`);
  });

  it("deletes exactly what was on the list that was read, and prints the list first", async () => {
    const out = await deleteAfterReading();
    expect(out.removed).toEqual(names("v1", "v4"));
    expect(out.named("DELETE")).toEqual(names("v1", "v4"));
    expect(out.text).toContain("Deleted 2");
    expect(out.code).toBe(0);
  });

  it("stops at the first delete that fails and says how far it got", async () => {
    const tried: string[] = [];
    const list = await run();
    const out = await run({}, ["--delete", "--checked", "l"], {
      readFile: () => list.text,
      remove: (image: string) => { tried.push(image); throw new Error("refused"); },
    });
    expect(out.code).toBe(3);
    expect(tried).toEqual(names("v1"));
    expect(out.text).toContain("NAMED STOP [IMAGE_CLEANUP_DELETE] deleted 0 of 2");
  });

  it("deletes no more than was read when a deploy has added an image since", async () => {
    const out = await deleteAfterReading({ repos: { ...REPOS, [JOBS]: tags(1, 15) } });
    // v5 fell out of the newest ten after the list was read, so it stays.
    expect(out.removed).toEqual(names("v1", "v4"));
    expect(out.text).toContain(`${JOBS}:v5  sha256:m-v5  built 2026-12-05 00:00Z  not on the checked list`);
  });

  it("keeps an image that has since gained a tag nobody read", async () => {
    const out = await deleteAfterReading({ repos: { ...REPOS, [JOBS]: ["v0", ...tags(1, 14)] }, same: { v0: "v1" } });
    expect(out.removed).toEqual(names("v4"));
  });

  it.each<[string, World]>([
    ["an image on the delete side is gone", { repos: { ...REPOS, [JOBS]: tags(2, 14) } }],
    ["an image on the keep side is gone", { repos: { ...REPOS, [JOBS]: tags(1, 13) } }],
    ["a tag now names another image", { same: { v1: "v4" } }],
  ])("deletes nothing when %s since the list was read", async (_what, now) => {
    const out = await deleteAfterReading(now);
    refused(out);
    expect(out.text).toContain("shorter than the checked list");
  });

  it("deletes nothing without a whole list that was read", async () => {
    // A list must be named: a readable one lying about is not enough.
    const lying = { readFile: () => list.text };
    const list = await run();
    refused(await run({}, ["--delete"], lying));
    refused(await run({}, ["--delete", "list.txt"], lying));
    refused(await run({}, ["--delete", "--checked"], lying));
    refused(await run({}, ["--delete", "--checked", "nowhere"], { readFile: () => { throw new Error("no file"); } }));
    refused(await run({}, ["--delete", "--checked", "empty"], { readFile: () => "" }));
    refused(await deleteAfterReading({}, {}, (text) => text.split("\n").filter((l) => !l.includes(`${JOBS}:v9 `)).join("\n")));
  });

  const unreadable: Array<[string, World]> = [
    ["the applications are refused", { fail: (u) => (u.endsWith("/containers/applications") ? 403 : undefined) }],
    ["a rollout cannot be read", { fail: (u) => (u.endsWith("/rollouts") ? 500 : undefined) }],
    ["a rollout carries no date", { rollouts: [{ status: "completed" }] }],
    ["the second page of images fails", { fail: (u) => (u.includes("last=") ? 502 : undefined) }],
    ["one manifest fails", { fail: (u) => (u.endsWith("/manifests/v4") ? 500 : undefined) }],
    ["a build date is missing", { config: (tag) => (tag === "v3" ? {} : undefined) }],
    ["a manifest has no config", { manifest: (tag) => (tag === "v1" ? { manifests: [] } : undefined) }],
    ["an application names no image", { apps: [app("j", JOBS), APPS[1]] }],
    ["the image in use is not in the list", { apps: [app("j", JOBS, ref(JOBS, "v99")), APPS[1]] }],
    ["one of the two applications is not listed", { apps: [APPS[1]] }],
    ["no application is listed", { apps: [] }],
  ];
  it.each(unreadable)("lists and deletes nothing when %s", async (_what, world) => {
    refused(await run(world));
    refused(await deleteAfterReading(world));
  });

  it("leaves a whole repository alone when nothing in it is known to be in use", async () => {
    const out = await run({ repos: { ...REPOS, "boss-jobs-runner": tags(1, 11).map((t) => t.replace("v", "o")) } });
    expect(out.named("WOULD DELETE")).toEqual(names("v1", "v4"));
    expect(out.text).toContain("boss-jobs-runner:o1  sha256:m-o1  built 2026-12-01 00:00Z  nothing in this repository is known to be in use");
  });

  it("reads with her wrangler sign-in when asked, and never hands the general token to the delete", async () => {
    const signIn = (args: string[], env: Record<string, string>) => {
      expect(env.CLOUDFLARE_API_TOKEN).toBeUndefined();
      return JSON.stringify(args[1] === "auth" ? { type: "oauth", token: "mine" } : { accounts: [{ id: ACCOUNT }] });
    };
    const list = await run({}, ["--wrangler-sign-in"], { run: signIn });
    const out = await run({}, ["--wrangler-sign-in", "--delete", "--checked", "l"], { run: signIn, readFile: () => list.text });
    expect([...out.signedWith]).toEqual(["Bearer mine"]);
    expect(out.envs.map((e) => [e.CLOUDFLARE_API_TOKEN, e.CLOUDFLARE_ACCOUNT_ID])).toEqual([[undefined, ACCOUNT], [undefined, ACCOUNT]]);
    const two = () => JSON.stringify({ token: "mine", accounts: [{ id: "a" }, { id: "b" }] });
    refused(await run({}, ["--wrangler-sign-in"], { env: {}, run: two }));
    refused(await run({}, ["--wrangler-sign-in"], { env: {}, run: () => { throw new Error("signed out"); } }));
  });

  it("names the two applications the runner declares", () => {
    const toml = readFileSync("workers/jobs-runner/wrangler.toml", "utf8");
    const declared = [...toml.matchAll(/^class_name = "(\w+)"\nimage = /gm)].map((m) => `boss-jobs-runner-${m[1]!.toLowerCase()}`);
    expect(declared).toEqual(APPLICATIONS);
  });

  it("is run by the deploy in list-only mode", () => {
    const workflow = readFileSync(".github/workflows/jobs-runner-deploy.yml", "utf8");
    expect(workflow).toMatch(/run: node scripts\/ops\/image-cleanup\.mjs\n/);
    expect(workflow).not.toContain("--delete");
    expect(workflow).toContain('- "scripts/ops/image-cleanup.mjs"');
  });
});
