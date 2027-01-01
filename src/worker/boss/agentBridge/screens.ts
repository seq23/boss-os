// What Sequoia sees of the bridge (design 17) and the one way her tap on a card is taken. Owner session only.
// Agent-written words are returned raw with who wrote them; the client draws them as plain text.
import type { Env } from "../env";
import { decideApproval } from "../approvals/decide";
import { AGENTS, DAY, ENDED, HOUR } from "../../../shared/boss/agentBridge.mjs";
import type { BridgeAgentLine, BridgeBoard, BridgeCardView, BridgeNeed, BridgeRow, BridgeTask, CardChoice, Written } from "../../../shared/boss/agentBridgeScreens";
import { agentOn, agentRow, bridgeOn, BridgeError, isOutside, refuse } from "./core";
import { afterFlag, apply, current, goApproves, needs, rewrite, STALE, type Alert, type Need, type Ref } from "./cardActions";
import { agentName, businessName, centralTime, FLAG_WORDS, liveCards, recommendation, RESUME_KIND, syncCardsSoon, words } from "./cards";
import { taskById, type Task } from "./tools";
import type { Evidence } from "./evidence";
import { RESOURCE } from "./oauth";

const WEEK = 7 * DAY;
const KEY_WARNING = 14 * DAY;
const COMPANY: Record<string, string> = { muse: "Meta", duet: "Anthropic", dot: "OpenAI" };

const name = (id: string | null) => (id === "sequoia" ? "you" : agentName(id));
const Name = (id: string | null) => (id === "sequoia" ? "You" : agentName(id));
const ended = (t: Task) => (ENDED as readonly string[]).includes(t.status);
const late = (t: Task, now: number) => t.due_at <= now && ["triage", "open", "claimed", "returned", "held"].includes(t.status);

export function stateWord(t: Task, now: number): string {
  if (t.status === "accepted") return "Done";
  if (t.status === "refused") return "Refused";
  if (t.status === "withdrawn") return "Dropped";
  if (t.status === "blocked") return "Stuck";
  if (t.status === "triage" && t.approval === "needs_sequoia") return "Waiting for you";
  if (late(t, now)) return "Late";
  if (t.status === "triage") return t.approval === "needs_simone" ? "Waiting for Simone" : "Being checked";
  if (t.status === "checking") return "Being checked";
  if (t.status === "held") return "Paused";
  if (t.status === "held_check") return "Held: private";
  if (t.status === "claimed") return "In progress";
  if (t.status === "submitted") return "Ready to review";
  if (t.status === "returned") return "Sent back";
  return "Not started";
}

/** Whose words the title, brief and done-line are now, saying so when someone changed what was first sent. */
function byline(t: Task): string {
  const by = t.words_by || t.sender;
  if (by !== t.sender) return `${name(by)}, changed from what ${name(t.sender)} sent`;
  return t.hold_answer === "change" ? `${name(by)}, changed after it was first sent` : name(by);
}

const row = (t: Task, now: number): BridgeRow => ({
  id: t.id,
  title: t.title,
  written_by: byline(t),
  business: businessName(t.business),
  has: Name(t.status === "submitted" ? t.delegator : t.assignee),
  gave: Name(t.delegator),
  due: centralTime(t.due_at),
  state: stateWord(t, now),
});

const tasksWhere = async (db: D1Database, where: string, ...args: unknown[]): Promise<Task[]> =>
  (await db.prepare(`SELECT * FROM agent_bridge_tasks WHERE ${where} LIMIT 500`).bind(...args).all<Task>()).results;

const dayOf = (ms: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", dateStyle: "short" }).format(ms);
const clockOf = (ms: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }).format(ms);

function headline(needYou: number, moving: number, stuck: number, museRead: number | null, now: number): string {
  const muse = museRead === null ? "Muse has not looked yet." : `Muse last looked ${dayOf(museRead) === dayOf(now) ? clockOf(museRead) : centralTime(museRead)}.`;
  return `${needYou} ${needYou === 1 ? "needs" : "need"} you. ${moving} moving. ${stuck} stuck. ${muse}`;
}

