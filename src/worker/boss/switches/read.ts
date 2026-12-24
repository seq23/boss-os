/**
 * THE HOURLY READ BEHIND "ON AND OFF" (23 Dec 2026). It looks where each job actually runs and writes what it
 * saw to `switch_reads`. It only READS: it never enables, disables, edits a queue or calls a model.
 *
 * A place that cannot be read keeps its old rows, which age past two hours and show "Not checked". Nothing here
 * ever writes "off" for something it did not see: a failed list, a refused key or an empty answer is a named
 * error on the reader's own row, never a row per job.
 *
 * Read here: GitHub (workflow states, plus timed workflows the Schedule does not list), Buffer (waiting posts and
 * drafts per channel) and the pin feeds. Her Mac and the Cloudflare timers report themselves (routes/switches.ts).
 *
 * Docs: https://docs.github.com/en/rest/actions/workflows and https://developers.buffer.com/reference.html
 */
import { parse as parseYaml } from "yaml";
import schedule from "../../../shared/boss/schedule/manifest.json" with { type: "json" };
import socialMap from "../../../shared/boss/socialMap/manifest.json" with { type: "json" };
import { newestPubDate } from "../../../shared/boss/switches/feeds.mjs";
import { POSTER_CHECKS, SAID } from "../../../shared/boss/switches/posting.mjs";
import { GLOBAL_MODE, readSettings, settingsFiles, settingsReadKey } from "../../../shared/boss/switches/pages.mjs";
import type { Env } from "../env";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const OWNER = "seq23";
const GITHUB = "https://api.github.com";
const BUFFER = "https://api.buffer.com";
/** The hourly tick can arrive early or twice; a read younger than this is not repeated. */
const EVERY_MS = 55 * 60_000;
/** Workflow files opened per run to learn whether they have a timer (each answer is kept for a day). */
const MAX_FILES_PER_RUN = 120;
const DAY_MS = 86_400_000;

/** Every Buffer account this page knows: its key, its name, the business it posts for and whose it is. */
export const BUFFER_ACCOUNTS = Object.freeze([
  { env: "BUFFER_ACCESS_TOKEN", label: "Porch & Party", business: "porch-and-party", owner: "yours" },
  { env: "BUFFER_APPROVALPREP_ACCESS_TOKEN", label: "ApprovalPrep", business: "approvalprep", owner: "yours" },
  { env: "BUFFER_BRANDS_ACCESS_TOKEN", label: "Spry brands", business: "spry", owner: "yours" },
  { env: "BUFFER_PEACEBESTILL_ACCESS_TOKEN", label: "Peace Be Still", business: "peace-be-still", owner: "yours" },
  { env: "BUFFER_API_KEY_CAMILLE_ROSE", label: "Camille Rose", business: "Creator studios", owner: "friends" },
  { env: "BUFFER_API_KEY_MARCUS_VALE", label: "Marcus Vale", business: "Creator studios", owner: "friends" },
  { env: "BUFFER_API_KEY_MAYA_REYES", label: "Maya Reyes", business: "Creator studios", owner: "friends" },
  { env: "BUFFER_API_KEY_NIA_BROOKS", label: "Nia Brooks", business: "Creator studios", owner: "friends" },
] as const);

const errorWords = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 160);

export function switchStore(db: D1Database, now: number) {
  const put = (key: string, value: unknown) =>
    db.prepare(`INSERT INTO switch_reads (key, value, read_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, read_at = excluded.read_at`)
      .bind(key, JSON.stringify(value), now);
  const get = async (key: string) => {
    const r = await db.prepare(`SELECT value, read_at FROM switch_reads WHERE key = ?`).bind(key).first<{ value: string; read_at: number }>();
    return r ? { v: JSON.parse(r.value) as any, at: r.read_at } : null;
  };
  const keys = async (prefix: string) => {
    const { results } = await db.prepare(`SELECT key, value, read_at FROM switch_reads WHERE key >= ? AND key < ?`)
      .bind(prefix, `${prefix}\uffff`).all<{ key: string; value: string; read_at: number }>();
    return (results ?? []).map((r) => ({ key: r.key, v: JSON.parse(r.value) as any, at: r.read_at }));
  };
  const drop = (key: string) => db.prepare(`DELETE FROM switch_reads WHERE key = ?`).bind(key);
  /** The reader's own row. `ok_at` is the last time this place answered in full. */
  const report = async (name: string, error: string | null) => {
    const before = await get(`reader:${name}`);
    await put(`reader:${name}`, { ok: !error, error, ok_at: error ? before?.v?.ok_at ?? null : now }).run();
  };
  return { put, get, keys, drop, report };
}

