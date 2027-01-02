/**
 * SIMONE AND NOELLE NEVER GO QUIET UNHEARD (her words 26 Dec 2026: "make same changes to simone and
 * noelle"). Every turn of theirs writes a beat; Kendra's hourly tick asks three things of each:
 *   quiet   Simone: nothing has woken her for 15 minutes, or no turn of hers has finished for 8 hours (wakeTimes.ts);
 *           Noelle: no beat for longer than a healthy agent can be silent, counted only inside her scheduled hours;
 *   stuck   the same card has failed again and again;
 *   costly  the last 24 hours of paid spend are far above the fortnight before.
 * One email per block (agent + state), "🔴 STUCK — NEEDS YOU:" with a red banner, to the developer. Noelle's
 * goes to Simone first, as a card. A check that cannot read says "not checked": it never pages and never
 * clears.
 *
 * THE TECH DOOR'S ONE EMAIL (26 Dec 2026): the same tick tells the developer once about a repair only a person can
 * finish, or one still unanswered after a day, so this stays the one door an alert email leaves by.
 */
import type { Env } from "../env";
import { getSetting, setSetting } from "../lib/settings";
import { refusedSeats } from "./seatRefused";
import { logEvent } from "../lib/log";
import { admitTask } from "../tasks/admit";
import { raiseAlarm, clearAlarm } from "../alarms/kendra";
import { operatingStopped, OPERATING_STOP } from "../lib/operatingStop";
import { noelleMayRun } from "../growth/noelle";
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";
import { statusOf } from "../../../shared/boss/businessMap.mjs";
import { wallClock } from "../../../shared/boss/schedule/clock.mjs";
import { centralStamp } from "../../../shared/boss/words";
import { ownerEmail } from "../../../shared/boss/mail/ownerLayout.mjs";
import { sendDeveloperAlert } from "../mail/alertSend";
import { SIMONE_LEASE_MS } from "./simone";
import { sweepTech, techOwed, type TechOwed } from "./simoneTechRun";
import { canDispatch } from "./agentTurn";
import { CHECK_SILENT_ALARM_MS, dispatchFailedKey, LOOK_SWITCH_KEY, macKey, NO_FINISH_ALARM_MS, TICK_KEY } from "./wakeTimes";
import { heldNotices } from "./stuckWork";
import { containerOn } from "./cloud/turns";

export type AgentKey = "simone" | "noelle";
export type BeatState = "refused" | "quiet" | "stuck" | "costly" | "outage" | "container";

export const AGENTS = {
  simone: {
    name: "Simone", employee: "emp_chief",
    // Her silence is measured on her wake stamps and finished turns (`simoneUnwoken`), not on scheduled hours.
    stuckQueuedTries: 3,
  },
  noelle: {
    name: "Noelle", employee: "emp_growth",
    // Her Mac job: every 30 minutes 10:00-22:59 Central (noelle.sh). A long run (Sunday's above all) holds the tick
    // lock, and its sessions make no Worker call between them, so she can be silent for hours while working.
    windows: [[600, 1380]],
    quietMinutes: 240,
    // She gives up and answers at the third try, so two failed tries is as stuck as a waiting card gets.
    stuckQueuedTries: 2,
  },
} as const;

export const SPIKE_TIMES = 3;
export const SPIKE_FLOOR_MICROS = 2_000_000; // $2: under this a "spike" is noise
export const RESEND_GAP_MS = 12 * 3_600_000; // a condition that flaps cannot email more often than this
const RECENT_MS = 48 * 3_600_000;
const DAY_MS = 86_400_000;
const STEP_MS = 5 * 60_000;
const WAITS = ["CLAUDE_LIMIT", "CODEX_LIMIT", "MAC_ONLY"];