async function agentLines(env: Env, open: Task[], now: number): Promise<BridgeAgentLine[]> {
  const db = env.DB;
  const since = now - WEEK;
  const [accepted, returned, claims, keys, switches] = await db.batch<Record<string, number | string | null>>([
    db.prepare("SELECT assignee, due_at, closed_at FROM agent_bridge_tasks WHERE status = 'accepted' AND closed_at > ? LIMIT 2000").bind(since),
    db.prepare(`SELECT t.assignee, COUNT(*) AS n FROM agent_bridge_audit a JOIN agent_bridge_tasks t ON t.id = a.task_id
        WHERE a.tool = 'return_task' AND a.outcome = 'ok' AND a.at > ? GROUP BY t.assignee`).bind(since),
    db.prepare(`SELECT t.assignee, a.actor, MIN(a.at) - t.created_at AS wait, MIN(a.at) AS first FROM agent_bridge_audit a JOIN agent_bridge_tasks t ON t.id = a.task_id
        WHERE a.tool = 'claim_task' AND a.outcome = 'ok' GROUP BY t.id HAVING first > ? LIMIT 2000`).bind(since),
    db.prepare("SELECT agent_id, id, expires_at FROM agent_bridge_tokens WHERE revoked_at IS NULL AND expires_at > ? ORDER BY expires_at LIMIT 100").bind(now),
    db.prepare("SELECT id, enabled FROM agent_bridge_agents"),
  ]);
  const lines: BridgeAgentLine[] = [];
  for (const id of AGENTS.filter((a: string) => a !== "sequoia")) {
    const mine = accepted!.results.filter((t) => t.assignee === id);
    const waits = claims!.results.filter((c) => c.actor === id).map((c) => Number(c.wait));
    const live = keys!.results.filter((k) => k.agent_id === id);
    const until = live.length ? Math.max(...live.map((k) => Number(k.expires_at))) : undefined;
    const lastRead = (await agentRow(db, id)).last_read_at;
    lines.push({
      id,
      name: agentName(id),
      on: switches!.results.find((s) => s.id === id)?.enabled === 1,
      last_looked: lastRead === null ? null : centralTime(lastRead),
      key_note: !isOutside(id) ? null
        : until === undefined ? (id === "dot" ? "Not signed in, so it cannot connect." : "No connection key, so it cannot connect.")
        : until - now <= KEY_WARNING ? `Its ${id === "dot" ? "sign-in" : "connection key"} runs out ${centralTime(until)}.` : null,
      // Dot signs in instead of holding a key: its sign-in is ended on Disconnect Dot, never listed here.
      keys: id === "dot" ? [] : live.map((k) => ({ id: String(k.id), ends: centralTime(Number(k.expires_at)) })),
      open: open.filter((t) => t.assignee === id).length,
      week: {
        accepted: mine.length,
        returned: Number(returned!.results.find((r) => r.assignee === id)?.n ?? 0),
        late: open.filter((t) => t.assignee === id && late(t, now)).length + mine.filter((t) => Number(t.closed_at) > Number(t.due_at)).length,
        hours_to_first_claim: waits.length ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length / HOUR) * 10) / 10 : null,
      },
    });
  }
  return lines;
}

/** Why it is in front of her, in a few words: the row under it already names the job. A flag with no task keeps its title. */
function why(n: Need): string {
  const t = n.task;
  if (!t) return words(n).title;
  if (n.kind === "approve") return "Your yes or no";
  if (n.kind === "hold") return t.hold_answer === "disagree" ? `${agentName("muse")} and ${agentName(t.delegator)} disagree` : `${agentName("muse")} paused this`;
  if (n.kind === "alert") return `Flagged: ${FLAG_WORDS[n.alert?.flag ?? ""] ?? "something needs a look"}`;
  return n.kind === "blocked" ? "Stuck" : "Past due";
}

