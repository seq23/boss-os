import type { Env } from "../env";
import { newId, sha256Hex } from "../lib/id";
import { AppError } from "../lib/http";
import { activeRoster } from "../intake/inboundMail";
import { offDesk } from "../../../shared/boss/intake/mail.mjs";
import { admitTask } from "../tasks/admit";
import type { Brief } from "../intake/firstRead";
import { classifyAtDoor } from "../intake/taskRead";
import type { Classification } from "../intake/classify";
import { DEFAULT_MODEL_ACCESS } from "../../../shared/boss/governance";
import { readAssignments, type SimoneAssignment } from "../../../shared/boss/intake/simoneRouting.mjs";
import { shortTitle } from "../../../shared/boss/intake/triage.mjs";
import { constraintsOnRecord } from "../service/constraints";
import { rewriteReasonsBlock } from "../rewriteReasons/store";
import { dueLine, heldDue } from "../../../shared/boss/service/dueTime.mjs";
import { sizeUsdIn } from "../../../shared/boss/intake/handoff.mjs";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { OPERATIONS_ENABLED, operatingStopped, STOP_UNREAD_LINE } from "../lib/operatingStop";
import { releaseTech, sweepTech, TECH_TRIES } from "./simoneTechRun";
import { voiceHeardLine, unheardLines } from "../intake/voiceNotes";
import { SIMONE, SIMONE_RUN_ATTEMPTS, SIMONE_TOOL_STEPS } from "./simoneAuthority";
import { BOOKED_SOURCE, STUCK_SOURCE } from "../../../shared/boss/simoneStuck.mjs";
import { dayIdInZone, zonedTime } from "../../../shared/boss/timezone";
import { noticeOnce } from "../service/notices";
import { brainBlockFor } from "../brains/store";
import { BY_VOICE_ANSWER_SUBJECT } from "./simoneAsks";
import { GITHUB_RETRY_MS } from "./agentTurn";
import { ASK_BACKOFF_MS, ASK_FAULT_TRIES, macLane, type Due, type Handoff } from "./wakeTimes";
import { SEAT_REFUSED } from "./seatRefused";
import { simoneDigest } from "../agentBridge/digest";
import { beat } from "./heartbeat";
import { NOT_HELD_SQL, notHeld } from "./cloud/held";
export { SIMONE } from "./simoneAuthority";

export const SIMONE_LEASE_MS = 3 * 60 * 60_000;
export const SIMONE_AVAILABLE = "json_extract(input, '$.taken_over') IS NULL AND json_extract(input, '$.held_by_her') IS NULL";
const CHIEF = "CASE WHEN json_valid(input) THEN json_extract(input, '$.agent') END = 'simone'";

/** A free lane's draft: words only, and whether anything still needs a lane with tools. */
export interface SimoneDraft { lane: string; text: string; needs_tools: boolean }

export interface SimoneMessage {
  /** "voice" (22 Dec 2026) came through the Siri door with its own key: never trusted like a typed ask. */
  /** "tech_request" (26 Dec 2026) is a fault West Peek's agents filed (simoneTech.ts): data, with the narrowest tools. */
  source: "boss_inbound_mail" | "tell_simone" | "boss_page" | "simone_daily" | "voice" | "tech_request" | "simone_stuck" | "simone_booked" | "agent_bridge" | "capability_test" | "grader_regression";
  /** The outside grader's TEST (graderDoor.ts): its own fixture file and today's nonce; `rung` once its TEST mail left. */
  capability?: { fixture: string; nonce: string; rung?: number };
  tech?: import("./simoneTech").TechRequest;
  /** One digest per filed id: the same id with other words is refused. */
  tech_digest?: string;
  /** Claimed by her Mac only, never a GitHub turn. */
  agent_mac_only?: 1;
  subject: string;
  body: string;
  /** A short look she was woken for after 4 hours with no finished turn (wake.ts): lowest priority, dropped if it stops. */
  look?: 1;
  context?: string;
  mail_id?: string;
  console?: true;
  has_mail_material?: boolean;
  /** A follow-up Simone booked (simoneSchedule.ts): its job key. */
  scheduled?: string;
  /** The weekly check of the GitHub lane (laneProof.ts): only the dispatch made for it claims it. */
  lane_proof?: 1;
  /** That check got no answer: her turn to find out why, which waits across days. */
  lane_missed?: 1;
  /** A stopped-work turn (stuckWork.ts): the ids it was handed. */
  stuck?: string[];
  from?: string;
  message_id?: string;
  reply_chain?: string[];
  simone_handoff_plan?: SimoneAssignment[];
  simone_handoff_reply?: { text?: string; work?: string[] };
  thread_jobs?: Array<{ id: string; employee: string; title: string; status: string }>;
  to?: string;
  /** What a free lane drafted while no lane with tools could run (scripts/ops/lib/free-draft.mjs). The item stays open. */
  simone_draft?: SimoneDraft & { lease: number };
  /** No model could check her email for a stop (operatingStop.ts): her reply says so and how to stop. */
  stop_unread?: true;
  /** How many of her voice notes Simone heard (transcribed) through read_mail_material; her reply says so. */
  voice_heard?: number;
  /** Voice notes that could not be transcribed on the last try: her reply names each, as a stop, never silence. */
  voice_unheard?: Array<{ filename: string; reason: string }>;
  /** A daily pass's unit: always "whole" since 5 Dec 2026 (fileSimoneDaily); the Mac's OUTPUT line names it. */
  unit?: string;
  /** Work earlier attempts of this task finished and recorded before a stop (releaseSimone). Never redone. */
  simone_done?: Array<{ lease: number; text: string; work: string[] }>;
}

const DAILY_WHOLE = "Read the operating inventory and its receiving-end evidence. Inspect the misses you can address with your existing tools, act where you have authority, and record what changed. Hold each programme's result and plan, not only whether its jobs ran: open every zero or missed goal today for its real cause (the job, held items, switches), and review a plan that is new, missing its goal or a month old as the buyer, an industry veteran, a lawyer and Sequoia. Fix what is free and can be undone; money, sign-ins, legal, outside sends and your own limits wait for her. A paused job shows its reason, who and since when; one nobody chose is a fault. Keep any unreadable or unproven result open, and never end a line at \"I did not check\".";

/**
 * ONE DAILY PASS (5 Dec 2026, her "Stop the leak: Simone checks once a day"). The first wake of a
 * Central day (the Mac's 06:00 tick; the next tick if the Mac slept) files ONE task keyed by the day:
 * read the operating inventory, act on the misses within her authority, record what changed. A later
 * wake the same day files nothing. It replaced one task per inventory kind (28 Nov 2026): eleven
 * tasks a day, each re-queued on every "OUTPUT: 0 done" with no bound, ran 55 times on 4 Dec. A stop
 * still keeps its finished work (`simone_done`), so a retry does only the rest.
 */
export async function fileSimoneDaily(env: Env, now = Date.now()) {
  const key = dayIdInZone(now).replaceAll("-", "");
  // The Agent Bridge digest (design 10) is read fresh when the day is filed; "" while the bridge is off.
  const digest = await simoneDigest(env);
  return [await fileSimoneMessage(env, { source: "simone_daily", subject: "Simone’s daily work", unit: "whole", body: digest ? `${DAILY_WHOLE}\n\n${digest}` : DAILY_WHOLE }, key, now)];
}

