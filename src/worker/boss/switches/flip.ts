/**
 * THE FLIPPER (On and off, step 2, 23 Dec 2026). Her words: "i feel like the other session wp xmas blitz 1 can
 * just do 1-4 and u do the rest".
 *
 * Off is never a blind write. A tap, "Noelle off" or "Stop everything" records a WANT (switch_wants: who asked,
 * and whether the job was on before). This file turns open wants into the real off, for the two kinds of switch
 * that already have a safe reversible one:
 *   duty:<id>        paused here with pauseDuty (versioned and audited, resume starts from the next proper time)
 *   launchd:<label>  paused on her Mac by the sanctioned door ~/bin/pause-job; the Mac asks GET /switches/wants
 *                    (scripts/ops/switch-report.mjs) and its next report is the read back
 * The page calls a job off only from the read back (shared/boss/switches/model.mjs), never from a want.
 * Nothing else is touched: no GitHub, Cloudflare, Buffer or West Peek OS call is made from here.
 */
import schedule from "../../../shared/boss/schedule/manifest.json" with { type: "json" };
import { classesFor, JOBS } from "../../../shared/boss/switches/cover.mjs";
import { MAC_WHY_PREFIX, parseKey, plan, targetsOf, wasOnFor, type Want } from "../../../shared/boss/switches/flip.mjs";
import { makerIds, makerKey } from "../../../shared/boss/switches/pages.mjs";
import { MAC_STALE_MS } from "../../../shared/boss/switches/model.mjs";
import { clearAlarm, raiseAlarm } from "../alarms/kendra";
import type { Env } from "../env";
import { OWNER_DUTY_PAUSE_REASON, pauseDuty } from "../duties/ownerEdits";
import { syncHeld } from "./posting";
import { asked } from "./stopRead";

const ROWS = (schedule as { rows: any[] }).rows;
/** GitHub is read hourly, and every few minutes in the first half hour of a stop (stopRead.ts). */
const WORKFLOW_STALE_MS = 2 * 3600_000;
const ghKey = (id: string) => `gh:${id.replace("/", "/.github/workflows/")}`;

/** A Mac job not read back this long after it was asked back on raises an alarm. The asking never stops. */
const ALARM_AFTER_MS = 24 * 3600_000;
const restoreAlarm = (label: string) => `output:switch_restore:${label}`;

type Holder = "owner" | "stop:noelle" | "stop:everything" | `pages:${string}` | `watch:${string}`;

export async function loadWants(db: D1Database): Promise<(Want & { at: number })[]> {
  const { results } = await db.prepare(`SELECT key, holder, at, was_on, lifted_at FROM switch_wants`).all<Want & { at: number }>();
  return results ?? [];
}

/** Every key the Schedule can reach, and every job that adds pages to one of her sites: the only keys a want may name. */
const KNOWN = new Set([...ROWS.flatMap((r) => targetsOf(r).reach.map((t) => t.key)), ...makerIds().map(makerKey)]);
export const isKnownKey = (k: string) => KNOWN.has(k) && parseKey(k) !== null;

/** Was this switch on just now? true/false from a fresh look, null when it was not seen (never guessed). */
async function seenOn(env: Env, key: string, now: number): Promise<boolean | null> {
  const t = parseKey(key);
  if (!t) return null;
  if (t.kind === "duty") {
    const d = await env.DB.prepare(`SELECT suspended, removed_at FROM standing_duties WHERE id = ?`).bind(t.id).first<{ suspended: number; removed_at: number | null }>();
    return d && !d.removed_at ? d.suspended !== 1 : null;
  }
  const workflow = t.kind === "workflow";
  const r = await env.DB.prepare(`SELECT value, read_at FROM switch_reads WHERE key = ?`).bind(workflow ? ghKey(t.id) : `launchd:${t.id}`).first<{ value: string; read_at: number }>();
  if (!r || now - r.read_at > (workflow ? WORKFLOW_STALE_MS : MAC_STALE_MS)) return null;
  try {
    const v = JSON.parse(r.value);
    if (workflow) return v.state === "active" ? true : String(v.state).startsWith("disabled") ? false : null;
    return typeof v.loaded === "boolean" ? v.loaded && !v.paused : null;
  } catch {
    return null;
  }
}

