/**
 * EMAILS WAITING FOR A PLAN (30 Dec 2026, "or wait until credits back").
 *
 * `gatedSend.ts` stores an email as 'waiting_check' when the send gates answer UNKNOWN. The errand mail job
 * (`com.seq.boss-simone-commands`, every ten minutes) is what tries it again: its tick asks `dueSendChecks`,
 * it runs the gates on the Mac when a plan has room, and posts the answer back. No new job, queue or table.
 *
 * A retry is `sendOutreach` itself, so every check, permission and cap runs as it does for a fresh send.
 * Nothing is sent from 'waiting_check' or 'checking': only 'outbox' is, so a row left in either is safe to
 * try again. A row that stops is 'failed' with the reason on it; no row is deleted.
 */
import type { Env } from "../env";
import { startOfDay } from "../../../shared/boss/schedule/clock.mjs";
import { ASSISTANT_SENDERS, type AssistantKey } from "../../../shared/boss/commands/simoneMail.mjs";
import { noelleRunning } from "../lib/noelleRunning";
import { sendOutreach, SEND_RETRY_MS, type GateAnswer } from "./gatedSend";

/** How long the Mac has to answer before the same email is offered again: the gates there may take 30 minutes. */
const CHECK_TIME_MS = 40 * 60_000;
const RETRY_CEILING_MS = 2 * 3_600_000;
/** One Worker request never takes this long, so an older claim was left by a crash. */
const CLAIM_STALE_MS = 10 * 60_000;
const EXPIRED = "It waited 24 hours and no plan could read the send check, so it did not go. Write it again if it is still true.";

interface Row { id: string; mail_id: string | null; spec: string; result: string; created_at: number }

const json = (text: string | null) => JSON.parse(text || "{}") as Record<string, any>;

/** Claims older than one request are put back; a wait past its time stops. Returns the ids that just stopped. */
export async function sweepWaitingSends(env: Env, now = Date.now()): Promise<string[]> {
  await env.DB.prepare(
    `UPDATE boss_commands SET state = 'waiting_check', updated_at = ? WHERE kind = 'email' AND state = 'checking' AND updated_at < ?`,
  ).bind(now, now - CLAIM_STALE_MS).run();
  const stopped = await env.DB.prepare(
    `UPDATE boss_commands SET state = 'failed', result = json_set(result, '$.why', ?, '$.stop', 'SEND_CHECK_EXPIRED'), updated_at = ?
      WHERE kind = 'email' AND state = 'waiting_check' AND json_extract(spec,'$.expires') <= ? RETURNING id`,
  ).bind(EXPIRED, now, now).all<{ id: string }>();
  return (stopped.results ?? []).map((r) => r.id);
}

/**
 * One try at one waiting email. With no gate answer it says what the gates must judge; with one, the email
 * is queued, held for her, left waiting or stopped. Null when this row is not there to be tried.
 */