/** Midnight of `now`'s Central day: a daily pass filed before it is a day that has passed. */
export const simoneDayStart = (now: number) => {
  const [y, m, d] = dayIdInZone(now).split("-").map(Number) as [number, number, number];
  return zonedTime(y, m, d);
};
/** The task id a keyed message is filed under. */
export const simoneTaskId = async (key: string) => `tsk_${(await sha256Hex(`simone:${key}`)).slice(0, 32)}`;

/** The classification Simone's own work list declares; the first read may only tighten it. */
export const SIMONE_DECLARED: Classification = {
  intakeKind: "one_off", risk: "low", sensitivity: "internal", modelAccess: DEFAULT_MODEL_ACCESS, audience: "internal",
  executionAssignment: "AI_EXECUTE_WITH_NOTICE", reason: "A message on Simone's work list.", matched: ["declared_simone"],
};

export async function fileSimoneMessage(env: Env, message: SimoneMessage, key?: string, now?: number): Promise<string>;
export async function fileSimoneMessage(env: Env, message: SimoneMessage, key: string, now: number, arrival: { objectKey: string | null; brief?: Brief | null }): Promise<string | null>;
export async function fileSimoneMessage(env: Env, message: SimoneMessage, key?: string, now = Date.now(), arrival?: { objectKey: string | null; brief?: Brief | null }) {
  const id = key ? await simoneTaskId(key) : newId("tsk");
  const title = message.subject.slice(0, 180) || "Message to Simone";
  /*
   * SIMONE'S WORK LIST IS A DOOR TOO (4 Dec 2026, "The first read reads every door, not mail only"). Her message's kind
   * stays this door's own (`one_off`, run by Simone with notice); the first read may only raise its risk or mark it as
   * going outside. No model answered: the declared row stands, and `task_first_read` logs why.
   */
  // A keyed message filed before (a redelivery, the daily list asked again) is not read twice: the insert below keeps the first.
  const filed = key ? await env.DB.prepare(`SELECT 1 AS x FROM tasks WHERE id = ?`).bind(id).first<{ x: number }>().catch(() => null) : null;
  // A look is code's own fixed words: no first read, so no model call before her turn.
  const { classification: c, read } = filed || message.look
    ? { classification: SIMONE_DECLARED, read: null }
    // Her mail was read once already, at the door, by Simone on the first_read chain: never read twice (9 Dec 2026).
    : await classifyAtDoor(env, "simone", { title, prompt: message.body ?? "" }, { declared: SIMONE_DECLARED, now, ...(arrival && arrival.brief !== undefined ? { brief: arrival.brief } : {}) });
  const input = { ...message, agent: "simone", first_read: read };
  const [, , linked] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at, intake_kind,
         execution_assignment, risk, sensitivity, audience, cost_mode)
       VALUES (?, 'ops', ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, 'PLAN_ONLY')
       ON CONFLICT(id) DO NOTHING`,
    ).bind(id, SIMONE, title, JSON.stringify(input), now, c.intakeKind, c.executionAssignment, c.risk, c.sensitivity, c.audience),
    env.DB.prepare(
      `INSERT INTO task_events (id, task_id, ts, event) VALUES (?, ?, ?, 'intake') ON CONFLICT(id) DO NOTHING`,
    ).bind(`tev_${id}_intake`, id, now),
    ...(arrival ? [env.DB.prepare(
      `UPDATE boss_inbound_mail SET outcome = 'SIMONE_QUEUED', why = 'Simone has the message on her work list.',
         employee_id = ?, task_id = ?, object_key = ?, reply_state = 'agent_pending'
       WHERE id = ? AND authorised = 1 AND outcome = 'RECEIVED'
         AND id = (SELECT json_extract(input, '$.mail_id') FROM tasks WHERE id = ?)`,
    ).bind(SIMONE, id, arrival.objectKey, message.mail_id, id), env.DB.prepare(
      `UPDATE boss_inbound_mail SET outcome = 'DUPLICATE', why = 'This delivery already has a Simone run.',
         object_key = ?, reply_state = 'none_due'
       WHERE id = ? AND authorised = 1 AND outcome = 'RECEIVED'`,
    ).bind(arrival.objectKey, message.mail_id)] : []),
  ]);
  // The event is the main wake (wake.ts). A ring that fails is picked up by the next one-minute tick.
  if (!filed && !message.look) {
    await import("./wake").then(({ ringOnEvent }) => ringOnEvent(env, now))
      .catch((e) => console.error(`wake: ${id} not rung (${e instanceof Error ? e.message : String(e)})`));
  }
  return !arrival || linked?.meta.changes ? id : null;
}

interface ClaimedTask {
  id: string;
  input: string;
  attempts: number;
  created_at: number;
}

/*
 * HER MAIL BEFORE THE DAILY PASS (28 Nov 2026): an owner message is claimed ahead of the daily pass
 * instead of waiting behind it. A daily pass from an earlier Central day is never claimed (5 Dec 2026):
 * today's pass is the check, so yesterday's leftover never runs beside it.
 */
/** The asks her own words filed: the only ones the text-only answer takes. */
export const OWNER_SOURCES = "('boss_inbound_mail', 'tell_simone', 'boss_page', 'voice')";
/** How old one of them must be before the text-only answer takes it. */
export const TEXT_AFTER_MS = 30 * 60_000;
/**
 * What the container may take: asks GitHub could not start, and, while GitHub is refusing, what is due. Not one of her
 * asks a container turn ran out of time on (`agent_capped`, cloud/lease.ts) until the text answer or her Mac has had it.
 */
const CONTAINER_TAKES = `((json_extract(input, '$.agent_handoff') IS NOT NULL OR (? = 1 AND COALESCE(json_extract(input, '$.agent_github_at'), 0) <= ?
             AND created_at <= CASE WHEN json_extract(input, '$.source') IN ${OWNER_SOURCES} OR risk = 'high' THEN ? ELSE ? END))
           AND NOT (json_extract(input, '$.agent_capped') IS NOT NULL AND COALESCE(json_extract(input, '$.source'), '') IN ${OWNER_SOURCES}))`;
const containerTakes = (box: Handoff | null, now: number) => [Number(box?.refusing), now - GITHUB_RETRY_MS, box?.urgentBefore ?? 0, box?.routineBefore ?? 0];

/**
 * Claims the next call. `turn` marks the claim as a GitHub run's (agentTurn.ts); a claim without it clears that mark, so
 * a late GitHub run can no longer pick up a call her Mac has since taken. A call released as MAC_ONLY waits for her Mac.
 * A tech request (simoneTech.ts) is taken only by her Mac's runner that says it runs the narrow repair turn (`tech`):
 * an older checkout and a GitHub run never get one.
 * A stuck-work turn (simoneStuck.mjs) is taken only by a runner that says it runs it (`stuck`): an older checkout
 * would hand it the wrong tools.
 * ORDER: the owner's own messages, then a West Peek repair (27 Dec 2026, so it never waits hours behind other turns), then a
 * stuck-work turn, then the daily pass and the follow-ups she booked (a follow-up waits for its turn across days).
 */
export async function claimSimone(env: Env, now = Date.now(), cloud = false, turn: string | null = null, tech = false, stuck = false, only: string | null = null, booked = false, bridge = false, due: Due | null = null, waits = due !== null, box: Handoff | null = null, leave: Handoff | null = null) {
  if (await operatingStopped(env.DB)) return null;
  const repairs = tech && !cloud && turn === null;
  // A recheck that cannot run never stops her own messages from being claimed.
  if (repairs) await sweepTech(env, now, SIMONE_LEASE_MS).catch(() => {});
  const records = await onRecord(env); // read first: a failed read claims nothing
  // A new run reads every word she has added, so the "she added words mid-run" mark from the last run goes: left
  // on, it would refuse this run's tools, and its draft if a limit ends it.
  // `agent_handoff` (GitHub could not start it) is dropped once her Mac or GitHub takes the ask; the text-only rung leaves it.
  // The container sets no `agent_unstarted` or `agent_github_at`: its lease watches it, and GitHub's wait stays as it was.
  const mark = box
    ? "json_remove(json_set(input, '$.simone_tool_steps', 0, '$.agent_dispatch', ?, '$.agent_cloud_tried', 1), '$.agent_unstarted', '$.steer_pending')"
    : turn
      ? "json_set(json_remove(input, '$.steer_pending', '$.agent_handoff'), '$.simone_tool_steps', 0, '$.agent_dispatch', ?, '$.agent_github_at', ?, '$.agent_unstarted', 1)"
      : `json_remove(json_set(input, '$.simone_tool_steps', 0), '$.agent_dispatch', '$.agent_unstarted', '$.steer_pending', '$.agent_capped', '$.agent_text_held'${cloud ? "" : ", '$.agent_handoff'"})`;
  // ONE TURN AT A TIME: a GitHub run holds off every claim; her Mac's running turn holds off GitHub unless her Mac is gone.
  const macGone = turn !== null && await macLane(env.DB, "simone", now) === "missing";
  const row = await env.DB.prepare(
    `UPDATE tasks SET status = 'running', started_at = ?, attempts = COALESCE(attempts, 0) + 1,
       input = ${mark}
       WHERE id = (
         SELECT id FROM tasks WHERE employee_id = ? AND ${CHIEF} AND ${SIMONE_AVAILABLE}
           AND (status = 'queued' OR (status = 'running' AND started_at <= ?)) AND ${OPERATIONS_ENABLED}
           AND (json_extract(input, '$.source') IS NOT 'tech_request' OR (? = 1 AND json_extract(input, '$.tech.kind') IN ('repair', 'second_read')
             AND json_extract(input, '$.tech_pr') IS NULL AND COALESCE(json_extract(input, '$.tech_tries'), 0) < ?
             AND COALESCE(json_extract(input, '$.tech_after'), 0) <= ?))
           AND (? = 0 OR (json_extract(input, '$.source') IN ('boss_inbound_mail', 'tell_simone', 'boss_page', 'voice') AND created_at <= ?))
           AND (json_extract(input, '$.source') IS NOT 'simone_daily' OR json_extract(input, '$.scheduled') IS NOT NULL
             OR json_extract(input, '$.lane_missed') IS NOT NULL OR created_at >= ?)
           AND ((? IS NULL AND json_extract(input, '$.lane_proof') IS NULL) OR id = ?)
           AND (json_extract(input, '$.source') IS NOT 'simone_stuck' OR (? = 1 AND created_at >= ?))
           AND (json_extract(input, '$.source') IS NOT 'capability_test' OR created_at >= ?)
           AND (json_extract(input, '$.source') IS NOT 'simone_booked' OR ? = 1)
           AND (json_extract(input, '$.source') IS NOT 'agent_bridge' OR ? = 1)
           AND (? = 0 OR json_extract(input, '$.agent_mac_only') IS NOT 1)
           AND (? = 0 OR COALESCE(json_extract(input, '$.agent_github_at'), 0) <= ?)
           AND (? = 0 OR ${CONTAINER_TAKES})
           AND (? = 0 OR NOT (${CONTAINER_TAKES} AND json_extract(input, '$.agent_cloud_tried') IS NULL))
           AND ${NOT_HELD_SQL}
           AND (? = 0 OR COALESCE(json_extract(input, '$.agent_after'), 0) <= ?)
           AND (? = 0 OR created_at <= CASE WHEN json_extract(input, '$.source') IN ('boss_inbound_mail', 'tell_simone', 'boss_page', 'voice') OR risk = 'high' THEN ? ELSE ? END)
           AND (? = 1 OR NOT EXISTS (SELECT 1 FROM tasks o WHERE o.employee_id = ? AND o.id != tasks.id AND o.status = 'running' AND o.started_at > ?
             AND CASE WHEN json_valid(o.input) THEN json_extract(o.input, '$.agent') END = 'simone'
             AND (json_extract(o.input, '$.agent_dispatch') IS NOT NULL OR ? = 1)))
         ORDER BY json_extract(input, '$.look') IS 1, json_extract(input, '$.state') IS NOT 'refused',
           json_extract(input, '$.source') IN ('simone_daily', 'simone_booked'), json_extract(input, '$.source') = 'simone_stuck',
           json_extract(input, '$.source') = 'agent_bridge',
           json_extract(input, '$.source') = 'tech_request', attempts - COALESCE(json_extract(input, '$.agent_unrun'), 0), created_at, id LIMIT 1
       ) RETURNING id, input, attempts, created_at`,
  ).bind(
    now, ...(turn ? box ? [turn] : [turn, now] : []), SIMONE, now - SIMONE_LEASE_MS, Number(repairs), TECH_TRIES, now, Number(cloud), now - TEXT_AFTER_MS, simoneDayStart(now), only, only,
    Number(stuck), simoneDayStart(now), simoneDayStart(now), Number(booked), Number(bridge && !cloud && turn === null),
    Number(cloud || turn !== null), Number(turn !== null && !box), now - GITHUB_RETRY_MS,
    Number(box !== null), ...containerTakes(box, now),
    Number(leave !== null), ...containerTakes(leave, now), ...notHeld("simone", now, turn),
    Number(waits), now,
    Number(due !== null), due?.urgentBefore ?? 0, due?.routineBefore ?? 0,
    Number(cloud || only !== null), SIMONE, now - SIMONE_LEASE_MS, Number(turn !== null && !macGone),
  ).first<ClaimedTask>();
  if (!row) return null;
  // The try is counted at the claim, so a run that dies still counts (simoneTechRun.ts gives it back when nothing failed).
  await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.tech_tries', COALESCE(json_extract(input, '$.tech_tries'), 0) + 1)
    WHERE id = ? AND json_extract(input, '$.source') = 'tech_request'`).bind(row.id).run();
  // A cloud turn that took work is Simone at work too; the Mac's claims beat in routes/simone.ts.
  if (cloud) await beat(env.DB, "simone", "cloud", now);
  return simoneCall(env, row, now, cloud, records);
}

