// The one card Sequoia gets for each bridge task that needs her. The card is a normal approval, so it shows in
// Approvals and in the morning email's Decide block. Code writes its title and summary from fixed fields only (agent
// names, business, flag, the time the task was given): no agent's words ever leave the bridge tables.
import type { Env } from "../env";
import { raiseJudgementCall } from "../approvals/raise";
import { AGENT_NAMES, HOUR } from "../../../shared/boss/agentBridge.mjs";
import { BUSINESS_MAP, findEntry } from "../../../shared/boss/businessMap.mjs";
import { cardHash, needs, type Need, type Ref } from "./cardActions";

export const RESUME_KIND = "agent_bridge_task";
const LOCK_MS = 5 * 60_000;

export const FLAG_WORDS: Record<string, string> = {
  stale: "nothing has moved", unclaimed: "nobody has started it", blocked: "it is stuck", late: "it is late", duplicate: "it looks like a repeat",
  wrong_owner: "it may be with the wrong agent", done_without_evidence: "marked done with no proof", map_conflict: "it clashes with the business map",
  channel_not_approved: "it uses a channel that is not approved", ruling_conflict: "it goes against one of your rulings",
  authority_not_granted: "it needs a permission it does not have", bet_missed_floor: "a bet missed its floor", noelle_quiet: "Noelle has gone quiet",
  noelle_overloaded: "Noelle has too much", noelle_off_playbook: "Noelle left the playbook", muse_not_reading: "Muse has not looked lately",
  signin_ended: "its sign-in ended",
};

export const agentName = (id: string | null): string => (AGENT_NAMES as Record<string, string>)[id ?? ""] ?? "an unknown agent";
/** The name without the map's bracketed note: on a phone "Porch & Party" is the whole name she needs. */
export const businessName = (key: string): string => (findEntry(key, BUSINESS_MAP) as { label: string } | null)?.label.split(" (")[0] ?? "an unlisted business";
export const centralTime = (ms: number): string =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);

export function words(n: Need): { title: string; question: string } {
  const flag = FLAG_WORDS[n.alert?.flag ?? ""] ?? "something needs a look";
  const t = n.task;
  if (!t) {
    const about = n.alert!.subject ? agentName(n.alert!.subject) : "the bridge";
    const raised = centralTime(n.alert!.raised_at);
    return { title: `Flag about ${about}: ${flag}, ${raised}`, question: `Flag raised ${raised} about ${about}: ${flag}. Open it to choose.` };
  }
  const biz = businessName(t.business);
  const given = centralTime(t.created_at);
  const about = `${biz} task given ${given}`;
  const forWho = `${biz} task for ${agentName(t.assignee)}, given ${given}`;
  const open = "Open it to choose.";
  if (n.kind === "approve") {
    const noelle = t.assignee === "noelle" ? " A yes means Noelle prepares it. It does not send." : "";
    return { title: `Yes or no: ${forWho}`, question: `${agentName(t.sender)} wants ${agentName(t.assignee)} to do a ${about}. ${open}${noelle}` };
  }
  if (n.kind === "hold") {
    const [holder, other] = [agentName("muse"), agentName(t.delegator)];
    return t.hold_answer === "disagree"
      ? { title: `${holder} and ${other} disagree: ${about}`, question: `${holder} and ${other} disagree on a ${about}. ${open}` }
      : { title: `${holder} paused a ${about}`, question: `A ${about} has been paused by ${holder} for 2 days. ${open}` };
  }
  if (n.kind === "alert") return { title: `Flagged, ${flag}: ${about}`, question: `Flag on a ${about}: ${flag}. ${open}` };
  if (n.kind === "blocked") return { title: `Stuck: ${forWho}`, question: `A ${forWho}, is stuck. ${open}` };
  return { title: `Past due: ${forWho}`, question: `A ${forWho}, is past due. ${open}` };
}

export interface LiveCard { judgement: string; approval: string; ref: Ref; status: string; decided_at: number | null }

export async function liveCards(db: D1Database): Promise<LiveCard[]> {
  const { results } = await db.prepare(`SELECT j.id AS judgement, j.approval_id AS approval, j.resume_detail AS detail, a.status, a.decided_at
      FROM judgement_calls j JOIN approvals a ON a.id = j.approval_id WHERE j.resume_kind = ? AND j.state = 'awaiting' ORDER BY j.created_at`)
    .bind(RESUME_KIND).all<{ judgement: string; approval: string; detail: string; status: string; decided_at: number | null }>();
  // A row with no card detail was never written by this code: it is skipped, never a reason to stop all the cards.
  return results.flatMap((r) => {
    const ref = JSON.parse(r.detail ?? "{}") as Partial<Ref>;
    return ref.subject ? [{ judgement: r.judgement, approval: r.approval, ref: ref as Ref, status: r.status, decided_at: r.decided_at }] : [];
  });
}

export const isBridgeCard = async (db: D1Database, approvalId: string): Promise<boolean> =>
  !!(await db.prepare("SELECT 1 FROM judgement_calls WHERE approval_id = ? AND resume_kind = ?").bind(approvalId, RESUME_KIND).first());

