#!/usr/bin/env node
// Old container images, cleared before the account's 50 GB image limit. Every deploy of the jobs runner
// pushes a new image and nothing else removes one. Runs after the deploy in jobs-runner-deploy.yml.
//
// LIST ONLY unless --delete is passed, and the workflow never passes it. Deleting is a run by hand:
//   node scripts/ops/image-cleanup.mjs --wrangler-sign-in > list.txt        (the list, read it)
//   node scripts/ops/image-cleanup.mjs --wrangler-sign-in --delete --checked list.txt
//
// Her ask (2 Jan 2027): delete the old backup copies, keeping the newest 10 of each kind plus anything in
// use. Kept: the image each container application runs, the one it ran before, both sides of a rollout
// that has not finished, and the newest 10 of each repository. Cloudflare says a Worker rolled back to a
// version whose image is gone will fail, and gives no way to ask which image an old version runs, so the
// list says so. Only this runner's repositories are touched, and only images.
//
// Nothing is deleted when anything cannot be read, when one of the runner's two applications is missing,
// or when the registry no longer lists every image on the checked list.
// https://developers.cloudflare.com/containers/guides/image-management/
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const KEEP_NEWEST = 10;
export const LIMIT_BYTES = 50e9;
export const WARN_BYTES = 40e9;
const API = "https://api.cloudflare.com/client/v4";
const REGISTRY = "registry.cloudflare.com";
const OWNED = /^boss-jobs-runner(-|$)/;
/** The two container applications workers/jobs-runner/wrangler.toml declares. Without both, the in-use list is short. */
export const APPLICATIONS = ["boss-jobs-runner-jobrunner", "boss-jobs-runner-agentrunner"];
export const ROLLBACK_NOTE = "ROLLBACK: Cloudflare does not say which image an older Worker version runs. Rolling the Worker back to a version whose image is on the delete list will fail.";
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const MANIFESTS = "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json";
const OVER = new Set(["completed", "reverted", "replaced"]);

class Unreadable extends Error {}

/** An application's image as {repo, tag, digest} in this account's registry, or null when it lives elsewhere. */
export function parseImage(ref, account) {
  if (typeof ref !== "string" || !ref) throw new Unreadable("a container application names no image");
  let path = ref;
  const first = ref.split("/")[0];
  if (ref.includes("/") && /[.:]/.test(first)) {
    if (first !== REGISTRY) return null;
    path = ref.slice(first.length + 1);
  }
  if (path.startsWith(`${account}/`)) path = path.slice(account.length + 1);
  const [named, digest] = path.split("@");
  const [repo, tag] = named.split(":");
  if (!repo || (!tag && !digest)) throw new Unreadable("a container application names an image with no tag or digest");
  return { repo, tag, digest };
}

/** repos: [{repo, images: [{tag, digest, created}]}]; inUse: parsed refs. What is kept and why, and what would go. */
export function planCleanup({ repos, inUse }) {
  const keep = [];
  const remove = [];
  for (const { repo, images } of repos) {
    const used = new Map();
    for (const ref of inUse.filter((r) => r.repo === repo)) {
      const found = images.find((i) => (ref.digest ? i.digest === ref.digest : i.tag === ref.tag));
      if (!found) throw new Unreadable(`an application uses an image of ${repo} that the registry did not list`);
      if (!used.has(found.digest) || ref.why === "in use") used.set(found.digest, ref.why);
    }
    const newest = new Set([...new Map(images.map((i) => [i.digest, i.created])).entries()]
      .sort((a, b) => b[1] - a[1]).slice(0, KEEP_NEWEST).map(([digest]) => digest));
    for (const image of images) {
      const why = used.get(image.digest) ? used.get(image.digest)
        : newest.has(image.digest) ? `one of the newest ${KEEP_NEWEST}`
          : used.size === 0 ? "nothing in this repository is known to be in use"
            : null;
      if (why) keep.push({ repo, ...image, why });
      else remove.push({ repo, ...image });
    }
  }
  if (repos.length && !repos.some(({ repo }) => inUse.some((r) => r.repo === repo))) {
    throw new Unreadable("no container application names any of this runner's images");
  }
  return { keep, remove };
}

