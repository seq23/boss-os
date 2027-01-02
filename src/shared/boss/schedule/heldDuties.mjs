/**
 * A DUTY THE BUSINESS MAP HOLDS IS PAUSED, NOT OVERDUE (hostile review 18 Dec 2026).
 * `duty-run.sh` skips a row the business map lists under `jobs.rows` (map-gate.mjs), exit 0, named
 * SKIPPED [PAUSED_BY_OWNER]. That skip never completes the duty, so its next_due_at stayed in the past and the
 * Team screen showed Time-2-Read's loop "overdue" for 12 days, and the Worker kept starting a container
 * every morning for a job that was certain to skip. The map stays the one switch: flipping the entry back to
 * live releases both, nothing keeps a pause of its own.
 *
 *   heldDutyIds(manifest, map) -> Map<dutyId, { rowId, line }>   pure
 *   heldRowIds(manifest, map)  -> Set<rowId>                     pure
 */
import SCHEDULE from "./manifest.json" with { type: "json" };
import { BUSINESS_MAP, pausedBy } from "../businessMap.mjs";

export function heldDutyIds(manifest = SCHEDULE, map = BUSINESS_MAP) {
  const out = new Map();
  for (const r of manifest?.rows ?? []) {
    const duty = r?.trigger?.duty ?? r?.duty;
    if (!duty || !r?.id) continue;
    const p = pausedBy("rows", r.id, map);
    if (p) out.set(duty, { rowId: r.id, line: p.line });
  }
  return out;
}

export function heldRowIds(manifest = SCHEDULE, map = BUSINESS_MAP) {
  const out = new Set();
  for (const r of manifest?.rows ?? []) if (r?.id && pausedBy("rows", r.id, map)) out.add(r.id);
  return out;
}

/** The one rule for a row's own hold: a non-empty `paused` sentence on the Schedule row. Returns it trimmed, else null. */
export function pausedSentence(row) {
  return typeof row?.paused === "string" && row.paused.trim() ? row.paused.trim() : null;
}

/**
 * WHY A SCHEDULE ROW IS HELD, or null: the row's own `paused` sentence, else the business map's line when the
 * map holds the row. An unknown or unreadable row is null, so a bad list never hides a real failure.
 */
export function rowHoldReason(rowId, manifest = SCHEDULE, map = BUSINESS_MAP) {
  if (!rowId || !Array.isArray(manifest?.rows)) return null;
  const row = manifest.rows.find((r) => r?.id === rowId);
  if (!row) return null;
  return pausedSentence(row) ?? pausedBy("rows", rowId, map)?.line ?? null;
}

/** Why a duty's job is paused, or null. A duty with several rows is paused only when every one of them is. Pure. */
export function dutyHoldReason(dutyId, manifest = SCHEDULE, map = BUSINESS_MAP) {
  const rows = (manifest?.rows ?? []).filter((r) => r?.id && (r?.trigger?.duty ?? r?.duty) === dutyId);
  const why = rows.map((r) => rowHoldReason(r.id, manifest, map));
  return why.length && why.every(Boolean) ? why[0] : null;
}
