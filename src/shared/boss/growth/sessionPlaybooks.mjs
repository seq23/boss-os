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
