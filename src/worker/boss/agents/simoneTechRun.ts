/**
 * THE TECH DOOR'S RUN SIDE (26 Dec 2026): what a repair turn may touch, how a try is counted, and who says DONE.
 * DONE comes from what the Worker reads on GitHub itself; a model's words never set it, and the runner's report carries
 * a PR number and nothing else. The file carries the `simone` prefix so the draft walls cover it.
 *
 * WHO LANDS IT: a West Peek repository's PR is Wren's to land, so DONE is that PR open and green. In any other
 * repository DONE needs it merged. A PR that touches a held file (techHeld) is CANNOT with that PR, for a person.
 *
 * A TRY is reserved when a run takes the request (a run that dies still counts). It is given back when nothing failed:
 * no model lane, or a PR still waiting on GitHub. A waiting PR is rechecked here with no model turn.
 */
import type { Env } from "../env";
import { sha256Hex } from "../lib/id";
import { WEST_PEEK_REPOS } from "../../../shared/boss/grid.mjs";
import { TECH_NOT_HERS, techHeld } from "../../../shared/boss/techDoor.mjs";
import type { TechAnswer, TechRequest } from "./simoneTech";

export const TECH_TRIES = 3;
export const TECH_WAIT_MS = 30 * 60_000;
/** A stop that waits for a model's room to come back, not a failure of the fix. Machine codes only. */
export const LANE_OUT = /LIMIT|LANE|NO_MODEL|MAC_ONLY|UNAVAILABLE/;

interface Stored { tech: TechRequest; tech_tries?: number; tech_pr?: number; tech_wait?: string; tech_after?: number; tech_answer?: TechAnswer }
interface Row { id: string; input: string; attempts: number; status: string }
type Verdict = { kind: "done" | "wait" | "failed" | "cannot"; why: string; head?: string };

const TECH = `json_extract(input, '$.source') = 'tech_request'`;
const COLUMNS = `SELECT id, input, COALESCE(attempts, 0) AS attempts, status FROM tasks`;
const read = (row: Row) => JSON.parse(row.input) as Stored & Record<string, unknown>;

/** Writes only over the row as it was read: a newer claim or answer wins. */
async function put(env: Env, row: Row, status: "queued" | "done" | "failed", input: object, code: string | null, now: number) {
  const ended = Number(status !== "queued");
  const written = await env.DB.prepare(
    `UPDATE tasks SET status = ?, started_at = CASE WHEN ? = 1 THEN started_at ELSE NULL END, finished_at = ?, error = ?, input = ?
      WHERE id = ? AND COALESCE(attempts, 0) = ? AND status = ? AND ${TECH}`,
  ).bind(status, ended, ended ? now : null, code, JSON.stringify(input), row.id, row.attempts, row.status).run();
  return Boolean(written.meta.changes);
}

/** A try ended with no proven fix: back in line, or CANNOT after the last one. The reason is the Worker's own words. */
function failed(env: Env, row: Row, input: Stored, why: string, code: string, now: number) {
  const { tech_pr: pr, tech_wait: _wait, ...rest } = input;
  if ((rest.tech_tries ?? 0) < TECH_TRIES) return put(env, row, "queued", { ...rest, tech_after: now + TECH_WAIT_MS }, code, now);
  const tech_answer: TechAnswer = { state: "CANNOT", why: `${why} (${TECH_TRIES} tries).`, ...(pr ? { pr } : {}), at: now };
  return put(env, row, "failed", { ...rest, tech_answer }, code, now);
}

