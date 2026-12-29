/**
 * SIMONE FIRST (owner, 27 Dec 2026: "if simone is such a full agent she would fix this and step in and this wount
 * never have reached me!!! it should only reach me if simone cant fixi t").
 *
 * Every failed job, under any agent's name, and every notice the gate holds (noticeGate.mjs `doorFor`) is handed to
 * Simone as a turn of its own (`simone_stuck`, shared/boss/simoneStuck.mjs). Nothing here emails anyone by itself.
 *
 * Each stopped job is a MATTER (simone_matters). It stays open until it ends, however old, and every end is named:
 *   · cleared      — the job finished or was closed, or she marked it cleared;
 *   · told_owner   — her cannot_clear, or code after the last try: one email;
 *   · cannot_clear — the last try was spent on a repair Boss OS opened itself, which never emails anyone.
 * A matter she has not ended is handed to her again three hours later, three tries in all. A try is a turn she
 * worked: a lane that never ran costs nothing, and a Simone who cannot run loses nothing (the heartbeat raises a
 * held notice after two days, an outage the same day: heartbeat.ts `outage`).
 */
import type { Env } from "../env";
import { logEvent } from "../lib/log";
import { newId } from "../lib/id";
import { doorFor, needsHer } from "../../../shared/boss/mail/noticeGate.mjs";
import { STUCK_AGAIN_MS, STUCK_SOURCE, STUCK_TRIES } from "../../../shared/boss/simoneStuck.mjs";
import { fileSimoneMessage, simoneDayStart } from "./simone";
import { SIMONE } from "./simoneAuthority";
import { faultSubjects, stoppedJobProof, type FaultRead } from "../repoChange/repairQueue";

/** A failure older than this is not picked up as new. One already picked up stays until it ends. */
const RECENT_MS = 3 * 24 * 60 * 60_000;
/** Few enough that a turn's steps reach every one of them. */
const BATCH = 5;

/** When the latest run began. tasks.started_at keeps the first start, so it is only the fallback. */
export const LAST_START = `COALESCE((SELECT MAX(ts) FROM task_events WHERE task_id = tasks.id AND event = 'started'), tasks.started_at, 0)`;

export type Held = { id: string; task_id: string; kind: string; from_name: string; subject: string; body: string;
  created_at: number; needs_her: number; tried: string | null; status: string | null };

/** The notices still unsent because Simone has not tried them. */
export async function heldNotices(env: Env): Promise<Held[]> {
  const { results } = await env.DB.prepare(`SELECT n.*, t.status FROM boss_task_notices n LEFT JOIN tasks t ON t.id = n.task_id
    WHERE n.sent_at IS NULL AND n.needs_her = 1 ORDER BY n.created_at LIMIT 500`).all<Held>();
  return (results ?? []).filter((n) => doorFor(n) === "simone");
}

/** A finished or closed card, or a duty that has had a good run since it was said to be down. */
async function overtaken(env: Env, n: Held): Promise<boolean> {
  if (n.status === "done" || n.status === "awaiting_approval" || n.status === "cancelled") return true;
  if (n.kind !== "duty_not_running") return false;
  return (await env.DB.prepare(`SELECT 1 AS x FROM standing_duties d JOIN tasks t ON t.title = d.task_title
    WHERE d.id = ? AND t.status IN ('done','awaiting_approval') AND COALESCE(t.finished_at, t.created_at) > ? LIMIT 1`)
    .bind(n.task_id, n.created_at).first()) != null;
}

/**
 * ALREADY TOLD: one email for each stop. A second only after a person asked for the job again and it stopped again.
 * Null when she was never told.
 */
export async function toldBefore(env: Env, id: string, hasCard: boolean, held: Held[]): Promise<{ at: number; blocked: boolean } | null> {
  const told = await env.DB.prepare(`SELECT sent_at, CASE WHEN json_valid(tried) THEN json_extract(tried, '$.at') END AS at
    FROM boss_task_notices WHERE task_id = ? AND tried IS NOT NULL ORDER BY at DESC LIMIT 1`)
    .bind(id).first<{ sent_at: number | null; at: number }>();
  if (!told) return null;
  if (told.sent_at == null) return { at: told.at, blocked: true };
  const again = hasCard
    ? await env.DB.prepare(`SELECT 1 AS x FROM tasks WHERE id = ?1 AND ${LAST_START} > ?2 AND EXISTS (
        SELECT 1 FROM task_events WHERE task_id = tasks.id AND ts > ?2 AND (event IN ('requeued_by_reply','reply_while_held')
        OR (event = 'requeued' AND COALESCE(CASE WHEN json_valid(detail) THEN json_extract(detail, '$.by') END, '')
          NOT IN ('Simone','reaper'))))`).bind(id, told.at).first()
    : held.some((n) => n.created_at > told.at);
  return { at: told.at, blocked: !again };
}

