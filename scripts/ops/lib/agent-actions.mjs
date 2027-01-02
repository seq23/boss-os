/**
 * THE MAC SIDE OF THE ACTION LOG (goal 1.5, 18 Dec 2026). A hook cannot wait on the network (Claude Code lets a call
 * through when a PreToolUse hook times out), so each hook only APPENDS one JSON line to a local spool; the run's end and
 * the next tick FLUSH the spool to the Worker (POST /api/boss/agent-actions/ingest). Replays are idempotent: the table
 * is UNIQUE on (call_id, phase). A batch that fails to send stays on disk and is sent next time; a spool that has grown
 * past SPOOL_LIMIT_BYTES means the flush has been failing for a long while, so outward tools are refused (fail closed).
 * Rows hold ids, a tool name, a kind, a reason code, an outcome and a time. Never text (see actionCheck.mjs).
 */
import { appendFileSync, constants, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const SPOOL_LIMIT_BYTES = 2_000_000;
export const BATCH_ROWS = 200;

/** fetch that gives up after 20 s: a flush that hangs must end as a named failure, never hold a run's exit. */
export const timedFetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });

/** Flush one agent's spool and say what happened in one line; the error (if any) is for the caller to throw or print. */
export async function flushAndReport(agent, api, env = process.env) {
  const r = await flushSpool(agent, api, env);
  return { ...r, line: `OUTPUT action log (${agent}): ${r.sent} row(s) sent, ${r.kept} kept for the next flush` };
}

export const spoolDir = (agent, env = process.env) => join(env.BOSS_AGENT_ACTIONS_DIR || join(homedir(), ".boss-os", "agent-actions"), agent);

/** Append one row. Throws when the spool cannot be written: the caller decides (outward = refuse, read = mark unlogged). */
export function appendRow(agent, row, env = process.env) {
  const dir = spoolDir(agent, env);
  mkdirSync(dir, { recursive: true });
  // Never through a link: in the cloud the runner itself writes this spool, in a folder a jailed program can write too.
  const noLink = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW;
  appendFileSync(join(dir, "pending.jsonl"), `${JSON.stringify(row)}\n`, { flag: noLink });
}

/** Bytes waiting (pending plus unsent batches); a missing spool is 0, an unreadable one throws. */
export function backlogBytes(agent, env = process.env) {
  const dir = spoolDir(agent, env);
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).filter((f) => f === "pending.jsonl" || /^batch-.*\.jsonl$/.test(f)).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
}

/**
 * Send what is waiting. `api` is bossMachine(fetch, env, "/agent-actions"). Returns { sent, kept, error }.
 * pending.jsonl is renamed to a batch file first, so a hook that appends during the flush starts a fresh pending.jsonl.
 */
export async function flushSpool(agent, api, env = process.env) {
  const dir = spoolDir(agent, env);
  if (!existsSync(dir)) return { sent: 0, kept: 0, error: null };
  const pending = join(dir, "pending.jsonl");
  if (existsSync(pending) && statSync(pending).size > 0) renameSync(pending, join(dir, `batch-${Date.now()}-${process.pid}.jsonl`));
  let sent = 0, kept = 0, error = null;
  for (const f of readdirSync(dir).filter((x) => /^batch-.*\.jsonl$/.test(x)).sort()) {
    const path = join(dir, f);
    const rows = readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
    // A line that is not JSON cannot be sent: it is named, and the rest still goes. Never a silent empty success.
    const good = rows.filter(Boolean);
    if (good.length !== rows.length) error = `NAMED STOP [ACTION_SPOOL_CORRUPT] ${rows.length - good.length} line(s) in ${f} were not JSON and were skipped`;
    try {
      for (let i = 0; i < good.length; i += BATCH_ROWS) await api("POST", "/ingest", { rows: good.slice(i, i + BATCH_ROWS) });
      rmSync(path);
      sent += good.length;
    } catch (e) {
      const msg = String(e?.message ?? e);
      // The Worker refused the batch's shape (400 BAD_ROW / BAD_ROWS): resending it can never succeed, and kept as a batch it
      // would grow the backlog until every outward tool is refused. It moves aside as rejected-*.jsonl (kept, named, not
      // counted in the backlog) so the rows after it still go. A network or 5xx failure keeps the batch for the next flush.
      if (/→ 400 /.test(msg) && /BAD_ROWS?\b/.test(msg)) {
        renameSync(path, join(dir, `rejected-${f}`));
        error = `NAMED STOP [ACTION_BATCH_REJECTED] ${good.length} row(s) in ${f} were refused by the Worker and set aside as rejected-${f}: ${msg.slice(0, 200)}`;
        continue;
      }
      kept += good.length;
      error = `NAMED STOP [ACTION_FLUSH_FAILED] ${msg.slice(0, 200)}`;
    }
  }
  return { sent, kept, error };
}