/** The call a GitHub run was started for: still running, on that lease, and marked with that run's turn. Else null. */
export async function claimedSimone(env: Env, id: string, lease: number, turn: string, now = Date.now()) {
  if (await operatingStopped(env.DB)) return null;
  // One statement: the run is marked started (never given back after this, wake.ts) only if it still holds the call.
  const row = (await env.DB.prepare(
    `UPDATE tasks SET input = json_remove(input, '$.agent_unstarted') WHERE id = ? AND employee_id = ? AND ${CHIEF} AND status = 'running'
       AND attempts = ? AND json_extract(input, '$.agent_dispatch') = ? RETURNING id, input, attempts, created_at`,
  ).bind(id, SIMONE, lease, turn).run<ClaimedTask>()).results?.[0];
  if (!row) return null;
  return simoneCall(env, row, now, false, await onRecord(env));
}

/** Puts a call back as it was before a GitHub claim whose run never started: no try counted, no cooldown. */
export async function undoDispatchClaim(env: Env, id: string, lease: number) {
  await env.DB.prepare(
    `UPDATE tasks SET status = 'queued', started_at = NULL,
       input = json_set(json_remove(input, '$.agent_dispatch', '$.agent_github_at', '$.agent_unstarted'), '$.agent_unrun', COALESCE(json_extract(input, '$.agent_unrun'), 0) + 1)
       WHERE id = ? AND employee_id = ? AND ${CHIEF} AND status = 'running' AND attempts = ?`,
  ).bind(id, SIMONE, lease).run();
}

