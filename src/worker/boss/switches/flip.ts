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
import { parseKey, plan, targetsOf, wasOnFor, type Want } from "../../../shared/boss/switches/flip.mjs";
import { MAC_STALE_MS } from "../../../shared/boss/switches/model.mjs";
import type { Env } from "../env";
import { OWNER_DUTY_PAUSE_REASON, pauseDuty } from "../duties/ownerEdits";
import { asked } from "./stopRead";

const ROWS = (schedule as { rows: any[] }).rows;
/** A restore the Mac never confirmed is given up after this long, so a row never waits for ever. */
const GIVE_UP_MS = 24 * 3600_000;

type Holder = "owner" | "stop:noelle" | "stop:everything";

export async function loadWants(db: D1Database): Promise<(Want & { at: number })[]> {
  const { results } = await db.prepare(`SELECT key, holder, at, was_on, lifted_at FROM switch_wants`).all<Want & { at: number }>();
  return results ?? [];
}

/** Every key the Schedule can reach (duty and launchd): the only keys a want may name. */
const KNOWN = new Set(ROWS.flatMap((r) => targetsOf(r).reach.map((t) => t.key)));
export const isKnownKey = (k: string) => KNOWN.has(k) && parseKey(k) !== null;

/** Was this switch on just now? true/false from a fresh look, null when it was not seen (never guessed). */
async function seenOn(env: Env, key: string, now: number): Promise<boolean | null> {
  const t = parseKey(key);
  if (!t) return null;
  if (t.kind === "duty") {
    const d = await env.DB.prepare(`SELECT suspended, removed_at FROM standing_duties WHERE id = ?`).bind(t.id).first<{ suspended: number; removed_at: number | null }>();
    return d && !d.removed_at ? d.suspended !== 1 : null;
  }
  const r = await env.DB.prepare(`SELECT value, read_at FROM switch_reads WHERE key = ?`).bind(`launchd:${t.id}`).first<{ value: string; read_at: number }>();
  if (!r || now - r.read_at > MAC_STALE_MS) return null;
  try {
    const v = JSON.parse(r.value);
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
      } else if (what === "restore") {
        const r = await env.DB.prepare(`SELECT value, read_at FROM switch_reads WHERE key = ?`).bind(`launchd:${t.id}`).first<{ value: string; read_at: number }>();
        let back = false;
        try { const v = r ? JSON.parse(r.value) : null; back = !!r && now - r.read_at <= MAC_STALE_MS && v?.loaded === true && !v?.paused; } catch { back = false; }
        const newest = Math.max(...wants.filter((w) => w.key === key).map((w) => w.lifted_at ?? 0));
        // Read back as loaded: done. Not back after a day: give up and say so, never keep asking for ever.
        if (back || now - newest > GIVE_UP_MS) {
          if (!back) console.error(`switch_want_restore_gave_up: ${key}`);
          await forget(env, key);
        }
      }
    } catch (err) {
      console.error(`switch_want_failed: ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { held, restored };
}

async function forget(env: Env, key: string) {
  await env.DB.prepare(`DELETE FROM switch_wants WHERE key = ? AND lifted_at IS NOT NULL`).bind(key).run();
}

/** What her Mac should do: pause these, put these back. Only labels the Schedule names, never a safety job. */
export async function macWork(env: Env): Promise<{ off: { label: string; holders: string[] }[]; restore: string[] }> {
  const wants = await loadWants(env.DB);
  const out = { off: [] as { label: string; holders: string[] }[], restore: [] as string[] };
  for (const [key, what] of plan(wants)) {
    const t = parseKey(key);
    if (!t || t.kind !== "launchd" || !isKnownKey(key)) continue;
    if (what === "hold") out.off.push({ label: t.id, holders: [...new Set(wants.filter((w) => w.key === key && w.lifted_at == null).map((w) => w.holder))] });
    else if (what === "restore") out.restore.push(t.id);
  }
  return out;
}
