/**
 * THE READ BACK AFTER A STOP (23 Dec 2026). It runs from the five-minute cron OUTSIDE the "stop everything"
 * check: the hourly read sits behind that check, so without this nothing would look after she stopped.
 * It only READS. It never enables, disables, cancels or edits anything, and it does nothing unless she asked
 * for a stop.
 *
 * Docs: https://docs.github.com/en/rest/actions/workflow-runs (list runs for a repository, `status`)
 */
import schedule from "../../../shared/boss/schedule/manifest.json" with { type: "json" };
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";
import { classesFor, JOBS, keepsSearch, SEARCH_SETTING } from "../../../shared/boss/switches/cover.mjs";
import type { Env } from "../env";
import { OPERATING_STOP } from "../lib/operatingStop";
import { readSwitches, switchStore } from "./read";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** For this long after she asks, look again at (almost) every five-minute tick; after it, hourly. */
const CLOSE_WATCH_MS = 30 * 60_000;
const CLOSE_EVERY_MS = 4 * 60_000;
const SLOW_EVERY_MS = 55 * 60_000;
const RUN_STATUSES = ["in_progress", "queued", "waiting", "pending", "requested"];

export type Asked = { noelle: number | null; everything: number | null; keepsSearch: boolean };

/** What she has asked for, and when. A control row that cannot be parsed is a stop (noelleControl.mjs). */
export async function asked(db: D1Database): Promise<Asked> {
  const { results } = await db.prepare(`SELECT key, value, updated_at FROM settings WHERE key IN (?,?,?)`)
    .bind(OPERATING_STOP, NOELLE_CONTROL_KEY, SEARCH_SETTING)
    .all<{ key: string; value: string; updated_at: number }>();
  const row = new Map((results ?? []).map((r) => [r.key, r]));
  const stop = row.get(OPERATING_STOP);
  const noelle = row.get(NOELLE_CONTROL_KEY);
  const control = readControl(noelle?.value ?? null) as { state: string; at?: unknown };
  const controlAt = typeof control.at === "number" ? control.at : Date.parse(String(control.at ?? ""));
  return {
    noelle: noelle && control.state !== "run" ? (Number.isFinite(controlAt) ? controlAt : noelle.updated_at) : null,
    everything: stop && stop.value !== "running" ? stop.updated_at : null,
    keepsSearch: keepsSearch(row.get(SEARCH_SETTING)?.value),
  };
}

/** The repos whose covered jobs run as GitHub workflows. */
export function coveredRepos(): string[] {
  const covered = new Set(classesFor("everything", false).flatMap((cls) => (JOBS as Record<string, string[]>)[cls]));
  const repos = (schedule as { rows: { id: string; trigger?: { repo?: string; file?: string } }[] }).rows
    .filter((r) => covered.has(r.id) && r.trigger?.repo && /^\.github\/workflows\//.test(r.trigger.file ?? ""))
    .map((r) => r.trigger!.repo!);
  return [...new Set(repos)].sort();
}

/** `run:<repo>` = the workflow files with a run not yet finished. A repo not read in full writes nothing. */
async function readRunning(env: Env, now: number, fetchImpl: Fetch): Promise<string[]> {
  const token = env.GITHUB_SEQ23_PAT;
  if (!token) return coveredRepos();
  const s = switchStore(env.DB, now);
  const failed: string[] = [];
  for (const repo of coveredRepos()) {
    try {
      const files = new Set<string>();
      for (const status of RUN_STATUSES) {
        const res = await fetchImpl(`https://api.github.com/repos/seq23/${repo}/actions/runs?status=${status}&per_page=100`, {
          headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "boss-os-switches" },
          redirect: "manual",
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
        const body = (await res.json()) as { total_count: number; workflow_runs: { path: string }[] };
        if (body.total_count > body.workflow_runs.length) throw new Error("more runs than one page holds");
        for (const run of body.workflow_runs) files.add(run.path.replace(/@.*$/, ""));
      }
      await s.put(`run:${repo}`, { files: [...files] }).run();
    } catch (err) {
      console.error(`stop_read_runs_failed: ${repo}: ${err instanceof Error ? err.message : String(err)}`);
      failed.push(repo);
    }
  }
  return failed;
}

export async function runStopRead(env: Env, now = Date.now(), fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<{ ran: boolean; failed: string[] }> {
  const want = await asked(env.DB);
  const newest = Math.max(want.noelle ?? 0, want.everything ?? 0);
  if (!newest) return { ran: false, failed: [] };
  const s = switchStore(env.DB, now);
  const last = await s.get("stopread");
  const every = now - newest < CLOSE_WATCH_MS ? CLOSE_EVERY_MS : SLOW_EVERY_MS;
  // A read taken before her newest ask says nothing about it, however recent it is.
  if (last && last.at >= newest && now - last.at < every) return { ran: false, failed: [] };
  await s.put("stopread", { ok: true }).run();
  // Forget the hourly reader's throttle so it reads now.
  await s.drop("worker").run();
  await readSwitches(env, now, fetchImpl);
  return { ran: true, failed: await readRunning(env, now, fetchImpl) };
}