/** Puts a call back when the container never ran it: no try counted; GitHub's wait and the handoff mark stay. */
export async function undoContainerClaim(env: Env, id: string, lease: number) {
  await env.DB.prepare(
    `UPDATE tasks SET status = 'queued', started_at = NULL,
       input = json_set(json_remove(input, '$.agent_dispatch'), '$.agent_unrun', COALESCE(json_extract(input, '$.agent_unrun'), 0) + 1)
       WHERE id = ? AND employee_id = ? AND ${CHIEF} AND status = 'running' AND attempts = ?`,
  ).bind(id, SIMONE, lease).run();
}

/** A GitHub run for Simone is still inside its lease: her turns go one at a time. */
export async function githubTurnRunning(env: Env, now = Date.now()): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT id FROM tasks WHERE employee_id = ? AND ${CHIEF} AND status = 'running' AND started_at > ?
       AND json_extract(input, '$.agent_dispatch') IS NOT NULL LIMIT 1`,
  ).bind(SIMONE, now - SIMONE_LEASE_MS).first<{ id: string }>();
  return Boolean(row);
}

const onRecord = (env: Env) => Promise.all([activeRoster(env), constraintsOnRecord(env.DB)]);

async function simoneCall(env: Env, row: ClaimedTask, now: number, cloud: boolean, [roster, constraints]: Awaited<ReturnType<typeof onRecord>>) {
  const message: SimoneMessage = JSON.parse(row.input);
  if (message.source === "voice") await readVoiceAsk(env, row.id, message, now);
  // A tech turn carries the request, and a bridge turn its fixed words and ids: nothing of hers, so no roster, constraints, corrections or brains.
  if (message.source === "tech_request") {
    const { source, subject, body, tech, tech_note } = message as SimoneMessage & { tech?: unknown; tech_note?: string };
    return {
      id: row.id, lease: row.attempts, message: { source, subject, body, tech, ...(tech_note ? { tech_note } : {}) } as SimoneMessage, roster: [], constraints: [],
      rewriteReasons: "", brains: "", brainsPublic: "", receivedAt: new Date(row.created_at).toISOString(), pendingHandoffs: undefined,
    };
  }
  if (message.source === "agent_bridge") {
    const { source, subject, body } = message;
    return {
      id: row.id, lease: row.attempts, message: { source, subject, body } as SimoneMessage, roster: [], constraints: [],
      rewriteReasons: "", brains: "", brainsPublic: "", receivedAt: new Date(row.created_at).toISOString(), pendingHandoffs: undefined,
    };
  }
  // Her recent corrections of Simone's work, every business (she serves them all; migration 0412). Private lines only on
  // her Mac's run, never a cloud run.
  // A voice answer is read out loud to whoever holds the phone, so a voice run gets no private text either.
  const noPrivate = cloud || message.source === "voice";
  const rewriteReasons = await rewriteReasonsBlock(env.DB, SIMONE, "any", !noPrivate);
  // Her brains, the operating map among them (owner, 16 Dec 2026: her goal is to keep the whole system together). The
  // queue consumer that hands other employees their brain block never runs her task, so her claim carries it. Private
  // spans only to her Mac's run, where the runner keeps them for the Claude seat alone; a cloud claim gets none.
  // `brainsPublic` is built with private spans cut BEFORE the summary, for every lane after the Claude seat: cutting
  // the summarised block afterwards misses a span whose opening mark sat in a section the summary leaves out.
  const brainsPublic = await brainBlockFor(env, SIMONE, false).catch(() => "");
  const brains = noPrivate ? brainsPublic : await brainBlockFor(env, SIMONE, true).catch(() => "");
  return {
    id: row.id, lease: row.attempts, message, roster, constraints, rewriteReasons, brains, brainsPublic,
    receivedAt: new Date(row.created_at).toISOString(), pendingHandoffs: message.simone_handoff_plan,
  };
}

export const VOICE_HOURLY_CAP = 20;
/** The task's title carries none of the spoken words: titles are copied into alarms, and an alarm opens a repair run that lands code. */
export const VOICE_TITLE = "An ask said by voice";
/** The same words again inside this window are the same ask: a retry, not a second one. */
export const VOICE_REPEAT_MS = 10 * 60_000;
export const VOICE_ROWS = `employee_id = ? AND CASE WHEN json_valid(input) THEN json_extract(input, '$.source') END = 'voice'`;
export const words = (text: string) => text.split(/\s+/).filter(Boolean);

export type VoiceFiled = "saved" | "already" | "conflict" | "capped" | "unsaved";

/** Files one spoken ask. `saved` and `already` are answered only for a row read back with these words in it. */
export async function fileVoiceAsk(env: Env, ask: { body: string; id?: string }, now = Date.now()): Promise<VoiceFiled> {
  const db = env.DB;
  const hashed = async (key: string) => `tsk_${(await sha256Hex(`simone:${key}`)).slice(0, 32)}`;
  const id = ask.id
    ? await hashed(`voice-id:${ask.id}`)
    : await hashed(`voice:${await sha256Hex(ask.body)}:${Math.floor(now / VOICE_REPEAT_MS)}`);
  const stored = () => db.prepare(`SELECT json_extract(input, '$.body') AS body FROM tasks WHERE id = ? AND ${VOICE_ROWS}`)
    .bind(id, SIMONE).first<{ body: string }>();
  const before = ask.id ? await stored() : await db.prepare(`SELECT json_extract(input, '$.body') AS body FROM tasks
    WHERE ${VOICE_ROWS} AND created_at > ? AND json_extract(input, '$.body') = ? LIMIT 1`)
    .bind(SIMONE, now - VOICE_REPEAT_MS, ask.body).first<{ body: string }>();
  if (before) return before.body === ask.body ? "already" : "conflict";

  const message: SimoneMessage & { agent: "simone" } = {
    source: "voice", agent: "simone", body: ask.body, subject: `${BY_VOICE_ANSWER_SUBJECT}${words(ask.body).slice(0, 8).join(" ")}`.slice(0, 180),
  };
  const c = SIMONE_DECLARED;
  // The count and the insert are one statement, so parallel posts with a stolen key cannot pass the cap together.
  await db.batch([
    db.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at, intake_kind,
        execution_assignment, risk, sensitivity, audience, cost_mode)
      SELECT ?, 'ops', ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, 'PLAN_ONLY'
      WHERE (SELECT COUNT(*) FROM tasks WHERE ${VOICE_ROWS} AND created_at > ?) < ?
      ON CONFLICT(id) DO NOTHING`)
      .bind(id, SIMONE, VOICE_TITLE, JSON.stringify(message), now, c.intakeKind, c.executionAssignment, c.risk,
        c.sensitivity, c.audience, SIMONE, now - 3_600_000, VOICE_HOURLY_CAP),
    db.prepare(`INSERT INTO task_events (id, task_id, ts, event) SELECT ?, id, ?, 'intake' FROM tasks WHERE id = ?
      ON CONFLICT(id) DO NOTHING`).bind(`tev_${id}_intake`, now, id),
  ]);
  const row = await stored();
  if (row) {
    // Her spoken ask is an event too (wake.ts): rung when it was first saved, not again on Siri's retry.
    if (row.body === ask.body) await import("./wake").then(({ ringOnEvent }) => ringOnEvent(env, now))
      .catch((e) => console.error(`wake: ${id} not rung (${e instanceof Error ? e.message : String(e)})`));
    return row.body === ask.body ? "saved" : "conflict";
  }
  const hour = await db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${VOICE_ROWS} AND created_at > ?`)
    .bind(SIMONE, now - 3_600_000).first<{ n: number }>();
  return (hour?.n ?? 0) >= VOICE_HOURLY_CAP ? "capped" : "unsaved";
}

/**
 * THE VOICE DOOR ANSWERS SIRI BEFORE ANY MODEL READS (22 Dec 2026), so the first read of a spoken ask happens here, at
 * the claim, before Simone is handed it: nothing acts on it unread. As at every door it may only tighten the declared row.
 */
async function readVoiceAsk(env: Env, id: string, message: SimoneMessage & { first_read?: unknown }, now: number) {
  if (message.first_read) return;
  const { classification: c, read } = await classifyAtDoor(env, "simone", { title: message.subject, prompt: message.body }, { declared: SIMONE_DECLARED, now });
  await env.DB.prepare(`UPDATE tasks SET intake_kind = ?, execution_assignment = ?, risk = ?, sensitivity = ?, audience = ?,
      input = json_set(input, '$.first_read', json(?)) WHERE id = ?`)
    .bind(c.intakeKind, c.executionAssignment, c.risk, c.sensitivity, c.audience, JSON.stringify(read), id).run();
}

export async function simoneMessageStatus(env: Env, id: string) {
  const row = await env.DB.prepare(
    `SELECT status, output FROM tasks WHERE id = ? AND employee_id = ? AND ${CHIEF}
       AND (json_extract(input, '$.source') IN ('tell_simone', 'boss_page', 'voice') OR json_extract(input, '$.console') = 1)`,
  ).bind(id, SIMONE).first<{ status: string; output: string | null }>();
  if (!row) return null;
  const result = row.output ? JSON.parse(row.output) : null;
  return { status: row.status, reply: result?.text ?? null };
}

export interface SimoneRelease {
  /** Work this attempt finished before its stop: kept on the task and shown to the retry, never redone. */
  partial?: { text: string; work: string[] };
  /** The attempt produced nothing at all (no reply, no receipt): one retry, then failed with one notice. */
  zero?: boolean;
  /** A free lane drafted with no tools: attached to her emailed item, which stays open. */
  draft?: SimoneDraft;
  /** Put back by a lane that never ran it (the text-only cloud rung): no failed run and no backoff. */
  handback?: boolean;
}

/** The runs that count as tries: a lease number given back unused (agent_unrun) is not one. */
const RAN = "attempts - COALESCE(json_extract(input, '$.agent_unrun'), 0)";
const FAULTS = "COALESCE(json_extract(input, '$.agent_faults'), 0)";
const STOPS = "COALESCE(json_extract(input, '$.agent_stops'), 0)";
/** A limit, a refused sign-in or work waiting for her Mac is not the ask failing. */
const NOT_THE_ASKS_FAULT = ["CLAUDE_LIMIT", "CODEX_LIMIT", "MAC_ONLY", "WAITING_FOR_MAC"];

/*
 * The step cap stops the RUN; the attempts budget stops the JOB (28 Nov 2026: the first daily wake
 * after #582 hit the cap once and was failed for good, the day's reading lost). A capped run below
 * SIMONE_RUN_ATTEMPTS re-queues with SIMONE_STEP_CAP on the record, and the next claim resets the
 * steps; the cap on the last attempt is terminal. Bounded: attempts x SIMONE_TOOL_STEPS calls.
 */

/*
 * NOTHING FINISHED IS THROWN AWAY; NOTHING EMPTY LOOPS (28 Nov 2026, her "ok go do it all"). A stop
 * after real work keeps that work (`simone_done`, one `partial` event per attempt) and the retry is
 * told it is done, so only the rest runs again; every consequential tool is keyed by the task id, so a
 * repeated call is the same row. A run that produced nothing gets ONE more try; the second empty run
 * fails the task and leaves one plain line on her Notices, never a third silent try.
 */
/*
 * NO STOP LOOPS PAST ITS BUDGET (5 Dec 2026, "Stop the leak: Simone checks once a day"). A run that
 * ended "OUTPUT: 0 done" (NOTHING_DONE) was re-queued every tick with no bound: 4 Dec's daily units
 * ran 55 times, one of them 22. Now NOTHING_DONE on any task, and any stop on the daily pass, fails
 * the task at SIMONE_RUN_ATTEMPTS. A usage limit is the exception: it waits for the limit to reset.
 */
const spent = `(? = 'NOTHING_DONE' OR (json_extract(input, '$.source') IN ('simone_daily', 'simone_stuck', 'simone_booked', 'agent_bridge', 'capability_test', 'grader_regression') AND ? NOT IN ('CLAUDE_LIMIT', 'CODEX_LIMIT', 'MAC_ONLY')))`;

export async function releaseSimone(env: Env, id: string, lease: number, code: string, { partial, zero = false, draft, handback = false }: SimoneRelease = {}, now = Date.now()) {
  // A tech request has its own counting and never writes to the owner.
  const tech = await releaseTech(env, id, lease, code, now);
  if (tech !== null) return tech;
  const held = `id = ? AND employee_id = ? AND ${CHIEF} AND status = 'running' AND attempts = ?`;
  // A look that stopped is not retried (the next one is an hour off at least) and tells nobody.
  const look = await env.DB.prepare(`UPDATE tasks SET status = 'cancelled', started_at = NULL, finished_at = ?, error = ?
    WHERE ${held} AND json_extract(input, '$.look') IS 1`).bind(now, code, id, SIMONE, lease).run();
  if (look.meta.changes) return true;
  const capped = `json_extract(input, '$.simone_tool_steps') >= ?`;
  const zeros = `COALESCE(json_extract(input, '$.simone_zero_runs'), 0)`;
  const kept = partial?.work.length && !containsCredential(JSON.stringify(partial), env)
    ? { lease, text: partial.text.trim().slice(0, 4000), work: partial.work.slice(0, 100) } : null;
  // A free lane's draft is attached to her emailed item only, and only ever beside a status that keeps it open.
  const drafted = draft && !containsCredential(draft.text, env) ? JSON.stringify({ ...draft, lease }) : null;
  // Nor to a run her newer words reached: that draft answered the older ones.
  const ofMail = `json_extract(input, '$.source') = 'boss_inbound_mail' AND json_extract(input, '$.console') IS NULL AND json_extract(input, '$.steer_pending') IS NULL`;
  const db = env.DB;
  const fault = !handback && !NOT_THE_ASKS_FAULT.includes(code) && !SEAT_REFUSED.test(code);
  const wait = `CASE ${STOPS} ${ASK_BACKOFF_MS.slice(0, -1).map((ms, i) => `WHEN ${i} THEN ${ms}`).join(" ")} ELSE ${ASK_BACKOFF_MS.at(-1)} END`;
  const writes = await db.batch([
    // Backoff first: the next statement reads the fault count this one wrote.
    ...(handback || code === "MAC_ONLY" ? [] : [db.prepare(`UPDATE tasks SET input = json_set(input, '$.agent_stops', ${STOPS} + 1,
        '$.agent_faults', ${FAULTS} + ?, '$.agent_after', ? + ${wait}) WHERE ${held}`).bind(Number(fault), now, id, SIMONE, lease)]),
    ...(drafted ? [
      db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) SELECT ?, id, ?, 'draft', ? FROM tasks
        WHERE ${held} AND ${ofMail} ON CONFLICT(id) DO NOTHING`).bind(`tev_${id}_draft_${lease}`, now, drafted, id, SIMONE, lease),
      db.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_draft', json(?)) WHERE ${held} AND ${ofMail}`).bind(drafted, id, SIMONE, lease),
    ] : []),
    ...(kept ? [
      db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) SELECT ?, id, ?, 'partial', ? FROM tasks
        WHERE ${held} ON CONFLICT(id) DO NOTHING`).bind(`tev_${id}_partial_${lease}`, now, JSON.stringify(kept.work), id, SIMONE, lease),
      db.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_done',
          json_insert(COALESCE(json_extract(input, '$.simone_done'), '[]'), '$[#]',
          json(CASE WHEN json_extract(input, '$.source') IS 'agent_bridge' THEN json_set(?, '$.text', '') ELSE ? END)))
        WHERE ${held} AND COALESCE(json_array_length(input, '$.simone_done'), 0) < 10`)
        .bind(JSON.stringify(kept), JSON.stringify(kept), id, SIMONE, lease),
    ] : []),
    // A GitHub run found work only her Mac can do: the call waits for her Mac and no GitHub run takes it again.
    ...(code === "MAC_ONLY" ? [db.prepare(`UPDATE tasks SET input = json_set(input, '$.agent_mac_only', 1) WHERE ${held}`).bind(id, SIMONE, lease)] : []),
    db.prepare(
      `UPDATE tasks SET status = CASE WHEN ${capped} AND ${RAN} >= ? THEN 'failed' WHEN ? = 1 AND ${zeros} >= 1 THEN 'failed'
           WHEN ${spent} AND ${RAN} >= ? THEN 'failed' WHEN ? = 1 AND ${FAULTS} >= ${ASK_FAULT_TRIES} THEN 'failed' ELSE 'queued' END,
         started_at = NULL, error = CASE WHEN ${capped} THEN 'SIMONE_STEP_CAP' WHEN ? = 1 AND ${FAULTS} >= ${ASK_FAULT_TRIES} THEN 'ASK_KEEPS_STOPPING' ELSE ? END,
         input = CASE WHEN ? = 1 THEN json_set(input, '$.simone_zero_runs', ${zeros} + 1) ELSE input END
         WHERE ${held}`,
    ).bind(SIMONE_TOOL_STEPS, SIMONE_RUN_ATTEMPTS, Number(zero), code, code, SIMONE_RUN_ATTEMPTS, Number(fault), SIMONE_TOOL_STEPS, Number(fault), code, Number(zero), id, SIMONE, lease),
  ]);
  const released = Boolean(writes.at(-1)?.meta.changes);
  if (released && zero) await tellNothingTwice(env, id, lease, code);
  // An empty run that was the ask's fifth failure is the named block, not "nothing twice".
  if (released) await tellAttemptsSpent(env, id, lease, zero ? "ASK_KEEPS_STOPPING" : code);
  return released;
}