/** What GitHub itself says about this request's pull request. An answer that cannot be read is a wait, never a yes. */
export async function judgeTechPr(env: Env, taskId: string, ask: Pick<TechRequest, "id" | "repo">, pr: number, fetchImpl: typeof fetch = fetch): Promise<Verdict> {
  const { repo } = ask;
  const westPeek = WEST_PEEK_REPOS.includes(repo);
  const unread: Verdict = { kind: "wait", why: `GitHub could not be read, so PR #${pr} is not proven.` };
  if (!env.GITHUB_SEQ23_PAT) return unread;
  const full = `seq23/${repo}`;
  const get = (path: string) => fetchImpl(`https://api.github.com/repos/${full}/${path}`, {
    headers: {
      authorization: `Bearer ${env.GITHUB_SEQ23_PAT}`, accept: "application/vnd.github+json",
      "user-agent": "boss-os", "x-github-api-version": "2022-11-28",
    },
  });
  try {
    const res = await get(`pulls/${pr}`);
    if (res.status === 404) return { kind: "failed", why: `There is no PR #${pr} in ${repo}` };
    if (!res.ok) return unread;
    const p = await res.json() as {
      state?: string; merged?: boolean; draft?: boolean;
      head?: { ref?: string; sha?: string; repo?: { full_name?: string } | null };
      base?: { ref?: string };
    };
    // The Mac broker names the branch (scripts/ops/simone/github.mjs): from the request's id in a West Peek repository,
    // from the task's own id everywhere else.
    const branch = westPeek ? `wren-repair/simone-${ask.id.slice(0, 8)}` : `simone/${(await sha256Hex(taskId)).slice(0, 24)}`;
    const head = p.head?.sha;
    if (!head || p.head?.ref !== branch || p.head?.repo?.full_name !== full || p.base?.ref !== "main") {
      return { kind: "failed", why: `PR #${pr} is not this request's own branch in ${repo}` };
    }
    if (p.state !== "open" && !p.merged) return { kind: "failed", why: `PR #${pr} was closed without merging` };
    if (westPeek && !p.merged && p.draft !== false) return { kind: "failed", why: `PR #${pr} is a draft, which Wren cannot land` };
    const checks = await get(`commits/${head}/check-runs?per_page=100`);
    if (!checks.ok) return unread;
    const c = await checks.json() as { total_count: number; check_runs: { status: string; conclusion: string | null }[] };
    if (c.check_runs.some((r) => r.status === "completed" && !["success", "neutral", "skipped"].includes(r.conclusion ?? ""))) {
      return { kind: "failed", why: `PR #${pr} has a red check` };
    }
    if (c.total_count > c.check_runs.length || c.check_runs.some((r) => r.status !== "completed") ||
        !c.check_runs.some((r) => r.conclusion === "success")) {
      return { kind: "wait", why: `PR #${pr} has no finished green checks yet.` };
    }
    const files: { filename?: string; previous_filename?: string; status?: string }[] = [];
    for (let page = 1; ; page++) {
      const res = await get(`pulls/${pr}/files?per_page=100&page=${page}`);
      const batch = res.ok ? await res.json() as typeof files : null;
      if (!Array.isArray(batch) || page > 30) return unread;
      files.push(...batch);
      if (batch.length < 100) break;
    }
    // The file list is the head's as it is NOW, so the head must still be the one whose checks were read.
    const again = await get(`pulls/${pr}`);
    if (!again.ok || (await again.json() as typeof p).head?.sha !== head || !files.length) return unread;
    const held = techHeld(files);
    if (held.length) {
      return { kind: "cannot", head, why: `PR #${pr} in ${repo} changes files only a person may land (${held.slice(0, 5).join(", ")}). It is ${p.merged ? "merged" : "open"} with its checks green.` };
    }
    if (westPeek) return { kind: "done", head, why: `PR #${pr} is ${p.merged ? "merged" : "open for Wren to land"} with its checks green.` };
    if (!p.merged) return { kind: "wait", why: `PR #${pr} is green and not landed yet.` };
    return { kind: "done", head, why: `PR #${pr} is merged with its checks green.` };
  } catch {
    return unread;
  }
}

/** A proven PR ends the request: DONE, or CANNOT with the PR when a person has to land it. */
const settle = (env: Env, row: Row, input: Stored, pr: number, v: Verdict, now: number) => {
  const { tech_pr: _pr, tech_wait: _wait, tech_after: _after, ...rest } = input;
  const tech_answer: TechAnswer = { state: v.kind === "done" ? "DONE" : "CANNOT", why: v.why, pr, head_sha: v.head!, at: now };
  return put(env, row, "done", { ...rest, tech_answer }, v.kind === "done" ? null : "TECH_HELD_FOR_PERSON", now);
};

