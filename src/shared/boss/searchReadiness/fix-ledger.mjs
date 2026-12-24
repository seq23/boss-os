/**
 * THE CAME-BACK LEDGER (owner, 23 Dec 2026). A repair that passed and then failed again is a repeat: fixing
 * the symptom a third time is the wrong work, the cause is what must be found. One record per site and
 * checklist item: failed, passed, failed again = a repeat, and it stays one until the item passes again.
 *
 * Pure: the audit script reads and writes the file (`~/.boss-os/search-readiness/fix-ledger.json`) and calls
 * this BEFORE the fix briefs are written, so each brief already says it came back.
 *
 * A result that is not exactly "pass" or "fail" (not read, skipped, known limit) moves nothing: an item that
 * could not be read is never taken as passed, and so never as a repeat when it is read again.
 */

export const LEDGER_VERSION = 1;
export const emptyLedger = () => ({ version: LEDGER_VERSION, items: {} });

const keyOf = (domain, id) => `${domain}|${id}`;

/** A ledger read from disk that is not ours is an empty one: a missing history never invents a repeat. */
export function readableLedger(raw) {
  if (!raw || typeof raw !== "object" || raw.version !== LEDGER_VERSION || !raw.items || typeof raw.items !== "object") return emptyLedger();
  return { version: LEDGER_VERSION, items: structuredClone(raw.items) };
}

/**
 * Fold this run's results in. Returns the new ledger and `cameBack`, the repeats still failing now
 * (`domain|item` → `{ times, passed_on, failed_again_on }`). `day` is YYYY-MM-DD of this run.
 */
export function markCameBack(ledger, siteResults, day) {
  const next = readableLedger(ledger);
  const cameBack = {};
  for (const s of siteResults ?? []) {
    const domain = s?.site?.domain;
    if (!domain) continue;
    for (const r of s.results ?? []) {
      if (!r?.id || (r.status !== "pass" && r.status !== "fail")) continue;
      const k = keyOf(domain, r.id);
      const e = next.items[k];
      if (r.status === "fail") {
        if (!e) next.items[k] = { state: "failed", first_failed_on: day, times: 0 };
        else if (e.state === "passed") next.items[k] = { ...e, state: "failed", times: (e.times ?? 0) + 1, failed_again_on: day };
      } else if (e?.state === "failed") {
        next.items[k] = { ...e, state: "passed", passed_on: day };
      }
    }
  }
  for (const [k, e] of Object.entries(next.items)) {
    if (e.state === "failed" && e.times > 0) cameBack[k] = { times: e.times, passed_on: e.passed_on ?? null, failed_again_on: e.failed_again_on ?? null };
  }
  return { ledger: next, cameBack };
}

/** The line a brief carries, and the fixer reads. Empty for an item that is not a repeat. */
export function cameBackNote(c) {
  if (!c) return null;
  return `CAME BACK: this passed${c.passed_on ? ` on ${c.passed_on}` : ""} and failed again${c.failed_again_on ? ` on ${c.failed_again_on}` : ""} (${c.times} time${c.times === 1 ? "" : "s"}). Fixing the page again is not enough: find what made it return and fix that.`;
}