/** The turns she files for herself: their stop goes to Updates, never her inbox. */
const ownTurn = (source: string | null) => source === "simone_daily" || source === STUCK_SOURCE || source === BOOKED_SOURCE || source === "agent_bridge" || source === "capability_test" || source === "grader_regression";
const STUCK_STILL_OPEN = "The stopped jobs it held stay open: they are handed to her again, and come to you only after the last try.";
const ALERTS_STILL_OPEN = "The alerts it held stay open and are handed to her again.";
/** A stopped-work turn holds jobs; an alerts turn holds alert cards. Each says which stays open. */
const stillOpen = (unit: string | null) => (unit === "alerts" ? ALERTS_STILL_OPEN : STUCK_STILL_OPEN);

/** The second empty run: one plain line through the shared notice writer (Updates; her inbox when she asked). */
async function tellNothingTwice(env: Env, id: string, lease: number, code: string) {
  const task = await env.DB.prepare(`SELECT id, lane, title, json_extract(input, '$.source') AS source, json_extract(input, '$.unit') AS unit FROM tasks
    WHERE id = ? AND status = 'failed' AND attempts = ? AND error = ? AND json_extract(input, '$.simone_zero_runs') >= 2`)
    .bind(id, lease, code).first<{ id: string; lane: string; title: string; source: string | null; unit: string | null }>();
  // A tech request answers the agent that filed it (simoneTech.ts); the owner's one email is for one stuck over a day.
  if (!task || task.source === "tech_request") return;
  await noticeOnce(env, {
    task, fromName: "Simone", kind: `stop:${code}`, subject: "NOT WORKING: Simone’s run produced nothing",
    lines: [`Simone ran “${task.title.slice(0, 160)}” twice and it produced nothing either time (${code}).`,
      task.source === STUCK_SOURCE ? stillOpen(task.unit) : "It is stopped, not done, and no step of it was recorded as done."],
    ...(ownTurn(task.source) ? { needsHer: false } : {}),
  });
}