async function endMatter(env: Env, id: string, ended: "cleared" | "told_owner" | "cannot_clear", why: string, now: number): Promise<void> {
  const repeats = (await groupOf(env, id)).map((m) => m.matter_id).filter((m) => m !== id);
  await env.DB.prepare(`INSERT INTO simone_matters (matter_id, opened_at, ended_at, ended, why) VALUES (?1, ?2, ?2, ?3, ?4)
    ON CONFLICT(matter_id) DO UPDATE SET ended_at = excluded.ended_at, ended = excluded.ended, why = excluded.why`)
    .bind(id, now, ended, why).run();
  await logEvent(env.DB, { level: ended === "cleared" ? "info" : "warn", scope: "queue", event: "stuck_matter_ended", lane: "ops",
    entityId: id, detail: { ended, why, repeats: repeats.length } });
  // One card being finished says nothing about the others: they stay open and the next ring groups them again.
  if (!repeats.length || ended === "cleared") return;
  // Telling her, or recording that it cannot be cleared, is about the one failure: its repeats end with it, unsent.
  await env.DB.prepare(`UPDATE simone_matters SET ended_at = ?2, ended = ?3, why = ?4 WHERE matter_id IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(repeats), now, ended, `same_as:${id}`).run();
  await settleNotices(env, (await heldNotices(env)).filter((n) => repeats.includes(n.task_id)), now);
}

async function settleNotices(env: Env, held: Held[], now: number): Promise<void> {
  for (const n of held) {
    await env.DB.prepare(`UPDATE boss_task_notices SET sent_at = ? WHERE id = ? AND sent_at IS NULL`).bind(now, n.id).run();
  }
}

/**
 * THE ONE EMAIL. Writes what was tried and what is needed onto the newest held notice of this matter (a failed card
 * with no notice gets one), which lets that one notice leave; earlier ones are settled into it. `her: false` is for a
 * repair Boss OS opened itself: the record is on the Updates page only.
 */
export async function putToHer(env: Env, o: { id: string; card: { title: string; lane: string } | null; held: Held[];
  needs: string; need: string; tried: string; run: string; her: boolean; now: number }): Promise<void> {
  const said = `\n\nWhat Simone tried: ${o.tried}\nWhat is needed from you: ${o.need}`;
  const record = JSON.stringify({ needs: o.needs, need: o.need, tried: o.tried, run: o.run, at: o.now });
  const newest = o.held[o.held.length - 1];
  if (newest) {
    await env.DB.prepare(`UPDATE boss_task_notices SET body = body || ?, tried = ? WHERE id = ? AND sent_at IS NULL`)
      .bind(said, record, newest.id).run();
    await settleNotices(env, o.held.slice(0, -1), o.now);
  } else {
    await env.DB.prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her, tried)
      VALUES (?,?,?,'Simone','stopped',?,?,?,?,?)`)
      .bind(newId("tnt"), o.id, o.card!.lane, `Stopped: ${o.card!.title.slice(0, 160)}`, `"${o.card!.title}" stopped.${said}`,
        o.now, o.her ? 1 : 0, record).run();
  }
  await endMatter(env, o.id, o.her ? "told_owner" : "cannot_clear", o.needs, o.now);
}

type Turn = { status: string; created_at: number; finished_at: number | null; error: string | null; input: string };
type Stuck = Turn & { ids: string[]; worked: boolean };

/** The stuck turns filed since `since`, with what each listed and whether she worked it. */
async function stuckTurns(env: Env, since: number): Promise<Stuck[]> {
  const { results } = await env.DB.prepare(`SELECT status, created_at, finished_at, error, input FROM tasks
    WHERE employee_id = ? AND created_at >= ? AND CASE WHEN json_valid(input) THEN json_extract(input, '$.unit') END = 'stuck'`)
    .bind(SIMONE, since).all<Turn>();
  return (results ?? []).map((t) => {
    const input = JSON.parse(t.input) as { stuck?: string[]; simone_tool_steps?: number };
    // A turn that failed before she used any tool was the lane's failure, not a try.
    const worked = t.status === "done" || (t.status === "failed" &&
      (Number(input.simone_tool_steps) > 0 || t.error === "NOTHING_DONE" || t.error === "SIMONE_STEP_CAP"));
    return { ...t, ids: input.stuck ?? [], worked };
  });
}