async function read({ account, token, fetchFn }) {
  const answer = async (what, url, init) => {
    let res;
    try {
      res = await fetchFn(url, init);
    } catch {
      throw new Unreadable(`${what} could not be reached`);
    }
    if (!res.ok) throw new Unreadable(`${what} answered ${res.status}`);
    let body;
    try {
      body = await res.json();
    } catch {
      throw new Unreadable(`${what} sent something unreadable`);
    }
    return { res, body };
  };
  const cloudflare = async (what, path, init = {}) => {
    const { body } = await answer(what, `${API}/accounts/${account}/containers${path}`, {
      ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    });
    if (body?.success !== true) throw new Unreadable(`${what} was refused`);
    return body.result;
  };

  const apps = await cloudflare("the list of container applications", "/applications");
  if (!Array.isArray(apps)) throw new Unreadable("the list of container applications is not a list");
  const inUse = [];
  const use = (ref, why) => {
    const parsed = parseImage(ref, account);
    if (parsed) inUse.push({ ...parsed, why });
  };
  for (const name of APPLICATIONS) {
    const app = apps.find((a) => a?.name === name);
    if (!app || !parseImage(app.configuration?.image, account)) {
      throw new Unreadable(`the list of applications is shorter than expected: ${name} is missing or runs no image from this registry`);
    }
  }
  for (const app of apps) {
    const live = app?.configuration?.image;
    use(live, "in use");
    const rollouts = await cloudflare("an application's rollouts", `/applications/${app.id}/rollouts`);
    if (!Array.isArray(rollouts)) throw new Unreadable("an application's rollouts are not a list");
    if (rollouts.some((r) => !Number.isFinite(Date.parse(r?.created_at)))) throw new Unreadable("a rollout carries no date");
    const newestFirst = [...rollouts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    for (const rollout of newestFirst.filter((r) => !OVER.has(r.status))) {
      for (const side of [rollout.current_configuration, rollout.target_configuration]) {
        if (side?.image) use(side.image, "rolling out");
      }
    }
    // The image it ran before this one: a later rollout that changed only settings names the live one on both sides.
    const before = newestFirst.map((r) => r.current_configuration?.image).find((image) => image && image !== live);
    if (before) use(before, "ran before this one");
  }

  const credentials = await cloudflare("the registry sign-in", `/registries/${REGISTRY}/credentials`, {
    method: "POST", body: JSON.stringify({ expiration_minutes: 15, permissions: ["pull"] }),
  });
  if (!credentials?.password) throw new Unreadable("the registry sign-in came back empty");
  const basic = `Basic ${Buffer.from(`v1:${credentials.password}`).toString("base64")}`;

  const catalog = `https://${REGISTRY}/v2/_catalog?tags=true`;
  const listed = new Map();
  const seen = new Set();
  for (let url = catalog; url;) {
    if (seen.has(url)) throw new Unreadable("the registry's list of images never ends");
    seen.add(url);
    const { res, body } = await answer("the registry's list of images", url, { headers: { authorization: basic } });
    if (!body?.repositories || typeof body.repositories !== "object") throw new Unreadable("the registry's list of images is empty of repositories");
    for (const [name, tags] of Object.entries(body.repositories)) {
      const repo = name.replace(/^\/+/, "").replace(`${account}/`, "");
      listed.set(repo, new Set([...(listed.get(repo) ?? []), ...(tags ?? [])]));
    }
    const link = res.headers.get("link");
    if (!link || !/rel\s*=\s*"?next"?/i.test(link)) break;
    const query = new URL(link.match(/<([^>]+)>/)?.[1] ?? link.split(";")[0], url).searchParams;
    if (!query.get("last") && !query.get("page_token")) throw new Unreadable("the registry's next page has no cursor");
    const next = new URL(catalog);
    for (const [key, value] of query) next.searchParams.set(key, value);
    url = next.href;
  }

  const repos = [];
  const others = [];
  const sizes = new Map();
  for (const [repo, tags] of listed) {
    if (!OWNED.test(repo)) {
      others.push(repo);
      continue;
    }
    const images = [];
    for (const tag of [...tags].filter((t) => TAG.test(t))) {
      const base = `https://${REGISTRY}/v2/${account}/${repo}`;
      const { res, body } = await answer(`the manifest of ${repo}:${tag}`, `${base}/manifests/${tag}`, { headers: { authorization: basic, accept: MANIFESTS } });
      const digest = res.headers.get("docker-content-digest");
      if (!digest || !body?.config?.digest || !Array.isArray(body.layers)) throw new Unreadable(`the manifest of ${repo}:${tag} is missing its digest or layers`);
      const { body: config } = await answer(`the build date of ${repo}:${tag}`, `${base}/blobs/${body.config.digest}`, { headers: { authorization: basic } });
      const created = Date.parse(config?.created);
      if (!Number.isFinite(created)) throw new Unreadable(`the build date of ${repo}:${tag} is missing`);
      const blobs = [body.config, ...body.layers];
      for (const blob of blobs) sizes.set(blob.digest, Number(blob.size) || 0);
      images.push({ tag, digest, created, blobs: blobs.map((b) => b.digest) });
    }
    if (images.length) repos.push({ repo, images });
  }
  return { repos, inUse, others, sizes };
}

const gb = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;

const short = (digest) => digest.slice(0, "sha256:".length + 12);
const ROW = /^(KEEP|WOULD DELETE)\s+(\S+):(\S+)\s+(sha256:\S+)\s+built /;

/** The list a person read, as this script printed it. A file that is cut off or is something else is refused. */
export function readChecked(text) {
  const total = Number(/^(\d+) images of this runner hold /m.exec(text)?.[1]);
  const rows = text.split("\n").map((line) => ROW.exec(line)).filter(Boolean)
    .map(([, mark, repo, tag, digest]) => ({ repo, tag, digest, goes: mark === "WOULD DELETE" }));
  if (!total || rows.length !== total) throw new Unreadable("the checked list is not a whole list printed by this script");
  return rows;
}

/** What is on the checked list and in today's plan. Every image on the list must still be there. */
export function onlyChecked(plan, checked) {
  const now = [...plan.keep, ...plan.remove];
  const key = (i) => `${i.repo}:${i.tag}@${short(i.digest)}`;
  const listed = new Set(now.map(key));
  const gone = checked.filter((row) => !listed.has(key(row)));
  if (gone.length) {
    throw new Unreadable(`the registry is shorter than the checked list: ${gone.length} of its images are gone or changed (first ${gone[0].repo}:${gone[0].tag}). Make a new list and read it`);
  }
  const approved = new Set(checked.filter((row) => row.goes).map(key));
  // A digest goes only when every tag that names it was approved.
  const held = new Set(plan.remove.filter((i) => !approved.has(key(i))).map((i) => `${i.repo}@${i.digest}`));
  return {
    keep: [...plan.keep, ...plan.remove.filter((i) => held.has(`${i.repo}@${i.digest}`)).map((i) => ({ ...i, why: "not on the checked list" }))],
    remove: plan.remove.filter((i) => !held.has(`${i.repo}@${i.digest}`)),
  };
}

/** Her Mac's wrangler sign-in: the vault's general token answers 403 to the containers read. */
function wranglerSignIn(env, run) {
  const own = { ...env };
  delete own.CLOUDFLARE_API_TOKEN;
  const ask = (...args) => JSON.parse(run(["wrangler", ...args, "--json"], own));
  let token, accounts;
  try {
    token = ask("auth", "token").token;
    accounts = own.CLOUDFLARE_ACCOUNT_ID ? [{ id: own.CLOUDFLARE_ACCOUNT_ID }] : ask("whoami").accounts;
  } catch {
    throw new Unreadable("the wrangler sign-in could not be read");
  }
  if (!token || accounts?.length !== 1) throw new Unreadable("the wrangler sign-in names no token, or not exactly one account");
  return { ...own, CLOUDFLARE_ACCOUNT_ID: accounts[0].id, token };
}

const npx = (args, env) => execFileSync("npx", args, { env, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }).toString();

/** Exit code: 0 listed (or deleted), 3 something could not be read or deleted, or the delete was refused. */
export async function main({
  argv = process.argv.slice(2), env = process.env, fetchFn = fetch, log = console.log, run = npx,
  readFile = (path) => readFileSync(path, "utf8"),
  remove = (image, as) => run(["wrangler", "containers", "images", "delete", image, "--skip-confirmation"], as),
} = {}) {
  const really = argv.includes("--delete");
  let state, plan, as = env;
  try {
    let checked;
    if (really) {
      const path = argv[argv.indexOf("--checked") + 1];
      if (!argv.includes("--checked") || !path) throw new Unreadable("deleting needs --checked <the list that was read>");
      let text;
      try {
        text = readFile(path);
      } catch {
        throw new Unreadable("the checked list could not be opened");
      }
      checked = readChecked(text);
    }
    let token = env.CLOUDFLARE_API_TOKEN;
    if (argv.includes("--wrangler-sign-in")) {
      ({ token, ...as } = wranglerSignIn(env, run));
    }
    const account = as.CLOUDFLARE_ACCOUNT_ID;
    if (!account || !token) throw new Unreadable("the Cloudflare account or token is missing");
    state = await read({ account, token, fetchFn });
    plan = planCleanup(state);
    if (checked) plan = onlyChecked(plan, checked);
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    log(`NAMED STOP [IMAGE_CLEANUP_UNREAD] ${error.message}. Nothing was deleted.`);
    return 3;
  }
  const size = (images) => new Set(images.flatMap((i) => i.blobs));
  const total = (digests) => [...digests].reduce((sum, d) => sum + state.sizes.get(d), 0);
  const all = total(size([...plan.keep, ...plan.remove]));
  const kept = size(plan.keep);
  const freed = total([...size(plan.remove)].filter((d) => !kept.has(d)));
  const day = (image) => new Date(image.created).toISOString().slice(0, 16).replace("T", " ");
  const lines = [
    `${plan.keep.length + plan.remove.length} images of this runner hold ${gb(all)} of the ${gb(LIMIT_BYTES)} limit (a shared layer counted once).`,
    ...plan.keep.map((i) => `KEEP   ${i.repo}:${i.tag}  ${short(i.digest)}  built ${day(i)}Z  ${i.why}`),
    ...plan.remove.map((i) => `${really ? "DELETE" : "WOULD DELETE"}  ${i.repo}:${i.tag}  ${short(i.digest)}  built ${day(i)}Z`),
    ...state.others.map((repo) => `LEFT ALONE  ${repo}  not this runner's`),
    ROLLBACK_NOTE,
  ];
  if (all >= WARN_BYTES) lines.push(`::warning::IMAGES_NEAR_LIMIT this runner's images hold ${gb(all)} of ${gb(LIMIT_BYTES)}`);
  let code = 0;
  if (!really) {
    lines.push(`LIST ONLY: nothing was deleted. ${plan.remove.length} would go, freeing about ${gb(freed)}.`);
  } else {
    let done = 0;
    try {
      for (const image of plan.remove) {
        await remove(`${image.repo}:${image.tag}`, as);
        done += 1;
      }
      lines.push(`Deleted ${done}, freeing about ${gb(freed)}.`);
    } catch {
      lines.push(`NAMED STOP [IMAGE_CLEANUP_DELETE] deleted ${done} of ${plan.remove.length}, then a delete failed; the rest were left.`);
      code = 3;
    }
  }
  for (const line of lines) log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `\`\`\`\n${lines.join("\n")}\n\`\`\`\n`);
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