export async function addWant(env: Env, key: string, holder: Holder, now: number, existing: Want[]): Promise<void> {
  if (!isKnownKey(key)) return;
  const mine = existing.filter((w) => w.key === key);
  const was = wasOnFor(mine, mine.length ? null : await seenOn(env, key, now));
  await env.DB.prepare(`INSERT INTO switch_wants (key, holder, at, was_on, lifted_at) VALUES (?,?,?,?,NULL)
    ON CONFLICT(key, holder) DO UPDATE SET at = excluded.at, was_on = excluded.was_on, lifted_at = NULL`).bind(key, holder, now, was).run();
}

export async function liftWant(env: Env, key: string, holder: Holder, now: number): Promise<void> {
  await env.DB.prepare(`UPDATE switch_wants SET lifted_at = ? WHERE key = ? AND holder = ? AND lifted_at IS NULL`).bind(now, key, holder).run();
}

/** The keys one stop covers right now: the reach of every row in the classes it names. */
export function stopKeys(command: "noelle" | "everything", keepsSearch: boolean): Set<string> {
  const covered = new Set(classesFor(command, keepsSearch).flatMap((c: string) => (JOBS as Record<string, string[]>)[c]));
  return new Set(ROWS.filter((r) => covered.has(r.id)).flatMap((r) => targetsOf(r).reach.map((t) => t.key)));
}

/**
 * Make the wants match what she has asked, then make the duties match the wants. Safe to run every five
 * minutes: it only writes what is different. It runs even while everything is stopped.
 */