const beatKey = (a: AgentKey) => `agent_heartbeat:${a}`;
const sinceKey = (a: AgentKey) => `agent_watch_since:${a}`;
const toldKey = (a: AgentKey, s: BeatState) => `agent_alert_told:${a}:${s}`;
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One turn happened. A failed write is logged and never breaks the turn it rides on. */
export async function beat(db: D1Database, agent: AgentKey, via: string, now = Date.now()): Promise<void> {
  try {
    await setSetting(db, beatKey(agent), JSON.stringify({ at: now, via }));
  } catch (e) {
    console.error(`heartbeat: ${agent}'s beat was not written (${why(e)})`);
  }
}

function insideHours(at: number): boolean {
  const w = wallClock(at);
  const minute = w.h * 60 + w.min;
  return AGENTS.noelle.windows.some(([from, to]) => minute >= from && minute < to);
}

/** Has Noelle been silent for her whole allowance of SCHEDULED time? Night and the morning gap do not count. */
export function quietSince(agent: "noelle", lastSeen: number, now: number): boolean {
  let counted = 0;
  for (let at = now - STEP_MS; at >= lastSeen; at -= STEP_MS) {
    if (insideHours(at)) counted += STEP_MS / 60_000;
    if (counted >= AGENTS[agent].quietMinutes) return true;
  }
  return false;
}

/**
 * Simone is woken by events and a one-minute check, so her silence is: the Worker's tick stopped, nothing can wake
 * her (her Mac's check stopped AND GitHub cannot take over), or no turn of hers has finished although a look is due
 * after 4 hours. A sleeping Mac that GitHub covers is not an alarm.
 */
async function simoneUnwoken(env: Env, since: number, now: number): Promise<string | null> {
  const stamp = async (key: string) => {
    const at = Number(await getSetting(env.DB, key) ?? 0);
    if (!Number.isFinite(at)) throw new Error(`${key} is unreadable`);
    return at;
  };
  const silent = (at: number, limit: number) => now - Math.max(at, since) > limit;
  const last = (at: number) => at ? `Last ${centralStamp(at)} Central.` : "It has never answered.";

  const ticked = await stamp(TICK_KEY);
  // Never written = the first minute after this shipped: start its clock, so a tick that never comes is still seen.
  if (!ticked) await setSetting(env.DB, TICK_KEY, String(now));
  else if (silent(ticked, CHECK_SILENT_ALARM_MS)) return `Simone's one-minute check on Boss OS has stopped. ${last(ticked)}`;

  const mac = await stamp(macKey("simone"));
  const refused = await stamp(dispatchFailedKey("simone"));
  const githubCovers = canDispatch(env) && now - refused > CHECK_SILENT_ALARM_MS;
  if (!githubCovers && silent(mac, CHECK_SILENT_ALARM_MS)) {
    return `Nothing can wake Simone: her Mac's one-minute check has stopped and GitHub is not taking her turns. ${last(mac)}`;
  }

  if (await getSetting(env.DB, LOOK_SWITCH_KEY) === "off") return null;
  const done = await env.DB.prepare(
    `SELECT MAX(finished_at) AS at FROM tasks WHERE employee_id = ? AND status = 'done'
       AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent') END = 'simone'`,
  ).bind(AGENTS.simone.employee).first<{ at: number | null }>();
  const finished = Number(done?.at ?? 0);
  return silent(finished, NO_FINISH_ALARM_MS)
    ? `Simone has not finished a turn or a look for more than ${NO_FINISH_ALARM_MS / 3_600_000} hours. ${last(finished)}`
    : null;
}

/** Is she supposed to be running at all? The business map and, for Noelle, her switch. */
async function working(env: Env, agent: AgentKey): Promise<boolean> {
  if (statusOf(AGENTS[agent].name) === "off" || await operatingStopped(env.DB)) return false;
  if (agent !== "noelle" || await noelleMayRun(env)) return true;
  // A switch that cannot be read is not "off": her faults are still looked for.
  return readControl(await getSetting(env.DB, NOELLE_CONTROL_KEY)).unreadable === true;
}

