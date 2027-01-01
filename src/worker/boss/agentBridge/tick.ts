// The bridge's hourly pass: lapsed claims, checks that had no model, clocks, cards, Simone's one run and old text.
// Every step is guarded by the row's own state, so running it twice changes nothing the second time.
import type { Env } from "../env";
import { fileSimoneMessage } from "../agents/simone";
import { DAY, HOUR, LIMITS, SIMONE_SOURCE, unclaimedMs, workingDayAfter } from "../../../shared/boss/agentBridge.mjs";
import { agentOn, agentRow, auditIf, bridgeOn, within } from "./core";
import { sendPasskeyNotices } from "./passkeyNotice";
import { crossing } from "./checks";
import { endExpired } from "./oauth";
import { card, deliver, messageVerdict, publicOnly, settle, type Task } from "./tools";
import { noelleRunTrouble } from "./noelleRun";
import { syncCards, unrecommended } from "./cards";

export async function agentBridgeTick(env: Env, now = Date.now()): Promise<{ skipped?: boolean; attention: string[] }> {
  const db = env.DB;
  // `bridgeOn` reads a failure as off. A pass that cannot read the switch must fail, so the hourly lane records it.
  await db.prepare("SELECT value FROM agent_bridge_settings WHERE key = 'bridge'").first();
  // Switching the bridge off must not keep old outside text for good.
  await dropOldText(db, now);
  // She hears of a new passkey even while the bridge is off; an unsent notice is tried again each pass.
  await sendPasskeyNotices(env, now);
  if (!(await bridgeOn(db))) return { skipped: true, attention: [] };
  const rows = async (where: string, ...args: unknown[]) => (await db.prepare(`SELECT * FROM agent_bridge_tasks WHERE ${where} LIMIT 100`).bind(...args).all<Task>()).results;
  const note = (tool: string, taskId: string, outcome: string) => auditIf(db, { at: now, actor: "system", tool, task_id: taskId, outcome });

  for (const t of await rows("status = 'claimed' AND lease_expires_at <= ?", now)) {
    const status = t.lapses + 1 >= LIMITS.lapses ? "blocked" : "open";
    await db.batch([
      db.prepare(`UPDATE agent_bridge_tasks SET status = ?, lapses = lapses + 1, lease_holder = NULL, lease_expires_at = NULL, state_at = ?
          WHERE id = ? AND status = 'claimed' AND lease_expires_at <= ?`).bind(status, now, t.id, now),
      note("lease_lapsed", t.id, status),
    ]);
  }
  for (const t of await rows("status = 'open' AND approval = 'approved' AND approval_at < ?", now - LIMITS.approvalDays * DAY)) {
    await db.batch([
      db.prepare("UPDATE agent_bridge_tasks SET status = 'triage', approval = 'unread', approval_at = NULL, state_at = ? WHERE id = ? AND status = 'open'").bind(now, t.id),
      note("approval_expired", t.id, "triage"),
    ]);
  }
  for (const t of await rows("status = 'triage' AND approval = 'unread'")) await settle(env, t.id, now);

  for (const t of await rows("status = 'checking'")) {
    const c = await crossing(env, `${t.output ?? ""}\n${t.evidence ?? ""}`, await publicOnly(db, [t.sender, t.delegator].filter((x) => x !== t.assignee)));
    if (c === "ok") {
      await db.prepare("UPDATE agent_bridge_tasks SET cleared = json_set(cleared, '$.output', output, '$.evidence', evidence) WHERE id = ? AND status = 'checking' AND output IS ? AND evidence IS ?")
        .bind(t.id, t.output, t.evidence).run();
      await deliver(env, t.id, now);
    }
    else if (c === "private") {
      await db.batch([
        db.prepare(`UPDATE agent_bridge_tasks SET status = 'claimed', output = NULL, evidence = NULL, evidence_page = NULL, lease_expires_at = ? + paused_lease_ms,
            paused_lease_ms = NULL, stop_code = 'private', state_at = ? WHERE id = ? AND status = 'checking'`).bind(now, now, t.id),
        note("check_refused", t.id, "private"),
      ]);
    } else {
      // No model could read it: nothing crosses, and the wait goes on the record once.
      await db.batch([
        db.prepare("UPDATE agent_bridge_tasks SET stop_code = 'unchecked' WHERE id = ? AND status = 'checking' AND stop_code IS NOT 'unchecked'").bind(t.id),
        note("check_waiting", t.id, "unchecked"),
      ]);
    }
  }
  const { results: waiting } = await db.prepare("SELECT id, sender, recipient, kind, body FROM agent_bridge_messages WHERE verdict = 'checking' LIMIT 50")
    .all<{ id: string; sender: string; recipient: string; kind: string; body: string }>();
  for (const m of waiting) {
    const c = await messageVerdict(env, m.sender, m.recipient, m.kind, m.body);
    if (c === "checking") continue;
    await db.prepare("UPDATE agent_bridge_messages SET verdict = ?, body = CASE WHEN ? = 'ok' THEN body ELSE '' END WHERE id = ? AND verdict = 'checking'")
      .bind(c === "ok" ? "ok" : "refused", c === "ok" ? "ok" : "refused", m.id).run();
  }

  // Clocks. The ids go to Simone's run; the ones that wait on Sequoia make one card each.
  const attention: string[] = [];
  for (const t of await rows("status = 'open'")) {
    if (t.assignee !== "sequoia" && now - t.state_at >= unclaimedMs((await agentRow(db, t.assignee)).poll_hours)) attention.push(`unclaimed ${t.id}`);
  }
  for (const t of await rows("status = 'held' AND held_at <= ?", now - DAY)) {
    attention.push(`held ${t.id}`);
    if (now - (t.held_at ?? now) >= 2 * DAY) await card(db, t.id, "hold", now);
  }
  for (const t of await rows("status = 'submitted'")) if (now >= workingDayAfter(t.state_at)) attention.push(`review ${t.id}`);
  for (const t of await rows("status = 'blocked'")) attention.push(`blocked ${t.id}`);
  for (const t of await rows("status IN ('triage','open','claimed','returned','blocked','held') AND due_at <= ?", now)) await card(db, t.id, "due", now);
  for (const t of await rows("status = 'triage' AND approval = 'needs_simone'")) attention.push(`triage ${t.id}`);

  await endExpired(db, now);

  // Muse reading late, and alerts whose subject has ended.
  if (await agentOn(env, "muse")) {
    const muse = await agentRow(db, "muse");
    const late = muse.last_read_at !== null && now - muse.last_read_at > 2 * muse.poll_hours * HOUR;
    if (late) {
      await db.prepare(`INSERT OR IGNORE INTO agent_bridge_alerts (id, key, flag, subject, line, sent_to, state, raised_at)
          VALUES (?, 'muse_not_reading:muse', 'muse_not_reading', 'muse', 'Muse has not read the board.', '["noelle","simone"]', 'open', ?)`)
        .bind(`alert_muse_${Math.floor(now / DAY)}`, now).run();
    } else {
      await db.prepare("UPDATE agent_bridge_alerts SET state = 'closed', closed_at = ?, closed_why = 'false', went_false_at = ? WHERE key = 'muse_not_reading:muse' AND state = 'open'").bind(now, now).run();
    }
  }
  await db.prepare(`UPDATE agent_bridge_alerts SET state = 'closed', closed_at = ?, closed_why = 'task_ended' WHERE state = 'open' AND task_id IN
      (SELECT id FROM agent_bridge_tasks WHERE status IN ('accepted','refused','withdrawn'))`).bind(now).run();
  const { results: alerts } = await db.prepare("SELECT id FROM agent_bridge_alerts WHERE state = 'open' AND answers = '{}' AND EXISTS (SELECT 1 FROM json_each(sent_to) WHERE value = 'simone') LIMIT 20").all<{ id: string }>();
  attention.push(...alerts.map((a) => `alert ${a.id}`));
  // Noelle's own runs: what she has had her tries at, a run that stopped, and no run at all while something waits.
  const run = await noelleRunTrouble(env, now);
  attention.push(...run.givenUp.map((i) => `noelle_unanswered ${i.kind} ${i.id}`));
  if (run.stopped) attention.push(`noelle_run_stopped ${run.stopped.code}`);
  if (run.idle) attention.push("noelle_no_run");

  attention.push(...(await unrecommended(db, now)).map((id) => `recommend ${id}`));

  if (attention.length && (await agentOn(env, "simone"))) await fileRun(env, attention, now);

  // Last, so a card that cannot be written fails this pass loudly without holding up anything above.
  await syncCards(env, now);
  return { attention };
}

