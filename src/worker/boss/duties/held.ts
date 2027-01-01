import { pausedSentence } from "../../../shared/boss/schedule/heldDuties.mjs";
import schedule from "../../../shared/boss/schedule/manifest.json" with { type: "json" };

/**
 * A DUTY WHOSE SCHEDULE ROW IS HELD IS PAUSED, NOT LATE (hostile review 18 Dec 2026).
 *
 * The Schedule manifest carries a `paused` sentence on every row that is switched off on purpose
 * (the Mac's one paused list, a business-map hold, her word). The duty's D1 row keeps its old
 * `next_due_at`, so Team → Duties read OVERDUE and the stale-duty alert fired for work nobody meant
 * to run. The manifest is the code's own record of the hold, so the answer comes from it: the reason
 * sentence for a held row, null for any row that is not held or not in the manifest.
 *
 * A manifest that cannot be read answers null ("not known to be held"): the duty is judged by its clock
 * as before, so an unreadable list never hides a real failure.
 */
export function heldReasonOf(dutyId: string, rows: unknown = (schedule as { rows?: unknown }).rows): string | null {
  if (!dutyId || !Array.isArray(rows)) return null;
  for (const r of rows as Array<{ paused?: unknown; trigger?: { duty?: unknown } }>) {
    if (r?.trigger?.duty === dutyId && pausedSentence(r)) return pausedSentence(r);
  }
  return null;
}