/** The board. Any read that fails fails the whole answer, so the screen says it could not check. */
export async function board(env: Env, now = Date.now()): Promise<BridgeBoard> {
  const db = env.DB;
  await syncCardsSoon(env, now);
  const open = await tasksWhere(db, `status NOT IN (${ENDED.map(() => "?").join(",")}) ORDER BY due_at, id`, ...ENDED);
  const done = await tasksWhere(db, "status = 'accepted' AND closed_at > ? ORDER BY closed_at DESC", now - WEEK);
  const wanting = await needs(db, now);
  const cards = await liveCards(db);
  const needsYou: BridgeNeed[] = wanting.map((n) => {
    const card = cards.find((c) => c.ref.subject === n.subject && (c.status === "pending" || c.status === "deferred"));
    return { key: n.subject, approval_id: card?.approval ?? null, heading: why(n), task: n.task ? row(n.task, now) : null };
  });
  // Never the same task in two groups: what needs her is taken out first, then what is stuck.
  const rest = open.filter((t) => !wanting.some((n) => n.subject === t.id));
  const isStuck = (t: Task) => ["blocked", "held", "held_check"].includes(t.status) || late(t, now);
  const stuck = rest.filter(isStuck);
  const moving = rest.filter((t) => !isStuck(t));
  const agents = await agentLines(env, open, now);
  const noelle = agents.find((a) => a.id === "noelle")!;
  const museRead = (await agentRow(db, "muse")).last_read_at;
  return {
    on: await bridgeOn(db),
    address: RESOURCE,
    headline: headline(needsYou.length, moving.length, stuck.length, museRead, now),
    // Her switch shows as set; Noelle may still be stood down with it on, and this line says she takes nothing.
    noelle_off: (await agentOn(env, "noelle")) ? null : `Noelle is not taking bridge tasks. ${noelle.open === 0 ? "Nothing waits" : noelle.open === 1 ? "1 item waits" : `${noelle.open} items wait`} for her.`,
    needs_you: needsYou,
    stuck: stuck.map((t) => row(t, now)),
    moving: moving.map((t) => row(t, now)),
    done: done.map((t) => row(t, now)),
    agents,
  };
}

const CHECKED: Record<string, string> = {
  open: "The words were checked and passed.", triage: "The words were checked: they need a yes.", refused: "The words were checked and refused.",
  held_check: "The words looked private, so no outside agent is shown them.", unread: "The words could not be checked yet.", no_model: "The words could not be checked yet.",
};
/** One plain sentence per thing that happened. A tool not named here is not shown, so no code name ever reaches her. */
const SENTENCES: Record<string, (who: string) => string> = {
  create_task: (who) => `${who} wrote the task.`, delegate_task: (who) => `${who} handed the task on.`, claim_task: (who) => `${who} started it.`,
  complete_task: (who) => `${who} sent it in.`, accept_task: (who) => `${who} accepted it.`, return_task: (who) => `${who} sent it back.`,
  withdraw_task: (who) => `${who} dropped it.`, reassign_task: (who) => `${who} moved it to someone else.`, reorder_task: (who) => `${who} changed its place in line.`,
  triage: (who) => `${who} checked it.`, hold_task: (who) => `${who} paused it.`, clear_hold: (who) => `${who} lifted the pause.`,
  lift_hold: (who) => `${who} lifted the pause.`, answer_hold: (who) => `${who} answered the pause.`, reply_task: (who) => `${who} replied.`,
  send_message: (who) => `${who} sent a message about it.`, raise_alert: (who) => `${who} flagged it.`,
  lease_lapsed: () => "The time to finish it ran out.", approval_expired: () => "The yes ran out after 7 days.",
  check_refused: () => "A check refused it.", check_waiting: () => "A check is waiting.",
  card_approve_words: (who) => `${who} approved the new words.`, card_drop: (who) => `${who} dropped it.`, card_go: (who) => `${who} lifted the pause.`,
  card_retry: (who) => `${who} asked for another try.`, card_day: (who) => `${who} gave it one more day.`, card_change: (who) => `${who} rewrote it.`,
};

async function history(db: D1Database, taskId: string): Promise<{ at: string; text: string }[]> {
  const { results } = await db.prepare("SELECT at, actor, tool, outcome FROM agent_bridge_audit WHERE task_id = ? ORDER BY id LIMIT 500").bind(taskId)
    .all<{ at: number; actor: string; tool: string; outcome: string }>();
  return results.flatMap((r) => {
    const text = r.tool === "triage_read" || r.tool === "deliver" ? CHECKED[r.outcome]
      : r.tool === "decide" ? "You answered it."
      : SENTENCES[r.tool]?.(Name(r.actor === "system" ? null : r.actor).replace("an unknown agent", "Boss OS"));
    return text ? [{ at: centralTime(r.at), text }] : [];
  });
}