/** Tries this matter has had, counting the turn now running when it lists the matter. Null when it is not an open matter. */
export async function triesSoFar(env: Env, id: string, runId: string): Promise<number | null> {
  const members = await groupOf(env, id);
  if (!members.some((m) => m.matter_id === id)) return null;
  const mine = listing(await stuckTurns(env, members[0]!.opened_at), members);
  const now = await env.DB.prepare(`SELECT 1 AS x FROM tasks, json_each(tasks.input, '$.stuck') j
    WHERE tasks.id = ? AND tasks.status = 'running' AND j.value IN (SELECT value FROM json_each(?))`)
    .bind(runId, JSON.stringify(members.map((m) => m.matter_id))).first();
  return mine.filter((t) => t.worked).length + (now ? 1 : 0);
}

type Card = { title: string; lane: string; status: string; employee_id: string | null; error: string | null; input: string | null;
  finished_at: number | null };

/** A repair Boss OS opened itself never waits on her (noticeGate.mjs needsHer `repair`). */
function isRepair(input: string | null | undefined): boolean {
  try {
    const i = JSON.parse(input ?? "{}") as { origin?: string; repair_kind?: string } | null;
    return i?.origin === "repair" && i.repair_kind !== "waiting_on";
  } catch { return false; }
}

/** The last try is spent and she did not end it: code records it, so it still ends with a name. */
async function giveUp(env: Env, id: string, card: Card | null, held: Held[], now: number): Promise<void> {
  if ((await toldBefore(env, id, !!card, held))?.blocked) {
    await settleNotices(env, held, now);
    await endMatter(env, id, "told_owner", "already_told", now);
    return;
  }
  await putToHer(env, { id, card, held, needs: "cannot_fix", run: "code", now,
    need: "A look at it: Simone could not clear it.",
    tried: `It was handed to Simone ${STUCK_TRIES} times and it is still stopped.`,
    her: needsHer({ kind: "stopped", repair: isRepair(card?.input) }) });
}

/** Only ids, seats and codes reach her prompt: a title, subject or error message may hold anybody's words. */
const plain = (value: unknown, shape: RegExp, other: string) => (shape.test(String(value ?? "")) ? String(value) : other);
export const codeOf = (error: unknown): string =>
  /^(?:NAMED STOP \[)?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?![A-Za-z0-9_])/.exec(String(error ?? ""))?.[1]?.slice(0, 48) ?? "no code";

/** Opens a matter for every held notice and new failure. A stop on an ended matter opens it again, tries afresh. */
async function openMatters(env: Env, held: Held[], now: number): Promise<void> {
  const { results: failed } = await env.DB.prepare(`SELECT t.id FROM tasks t
    WHERE t.status = 'failed' AND t.finished_at >= ? AND COALESCE(t.employee_id, '') <> ?
      AND NOT EXISTS (SELECT 1 FROM simone_matters m WHERE m.matter_id = t.id AND (m.ended_at IS NULL OR m.ended_at >= t.finished_at))
    ORDER BY t.finished_at LIMIT 200`).bind(now - RECENT_MS, SIMONE).all<{ id: string }>();
  for (const id of new Set([...held.map((n) => n.task_id), ...(failed ?? []).map((t) => t.id)])) {
    await env.DB.prepare(`INSERT INTO simone_matters (matter_id, opened_at) VALUES (?, ?)
      ON CONFLICT(matter_id) DO UPDATE SET opened_at = excluded.opened_at, ended_at = NULL, ended = NULL, why = NULL, joined_to = NULL
      WHERE simone_matters.ended_at IS NOT NULL`).bind(id, now).run();
  }
}

type Open = { matter_id: string; opened_at: number };
type Member = Open & { card: Card | null; held: Held[] };

/** The open matters one item stands for: the named one and every repeat joined with it. */
export async function groupOf(env: Env, id: string): Promise<Open[]> {
  const { results } = await env.DB.prepare(`SELECT matter_id, opened_at FROM simone_matters WHERE ended_at IS NULL
    AND COALESCE(joined_to, matter_id) = (SELECT COALESCE(joined_to, matter_id) FROM simone_matters WHERE matter_id = ?)
    ORDER BY opened_at, matter_id`).bind(id).all<Open>();
  return results ?? [];
}