const running = (env: Env, id: string, lease: number) =>
  env.DB.prepare(`${COLUMNS} WHERE id = ? AND COALESCE(attempts, 0) = ? AND status = 'running' AND ${TECH}`).bind(id, lease).first<Row>();

/** The runner says its run is over and names the PR its broker opened, or none. */
export async function finishTech(env: Env, result: { id: string; lease: number; pr?: number }, now = Date.now(), fetchImpl: typeof fetch = fetch) {
  const row = await running(env, result.id, result.lease);
  if (!row) return false;
  const input = read(row);
  if (result.pr === undefined) return failed(env, row, input, "The run ended with no pull request", "TECH_NO_PR", now);
  const v = await judgeTechPr(env, row.id, input.tech, result.pr, fetchImpl);
  if (v.kind === "done" || v.kind === "cannot") return settle(env, row, input, result.pr, v, now);
  const held = { ...input, tech_pr: result.pr };
  if (v.kind === "failed") return failed(env, row, held, v.why, "TECH_PR_NOT_PROVEN", now);
  return put(env, row, "queued", { ...held, tech_wait: v.why, tech_after: now + TECH_WAIT_MS, tech_tries: Math.max(0, (input.tech_tries ?? 0) - 1) }, null, now);
}

/** A stopped run. Null when the live run is not a tech one. */
export async function releaseTech(env: Env, id: string, lease: number, code: string, now = Date.now()): Promise<boolean | null> {
  const row = await running(env, id, lease);
  if (!row) return null;
  const input = read(row);
  if (code === TECH_NOT_HERS) {
    const tech_answer: TechAnswer = { state: "CANNOT", why: `Simone may not change ${input.tech.repo}, so she cannot repair it.`, at: now };
    return put(env, row, "done", { ...input, tech_answer }, code, now);
  }
  if (!LANE_OUT.test(code)) return failed(env, row, input, `The run stopped (${code})`, code, now);
  return put(env, row, "queued", { ...input, tech_after: now + TECH_WAIT_MS, tech_tries: Math.max(0, (input.tech_tries ?? 0) - 1) }, code, now);
}

/** Before a claim: end runs that died on their last try, and recheck waiting PRs (three a pass). */
export async function sweepTech(env: Env, now: number, leaseMs: number, fetchImpl: typeof fetch = fetch) {
  const spent = await env.DB.prepare(
    `${COLUMNS} WHERE ${TECH} AND COALESCE(json_extract(input, '$.tech_tries'), 0) >= ?
       AND (status = 'queued' OR (status = 'running' AND started_at <= ?)) AND json_extract(input, '$.tech_pr') IS NULL LIMIT 3`,
  ).bind(TECH_TRIES, now - leaseMs).all<Row>();
  for (const row of spent.results) await failed(env, row, read(row), "The runs ended without finishing", "TECH_RUN_LOST", now);
  const waiting = await env.DB.prepare(
    `${COLUMNS} WHERE ${TECH} AND status = 'queued' AND json_extract(input, '$.tech_pr') IS NOT NULL
       AND COALESCE(json_extract(input, '$.tech_after'), 0) <= ? ORDER BY json_extract(input, '$.tech_after') LIMIT 3`,
  ).bind(now).all<Row>();
  for (const row of waiting.results) {
    const input = read(row);
    const pr = input.tech_pr!;
    const v = await judgeTechPr(env, row.id, input.tech, pr, fetchImpl);
    if (v.kind === "done" || v.kind === "cannot") await settle(env, row, input, pr, v, now);
    else if (v.kind === "failed") await failed(env, row, { ...input, tech_tries: (input.tech_tries ?? 0) + 1 }, v.why, "TECH_PR_NOT_PROVEN", now);
    else await put(env, row, "queued", { ...input, tech_wait: v.why, tech_after: now + TECH_WAIT_MS }, null, now);
  }
}