/** The reasons already on the task: the pause (with the other side's answer), the send-back, and why it is stuck. */
async function reasons(db: D1Database, t: Task): Promise<Written[]> {
  const out: Written[] = [];
  if (t.status === "held" && t.hold_reason) {
    out.push({ label: "Why it was paused", text: t.hold_reason, written_by: agentName("muse") });
    const answer = await db.prepare("SELECT body FROM agent_bridge_messages WHERE task_id = ? AND sender = ? AND verdict = 'ok' AND body <> '' AND created_at >= ? AND recipient <> 'sequoia' ORDER BY created_at DESC, id DESC LIMIT 1")
      .bind(t.id, t.delegator, t.held_at ?? 0).first<{ body: string }>();
    if (t.delegator !== "sequoia") {
      out.push({ label: `${agentName(t.delegator)}'s answer`, text: answer?.body ?? (t.hold_answer ? "No reason was given." : "No answer yet."), written_by: answer ? name(t.delegator) : "Boss OS" });
    }
  }
  if (t.return_reason) out.push({ label: "Why it was sent back", text: t.return_reason, written_by: name(await returnedBy(db, t, Number.MAX_SAFE_INTEGER)) });
  if (t.blocked_reason) out.push({ label: "Why it is stuck", text: t.blocked_reason, written_by: name(t.assignee) });
  return out;
}

/** Who actually sent it back: she or the lead may, so the delegator is only the fallback. */
async function returnedBy(db: D1Database, t: Task, until: number): Promise<string> {
  const row = await db.prepare("SELECT actor FROM agent_bridge_audit WHERE task_id = ? AND tool = 'return_task' AND outcome = 'ok' AND at <= ? ORDER BY id DESC LIMIT 1")
    .bind(t.id, until).first<{ actor: string }>();
  return row?.actor ?? t.delegator;
}

/** What an earlier assignee wrote before the task moved: kept for her alone, so it is on her task page. */
async function earlier(db: D1Database, t: Task): Promise<Written[]> {
  const { results } = await db.prepare("SELECT at, assignee, words FROM agent_bridge_history WHERE task_id = ? ORDER BY at, id LIMIT 20").bind(t.id).all<{ at: number; assignee: string; words: string }>();
  const sentBack = await Promise.all(results.map((h) => returnedBy(db, t, h.at)));
  return results.flatMap((h, i) => {
    const w = JSON.parse(h.words) as Record<string, string | null>;
    const item = (label: string, text: string | null | undefined, by: string): Written[] => (text ? [{ label, text, written_by: name(by) }] : []);
    return [
      ...item("Handed in before it moved", w.output, h.assignee),
      ...((JSON.parse(w.evidence ?? "[]") as Evidence[]).flatMap((e) => item("Proof from before it moved", e.value, h.assignee))),
      ...(w.evidence_page ? [{ label: "What the linked page said before it moved", text: w.evidence_page.slice(0, 4000), written_by: `the linked page, sent by ${name(h.assignee)}` }] : []),
      ...item("Sent back before it moved", w.return_reason, sentBack[i]!),
      ...item("Stuck before it moved", w.blocked_reason, h.assignee),
      ...item("Paused before it moved", w.hold_reason, "muse"),
    ];
  });
}

function proof(t: Task): Written[] {
  const by = name(t.assignee);
  const out: Written[] = [];
  if (t.output) out.push({ label: "What was handed in", text: t.output, written_by: by });
  for (const e of JSON.parse(t.evidence ?? "[]") as Evidence[]) {
    const label = e.kind === "link" ? "Link" : e.kind === "text" ? "Proof" : "Number";
    out.push({ label, text: e.source ? `${e.value} (source: ${e.source})` : e.value, written_by: by });
    if (e.kind === "link" && !t.evidence_page) out.push({ label: "The linked page", text: "It could not be read.", written_by: "Boss OS" });
  }
  if (t.evidence_page) out.push({ label: "What the linked page says", text: t.evidence_page.slice(0, 4000), written_by: `the linked page, sent by ${by}` });
  return out;
}

const WANTED: Record<string, string> = { link: "A link", text: "A written note", number_with_source: "A number and where it came from" };

export async function taskPage(env: Env, id: string, now = Date.now()): Promise<BridgeTask> {
  const db = env.DB;
  const t = (await taskById(db, id)) ?? refuse(404, "no_task", "No such task.");
  const card = (await liveCards(db)).find((c) => c.ref.subject === t.id && (c.status === "pending" || c.status === "deferred"));
  return {
    ...row(t, now),
    brief: t.brief,
    criteria: t.criteria,
    evidence_wanted: WANTED[t.evidence_required] ?? "Proof",
    evidence: proof(t),
    notes: [...await reasons(db, t), ...await earlier(db, t)],
    recommendation: await recommendation(db, t.id),
    card: card?.approval ?? null,
    history: await history(db, t.id),
  };
}

// ─── The card ───────────────────────────────────────────────────────────────