/** When the task's words or its doer last changed. Advice written before that was about something else. */
const changedAt = (task: string) => `COALESCE((SELECT MAX(at) FROM agent_bridge_audit WHERE task_id = ${task} AND outcome = 'ok'
    AND tool IN ('create_task', 'delegate_task', 'reassign_task', 'card_change', 'answer_hold')), 0)`;

/** Simone's word to her on a task: her latest checked message to Sequoia, shown on the card and the task page only. */
export async function recommendation(db: D1Database, taskId: string): Promise<string | null> {
  const r = await db.prepare(`SELECT body FROM agent_bridge_messages WHERE task_id = ? AND sender = 'simone' AND recipient = 'sequoia' AND verdict = 'ok' AND body <> ''
      AND created_at >= ${changedAt("?")} ORDER BY created_at DESC, id DESC LIMIT 1`)
    .bind(taskId, taskId).first<{ body: string }>();
  return r?.body ?? null;
}

/** Tasks whose card was made in the last two hours and that Simone has said nothing about: the hourly pass asks her. */
export async function unrecommended(db: D1Database, now: number): Promise<string[]> {
  const { results } = await db.prepare(`SELECT DISTINCT t.id FROM agent_bridge_cards c JOIN agent_bridge_tasks t ON t.id = c.subject_id
      WHERE c.kind LIKE 'raised:%' AND c.created_at > ? AND NOT EXISTS (SELECT 1 FROM agent_bridge_messages m
        WHERE m.task_id = t.id AND m.sender = 'simone' AND m.recipient = 'sequoia' AND m.verdict = 'ok' AND m.created_at >= ${changedAt("t.id")}) LIMIT 10`)
    .bind(now - 2 * HOUR).all<{ id: string }>();
  return results.map((r) => r.id);
}

const waiting = (status: string) => status === "pending" || status === "deferred";

async function close(env: Env, card: LiveCard, now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE judgement_calls SET state = 'superseded', updated_at = ? WHERE id = ? AND state = 'awaiting'").bind(now, card.judgement),
    env.DB.prepare("UPDATE approvals SET status = 'rejected', decided_at = ?, decided_by = 'system', decision_note = 'Settled or changed on the Agent Bridge' WHERE id = ? AND status IN ('pending','deferred')")
      .bind(now, card.approval),
    env.DB.prepare("DELETE FROM agent_bridge_cards WHERE subject_id = ? AND kind = ?").bind(card.ref.subject, `raised:${card.ref.kind}:${card.ref.hash}`),
  ]);
}

/** Make the cards match what needs her: raise the missing ones, take away the settled and the out-of-date. */
export async function syncCards(env: Env, now = Date.now()): Promise<{ raised: number; closed: number }> {
  const db = env.DB;
  const wanted = new Map<string, Need & { hash: string }>();
  for (const n of await needs(db, now)) wanted.set(n.subject, { ...n, hash: await cardHash(n.kind, n.task, n.alert) });
  let closed = 0;
  for (const card of await liveCards(db)) {
    const want = wanted.get(card.ref.subject);
    // Her answer is being carried out right now: leave it, and do not raise a second one beside it.
    if (!waiting(card.status) && now - (card.decided_at ?? 0) < LOCK_MS) { wanted.delete(card.ref.subject); continue; }
    if (want && want.kind === card.ref.kind && want.hash === card.ref.hash && waiting(card.status)) { wanted.delete(card.ref.subject); continue; }
    await close(env, card, now);
    closed += 1;
  }
  let raised = 0;
  const titles = (await db.prepare("SELECT title FROM approvals WHERE status IN ('pending','deferred') AND kind = 'judgement_call' LIMIT 500").all<{ title: string }>()).results.map((r) => r.title);
  for (const want of wanted.values()) {
    const lock = `raised:${want.kind}:${want.hash}`;
    // Two passes at once raise one card: only the one that takes the lock writes it.
    const took = await db.prepare(`INSERT INTO agent_bridge_cards (subject_id, kind, created_at) VALUES (?, ?, ?)
        ON CONFLICT(subject_id, kind) DO UPDATE SET created_at = excluded.created_at WHERE agent_bridge_cards.created_at < ?`)
      .bind(want.subject, lock, now, now - LOCK_MS).run();
    if (took.meta.changes !== 1) continue;
    const { title, question } = words(want);
    // Two open cards never read the same: the second says so.
    const same = titles.filter((t) => t === title || t.startsWith(`${title} (`)).length;
    const shown = same ? `${title} (${same + 1} of ${same + 1})` : title;
    try {
      await raiseJudgementCall(env, { title: shown, question, resumeKind: RESUME_KIND, employeeId: "emp_chief", lane: "ops",
        resumeDetail: { subject: want.subject, kind: want.kind, hash: want.hash } satisfies Ref }, now);
    } catch (e) {
      await db.prepare("DELETE FROM agent_bridge_cards WHERE subject_id = ? AND kind = ?").bind(want.subject, lock).run();
      throw e;
    }
    titles.push(shown);
    raised += 1;
  }
  return { raised, closed };
}

/** After a call that already happened: a card that cannot be written now is written by the hourly pass. */
export async function syncCardsSoon(env: Env, now = Date.now()): Promise<void> {
  try {
    await syncCards(env, now);
  } catch (e) {
    console.error("agent_bridge_cards_not_written", e instanceof Error ? e.name : typeof e);
  }
}
