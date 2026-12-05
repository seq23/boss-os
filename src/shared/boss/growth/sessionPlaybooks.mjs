/**
 * HER SESSIONS' PLAYBOOKS (Noelle phase 3, steps 3 and 5; her yes "i want it all done", 4 Dec 2026).
 *
 * Her prompt is built from the playbooks, never a persona. The Worker reads the `## Growth` entry of every
 * business the map gives her (growthCards: private spans cut), renders the text her session gets, and screens
 * it with the same privacy check as her rulings (a private word or address holds it: PRIVATE_IN_PROMPT). The
 * Mac then issues each text its version (scripts/ops/lib/noelle-plan.mjs). An entry that cannot be read, is
 * missing, or is written twice is NAMED STOP [PLAYBOOK_BROKEN] for that business only; a held one is marked held.
 */
import { growthCards, noelleHomes } from "./cards.mjs";
import { BUSINESS_MAP } from "../businessMap.mjs";
import { ROSTER, loopDutyOf } from "../businesses/roster.mjs";

/** The playbook as her session reads it: every field written, the ones not written named, her notes verbatim. */
export function playbookText(card) {
  const out = [`### ${card.label} (${card.key})`];
  for (const f of card.fields) out.push(`- ${f.label}: ${f.text}`);
  if (card.missing?.length) out.push(`- Not written yet: ${card.missing.join(", ")}`);
  out.push("- Sequoia's notes (her words, dated, newest first; inputs, never per-post rules):");
  out.push(...(card.notes?.length ? card.notes.map((n) => `  - ${n}`) : ["  - none yet"]));
  return out.join("\n");
}

/** Every brain her homes name, once each. */
export const homeBrains = (map = BUSINESS_MAP) => [...new Set(noelleHomes(map).map((h) => h.brain).filter(Boolean))];

/**
 * { playbooks: { key: { label, held, text } }, stops: ["NAMED STOP …"] }. `reads` is growthCards' shape;
 * `screen(text)` returns null when the text may reach her, else the stop line's reason (fail closed when absent).
 */
export function sessionPlaybooks(reads, map = BUSINESS_MAP, screen = () => "PRIVACY_UNREAD no privacy check was given") {
  const playbooks = {}; const stops = [];
  for (const card of growthCards(reads, map)) {
    const broken = card.unread ? card.unread : !card.playbook ? `no playbook entry in the ${card.brain} brain's Growth section` : card.problem ?? null;
    if (broken) { stops.push(`NAMED STOP [PLAYBOOK_BROKEN] ${card.key}: ${broken}`); continue; }
    const text = playbookText(card);
    const held = screen(text);
    if (held) { stops.push(`NAMED STOP [${held.split(" ")[0]}] ${card.key}: ${held.split(" ").slice(1).join(" ")}`); continue; }
    playbooks[card.key] = { label: card.label, held: Boolean(card.held), text };
  }
  return { playbooks, stops };
}

/**
 * THE FIVE FOLDED SEATS' DAILY SIGNAL LINES (phase 3, step 6: the business-kit seats folded into Noelle). Each
 * seat's 05:20 loop (scripts/ops/business-loops.mjs, duty_business_loop_<key>) appends one line per business to
 * the morning section `business_status`; her triage sheet reads today's line for each. `row` is that section's
 * { day, body }, null when there is none, or { error }. A business with no line today is named "not read" with
 * the reason, never left out; a line the privacy screen holds is held, never passed on.
 * → { <roster key>: { label, duty, line: string | null, why: string | null } }
 */
export function foldedSignals(row, today, screen = () => "PRIVACY_UNREAD no privacy check was given") {
  let lines = []; let why = null;
  if (!row) why = "no business_status section has been written yet";
  else if (row.error) why = `the business_status section could not be read (${String(row.error).slice(0, 120)})`;
  else if (row.day !== today) why = `the seats' loops have not written today (last ${row.day})`;
  else { try { const b = JSON.parse(row.body); lines = Array.isArray(b?.lines) ? b.lines : []; } catch { why = "the business_status section is not JSON"; } }
  const out = {};
  for (const e of ROSTER) {
    const base = { label: e.name, duty: loopDutyOf(e) };
    if (why) { out[e.key] = { ...base, line: null, why }; continue; }
    const mine = lines.filter((l) => l?.key === e.key && typeof l.text === "string" && l.text.trim()).pop();
    if (!mine) { out[e.key] = { ...base, line: null, why: `no line from ${base.duty} today` }; continue; }
    const held = screen(mine.text);
    out[e.key] = held ? { ...base, line: null, why: `held by the privacy screen (${held.split(" ")[0]})` } : { ...base, line: mine.text, why: null };
  }
  return out;
}