/** The turns that were about any of them, counted from when that one was opened. Tries are the item's, not a card's. */
const listing = (turns: Stuck[], members: Open[]) =>
  turns.filter((t) => members.some((m) => t.ids.includes(m.matter_id) && t.created_at >= m.opened_at));

/** Every card of the item stopped, and the fix was seen live after the last of those failures. Null otherwise. */
async function groupProof(env: Env, members: Member[], read: FaultRead): Promise<string | null> {
  if (!members.every((m) => m.card?.status === "failed")) return null;
  const since = Math.max(...members.map((m) => m.card!.finished_at ?? m.opened_at));
  for (const m of members) {
    const proof = await stoppedJobProof(env, m.matter_id, since, read);
    if (proof) return proof;
  }
  return null;
}

/** A scheduled job or a repair fails again without anybody asking; a card a person asked for is never one of these. */
function filedByItself(input: string | null | undefined): boolean {
  try {
    return isRepair(input) || !!(JSON.parse(input ?? "{}") as { duty_id?: string } | null)?.duty_id;
  } catch { return false; }
}

/** How long one email about a stop covers the same job stopping the same way again. */
const SAME_STOP_MS = 7 * 24 * 60 * 60_000;

/**
 * ALREADY TOLD, ACROSS REPEATS: these are new cards for a stop that already ended with her (or, for repairs, on the
 * record), that card is still stopped and nothing has proven it fixed since. They end the same way, unsent.
 */
async function alreadySaid(env: Env, subject: string, members: Member[], read: FaultRead):
  Promise<{ id: string; ended: "told_owner" | "cannot_clear" } | null> {
  if (!members.every((m) => m.card?.status === "failed" && filedByItself(m.card.input))) return null;
  const { results } = await env.DB.prepare(`SELECT m.matter_id AS id, m.ended, t.finished_at, t.input FROM simone_matters m
    JOIN tasks t ON t.id = m.matter_id WHERE m.ended IN ('told_owner','cannot_clear') AND m.why NOT LIKE 'same_as:%'
    AND m.ended_at >= ? AND m.ended_at <= ? AND t.status = 'failed' ORDER BY m.ended_at DESC LIMIT 100`)
    .bind(read.now - SAME_STOP_MS, Math.min(...members.map((m) => m.opened_at)))
    .all<{ id: string; ended: "told_owner" | "cannot_clear"; finished_at: number | null; input: string }>();
  if (!results?.length) return null;
  const subjects = await faultSubjects(env.DB, results.map((r) => r.id));
  const repairs = members.every((m) => isRepair(m.card!.input));
  for (const old of results) {
    // A repair's record never silences a job of hers: only an email to her does.
    if (subjects.get(old.id) !== subject || (old.ended === "cannot_clear" && !repairs)) continue;
    if (await stoppedJobProof(env, old.id, old.finished_at ?? 0, read)) continue;
    return { id: old.id, ended: old.ended };
  }
  return null;
}

