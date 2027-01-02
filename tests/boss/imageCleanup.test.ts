// Old container images are listed (and one day deleted) without ever touching one in use, and an unread
// answer deletes nothing. scripts/ops/image-cleanup.mjs against an invented Cloudflare account.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain Node script
import { main } from "../../scripts/ops/image-cleanup.mjs";

const ACCOUNT = "acct0000";
const JOBS = "boss-jobs-runner-jobrunner";
const AGENT = "boss-jobs-runner-agentrunner";
const ref = (repo: string, tag: string) => `registry.cloudflare.com/${ACCOUNT}/${repo}:${tag}`;

// v1 is the oldest; the job runner still runs v2, which is older than the newest three.
const REPOS: Record<string, string[]> = {
  [JOBS]: ["v1", "v2", "v3", "v4", "v5", "v6"],
  [AGENT]: ["a1"],
  "someone-elses-image": ["x1"],
};

interface World {
  fail?: (url: string) => number | undefined;
  apps?: unknown[];
  rollouts?: unknown[];
  manifest?: (tag: string) => unknown;
  config?: (tag: string) => unknown;
}

function cloudflare(world: World = {}) {
  const calls: string[] = [];
  const json = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers });
  const apps = world.apps ?? [
    { id: "j", configuration: { image: ref(JOBS, "v2") } },
    { id: "g", configuration: { image: ref(AGENT, "a1") } },
    { id: "o", configuration: { image: "docker.io/library/nginx:1" } },
  ];
  const fetchFn = async (input: string) => {
    const url = String(input);
    calls.push(url);
    const failed = world.fail?.(url);
    if (failed) return json({}, {}, failed);
    if (url.endsWith("/containers/applications")) return json({ success: true, result: apps });
    if (url.endsWith("/rollouts")) return json({ success: true, result: url.includes("/applications/j/") ? world.rollouts ?? [] : [] });
    if (url.endsWith("/credentials")) return json({ success: true, result: { password: "pw" } });
    if (url.includes("/v2/_catalog")) {
      const names = Object.keys(REPOS);
      // Two pages, so a reader that stops at the first misses most of the account.
      const second = url.includes("last=");
      const page = second ? names.slice(1) : names.slice(0, 1);
      return json({ repositories: Object.fromEntries(page.map((n) => [`${ACCOUNT}/${n}`, REPOS[n]])) },
        second ? {} : { link: `</v2/_catalog?tags=true&last=${JOBS}>; rel="next"` });
    }
    const manifest = url.match(/\/([^/]+)\/manifests\/([^/]+)$/);
    if (manifest) {
      const tag = manifest[2]!;
      return json(world.manifest?.(tag) ?? { config: { digest: `sha256:c-${tag}`, size: 10 }, layers: [{ digest: "sha256:base", size: 1e9 }, { digest: `sha256:l-${tag}`, size: 1e8 }] },
        { "docker-content-digest": `sha256:m-${tag}` });
    }
    const blob = url.match(/\/blobs\/sha256:c-(.+)$/);
    if (blob) return json(world.config?.(blob[1]!) ?? { created: `2026-12-${10 + Number(blob[1]!.slice(1))}T00:00:00Z` });
    return json({}, {}, 404);
  };
  return { fetchFn, calls };
}

async function run(world: World = {}, argv: string[] = []) {
  const { fetchFn, calls } = cloudflare(world);
  const lines: string[] = [];
  const removed: string[] = [];
  const code = await main({
    argv, fetchFn, calls,
    env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: "t" },
    log: (line: string) => lines.push(line),
    remove: (image: string) => { removed.push(image); },
  });
  const named = (word: string) => lines.filter((l) => l.startsWith(word)).map((l) => l.replace(word, "").trim().split("  ")[0]);
  return { code, lines, removed, calls, named, text: lines.join("\n") };
}

describe("old container images", () => {
  it("lists only, keeping the one in use and the newest three of each repository", async () => {
    const out = await run();
    expect(out.code).toBe(0);
    expect(out.removed).toEqual([]);
    expect(out.named("WOULD DELETE")).toEqual([`${JOBS}:v1`, `${JOBS}:v3`]);
    expect(out.named("KEEP")).toEqual([`${JOBS}:v2`, `${JOBS}:v4`, `${JOBS}:v5`, `${JOBS}:v6`, `${AGENT}:a1`]);
    expect(out.named("LEFT ALONE")).toEqual(["someone-elses-image"]);
    expect(out.text).toContain("LIST ONLY: nothing was deleted. 2 would go, freeing about 0.20 GB.");
    expect(out.text).toContain("1.70 GB of the 50.00 GB limit");
    expect(out.text).not.toContain(ACCOUNT);
  });

  it("keeps both ends of a rollout that has not finished", async () => {
    const rollouts = [
      { status: "progressing", current_configuration: { image: ref(JOBS, "v1") }, target_configuration: { image: ref(JOBS, "v3") } },
      { status: "completed", current_configuration: { image: ref(JOBS, "gone") }, target_configuration: {} },
    ];
    const out = await run({ rollouts });
    expect(out.code).toBe(0);
    expect(out.named("WOULD DELETE")).toEqual([]);
  });

  it("deletes exactly what it listed when told to, and nothing of anyone else's", async () => {
    const out = await run({}, ["--delete"]);
    expect(out.removed).toEqual([`${JOBS}:v1`, `${JOBS}:v3`]);
    expect(out.code).toBe(0);
  });

  const unreadable: Array<[string, World]> = [
    ["the applications are refused", { fail: (u) => (u.endsWith("/containers/applications") ? 403 : undefined) }],
    ["a rollout cannot be read", { fail: (u) => (u.endsWith("/rollouts") ? 500 : undefined) }],
    ["the second page of images fails", { fail: (u) => (u.includes("last=") ? 502 : undefined) }],
    ["one manifest fails", { fail: (u) => (u.endsWith("/manifests/v4") ? 500 : undefined) }],
    ["a build date is missing", { config: (tag) => (tag === "v3" ? {} : undefined) }],
    ["a manifest has no config", { manifest: (tag) => (tag === "v1" ? { manifests: [] } : undefined) }],
    ["an application names no image", { apps: [{ id: "j", configuration: {} }] }],
    ["the image in use is not in the list", { apps: [{ id: "j", configuration: { image: ref(JOBS, "v9") } }] }],
    ["no application uses any of these images", { apps: [] }],
  ];
  it.each(unreadable)("deletes nothing and says so when %s", async (_what, world) => {
    const out = await run(world, ["--delete"]);
    expect(out.removed).toEqual([]);
    expect(out.code).toBe(3);
    expect(out.lines).toHaveLength(1);
    expect(out.text).toMatch(/^NAMED STOP \[IMAGE_CLEANUP_UNREAD\] .+ Nothing was deleted\.$/);
  });

  it("leaves a whole repository alone when nothing in it is known to be in use", async () => {
    const out = await run({ apps: [{ id: "g", configuration: { image: ref(AGENT, "a1") } }] }, ["--delete"]);
    expect(out.removed).toEqual([]);
    expect(out.text).toContain("nothing in this repository is known to be in use");
  });

  it("is run by the deploy in list-only mode", () => {
    const workflow = readFileSync(".github/workflows/jobs-runner-deploy.yml", "utf8");
    expect(workflow).toMatch(/run: node scripts\/ops\/image-cleanup\.mjs\n/);
    expect(workflow).not.toContain("--delete");
    expect(workflow).toContain('- "scripts/ops/image-cleanup.mjs"');
  });
});