const outsideLine = (t: Task) => isOutside(t.assignee)
  ? `A yes shows this task's words to ${agentName(t.assignee)}, which runs in ${COMPANY[t.assignee]}'s app. Nothing else leaves Boss OS.`
  : `Nothing leaves Boss OS. A yes means ${t.assignee === "sequoia" ? "you take it on" : `${agentName(t.assignee)} prepares it`}. It does not send.`;

function choicesFor(n: Need): BridgeCardView["choices"] {
  const pick = (yes: string, no?: string, change = false): BridgeCardView["choices"] => [
    { id: "yes", label: yes },
    ...(change ? [{ id: "change" as const, label: "Change" }] : []),
    ...(no ? [{ id: "no" as const, label: no }] : []),
  ];
  if (n.kind === "approve") return pick("Approve", "No", true);
  if (n.kind === "hold") return pick(goApproves(n.task!) ? "Approve and go ahead" : "Go ahead", "Drop", true);
  if (n.kind === "alert") return n.task ? pick(afterFlag(n.task) === "the task carries on" ? "Keep going" : "Keep it", "Drop") : pick("Noted");
  if (n.kind === "blocked") return pick("Try again", "Drop");
  return pick("Give one more day", "Drop");
}

function askOf(n: Need): string {
  const t = n.task;
  if (!t) return `${n.alert!.subject ? agentName(n.alert!.subject) : "The bridge"}: ${FLAG_WORDS[n.alert!.flag] ?? "something needs a look"}. No task is tied to this flag.`;
  const job = `${businessName(t.business)} task`;
  if (n.kind === "approve") return `${Name(t.sender)} wants ${name(t.assignee)} to do a ${job}.`;
  if (n.kind === "hold") return `${agentName("muse")} paused a ${job} that ${name(t.delegator)} gave to ${name(t.assignee)}.`;
  if (n.kind === "alert") return `A ${job} for ${name(t.assignee)} was flagged: ${FLAG_WORDS[n.alert!.flag] ?? "something needs a look"}.`;
  if (n.kind === "blocked") return `A ${job} for ${name(t.assignee)} is stuck.`;
  return `A ${job} for ${name(t.assignee)} is past due.`;
}

function leavesOf(n: Need): string {
  const t = n.task;
  if (!t) return "Nothing leaves Boss OS. This closes the flag.";
  if (n.kind === "approve") return outsideLine(t);
  const stays = "Nothing leaves Boss OS.";
  const sees = isOutside(t.assignee) ? `${agentName(t.assignee)} sees the task again in ${COMPANY[t.assignee]}'s app. Nothing else leaves Boss OS.` : `${stays} Nothing is sent.`;
  if (n.kind === "hold") {
    // A task paused before its yes: going ahead is that yes, and the card says so before she taps.
    if (goApproves(t)) {
      const first = "This task is not approved yet. Going ahead is your yes to it";
      return isOutside(t.assignee)
        ? `${first}, so ${agentName(t.assignee)} can start work on it in ${COMPANY[t.assignee]}'s app. ${agentName(t.assignee)} may already have read its words. Nothing else leaves Boss OS.`
        : `${first}. Nothing more leaves Boss OS. Nothing is sent.`;
    }
    if (t.prior_status === "triage" && t.approval === "unread") return "The pause is lifted and it goes back to be checked. Nothing is sent.";
    return `The pause is lifted. ${sees}`;
  }
  if (n.kind === "alert") return `${stays} The flag closes and ${afterFlag(t)}.`;
  if (n.kind === "blocked") return `It goes back on the list. ${sees}`;
  return `${stays} The due time moves one day.`;
}

interface CardRow { approval: string; title: string; status: string; judgement: string; state: string; detail: string | null }
const cardRow = async (db: D1Database, approvalId: string): Promise<CardRow> =>
  (await db.prepare(`SELECT a.id AS approval, a.title, a.status, j.id AS judgement, j.state, j.resume_detail AS detail
      FROM approvals a JOIN judgement_calls j ON j.approval_id = a.id WHERE a.id = ? AND j.resume_kind = ?`)
    .bind(approvalId, RESUME_KIND).first<CardRow>()) ?? refuse(404, "no_card", "No such card.");

const openCard = (c: CardRow) => c.state === "awaiting" && (c.status === "pending" || c.status === "deferred");