export async function reconcileWants(env: Env, now = Date.now()): Promise<{ held: number; restored: number }> {
  const want = await asked(env.DB);
  // The held days the outside senders slide their queues by (switches/posting.ts). They ask for themselves too,
  // but a sender that is down must not lose a stop. A failure here never stops the pauses below.
  await syncHeld(env.DB, now).catch((err) => console.error(`posting_held_unwritten: ${err instanceof Error ? err.message : String(err)}`));
  let wants = await loadWants(env.DB);
  for (const [holder, command, at] of [["stop:noelle", "noelle", want.noelle], ["stop:everything", "everything", want.everything]] as const) {
    const keys = at === null ? new Set<string>() : stopKeys(command, want.keepsSearch);
    for (const key of keys) {
      if (!wants.some((w) => w.key === key && w.holder === holder && w.lifted_at == null)) await addWant(env, key, holder, now, wants);
      wants = await loadWants(env.DB);
    }
    for (const w of wants) if (w.holder === holder && w.lifted_at == null && !keys.has(w.key)) await liftWant(env, w.key, holder, now);
  }
  wants = await loadWants(env.DB);
  let held = 0;
  let restored = 0;
  for (const [key, what] of plan(wants)) {
    const t = parseKey(key);
    if (!t) continue;
    try {
      if (t.kind === "duty") {
        const d = await env.DB.prepare(`SELECT suspended, suspended_reason, removed_at FROM standing_duties WHERE id = ?`).bind(t.id)
          .first<{ suspended: number; suspended_reason: string | null; removed_at: number | null }>();
        if (!d || d.removed_at) {
          console.error(`switch_want_duty_missing: ${t.id}`);
          if (what !== "hold") await forget(env, key);
          continue;
        }
        if (what === "hold") {
          if (d.suspended !== 1) { await pauseDuty(env, t.id, true, now); held++; }
        } else {
          // Only a pause this page made is undone: a duty paused by Simone or by hand stays as it is.
          if (what === "restore" && d.suspended === 1 && d.suspended_reason === OWNER_DUTY_PAUSE_REASON) { await pauseDuty(env, t.id, false, now); restored++; }
          await forget(env, key);
        }
      } else if (what === "drop") {
        await forget(env, key);
      } else if (what === "restore" && t.kind === "workflow") {
        await restoreWorkflow(env, key, t.id, wants.filter((w) => w.key === key), now);
      } else if (what === "restore") {
        await restoreMac(env, key, t.id, wants.filter((w) => w.key === key), now);
      } else {
        await clearAlarm(env, restoreAlarm(t.id), "switched off again", now);
      }
    } catch (err) {
      console.error(`switch_want_failed: ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { held, restored };
}

/**
 * A Mac job asked back on. The ask stays (the Mac reads it from macWork) until a report posted AFTER the ask
 * shows the job loaded, or shows there is nothing of this page's to put back. After a day it also raises an
 * alarm: the ask is never dropped on a timer, which would leave the job paused with nothing to resume it.
 */
async function restoreMac(env: Env, key: string, label: string, rows: Want[], now: number) {
  const askedAt = Math.max(...rows.map((w) => w.lifted_at ?? 0));
  const r = await env.DB.prepare(`SELECT value, read_at FROM switch_reads WHERE key = ?`).bind(key).first<{ value: string; read_at: number }>();
  let seen: { loaded?: boolean; paused?: { why?: string }; returns?: boolean } | null = null;
  // An older "loaded" may have been read before the Mac paused it, so it proves nothing.
  if (r && r.read_at > askedAt) {
    try { seen = JSON.parse(r.value); } catch { seen = null; }
  }
  const back = seen?.loaded === true && !seen.paused;
  // Paused by a person or another tool: not ours to resume, the same as a duty.
  const theirs = !!seen?.paused && !String(seen.paused.why).startsWith(MAC_WHY_PREFIX);
  // Not loaded, not paused, no file to load it from, and never seen on: a job this Mac does not run.
  const notRun = seen?.loaded === false && !seen.paused && !seen.returns && rows.every((w) => w.was_on !== 1);
  if (back || theirs || notRun) {
    if (!back) console.log(`switch_want_nothing_to_restore: ${key}`);
    await forget(env, key);
    await clearAlarm(env, restoreAlarm(label), back ? "read back as loaded" : "nothing of this page's to put back", now);
    return;
  }
  if (now - askedAt <= ALARM_AFTER_MS) return;
  const why = seen
    ? `her Mac last reported it ${seen.paused ? "still paused" : "not loaded"}`
    : "her Mac has not reported on it since";
  // A repair agent cannot wake a Mac: one is asked for only when the Mac has answered and the job is still off.
  await raiseAlarm(env, {
    key: restoreAlarm(label),
    kind: "output_floor",
    text: `Mac job ${label} was asked back on more than a day ago and is not back: ${why}. The On and off page keeps asking until a read shows it loaded.`,
    first_at: askedAt,
    repair: seen !== null,
  }, now);
}

/**
 * A GitHub job asked back on. Her Mac reads the ask (macWork) and enables only what it switched off itself.
 * The ask stays until a GitHub read taken AFTER it shows the job on.
 */
async function restoreWorkflow(env: Env, key: string, id: string, rows: Want[], now: number) {
  const askedAt = Math.max(...rows.map((w) => w.lifted_at ?? 0));
  const r = await env.DB.prepare(`SELECT value, read_at FROM switch_reads WHERE key = ?`).bind(ghKey(id)).first<{ value: string; read_at: number }>();
  let state: unknown;
  if (r && r.read_at > askedAt) {
    try { state = JSON.parse(r.value).state; } catch { state = undefined; }
  }
  // Never seen on and still off a day later: not one this page switched off.
  const notOurs = typeof state === "string" && state !== "active" && now - askedAt > ALARM_AFTER_MS && rows.every((w) => w.was_on !== 1);
  if (state === "active" || notOurs) {
    await forget(env, key);
    await clearAlarm(env, restoreAlarm(id), state === "active" ? "read back as on" : "nothing of this page's to put back", now);
    return;
  }
  if (now - askedAt <= ALARM_AFTER_MS) return;
  await raiseAlarm(env, {
    key: restoreAlarm(id),
    kind: "output_floor",
    text: `GitHub job ${id} was asked back on more than a day ago and is not read back as on. Her Mac switches it; the On and off page keeps asking.`,
    first_at: askedAt,
    repair: state !== undefined,
  }, now);
}

async function forget(env: Env, key: string) {
  await env.DB.prepare(`DELETE FROM switch_wants WHERE key = ? AND lifted_at IS NOT NULL`).bind(key).run();
}

/** What her Mac should do: pause these, put these back. Only labels the Schedule names, never a safety job. */
export async function macWork(env: Env): Promise<{ off: { label: string; holders: string[] }[]; restore: string[]; workflows: { off: string[]; restore: string[] } }> {
  const wants = await loadWants(env.DB);
  const out = { off: [] as { label: string; holders: string[] }[], restore: [] as string[], workflows: { off: [] as string[], restore: [] as string[] } };
  for (const [key, what] of plan(wants)) {
    const t = parseKey(key);
    if (!t || t.kind === "duty" || !isKnownKey(key)) continue;
    if (t.kind === "workflow") {
      if (what === "hold") out.workflows.off.push(t.id);
      else if (what === "restore") out.workflows.restore.push(t.id);
    } else if (what === "hold") out.off.push({ label: t.id, holders: [...new Set(wants.filter((w) => w.key === key && w.lifted_at == null).map((w) => w.holder))] });
    else if (what === "restore") out.restore.push(t.id);
  }
  return out;
}