export async function ringSimoneForStuck(env: Env, now: number): Promise<{ rung: string[]; settled: number }> {
  const all = await heldNotices(env);
  // PROOF BEFORE CLOSING: only a card that is now finished, or closed, settles its held notice by itself.
  const settled: Held[] = [];
  for (const n of all) if (await overtaken(env, n)) settled.push(n);
  await settleNotices(env, settled, now);
  for (const n of settled) {
    await logEvent(env.DB, { level: "info", scope: "queue", event: "stuck_notice_settled", lane: "ops", entityId: n.task_id,
      detail: { notice_id: n.id, status: n.status } });
  }
  const live = all.filter((n) => !settled.includes(n));
  await openMatters(env, live, now);

  const { results: matters } = await env.DB.prepare(`SELECT matter_id, opened_at FROM simone_matters WHERE ended_at IS NULL
    ORDER BY opened_at, matter_id`).all<{ matter_id: string; opened_at: number }>();
  if (!matters?.length) return { rung: [], settled: settled.length };
  const turns = await stuckTurns(env, matters[0]!.opened_at);

  // ONE FAILURE IS ONE ITEM: every open matter about the same thing is one group, rung as one line.
  const subjects = await faultSubjects(env.DB, matters.map((m) => m.matter_id));
  const groups = new Map<string, Member[]>();
  for (const m of matters) {
    const card = await env.DB.prepare(`SELECT title, lane, status, employee_id, error, input, finished_at FROM tasks WHERE id = ?`)
      .bind(m.matter_id).first<Card>();
    const held = live.filter((n) => n.task_id === m.matter_id);
    if (!held.length && (!card || ["done", "awaiting_approval", "cancelled"].includes(card.status))) {
      await endMatter(env, m.matter_id, "cleared", card?.status ?? "notice_settled", now);
      continue;
    }
    const subject = subjects.get(m.matter_id)!;
    if (!groups.has(subject)) groups.set(subject, []);
    groups.get(subject)!.push({ ...m, card, held });
  }

  const read: FaultRead = { items: new Map(), now };
  const due: Array<{ id: string; all: string[]; tries: number; line: string }> = [];
  for (const [subject, members] of groups) {
    const proof = await groupProof(env, members, read);
    const said = proof ? null : await alreadySaid(env, subject, members, read);
    if (proof || said) {
      for (const m of members) {
        await settleNotices(env, m.held, now);
        await endMatter(env, m.matter_id, said?.ended ?? "cleared", proof ?? `same_as:${said!.id}`, now);
      }
      continue;
    }
    // The oldest job card speaks for them all; a repair only when every one of them is a repair.
    const [lead, ...repeats] = [...members].sort((a, b) => Number(isRepair(a.card?.input)) - Number(isRepair(b.card?.input))) as [Member, ...Member[]];
    const id = lead.matter_id;
    for (const m of members) {
      await env.DB.prepare(`UPDATE simone_matters SET joined_to = ?1 WHERE matter_id = ?2 AND joined_to IS NOT ?1`)
        .bind(m === lead ? null : id, m.matter_id).run();
    }
    const mine = listing(turns, members);
    const tries = mine.filter((t) => t.worked).length;
    const held = members.flatMap((m) => m.held).sort((a, b) => a.created_at - b.created_at);
    const card = lead.card;
    const running = members.some((m) => m.card?.status === "queued" || m.card?.status === "running");
    if (tries >= STUCK_TRIES) { if (!running) await giveUp(env, id, card, held, now); continue; }
    if (running && !held.length) continue;
    if (Math.max(0, ...mine.map((t) => t.finished_at ?? t.created_at)) > now - STUCK_AGAIN_MS) continue;
    const newest = held[held.length - 1];
    const who = newest ? plain(newest.from_name, /^[A-Za-z][A-Za-z ]{0,30}$/, "a seat") : plain(card?.employee_id, /^[A-Za-z0-9_-]{1,40}$/, "no seat");
    const kind = newest ? plain(newest.kind, /^[A-Za-z0-9_:#.-]{1,40}$/, "notice") : "failed";
    const seen = repeats.length ? ` · seen ${members.length} times` : "";
    due.push({ id, all: members.map((m) => m.matter_id), tries, line: `${id} · ${who} · ${kind} · ${codeOf(card?.error)} · try ${tries + 1} of ${STUCK_TRIES}${seen}` });
  }

  // One turn at a time. Yesterday's unclaimed turn is never claimed (simone.ts), so it does not count.
  if (turns.some((t) => ["queued", "running"].includes(t.status) && t.created_at >= simoneDayStart(now))) return { rung: [], settled: settled.length };
  // The least tried first, so one that will not clear does not hold back one she has never seen.
  const batch = due.sort((a, b) => a.tries - b.tries).slice(0, BATCH);
  const ids = batch.map((d) => d.id);
  if (!ids.length) return { rung: [], settled: settled.length };

  const body = [
    "Stopped work. Each one is yours to clear before she ever hears of it. The lines below are records made by code: ids and codes only.",
    "For each: read it (team_task), fix the cause and run the same card again (reopen_card, replan_card or retry_team_task), give the helper what needs a shell, or file_repair when the system is broken. Never open a second card for it. Then check it really ran.",
    "When it is settled, mark_cleared. When she alone can act (money, a sign-in, legal, her own decision), cannot_clear at once: that sends her one email. When you simply could not fix it this time, leave it: it comes back to you, and on the last try cannot_clear with cannot_fix.",
    "",
    ...batch.map((d) => d.line),
  ].join("\n");
  await fileSimoneMessage(env, { source: STUCK_SOURCE, unit: "stuck", stuck: batch.flatMap((d) => d.all), subject: "Stopped work to clear", body },
    `simone-stuck:${now}`, now);
  await logEvent(env.DB, { level: "info", scope: "queue", event: "simone_rung_stuck", lane: "ops", entityId: ids[0]!, detail: { ids } });
  return { rung: ids, settled: settled.length };
}