/** `null` = fine. A string = what is wrong, in words. Throwing = could not look. */
async function quiet(env: Env, agent: AgentKey, now: number): Promise<string | null> {
  if (!(await working(env, agent))) {
    // While she is off the clock restarts, so switching her back on does not page on an old beat.
    await setSetting(env.DB, sinceKey(agent), String(now));
    return null;
  }
  let since = Number(await getSetting(env.DB, sinceKey(agent)) ?? 0);
  if (!since) {
    since = now;
    await setSetting(env.DB, sinceKey(agent), String(now));
  }
  // Kendra is held during an operating stop, so nothing restarted the clock then: count from when she resumed.
  const resumed = await env.DB.prepare(`SELECT updated_at FROM settings WHERE key = ?`).bind(OPERATING_STOP).first<{ updated_at: number }>();
  since = Math.max(since, Number(resumed?.updated_at ?? 0));
  if (agent === "simone") return simoneUnwoken(env, since, now);
  const raw = await getSetting(env.DB, beatKey(agent));
  const beatAt = raw === null ? 0 : Number((JSON.parse(raw) as { at?: unknown }).at);
  if (!Number.isFinite(beatAt)) throw new Error("the beat is unreadable");
  const lastSeen = Math.max(beatAt, since);
  if (!quietSince(agent, lastSeen, now)) return null;
  const heard = beatAt ? `Last heard from ${centralStamp(beatAt)} Central.` : `Never heard from since the watch began ${centralStamp(since)} Central.`;
  return `${AGENTS[agent].name} has not checked in for more than ${AGENTS[agent].quietMinutes} minutes of her working hours. ${heard}`;
}

async function stuck(env: Env, agent: AgentKey, now: number): Promise<string | null> {
  if (agent === "noelle" && !(await working(env, agent))) return null;
  const { results } = await env.DB.prepare(
    `SELECT t.title, t.attempts FROM tasks t
      WHERE t.employee_id = ?
        AND ((t.status = 'failed' AND t.attempts - COALESCE(CASE WHEN json_valid(t.input) THEN json_extract(t.input, '$.agent_unrun') END, 0) >= 2)
          OR (t.status = 'queued' AND t.attempts - COALESCE(CASE WHEN json_valid(t.input) THEN json_extract(t.input, '$.agent_unrun') END, 0) >= ? AND COALESCE(t.error, '') NOT IN (${WAITS.map(() => "?").join(",")})))
        AND COALESCE((SELECT MAX(e.ts) FROM task_events e WHERE e.task_id = t.id), t.finished_at, t.started_at, t.created_at) > ?
      ORDER BY t.attempts DESC, t.created_at LIMIT 5`,
  ).bind(AGENTS[agent].employee, AGENTS[agent].stuckQueuedTries, ...WAITS, now - RECENT_MS).all<{ title: string; attempts: number }>();
  // Held notices she has not cleared in two days (stuckWork.ts): held is never the same as vanished.
  const old = agent === "simone" ? (await heldNotices(env)).filter((n) => n.created_at < now - 2 * DAY_MS).length : 0;
  if (!results?.length) return old ? `${AGENTS[agent].name} has not cleared ${old} stopped job${old === 1 ? "" : "s"} held for more than two days.` : null;
  const list = results.map((r) => `"${r.title.slice(0, 80)}" (${r.attempts} tries)`).join("; ");
  return `${AGENTS[agent].name} keeps failing on the same work: ${list}.`;
}

