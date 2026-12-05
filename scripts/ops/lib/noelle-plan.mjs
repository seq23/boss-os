/**
 * NOELLE'S PLAYBOOKS AT WAKE (Noelle phase 3, steps 3 and 5; her yes "i want it all done", 4 Dec 2026).
 *
 * Her prompt is built from the playbooks, never a persona: at each wake, outside her sandbox, this reads the
 * `## Growth` entry of every business the map gives her (cards.mjs growthCards, private spans cut), renders
 * it as the text her session gets, and issues its version, `pb:<key>:<12 hex of sha256(that text)>`. The
 * versions go to her guard (`~/.boss-os/noelle/guard/playbooks.json`, which her sandbox cannot write); her
 * broker refuses an outward act whose `--playbook` receipt is not one issued there (noelle-broker.mjs).
 * A playbook that cannot be read, is missing, or is written twice is NAMED STOP [PLAYBOOK_BROKEN] for that
 * business, which is skipped; every other business goes on. A business the map holds is issued as held.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { growthCards } from "../../../src/shared/boss/growth/cards.mjs";
import { BUSINESS_MAP } from "../../../src/shared/boss/businessMap.mjs";

export const PLAYBOOKS_FILE = "playbooks.json";

/** The playbook as her session reads it: every field written, the ones not written named, her notes verbatim. */
export function playbookText(card) {
  const out = [`### ${card.label} (${card.key})`];
  for (const f of card.fields) out.push(`- ${f.label}: ${f.text}`);
  if (card.missing?.length) out.push(`- Not written yet: ${card.missing.join(", ")}`);
  out.push("- Sequoia's notes (her words, dated, newest first; inputs, never per-post rules):");
  out.push(...(card.notes?.length ? card.notes.map((n) => `  - ${n}`) : ["  - none yet"]));
  return out.join("\n");
}

export const versionOf = (key, text) => `pb:${key}:${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;

/**
 * Every playbook of hers: { playbooks: { key: { version, held, label, text } }, stops: ["NAMED STOP …"] }.
 * `reads` is { [brain slug]: { md } | { error } } (growthCards' shape).
 */
export function playbookVersions(reads, map = BUSINESS_MAP) {
  const playbooks = {}; const stops = [];
  for (const card of growthCards(reads, map)) {
    const broken = card.unread ? card.unread : !card.playbook ? `no playbook entry in the ${card.brain} brain's Growth section` : card.problem ?? null;
    if (broken) { stops.push(`NAMED STOP [PLAYBOOK_BROKEN] ${card.key}: ${broken}`); continue; }
    const text = playbookText(card);
    playbooks[card.key] = { version: versionOf(card.key, text), held: Boolean(card.held), label: card.label, text };
  }
  return { playbooks, stops };
}

/** Each brain her homes name, read from ~/Brains (her local copies): an unreadable one is { error }, never skipped. */
export function readBrains(dir, map = BUSINESS_MAP, read = readFileSync) {
  const slugs = new Set();
  for (const b of map?.businesses ?? []) { if (b.brain) slugs.add(b.brain); for (const u of b.units ?? []) if (u.brain) slugs.add(u.brain); }
  const reads = {};
  for (const s of slugs) {
    try { reads[s] = { md: read(join(dir, `${s}.md`), "utf8") }; } catch (e) { reads[s] = { error: String(e?.code ?? e?.message ?? e).slice(0, 80) }; }
  }
  return reads;
}

/** The guard copy: versions and held only (the text stays in her run folder), written whole or not at all. */
export function writeIssued(guardDir, runId, playbooks, nowMs = Date.now()) {
  mkdirSync(guardDir, { recursive: true });
  const issued = Object.fromEntries(Object.entries(playbooks).map(([k, p]) => [k, { version: p.version, held: p.held }]));
  const tmp = join(guardDir, `${PLAYBOOKS_FILE}.tmp`);
  writeFileSync(tmp, JSON.stringify({ runId, at: nowMs, playbooks: issued }));
  renameSync(tmp, join(guardDir, PLAYBOOKS_FILE));
  return issued;
}
