/**
 * THE TECH DOOR'S RUN SIDE (26 Dec 2026): what a repair turn may touch, how a try is counted, and who says DONE.
 * DONE comes from what the Worker reads on GitHub itself; a model's words never set it, and the runner's report carries
 * a PR number, plus the run's closing words when it opened none. Those words only tell the next try where the last one
 * stopped, and West Peek after the last try; they are dropped if they carry anything private and never set a state. The file carries the `simone` prefix so the draft walls cover it.
 *
 * WHO LANDS IT: a West Peek repository's PR is Wren's to land, so DONE is that PR open and green. In any other
 * repository DONE needs it merged. A PR that touches a held file (techHeld) is CANNOT with that PR, for a person.
 * `tech_hold` marks a request only a person can finish: the heartbeat tells the developer once (and also once for a
 * request still unanswered after a day).
 *
 * A SECOND READ (kind second_read) opens no PR: the runner sends one answer per checklist item and the commit it read,
 * and the verdict is decided here. The answer is re-checked against the PR's head each time it is asked for
 * (answerFor in simoneTech.ts), so a new commit voids it.
 *
 * A TRY is reserved when a run takes the request (a run that dies still counts). It is given back when nothing failed:
 * no model lane, or a PR still waiting on GitHub. A waiting PR is rechecked here with no model turn.
 */
import type { Env } from "../env";
import { sha256Hex } from "../lib/id";
import { WEST_PEEK_REPOS } from "../../../shared/boss/grid.mjs";
import { SECOND_CHECKS, TECH_HOLDS, TECH_NOT_HERS, TECH_SECOND_CANNOT, techHeld } from "../../../shared/boss/techDoor.mjs";
import { LANE_OUT, privateText, type TechAnswer, type TechRequest } from "./simoneTech";

export const TECH_TRIES = 3;
export const TECH_WAIT_MS = 30 * 60_000;
export const TECH_STUCK_MS = 24 * 3_600_000;

interface Stored { tech: TechRequest; tech_tries?: number; tech_pr?: number; tech_wait?: string; tech_after?: number; tech_note?: string; tech_answer?: TechAnswer }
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
  const tech_answer: TechAnswer = { state: "CANNOT", why: `${why} (${TECH_TRIES} tries).${rest.tech_note ? ` Simone's last note: ${rest.tech_note}` : ""}`, ...(pr ? { pr } : {}), at: now };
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
  const tech_answer: TechAnswer = { state: v.kind === "done" ? "DONE" : "CANNOT", why: v.why, pr, ...(v.head ? { head_sha: v.head } : {}), at: now };
  if (v.kind === "done") return put(env, row, "done", { ...rest, tech_answer }, null, now);
  return put(env, row, "done", { ...rest, tech_answer, tech_hold: 1 }, "TECH_HELD_FOR_PERSON", now);
};

const running = (env: Env, id: string, lease: number) =>
  env.DB.prepare(`${COLUMNS} WHERE id = ? AND COALESCE(attempts, 0) = ? AND status = 'running' AND ${TECH}`).bind(id, lease).first<Row>();

export interface SecondItem { n: number; ok: boolean; note?: string }

/** The reader's answers become the verdict here. Its notes go back only if they carry nothing private. */
async function finishSecond(env: Env, row: Row, input: Stored, result: { read?: SecondItem[]; head_sha?: string }, now: number) {
  const { read: items, head_sha } = result;
  const complete = items?.length === SECOND_CHECKS.length && SECOND_CHECKS.every((_, i) => items.some((c) => c.n === i + 1));
  if (!items || !complete || head_sha !== input.tech.head_sha) {
    return failed(env, row, input, "The read did not answer the whole checklist for the commit asked about", "SECOND_READ_INCOMPLETE", now);
  }
  const found = items.filter((c) => !c.ok).sort((a, b) => a.n - b.n);
  const labels = found.map((c) => SECOND_CHECKS[c.n - 1]!.replace(/\.$/, "")).join("; ");
  const notes = found.map((c) => c.note).filter(Boolean).join(" ").slice(0, 600);
  const shown = notes && !(await privateText(env, notes)) ? ` ${notes}` : "";
  const why = found.length ? `The change: ${labels}.${shown}` : "Nothing on the private-data checklist was found at this commit.";
  const tech_answer: TechAnswer = { state: "DONE", why, pr: input.tech.pr!, verdict: found.length ? "FAIL" : "PASS", head_sha, at: now };
  return put(env, row, "done", { ...input, tech_answer }, null, now);
}