export async function cardView(env: Env, approvalId: string, now = Date.now()): Promise<BridgeCardView> {
  const db = env.DB;
  const c = await cardRow(db, approvalId);
  // Never the stored title: the heading is drawn from the task itself.
  const empty = { approval_id: c.approval, hash: "", heading: "Agent Bridge", task_id: null, business: null, ask: "", words: null, notes: [], leaves: "", recommendation: null, choices: [] };
  if (!openCard(c)) return { ...empty, settled: "This one is already settled." };
  const ref = JSON.parse(c.detail ?? "{}") as Ref;
  const need = await current(db, ref, now);
  if (!need) return { ...empty, settled: STALE };
  const t = need.task;
  const notes = t ? await reasons(db, t) : [];
  if (need.alert?.line) {
    const by = await db.prepare("SELECT actor FROM agent_bridge_audit WHERE tool = 'raise_alert' AND message_id = ? ORDER BY id LIMIT 1").bind(need.alert.id).first<{ actor: string }>();
    notes.unshift({ label: "The flag says", text: need.alert.line, written_by: by ? name(by.actor) : "Boss OS" });
  }
  return {
    ...empty,
    heading: words(need).title,
    hash: ref.hash,
    settled: null,
    task_id: t?.id ?? null,
    business: t ? businessName(t.business) : null,
    ask: askOf(need),
    words: t ? { title: t.title, brief: t.brief, criteria: t.criteria, written_by: byline(t) } : null,
    notes,
    leaves: leavesOf(need),
    recommendation: t ? await recommendation(db, t.id) : null,
    choices: choicesFor(need),
  };
}

export interface CardTap { choice: CardChoice; hash: string; edit?: { title: string; brief: string; criteria: string } }

/** Her tap on a card. The hash must be the one the screen was drawn from, and only one tap ever acts. */
/** `tapped` is set by tapGuard alone, after her passkey answered for exactly this request. */
export async function decideCard(env: Env, approvalId: string, tap: CardTap, now = Date.now(), tapped = false): Promise<{ said: string }> {
  const db = env.DB;
  const stale = async (): Promise<never> => {
    await syncCardsSoon(env, now);
    return refuse(409, "changed", STALE);
  };
  const c = await cardRow(db, approvalId);
  if (!openCard(c)) return refuse(409, "settled", "Nothing changed: this one is already settled.");
  const ref = JSON.parse(c.detail ?? "{}") as Ref;
  const need = ref.hash === tap.hash ? await current(db, ref, now) : null;
  if (!need) return stale();
  if (!choicesFor(need).some((x) => x.id === tap.choice)) return refuse(400, "no_such_choice", "That is not one of this card's choices.");

  if (tap.choice === "change") {
    const edit = tap.edit ?? refuse(400, "bad_input", "Write the new words first.");
    // Claim the card before the words move, so a second tap finds it taken.
    const claim = await db.prepare("UPDATE approvals SET status = 'rejected', decided_at = ?, decided_by = 'boss', decision_note = 'Changed: new words saved on the card' WHERE id = ? AND status IN ('pending','deferred')")
      .bind(now, c.approval).run();
    if (claim.meta.changes !== 1) return refuse(409, "settled", "Nothing changed: this one is already settled.");
    let said: string;
    try {
      said = await rewrite(env, ref, edit, now);
    } catch (e) {
      await db.prepare("UPDATE approvals SET status = 'pending', decided_at = NULL, decided_by = NULL, decision_note = NULL WHERE id = ?").bind(c.approval).run();
      throw e;
    }
    await db.prepare("UPDATE judgement_calls SET state = 'superseded', updated_at = ? WHERE id = ? AND state = 'awaiting'").bind(now, c.judgement).run();
    await syncCardsSoon(env, now);
    return { said };
  }

  try {
    await decideApproval(env, { id: c.approval, decision: tap.choice === "yes" ? "approved" : "rejected", decidedBy: "boss", tapped });
  } catch (e) {
    if (e instanceof Error && /already/i.test(e.message)) return refuse(409, "settled", "Nothing changed: this one is already settled.");
    throw e;
  }
  const after = await db.prepare("SELECT state, resume_detail AS said FROM judgement_calls WHERE id = ?").bind(c.judgement).first<{ state: string; said: string | null }>();
  await syncCardsSoon(env, now);
  // Still awaiting means the work behind the tap did not run.
  if (!after || after.state === "awaiting" || !after.said) throw new BridgeError(503, "not_carried_out", "Your answer was saved but not carried out. A new card will follow within the hour.");
  if (after.said === STALE) return refuse(409, "changed", STALE);
  return { said: after.said };
}