async function costly(env: Env, agent: AgentKey, now: number): Promise<string | null> {
  const r = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN ts > ? THEN cost_micros END), 0) AS today,
            COALESCE(SUM(CASE WHEN ts <= ? THEN cost_micros END), 0) AS before
       FROM usage_ledger WHERE employee_id = ? AND ts > ? AND ts <= ?`,
  ).bind(now - DAY_MS, now - DAY_MS, AGENTS[agent].employee, now - 15 * DAY_MS, now).first<{ today: number; before: number }>();
  if (!r) throw new Error("the spend did not read");
  const norm = r.before / 14;
  if (r.today <= Math.max(SPIKE_TIMES * norm, SPIKE_FLOOR_MICROS)) return null;
  const usd = (m: number) => `$${(m / 1_000_000).toFixed(2)}`;
  return `${AGENTS[agent].name} spent ${usd(r.today)} in the last 24 hours. Her usual day over the two weeks before is ${usd(norm)}.`;
}

/**
 * AN OUTAGE REACHES THE DEVELOPER THE SAME DAY (27 Dec 2026). A morning email that did not go and a duty that has not
 * run are held for Simone like any stopped work, but never for two days: after this long still unsettled, the Worker
 * says so itself, through its own Google sign-in, so a Mac that is off or a mailer that is broken cannot hide it.
 */
export const OUTAGE_HOLD_MS = 3 * 3_600_000;
const OUTAGES = ["morning_missing", "duty_not_running"];
const lateOutages = async (env: Env, now: number) =>
  (await heldNotices(env)).filter((n) => OUTAGES.includes(n.kind) && n.created_at <= now - OUTAGE_HOLD_MS);

async function outage(env: Env, agent: AgentKey, now: number): Promise<string | null> {
  if (agent !== "simone") return null;
  const late = await lateOutages(env, now);
  if (!late.length) return null;
  const list = late.slice(0, 5).map((n) => `"${n.subject.slice(0, 120)}" (since ${centralStamp(n.created_at)} Central)`).join("; ");
  return `Not yet cleared by ${AGENTS[agent].name}: ${list}.`;
}

/** A sign-in that was refused: nothing that side owes gets done until a person fixes it. */
async function refused(env: Env, agent: AgentKey): Promise<string | null> {
  // Noelle switched off is her choice, never an alert.
  if (agent === "noelle" && !(await working(env, agent))) return null;
  const seats = await refusedSeats(env.DB, agent);
  if (!seats.length) return null;
  const where = { github: "on GitHub, which signs in with the secret CLAUDE_CODE_OAUTH_TOKEN", mac: "on her Mac, which uses its own Claude login" };
  return `${seats.map((s) => `${AGENTS[agent].name}'s turn was refused at sign-in ${where[s.lane]} (${s.code}).`).join(" ")} No turn there runs until it is fixed.`;
}

/** Cloud turns the last this many of which gave no answer: the backup is down, not one turn unlucky. */
export const CONTAINER_FAILURES = 3;

async function container(env: Env, agent: AgentKey): Promise<string | null> {
  if (!(await containerOn(env.DB)) || !(await working(env, agent))) return null;
  const { results } = await env.DB.prepare(
    `SELECT json_extract(r.detail, '$.answered') AS answered FROM task_events r
       JOIN task_events s ON s.id = 'tev_turn_' || substr(r.id, 9)
      WHERE r.event = 'container_run' AND json_extract(s.detail, '$.agent') = ?
      ORDER BY r.ts DESC, r.rowid DESC LIMIT ?`,
  ).bind(agent, CONTAINER_FAILURES).all<{ answered: number | null }>();
  if (results.length < CONTAINER_FAILURES || results.some((r) => r.answered !== 0)) return null;
  return `${AGENTS[agent].name}'s last ${CONTAINER_FAILURES} turns in the Cloudflare backup gave no answer.`;
}

const CHECKS: Record<BeatState, (env: Env, agent: AgentKey, now: number) => Promise<string | null>> = { refused, quiet, stuck, costly, outage, container };