/** The attempts budget spent on a stop: one plain line, so a pass that ended for good is never silent. */
async function tellAttemptsSpent(env: Env, id: string, lease: number, code: string) {
  const task = await env.DB.prepare(`SELECT id, lane, title, error, ${RAN} AS ran, json_extract(input, '$.source') AS source, json_extract(input, '$.scheduled') AS scheduled, json_extract(input, '$.unit') AS unit FROM tasks
    WHERE id = ? AND status = 'failed' AND attempts = ? AND error IN (?, 'ASK_KEEPS_STOPPING') AND error != 'SIMONE_STEP_CAP'`)
    .bind(id, lease, code).first<{ id: string; lane: string; title: string; error: string; ran: number; source: string | null; scheduled: string | null; unit: string | null }>();
  if (!task || task.source === "tech_request") return;
  await noticeOnce(env, {
    task, fromName: "Simone", kind: `stop:${task.error}`, subject: "NOT WORKING: Simone’s run stopped for good",
    lines: [`Simone ran “${task.title.slice(0, 160)}” ${task.ran} times and it stopped each time (last: ${task.error}).`,
      ...(task.error === "ASK_KEEPS_STOPPING" ? ["NAMED STOP [ASK_KEEPS_STOPPING]: it waits, blocked, for the chief of staff."] : []),
      task.source === STUCK_SOURCE ? stillOpen(task.unit)
        : task.scheduled ? "This turn is not tried again; a repeating follow-up still runs at its next time."
        : task.source === "simone_daily" ? "It is not retried today; tomorrow’s daily pass starts fresh." : "It is stopped, not done, and is not retried."],
    ...(ownTurn(task.source) ? { needsHer: false } : {}),
  });
}