type Store = ReturnType<typeof switchStore>;

/** Does this workflow file start itself (a timer or another system)? A file that cannot be parsed counts as yes. */
export function startsItself(source: string): boolean {
  try {
    const on = (parseYaml(source) as { on?: unknown } | null)?.on;
    const names = typeof on === "string" ? [on] : Array.isArray(on) ? on : Object.keys((on as object) ?? {});
    return names.includes("schedule") || names.includes("repository_dispatch");
  } catch {
    return true;
  }
}

/** `off`, `slow` or `normal`; anything else was not read. */
function globalMode(text: string): string | null {
  try {
    const mode = (JSON.parse(text) as { mode?: unknown }).mode;
    return typeof mode === "string" && ["off", "slow", "normal"].includes(mode) ? mode : null;
  } catch {
    return null;
  }
}

async function readGitHub(env: Env, db: D1Database, s: Store, now: number, fetchImpl: Fetch): Promise<string | null> {
  const token = env.GITHUB_SEQ23_PAT;
  if (!token) return "The GitHub key is not set.";
  const gh = async (path: string, accept = "application/vnd.github+json") => {
    const res = await fetchImpl(`${GITHUB}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept, "x-github-api-version": "2022-11-28", "user-agent": "boss-os-switches" },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return res;
  };

  const repos: string[] = [];
  const answered = new Set<string>();
  for (let page = 1; page <= 5; page++) {
    const batch = (await (await gh(`/user/repos?per_page=100&affiliation=owner&page=${page}`)).json()) as { name: string; archived?: boolean; owner?: { login?: string } }[];
    for (const r of batch) {
      if (r.owner?.login !== OWNER) continue;
      answered.add(r.name);
      if (!r.archived) repos.push(r.name);
    }
    if (batch.length < 100) break;
  }
  if (!repos.length) return "GitHub listed no repos.";

  /** Every workflow file the Schedule names, by repo. */
  const listed = new Map<string, Set<string>>();
  for (const row of (schedule as { rows: { trigger?: { repo?: string; file?: string } }[] }).rows) {
    const { repo, file } = row.trigger ?? {};
    if (!repo || !file?.startsWith(".github/workflows/")) continue;
    if (!listed.has(repo)) listed.set(repo, new Set());
    listed.get(repo)!.add(file);
  }

  // A repo the Schedule names that the key was never given is missing from the list, not refused: name it.
  const failed: string[] = [...listed.keys()].filter((repo) => !answered.has(repo));
  let seen = 0;
  let opened = 0;
  let pending = 0;
  // Read once, not once per workflow: D1 allows 1,000 queries for the whole hourly run, and every lane shares them.
  const timedRows = new Map((await s.keys("timed:")).map((r) => [r.key, r]));
  const oldUnlisted = await s.keys("unlisted:");
  for (const repo of repos) {
    let contents: Promise<boolean> | null = null;
    let workflows: { name: string; path: string; state: string }[] = [];
    try {
      for (let page = 1; page <= 5; page++) {
        const body = (await (await gh(`/repos/${OWNER}/${repo}/actions/workflows?per_page=100&page=${page}`)).json()) as { total_count: number; workflows: typeof workflows };
        workflows.push(...body.workflows);
        if (body.workflows.length < 100) break;
      }
    } catch {
      failed.push(repo);
      continue;
    }
    workflows = workflows.filter((w) => w.path.startsWith(".github/workflows/"));
    seen += workflows.length;
    const writes = workflows.map((w) => s.put(`gh:${repo}/${w.path}`, { state: w.state }));
    for (const file of listed.get(repo) ?? []) {
      if (!workflows.some((w) => w.path === file)) writes.push(s.put(`gh:${repo}/${file}`, { state: "not_found" }));
    }

    const unlisted = new Set<string>();
    for (const w of workflows) {
      // The Schedule's own files are opened whenever they are due: their timer is part of their on or off.
      // The cap is for the rest, so a repo full of other jobs never leaves one of these unread.
      const own = listed.get(repo)?.has(w.path) ?? false;
      const id = `${repo}/${w.path}`;
      let timed: { v: any; at: number } | null = timedRows.get(`timed:${id}`) ?? null;
      if ((!timed || now - timed.at > DAY_MS) && (own || opened < MAX_FILES_PER_RUN)) {
        if (!own) opened++;
        try {
          const source = await (await gh(`/repos/${OWNER}/${repo}/contents/${w.path}`, "application/vnd.github.raw+json")).text();
          timed = { v: { timed: startsItself(source) }, at: now };
          writes.push(s.put(`timed:${id}`, timed.v));
        } catch (err) {
          // GitHub still lists a workflow whose file is gone from the default branch, and a timer only runs from
          // there, so it cannot start itself. Only when this repo's files can be read at all: a 404 to a key that
          // may not read them means nothing. Anything else is not opened, asked again next hour.
          contents ??= gh(`/repos/${OWNER}/${repo}/contents`).then(() => true, () => false);
          if ((err as Error).message === "GitHub answered 404" && (await contents)) {
            timed = { v: { timed: false }, at: now };
            writes.push(s.put(`timed:${id}`, timed.v));
          }
        }
      }
      if (own) continue;
      if (!timed) pending++;
      if (timed?.v?.timed) {
        unlisted.add(`unlisted:${id}`);
        writes.push(s.put(`unlisted:${id}`, { name: w.name, repo, state: w.state }));
      }
    }
    for (const old of oldUnlisted) if (old.key.startsWith(`unlisted:${repo}/`) && !unlisted.has(old.key)) writes.push(s.drop(old.key));
    if (writes.length) await db.batch(writes);
  }
  // The search engines' own settings: an engine its file turns off adds no pages, whatever its workflow says.
  // A file that could not be fetched keeps its last read, which goes stale; one that cannot be parsed is not read.
  for (const { repo, file } of [...settingsFiles(), GLOBAL_MODE]) {
    if (!answered.has(repo)) continue;
    try {
      const text = await (await gh(`/repos/${OWNER}/${repo}/contents/${file}`, "application/vnd.github.raw+json")).text();
      await s.put(settingsReadKey(repo, file), file === GLOBAL_MODE.file ? { mode: globalMode(text) } : { sites: readSettings(text) }).run();
    } catch {
      failed.push(`${repo}/${file}`);
    }
  }
  // Files not opened yet (the cap, or a failed open): until there are none, the count of unlisted jobs is partial.
  await s.put("pending:github", { n: pending }).run();
  if (!seen) return "GitHub listed no jobs.";
  return failed.length ? `Could not read ${failed.join(", ")}.` : null;
}

async function readBuffer(env: Env, db: D1Database, s: Store, fetchImpl: Fetch): Promise<string | null> {
  const failed: string[] = [];
  let missing = 0;
  const stored = await s.keys("buffer:");
  // How each account's own read went: the page shows Not checked for one that did not answer, never an empty queue.
  const account_read = (env_name: string, why: "ok" | "no_key" | "failed") => s.put(`bufacct:${env_name}`, { why });
  for (const account of BUFFER_ACCOUNTS) {
    const token = (env as unknown as Record<string, string | undefined>)[account.env];
    if (!token) {
      missing++;
      failed.push(`${account.label} (no key)`);
      await account_read(account.env, "no_key").run();
      continue;
    }
    const ask = async (query: string, variables?: unknown) => {
      const res = await fetchImpl(BUFFER, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ query, variables }),
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => null)) as { data?: any; errors?: unknown[] } | null;
      // A partial answer is not an answer: a queue half read would show as emptier than it is.
      if (!res.ok || !body?.data || body.errors?.length) throw new Error(`Buffer answered ${res.status}`);
      return body.data;
    };
    try {
      const orgs = (await ask(`query{account{organizations{id}}}`)).account.organizations as { id: string }[];
      // An account with a key has an organization: none listed is a failed read, never "no queues".
      if (!orgs.length) throw new Error("Buffer listed no organization");
      const channels: Record<string, unknown>[] = [];
      const ids = new Set<string>();
      for (const org of orgs) {
        const list = (await ask(`query($i:ChannelsInput!){channels(input:$i){id name service isQueuePaused}}`, { i: { organizationId: org.id } }))
          .channels as { id: string; name: string; service: string; isQueuePaused: boolean }[];
        const waiting = new Map<string, { scheduled: number; drafts: number }>();
        let after: string | null = null;
        let more = true;
        for (let page = 0; more; page++) {
          if (page >= 20) throw new Error("Buffer's list did not end");
          const posts: { edges: { node: { channelId: string; status: string } }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } = (await ask(
            `query($i:PostsInput!,$after:String){posts(first:100,after:$after,input:$i){edges{node{channelId status}} pageInfo{hasNextPage endCursor}}}`,
            { after, i: { organizationId: org.id, filter: { status: ["scheduled", "draft"] } } },
          )).posts;
          for (const { node } of posts.edges) {
            const c = waiting.get(node.channelId) ?? { scheduled: 0, drafts: 0 };
            if (node.status === "draft") c.drafts++; else c.scheduled++;
            waiting.set(node.channelId, c);
          }
          more = posts.pageInfo.hasNextPage;
          after = posts.pageInfo.endCursor;
        }
        for (const c of list) {
          ids.add(`buffer:${c.id}`);
          channels.push({
            key: `buffer:${c.id}`, from: account.env, business: account.business, owner: account.owner,
            service: c.service, name: c.name, paused: c.isQueuePaused,
            ...(waiting.get(c.id) ?? { scheduled: 0, drafts: 0 }),
          });
        }
      }
      const writes = channels.map(({ key, ...v }) => s.put(key as string, v));
      for (const old of stored) if (old.v.from === account.env && !ids.has(old.key)) writes.push(s.drop(old.key));
      await db.batch([...writes, account_read(account.env, "ok")]);
    } catch (err) {
      failed.push(`${account.label} (${errorWords(err)})`);
      await account_read(account.env, "failed").run();
    }
  }
  if (missing === BUFFER_ACCOUNTS.length) return "The Buffer keys are not on the server yet.";
  return failed.length ? `Could not read ${failed.join("; ")}.` : null;
}

/** What a sender's answer says about the stop switch, or null when it says nothing. */
const saidBy = (res: Response): string | null => {
  const said = res.headers.get("x-posting-switch");
  return said !== null && SAID.includes(said) ? said : null;
};

/** The senders that answer on their own site. One that does not answer keeps its last read, which goes stale. */
async function readPosters(db: D1Database, s: Store, fetchImpl: Fetch): Promise<string | null> {
  const failed: string[] = [];
  const writes: D1PreparedStatement[] = [];
  for (const poster of POSTER_CHECKS) {
    try {
      const res = await fetchImpl(poster.url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
      const said = res.ok ? saidBy(res) : null;
      if (!said) throw new Error(res.ok ? "no switch header" : `answered ${res.status}`);
      writes.push(s.put(`poster:${poster.name}`, { switch: said }));
    } catch (err) {
      failed.push(`${poster.label} (${errorWords(err)})`);
    }
  }
  if (writes.length) await db.batch(writes);
  return failed.length ? `Could not read ${failed.join("; ")}.` : null;
}

async function readPins(db: D1Database, s: Store, now: number, fetchImpl: Fetch): Promise<string | null> {
  const failed: string[] = [];
  const writes: D1PreparedStatement[] = [];
  let read = 0;
  // Typed by the Social Map file itself (no cast): a renamed or missing key fails the typecheck.
  for (const row of socialMap.rows) {
    const check = row.posts.check;
    if (check?.kind !== "feed") continue;
    for (const feed of check.feeds ?? []) {
      try {
        const res = await fetchImpl(feed, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`answered ${res.status}`);
        const newest = newestPubDate(await res.text());
        read++;
        // The feed says whether it obeys the stop switch right now (shared/boss/switches/posting.mjs).
        const said = saidBy(res);
        writes.push(s.put(`pin:${feed}`, {
          ...(said ? { switch: said } : {}),
          name: feed.replace(/^https:\/\//, ""),
          business: row.business,
          listed_paused: row.status === "paused",
          recent: newest !== null && now - newest <= (check.max_age_days ?? 3) * DAY_MS,
          last: newest === null ? null : new Date(newest).toISOString().slice(0, 10),
        }));
      } catch (err) {
        failed.push(`${feed} (${errorWords(err)})`);
      }
    }
  }
  if (writes.length) await db.batch(writes);
  if (failed.length) return `Could not read ${failed.join("; ")}.`;
  return read ? null : "No pin feed was read.";
}

/** The hourly read. One place failing never stops the others. */
export async function readSwitches(env: Env, now = Date.now(), fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<{ ran: boolean; errors: Record<string, string> }> {
  const db = env.DB;
  const s = switchStore(db, now);
  const last = await s.get("worker");
  if (last && now - last.at < EVERY_MS) return { ran: false, errors: {} };
  await s.put("worker", { ok: true }).run();

  const errors: Record<string, string> = {};
  const places: [string, () => Promise<string | null>][] = [
    ["github", () => readGitHub(env, db, s, now, fetchImpl)],
    ["buffer", () => readBuffer(env, db, s, fetchImpl)],
    ["pins", () => readPins(db, s, now, fetchImpl)],
    ["posters", () => readPosters(db, s, fetchImpl)],
  ];
  for (const [name, run] of places) {
    let error: string | null;
    try {
      error = await run();
    } catch (err) {
      error = errorWords(err);
    }
    if (error) errors[name] = error;
    await s.report(name, error);
  }
  return { ran: true, errors };
}