const WORDS: Record<BeatState, { subject: string; act: string; doing: string }> = {
  refused: {
    subject: "cannot sign in to Claude",
    act: "Set a fresh token: the GitHub secret CLAUDE_CODE_OAUTH_TOKEN for GitHub turns, or sign Claude back in on the Mac. Only you can.",
    doing: "Boss OS closes this once a turn on that side answers.",
  },
  quiet: {
    subject: "has gone quiet",
    act: "Check that the Mac is on, awake and online, or tell Claude to fix what is named above.",
    doing: "Boss OS looks again every hour and closes this once she checks in.",
  },
  stuck: {
    subject: "is stuck on the same work",
    act: "Open Boss OS, read the cards named above, and tell Claude to fix what stops them.",
    doing: "Boss OS looks again every hour and closes this once the cards move.",
  },
  outage: {
    subject: "has not cleared an outage",
    act: "Open Boss OS and read what is named above, or tell Claude to fix it.",
    doing: "It is still on her list. Boss OS looks again every hour and closes this once it is settled.",
  },
  container: {
    subject: "cannot answer from the Cloudflare backup",
    act: "Tell Claude to read the jobs runner's log and fix it. Until then the backup can be switched off; the Mac and GitHub are not affected.",
    doing: "Boss OS looks again every hour and closes this once a backup turn answers or the backup is switched off.",
  },
  costly: {
    subject: "is spending far more than usual",
    act: "Open Boss OS spend. If it is not work you asked for, press the operating stop.",
    doing: "Boss OS looks again every hour and closes this once the spend is back to normal.",
  },
};

/** The red banner West Peek OS's stuck alarm wears, on Boss OS's own email layout. */
const BANNER = `<div style="background:#c62828;color:#ffffff;padding:18px 20px;border-radius:6px 6px 0 0;font-size:22px;font-weight:800">🔴 STUCK — NEEDS YOU</div>`;

export function alertEmail(agent: AgentKey, state: BeatState, broke: string) {
  const words = WORDS[state];
  const name = AGENTS[agent].name;
  const subject = `🔴 STUCK — NEEDS YOU: ${name} ${words.subject}`;
  const laid = ownerEmail({
    who: "Kendra", layout: "alarm", subject: `${name} ${words.subject}`,
    why: `${name} works on her own, so nobody else would notice this.`,
    act: words.act, broke, doing: words.doing,
    status: "It is waiting on you, the developer.",
  });
  return {
    subject,
    text: `STUCK. ${name} ${words.subject}.\n\n${laid.text}`,
    html: laid.html.replace(/<body([^>]*)>/, `<body$1>${BANNER}`),
    minimum: laid.minimum,
  };
}

export function techEmail({ repo, held, why: reason, pr, second }: TechOwed) {
  const what = second ? "A second read" : "A repair";
  const head = held ? `${what} in ${repo} needs a person` : `${what} in ${repo} has had no answer for a day`;
  const link = pr ? ` https://github.com/seq23/${repo}/pull/${pr}` : "";
  const laid = ownerEmail({
    who: "Kendra", layout: "alarm", subject: head,
    why: "West Peek's own agents reported this fault and could not fix it themselves.",
    act: held ? "Open it and finish it yourself, or tell Simone to drop it." : "Look at why it has not moved.",
    broke: `${reason}${link}`,
    doing: held ? "Nothing more happens to it until you do." : "Simone keeps the request open. You get this email once.",
    status: "It is waiting on you, the developer.",
  });
  return {
    subject: `🔴 STUCK — NEEDS YOU: ${head}`,
    text: `STUCK. ${head}.\n\n${laid.text}`,
    html: laid.html.replace(/<body([^>]*)>/, `<body$1>${BANNER}`),
    minimum: laid.minimum,
  };
}

async function tellTech(env: Env, out: HeartbeatResult, now: number, fetchImpl: typeof fetch) {
  // A waiting PR is judged here too, so a Mac that is away does not turn a merged repair into a stuck one.
  await sweepTech(env, now, SIMONE_LEASE_MS, fetchImpl).catch((e) => console.error(`heartbeat: tech repairs were not rechecked (${why(e)})`));
  let owed: TechOwed[];
  try {
    owed = await techOwed(env, now);
  } catch (e) {
    out.notChecked.push("tech:stuck");
    await logEvent(env.DB, { level: "error", scope: "alarms", event: "tech_stuck_not_checked", lane: "ops", entityId: "simone", detail: { message: why(e) } }).catch(() => {});
    return;
  }
  for (const repair of owed) {
    const id = `tech:${repair.id}`;
    out.found.push(id);
    try {
      await sendDeveloperAlert(env, techEmail(repair), { where: "tech door alert", employee: AGENTS.simone.employee }, fetchImpl, now);
      await setSetting(env.DB, `tech_mail:${repair.id}`, String(now));
      out.told.push(id);
    } catch (e) {
      out.notSent.push(id);
      await logEvent(env.DB, { level: "error", scope: "alarms", event: "tech_alert_not_sent", lane: "ops", entityId: repair.id, detail: { message: why(e) } }).catch(() => {});
    }
  }
}