/** Old text goes; the row, its ids and its states stay. */
async function dropOldText(db: D1Database, now: number): Promise<void> {
  const old = now - LIMITS.keepBodiesDays * DAY;
  await db.prepare(`UPDATE agent_bridge_tasks SET title = '', brief = '', criteria = '', output = NULL, evidence = NULL, evidence_page = NULL, hold_reason = NULL,
      hold_decided = NULL, return_reason = NULL, blocked_reason = NULL, cleared = '{}', purged_at = ? WHERE closed_at < ? AND purged_at IS NULL`).bind(now, old).run();
  await db.prepare("UPDATE agent_bridge_history SET words = '{}' WHERE words <> '{}' AND (at < ? OR task_id IN (SELECT id FROM agent_bridge_tasks WHERE purged_at IS NOT NULL))").bind(old).run();
  await db.prepare("UPDATE agent_bridge_messages SET body = '' WHERE created_at < ? AND body <> '' AND (task_id IS NULL OR task_id IN (SELECT id FROM agent_bridge_tasks WHERE purged_at IS NOT NULL))").bind(old).run();
  await db.prepare("UPDATE agent_bridge_alerts SET line = NULL WHERE closed_at < ?").bind(old).run();
  await db.prepare("DELETE FROM agent_bridge_idempotency WHERE created_at < ?").bind(old).run();
}

/** One bridge run waiting at a time, at most four a day, told only fixed words and ids. */
async function fileRun(env: Env, attention: string[], now: number): Promise<void> {
  const day = new Date(now).toISOString().slice(0, 10);
  const open = await env.DB.prepare("SELECT 1 AS x FROM tasks WHERE json_valid(input) AND json_extract(input, '$.source') = ? AND status IN ('queued','running') LIMIT 1")
    .bind(SIMONE_SOURCE).first();
  const ask = attention.some((a) => a.startsWith("recommend "))
    ? " For each 'recommend' line, send Sequoia one short message with bridge_send_message on that task: what you would choose and why."
    : "";
  const text = `Agent Bridge: these need you. Use only your bridge tools; start with bridge_list_inbox.${ask}\n${[...attention].sort().slice(0, 20).join("\n")}`;
  // The same list is told once a day: a run that changed nothing is not worth a second one.
  const told = await env.DB.prepare("SELECT 1 AS x FROM tasks WHERE json_valid(input) AND json_extract(input, '$.source') = ? AND json_extract(input, '$.body') = ? AND created_at >= ? LIMIT 1")
    .bind(SIMONE_SOURCE, text, Date.parse(day)).first();
  if (open || told || !(await within(env.DB, "simone", "run", day, LIMITS.simoneRunsPerDay))) return;
  await fileSimoneMessage(env, { source: "agent_bridge", subject: "Agent Bridge", body: text }, `agent_bridge:${day}:${Math.floor(now / HOUR)}`, now);
}