export async function tryWaitingSend(env: Env, id: string, gate: GateAnswer | null, now = Date.now()) {
  // THE CLAIM: one statement, so of two tries only one holds the row.
  const row = await env.DB.prepare(
    `UPDATE boss_commands SET state = 'checking', updated_at = ?
      WHERE id = ? AND kind = 'email' AND state = 'waiting_check' AND json_extract(spec,'$.expires') > ?
      RETURNING id, mail_id, spec, result, created_at`,
  ).bind(now, id, now).first<Row>();
  if (!row) return null;
  const spec = json(row.spec);
  const result = json(row.result);
  const sender = String(spec.sender) as AssistantKey;

  const back = async (changes: Record<string, unknown>) => {
    await env.DB.prepare(`UPDATE boss_commands SET state = 'waiting_check', result = ?, updated_at = ? WHERE id = ? AND state = 'checking'`)
      .bind(JSON.stringify({ ...result, ...changes }), now, id).run();
  };
  const stop = async (code: string, why: string) => {
    await env.DB.prepare(`UPDATE boss_commands SET state = 'failed', result = ?, updated_at = ? WHERE id = ? AND state = 'checking'`)
      .bind(JSON.stringify({ ...result, why, stop: code }), now, id).run();
  };

  if (!Object.hasOwn(ASSISTANT_SENDERS, sender)) {
    await stop("SENDER_UNKNOWN", "Who wrote it cannot be read, so it did not go.");
    return { code: "SENDER_UNKNOWN", check: null };
  }
  if (sender === "noelle" && !(await noelleRunning(env))) {
    await back({ next_try: now + SEND_RETRY_MS });
    return { code: "SENDER_PAUSED", check: null };
  }
  const task = await env.DB.prepare(`SELECT status FROM tasks WHERE id = ?`).bind(String(spec.task_id)).first<{ status: string }>();
  if (task?.status === "cancelled") {
    await stop("TASK_CANCELLED", "The work it belonged to was cancelled, so it did not go.");
    return { code: "TASK_CANCELLED", check: null };
  }

  const out = await sendOutreach(env, {
    taskId: String(spec.task_id),
    mailId: row.mail_id,
    sender,
    args: { business: spec.business, to: spec.to, subject: result.draft_subject, body: result.draft_body, recipient_name: spec.recipient_name, purpose: spec.purpose },
    ask: String(spec.her_ask ?? ""),
    gate,
    waiting: { id, prior: Number(spec.prior), sha: String(spec.words_sha), expires: Number(spec.expires), since: row.created_at },
  }, now);

  // Queued, or filed for her tap: `sendOutreach` moved the row itself.
  if (out.ok) return { code: "QUEUED", check: null };
  if ("requires_tap" in out) return { code: out.code, check: null };
  if ("check" in out) {
    await back({ next_try: now + CHECK_TIME_MS });
    return { code: out.code, check: out.check };
  }
  if (out.code === "WAITING_FOR_A_PLAN") {
    const attempts = Number(result.attempts ?? 1) + 1;
    await back({ attempts, next_try: now + Math.min(SEND_RETRY_MS * 2 ** (attempts - 1), RETRY_CEILING_MS) });
  } else if (out.code.endsWith("_DAILY_SEND_CAP")) {
    // Tomorrow, in her time zone: 26 hours past midnight is inside the next day across a clock change too.
    await back({ next_try: startOfDay(startOfDay(now) + 26 * 3_600_000), why: out.reason });
  } else if (out.code !== "NO_LONGER_WAITING") {
    await stop(out.code, out.reason);
  }
  return { code: out.code, check: null };
}

/** One assistant's emails that are waiting for a plan, or stopped in the last week: what her own run reads. */
export async function waitingSendsOf(env: Env, sender: AssistantKey, now = Date.now()) {
  return (await env.DB.prepare(
    `SELECT state, json_extract(spec,'$.business') AS business, json_extract(spec,'$.to') AS recipient,
       json_extract(result,'$.draft_subject') AS subject, json_extract(result,'$.why') AS why, json_extract(spec,'$.expires') AS expires
       FROM boss_commands WHERE kind = 'email' AND json_extract(spec,'$.sender') = ? AND state IN ('waiting_check','checking','failed')
        AND updated_at >= ? ORDER BY updated_at DESC LIMIT 20`,
  ).bind(sender, now - 7 * 86_400_000).all()).results ?? [];
}

/** The checks the Mac should run now, one email each. */
export async function dueSendChecks(env: Env, now = Date.now()) {
  const paused = (await noelleRunning(env)) ? "" : "noelle";
  const due = (await env.DB.prepare(
    `SELECT id FROM boss_commands WHERE kind = 'email' AND state = 'waiting_check'
       AND json_extract(result,'$.next_try') <= ? AND json_extract(spec,'$.sender') <> ?
      ORDER BY json_extract(result,'$.next_try'), created_at LIMIT 1`,
  ).bind(now, paused).all<{ id: string }>()).results ?? [];
  const checks: Array<{ id: string; check: unknown }> = [];
  for (const { id } of due) {
    const tried = await tryWaitingSend(env, id, null, now);
    if (tried?.check) checks.push({ id, check: tried.check });
  }
  return checks;
}