interface Told { open: boolean; sent: boolean; card: boolean; at: number }

export interface HeartbeatResult {
  found: string[];
  told: string[];
  notChecked: string[];
  notSent: string[];
}

export async function runHeartbeatChecks(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<HeartbeatResult> {
  const out: HeartbeatResult = { found: [], told: [], notChecked: [], notSent: [] };
  for (const agent of Object.keys(AGENTS) as AgentKey[]) {
    for (const state of Object.keys(CHECKS) as BeatState[]) {
      const id = `${agent}:${state}`;
      try {
        const broke = await CHECKS[state](env, agent, now);
        const raw = await getSetting(env.DB, toldKey(agent, state));
        const told: Told = raw ? (JSON.parse(raw) as Told) : { open: false, sent: false, card: false, at: 0 };
        const key = `output:beat-${state}:${agent}`;
        if (broke === null) {
          if (told.open) {
            await clearAlarm(env, key, "it is back to normal", now);
            await setSetting(env.DB, toldKey(agent, state), JSON.stringify({ ...told, open: false }));
          }
          continue;
        }
        out.found.push(id);
        await raiseAlarm(env, { key, kind: "output_floor", text: broke, repair: false }, now);
        const block: Told = told.open ? told : { open: true, sent: false, card: false, at: told.at };
        if ((agent === "noelle" || state === "refused") && !block.card) {
          // Simone first. A card that will not open never holds the email back.
          try {
            await admitTask(env, {
              title: `${AGENTS[agent].name} ${WORDS[state].subject}`, lane: "ops", employee_id: "emp_chief",
              input: { source: "heartbeat", agent, state, text: broke },
            });
            block.card = true;
          } catch (e) {
            console.error(`heartbeat: Simone's card for ${id} did not open (${why(e)})`);
          }
        }
        await setSetting(env.DB, toldKey(agent, state), JSON.stringify(block));
        // An outage is emailed once per notice, whatever the gap: a second one the same day is not the first flapping.
        const due = state === "outage"
          ? !block.sent || (await lateOutages(env, now)).some((n) => n.created_at > block.at - OUTAGE_HOLD_MS)
          : !block.sent && now - block.at >= RESEND_GAP_MS;
        if (!due) continue;
        try {
          await sendDeveloperAlert(env, alertEmail(agent, state, broke), { where: `agent ${state} alert`, employee: AGENTS[agent].employee }, fetchImpl, now);
          await setSetting(env.DB, toldKey(agent, state), JSON.stringify({ ...block, sent: true, at: now }));
          out.told.push(id);
        } catch (e) {
          // Not marked sent, so the next hour tries again.
          out.notSent.push(id);
          await logEvent(env.DB, { level: "error", scope: "alarms", event: "agent_alert_not_sent", lane: "ops", entityId: agent, detail: { state, message: why(e) } }).catch(() => {});
        }
      } catch (e) {
        out.notChecked.push(id);
        console.error(`heartbeat: ${id} was not checked (${why(e)})`);
        await logEvent(env.DB, { level: "error", scope: "alarms", event: "agent_beat_not_checked", lane: "ops", entityId: agent, detail: { state, message: why(e) } }).catch(() => {});
      }
    }
  }
  await tellTech(env, out, now, fetchImpl);
  return out;
}