/** What a finished bridge run stores: what was done is on the Agent Bridge, and agents' words stay there. */
const BRIDGE_DONE_WORDS = "Bridge turn done. What happened is on the Agent Bridge.";

export async function replySimone(env: Env, result: { id: string; lease: number; text: string; work: string[]; stop?: "ACTION_RESTRICTED" }, now = Date.now()) {
  const said = result.text.trim();
  const refused = result.stop === "ACTION_RESTRICTED";
  const unread = said && await env.DB.prepare(`SELECT 1 FROM tasks WHERE id = ? AND json_extract(input, '$.stop_unread') = 1`)
    .bind(result.id).first();
  const voice = said ? await env.DB.prepare(`SELECT json_extract(input, '$.voice_heard') AS heard, json_extract(input, '$.voice_unheard') AS unheard FROM tasks WHERE id = ?`)
    .bind(result.id).first<{ heard: number | null; unheard: string | null }>() : null;
  const heardLine = voice?.heard && voice.heard > 0 ? voiceHeardLine(voice.heard) : null;
  const unheard = voice?.unheard ? (JSON.parse(voice.unheard) as NonNullable<SimoneMessage["voice_unheard"]>) : [];
  const withStop = unread && !said.includes(STOP_UNREAD_LINE) ? `${said}\n\n${STOP_UNREAD_LINE}` : said;
  const notes = [...(heardLine && !said.includes(heardLine) ? [heardLine] : []), ...unheardLines(unheard).filter((l) => !said.includes(l))];
  const text = notes.length ? `${withStop}\n\n${notes.join("\n")}` : withStop;
  if (!text || (!refused && !result.work.length) || !result.work.every((item) => typeof item === "string" && item.trim())) return false;
  if (containsCredential(JSON.stringify(result), env)) return false;
  const db = env.DB;
  const noticeId = `tnt_${result.id}_simone`;
  // A tech request is closed by the Worker's own proof (finishTech), never by a model's reply.
  const leased = `id = ? AND employee_id = ? AND ${CHIEF} AND ${SIMONE_AVAILABLE} AND status = 'running' AND attempts = ?
    AND json_extract(input, '$.source') IS NOT 'tech_request'`;
  const newer = await db.prepare(`UPDATE tasks SET input = json_remove(input, '$.steer_pending'), status = 'queued', started_at = NULL
    WHERE ${leased} AND json_extract(input, '$.steer_pending') = 1`).bind(result.id, SIMONE, result.lease).run();
  if (newer.meta.changes) return false;
  const current = `${leased} AND json_extract(input, '$.steer_pending') IS NULL AND ${OPERATIONS_ENABLED}`;
  const receipts = JSON.stringify(result.work);
  const writes = await db.batch([
    db.prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
       SELECT ?, id, lane, 'Simone', 'simone_result', json_extract(input, '$.subject'), ?, ?, 1
       FROM tasks WHERE ${current} AND json_extract(input, '$.source') IN ('boss_inbound_mail', 'voice')
         AND json_extract(input, '$.console') IS NULL
       ON CONFLICT(id) DO NOTHING`,
    ).bind(noticeId, text, now, result.id, SIMONE, result.lease),
    db.prepare(
      `INSERT INTO task_events (id, task_id, ts, event, detail)
       SELECT ?, id, ?, ?, ? FROM tasks WHERE ${current}
       ON CONFLICT(id) DO NOTHING`,
    ).bind(`tev_${result.id}_reply`, now, refused ? "refused" : "completed", receipts, result.id, SIMONE, result.lease),
    db.prepare(
      `UPDATE boss_inbound_mail SET reply_state = (
         SELECT CASE WHEN json_extract(input, '$.console') = 1 THEN 'shown_on_screen' ELSE 'due' END
         FROM tasks WHERE id = ?
       )
       WHERE outcome = 'SIMONE_QUEUED' AND reply_state = 'agent_pending' AND authorised = 1
         AND id = (SELECT json_extract(input, '$.mail_id') FROM tasks WHERE ${current})`,
    ).bind(result.id, result.id, SIMONE, result.lease),
    db.prepare(
      `UPDATE tasks SET status = ?, output = CASE WHEN json_extract(input, '$.source') IS 'agent_bridge' THEN ? ELSE ? END,
         finished_at = ?, error = ? WHERE ${current}`,
    ).bind(refused ? "cancelled" : "done", JSON.stringify({ text: BRIDGE_DONE_WORDS, work: result.work }),
      JSON.stringify({ text, work: result.work }), now, result.stop ?? null,
      result.id, SIMONE, result.lease),
  ]);
  return Boolean(writes.at(-1)?.meta.changes);
}

export const VOICE_NO_HANDOFF = "I did not hand this to anyone: something you say by voice never starts another agent’s work. Type it in Tell Simone if you want that done.";

export const CARD_NO_HANDOFF = "I did not hand this to anyone: the morning check filed this card, not you, and a handed-on job counts as your own words.";

/** Materialize only verbatim owner instructions, using the team’s normal permission envelopes and queue. */
export async function handoffSimone(env: Env, request: { id: string; lease: number; assignments: unknown; text?: string; work?: string[] }) {
  const row = await env.DB.prepare(
    `SELECT input FROM tasks WHERE id = ? AND employee_id = ? AND ${CHIEF}
       AND ${SIMONE_AVAILABLE} AND status = 'running' AND attempts = ? AND ${OPERATIONS_ENABLED}`,
  ).bind(request.id, SIMONE, request.lease).first<Pick<ClaimedTask, "input">>();
  if (!row) return null;
  const message: SimoneMessage = JSON.parse(row.input);
  if (message.source === "simone_daily" || message.source === STUCK_SOURCE || message.source === BOOKED_SOURCE || message.source === "tech_request" || message.source === "agent_bridge") return null;
  // A colleague's task is filed as a typed ask, which its tools trust: a spoken ask never becomes one (22 Dec 2026).
  // Neither does a card code filed. Said as a refusal, so no retry asks for the same handoff again.
  if (message.source === "voice" || message.source === "grader_regression") {
    const why = message.source === "voice" ? VOICE_NO_HANDOFF : CARD_NO_HANDOFF;
    return { handoffs: [], refused: [why], unavailable: 0, reply: { text: request.text, work: request.work } };
  }
  const roster = await activeRoster(env);
  const proposed = readAssignments(message.simone_handoff_plan ?? request.assignments, { message, roster });
  if (!proposed?.length) return null;
  const saved = await env.DB.prepare(`UPDATE tasks SET input = CASE
      WHEN json_type(input, '$.simone_handoff_plan') IS NULL
      THEN json_set(input, '$.simone_handoff_plan', json(?), '$.simone_handoff_reply', json(?)) ELSE input END
    WHERE id = ? AND employee_id = ? AND ${CHIEF} AND ${SIMONE_AVAILABLE} AND status = 'running' AND attempts = ?
      AND ${OPERATIONS_ENABLED} RETURNING input`)
    .bind(JSON.stringify(proposed), JSON.stringify({ text: request.text, work: request.work }),
      request.id, SIMONE, request.lease).first<{ input: string }>();
  if (!saved) return null;
  const stored: SimoneMessage = JSON.parse(saved.input);
  const assignments = readAssignments(stored.simone_handoff_plan, { message, roster });
  if (!assignments?.length) return null;
  const out: { name: string; id: string; start?: SimoneAssignment["start"] }[] = [];
  const refused: string[] = [];
  let unavailable = 0;
  for (const assignment of assignments) {
    const seat = roster.find((employee) => employee.id === assignment.employee)!;
    // A desk that is off on the business map (Noelle until her word, 4 Dec 2026) is never handed work: Simone's
    // reply says so and how to get it done, so nothing waits on a desk nobody is working.
    const off = offDesk(seat.name);
    if (off) { refused.push(`I did not hand this to ${seat.name}: she is ${off}. Reply "you do it" and I will, or switch her on.`); continue; }
    const key = await sha256Hex(JSON.stringify([request.id, seat.id, assignment.words]));
    const id = `tsk_${key.slice(0, 32)}`;
    const startAt = assignment.start ? Date.parse(assignment.start.at) : null;
    const hunt = assignment.hunt && {
      asset: assignment.hunt.asset, size_usd: sizeUsdIn(assignment.hunt.size), side: assignment.hunt.side,
    };
    try {
      // The grader's TEST card only has to exist. One row, born closed and outside admission: nothing to queue,
      // nothing to approve, nothing a colleague can run.
      if (message.source === "capability_test") {
        const now = Date.now();
        await env.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at, finished_at, error)
            VALUES (?, ?, ?, ?, ?, 'cancelled', ?, ?, 'CAPABILITY_TEST_CARD') ON CONFLICT(id) DO NOTHING`)
          .bind(id, seat.lane, seat.id, shortTitle(assignment.words, 80) || "Grader TEST",
            JSON.stringify({ source: message.source, body: assignment.words, simone_handoff: request.id }), now, now)
          .run();
        out.push({ name: seat.name, id });
        continue;
      }
      const existing = await env.DB.prepare(`SELECT status, envelope_id FROM tasks WHERE id = ?`).bind(id)
        .first<{ status: string; envelope_id: string | null }>();
      if (existing) {
        if (!existing.envelope_id) {
          refused.push(`I didn’t hand this to ${seat.name}: the earlier copy of the job has no permission envelope.`);
          continue;
        }
        if (existing.status === "queued") {
          const delay = startAt === null ? 0 : Math.ceil((startAt - Date.now()) / 1000);
          await env.TASKS.send({ taskId: id, lane: seat.lane }, delay > 0 ? { delaySeconds: delay } : undefined);
        }
      } else {
        const admitted = await admitTask(env, {
          title: shortTitle(assignment.words, 80) || "Work from Simone", lane: seat.lane, employee_id: seat.id,
          cost_mode: "PLAN_ONLY",
          not_before: startAt,
          input: {
            source: message.source === "boss_inbound_mail" ? message.source : "boss_page",
            body: assignment.words, mail_id: message.mail_id,
            ...(message.context ? { untrusted_context: message.context } : {}),
            ...(assignment.delivery === "repository" ? { build_ask: true } : {}),
            ...(assignment.start ? { not_before: assignment.start, due: heldDue(null, assignment.start) } : {}),
            ...(hunt ? { hunt } : {}),
            ...(assignment.follows ? { follows_task: assignment.follows } : {}),
            from: message.from, subject: message.subject, simone_handoff: request.id,
          },
        }, {
          id, chrome: assignment.delivery === "chrome",
          ...(assignment.delivery === "research_page" ? { researchQuestion: assignment.words } : {}),
        });
        if (!admitted.created) {
          refused.push(admitted.reason ?? `${seat.name} did not accept the request.`);
          continue;
        }
      }
    } catch (error) {
      // A refusal of this one request (a 4xx) is its answer; an outage leaves it for the retry. Either
      // way the other handoffs in the plan still go, and each is keyed, so the retry admits only the rest.
      if (error instanceof AppError && error.status >= 400 && error.status < 500) refused.push(error.message);
      else unavailable += 1;
      continue;
    }
    out.push({ name: seat.name, id, ...(assignment.start ? { start: assignment.start } : {}) });
  }
  return { handoffs: out, refused, unavailable, reply: stored.simone_handoff_reply };
}

export async function finishSimoneHandoff(env: Env, request: { id: string; lease: number; assignments: unknown; text?: string; work?: string[] }) {
  const completed = await handoffSimone(env, request);
  if (!completed || completed.unavailable) return { replied: false, refused: false };
  const { handoffs, refused, reply } = completed;
  const names = [...new Set(handoffs.map(({ name }) => name))];
  const note = names.length ? `I handed this to ${new Intl.ListFormat("en-US", { type: "conjunction" }).format(names)}.` : null;
  const holds = handoffs.flatMap(({ name, start }) => start && Date.parse(start.at) > Date.now()
    ? [`${name}’s work is held until ${dueLine({ due_at: start.at, due_words: start.words })!.replace(/^due /, "")}.`] : []);
  const work = [...(reply?.work ?? []), ...handoffs.map(({ id }) => id)];
  const stopped = !work.length && refused.length > 0;
  const replied = await replySimone(env, {
    id: request.id, lease: request.lease, text: [reply?.text, note, ...holds, ...refused].filter(Boolean).join("\n\n"),
    work,
    ...(stopped ? { stop: "ACTION_RESTRICTED" as const } : {}),
  });
  return { replied, refused: replied && stopped };
}