/** The runner says its run is over: the PR its broker opened or none, and why a person is needed, if one is. */
export async function finishTech(env: Env, result: { id: string; lease: number; pr?: number; held?: string; note?: string; read?: SecondItem[]; head_sha?: string }, now = Date.now(), fetchImpl: typeof fetch = fetch) {
  const row = await running(env, result.id, result.lease);
  if (!row) return false;
  const input = read(row);
  if (input.tech.kind === "second_read") return finishSecond(env, row, input, result, now);
  const reason = result.held ? TECH_HOLDS[result.held] : undefined;
  if (result.pr === undefined) {
    if (!reason) {
      const { tech_note: _old, ...rest } = input;
      const note = result.note && !(await privateText(env, result.note)) ? result.note : undefined;
      return failed(env, row, note ? { ...rest, tech_note: note } : rest, "The run ended with no pull request", "TECH_NO_PR", now);
    }
    const tech_answer: TechAnswer = { state: "CANNOT", why: `${reason} No pull request was opened.`, at: now };
    return put(env, row, "done", { ...input, tech_answer, tech_hold: 1 }, "TECH_HELD_FOR_PERSON", now);
  }
  const v = await judgeTechPr(env, row.id, input.tech, result.pr, fetchImpl);
  const held = { ...input, tech_pr: result.pr };
  // A West Peek PR is "done" while still open, so a refusal beside it (a part she could not write) means it is not.
  if (reason && v.kind !== "failed" && (v.kind !== "done" || WEST_PEEK_REPOS.includes(input.tech.repo))) {
    const why = `PR #${result.pr} in ${input.tech.repo} needs a person. ${reason}`;
    return settle(env, row, input, result.pr, { kind: "cannot", why, ...(v.head ? { head: v.head } : {}) }, now);
  }
  if (v.kind === "done" || v.kind === "cannot") return settle(env, row, input, result.pr, v, now);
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
    return put(env, row, "done", { ...input, tech_answer, tech_hold: 1 }, code, now);
  }
  if (input.tech.kind === "second_read" && Object.hasOwn(TECH_SECOND_CANNOT, code)) {
    const tech_answer: TechAnswer = { state: "CANNOT", why: TECH_SECOND_CANNOT[code]!, pr: input.tech.pr!, head_sha: input.tech.head_sha!, at: now };
    return put(env, row, "done", { ...input, tech_answer }, code, now);
  }
  if (!LANE_OUT.test(code)) return failed(env, row, input, `The run stopped (${code})`, code, now);
  return put(env, row, "queued", { ...input, tech_after: now + TECH_WAIT_MS, tech_tries: Math.max(0, (input.tech_tries ?? 0) - 1) }, code, now);
}

/** A repair the developer has not been told about, and is owed one email on. */
export interface TechOwed { id: string; repo: string; held: boolean; why: string; pr?: number; second?: boolean }

/**
 * Held for a person, or still unanswered a day after it arrived (any status: a row that stopped some other way is
 * exactly the one nobody would notice). The `tech_mail:<task>` setting is written only after a send, so each request
 * is mailed once and a failed send is tried again. It lives outside the row, which a run may be writing.
 */
export async function techOwed(env: Env, now: number): Promise<TechOwed[]> {
  const rows = await env.DB.prepare(
    `SELECT id, input, error FROM tasks
      WHERE ${TECH} AND (json_extract(input, '$.tech_hold') = 1
         OR (json_extract(input, '$.tech_answer') IS NULL AND created_at <= ?))
        AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'tech_mail:' || tasks.id)
      ORDER BY created_at LIMIT 5`,
  ).bind(now - TECH_STUCK_MS).all<{ id: string; input: string; error: string | null }>();
  return rows.results.map((row) => {
    const input = JSON.parse(row.input) as Stored & { tech_hold?: number };
    const held = input.tech_hold === 1;
    const why = held ? input.tech_answer?.why ?? "It needs a person."
      : input.tech_wait ?? (row.error ? `The last run stopped with ${row.error}.` : "No run has finished it.");
    const pr = input.tech_answer?.pr ?? input.tech_pr;
    const second = input.tech.kind === "second_read";
    return { id: row.id, repo: input.tech.repo, held, why, ...(second ? { pr: input.tech.pr!, second } : pr ? { pr } : {}) };
  });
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
