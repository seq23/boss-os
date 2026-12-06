import type { Env } from "../env";
import { scooterReply, isScooterSubject, SCOOTER_YES } from "../../../shared/boss/growth/weekly.mjs";
import { brainMd } from "./run";
import { newId, sha256Hex } from "../lib/id";
import { AppError, badRequest, notFound } from "../lib/http";
import { dayIdInZone } from "../../../shared/boss/timezone";
import { BUSINESS_MAP, dayWords } from "../../../shared/boss/businessMap.mjs";
import { betTab } from "./bets";
import { addNote, applyPlays, applyStrategy, cardFor, growthCards, noelleHomes, BET_COLUMNS, type BrainRead, type GrowthCard, type PlayInput } from "../../../shared/boss/growth/cards.mjs";
import { oneBrain } from "../brains/store";
import { saveBrainBody } from "../routes/brains";
import { applyBrainWrite, checkBrainWrite, BrainWriteStop } from "../../../shared/boss/growth/noelleBrainWrite.mjs";

/**
 * THE GROWTH CARDS AND HER NOTES, server side (Noelle plan phase 4, 4 Dec 2026). The rules are
 * src/shared/boss/growth/cards.mjs; this file reads the brains and saves through the brains' one save path
 * (saveBrainBody: the length cap, the one-character-per-line refusal, a revision), conditional on the
 * brain not having changed since it was read, so two notes at once never lose one (retried up to 3 times).
 * The card and its brain are always worked out here from the map; a caller only names the business.
 */

/** Each brain the cards need, read once; a brain that cannot be read is { error }, never an empty playbook. */
export async function readCardBrains(env: Env, map: any = BUSINESS_MAP): Promise<Record<string, BrainRead>> {
  const out: Record<string, BrainRead> = {};
  for (const slug of new Set(noelleHomes(map).map((h) => h.brain).filter(Boolean))) {
    try { out[slug] = { md: (await oneBrain(env, slug)).body_md }; } catch (err) {
      out[slug] = { error: err instanceof AppError && err.status === 404 ? "the brain does not exist" : "the brain could not be read" };
    }
  }
  return out;
}

/**
 * The note every strategy edit is saved with (the brains' revision log): `<prefix><label>: <fields changed>` and, when given,
 * ` (<why>)`. A plays edit is a strategy edit whose fields include "plays"; the All plays view reads its "last changed" line from it.
 */
export const STRATEGY_EDIT_NOTE = "Noelle's weekly strategy edit on ";
const NOTE_RE = /^Noelle's weekly strategy edit on (.+?): ((?:learned|current bet|channels|plays)(?:, (?:learned|current bet|channels|plays))*)(?: \(([\s\S]*)\))?$/;
export const strategyNote = (label: string, changed: string[], why: string) => `${STRATEGY_EDIT_NOTE}${label}: ${changed.join(", ")}${why ? ` (${why})` : ""}`;
export type PlaysEdit = { at: number; business: string; why: string } | null;

/** Noelle's newest strategy edit that changed the plays, from the brains' revision log; null when she has made none, "unread" when the log could not be read. */
export async function lastPlaysEdit(env: Env): Promise<PlaysEdit | "unread"> {
  try {
    // The LIKE narrows to notes that name plays; the parse decides (a reason that says "plays" is not a plays edit).
    const { results } = await env.DB.prepare(`SELECT changed_at, note FROM brain_revisions WHERE changed_by = 'Noelle' AND note LIKE ? AND note LIKE '%plays%' ORDER BY changed_at DESC LIMIT 50`)
      .bind(`${STRATEGY_EDIT_NOTE}%`).all<{ changed_at: number; note: string }>();
    for (const r of results ?? []) {
      const m = NOTE_RE.exec(r.note);
      if (m?.[1] && m[2]?.split(", ").includes("plays")) return { at: r.changed_at, business: m[1], why: m[3] ?? "" };
    }
    return null;
  } catch { return "unread"; }
}

export async function playbookPage(env: Env, map: any = BUSINESS_MAP) {
  return {
    cards: growthCards(await readCardBrains(env, map), map),
    // The All plays view's header: Noelle's newest plays edit and its reason, from the revision log.
    lastPlaysEdit: await lastPlaysEdit(env),
    // The bet log (phase 3, growth/bets.ts): the agreed columns, her rows; an unread table says so.
    bets: await betTab(env, BET_COLUMNS.map(([key, label]) => ({ key, label })), Date.now(), map),
  };
}

export type NoteSaved = { card: { key: string; label: string; brain: string }; day: string; already: boolean; where: string; revision: string | null };

/** Where a note went, in one line she can follow to the brain. */
export const whereLine = (c: Pick<GrowthCard, "label" | "brain">, day: string, already: boolean) =>
  `${already ? "Already saved" : "Saved"} in ${c.label}'s playbook: the ${c.brain} brain → Growth → Sequoia's notes, dated ${day}.`;

/**
 * Save her words as the newest note on a business's playbook. `business` is a card key, a label or a map alias.
 * `seed` makes a retried email one revision. Throws 404 for a business with no card, 400 for an empty or
 * too-long note or a business whose brain has no playbook entry yet; nothing is saved then.
 */
export async function saveNote(env: Env, input: { business: string; text: string; by: string; via: string; seed?: string; now?: number }, map: any = BUSINESS_MAP): Promise<NoteSaved> {
  const now = input.now ?? Date.now();
  const day = dayWords(dayIdInZone(now));
  for (let attempt = 0; ; attempt++) {
    const reads = await readCardBrains(env, map);
    const card = cardFor(growthCards(reads, map), input.business, map);
    if (!card) throw notFound(`Noelle has no business called "${String(input.business).slice(0, 80)}"; nothing was saved.`);
    const read = reads[card.brain];
    if (!read || read.error != null || typeof read.md !== "string") throw new AppError(503, `The ${card.brain} brain could not be read, so the note was not saved. Try again in a minute.`);
    let next: { md: string; already: boolean };
    try { next = addNote(read.md, card, input.text, day, map); } catch (err: any) {
      if (err?.code) throw badRequest(err.message);
      throw err;
    }
    const out = { card: { key: card.key, label: card.label, brain: card.brain }, day, already: next.already, where: whereLine(card, day, next.already) };
    if (next.already) return { ...out, revision: null };
    const revision = input.seed ? `brv_${(await sha256Hex(JSON.stringify([input.seed, card.key, input.text]))).slice(0, 32)}` : newId("brv");
    try {
      await saveBrainBody(env, card.brain, read.md, next.md, `Note for Noelle on ${card.label} (${input.via})`, input.by, { body: read.md, revision });
      return { ...out, revision };
    } catch (err) {
      // The brain changed between the read and the save (another note, a phase-1 write): read it again.
      if (attempt < 2 && err instanceof Error && /changed while/.test(err.message)) continue;
      throw err;
    }
  }
}

/**
 * NOELLE'S OWN STRATEGY EDIT (her weekly run; her ruling 5 Dec 2026: she applies her own strategy changes, logged).
 * Learned, the current bet, the channels and the plays of one business's playbook, in ONE brain save through the brains'
 * one save path (a revision is the log, its note names the fields changed and her reason). A new channel is hers to open
 * (her ruling 5 Dec 2026); the card reports it. `plays`, when sent, is the WHOLE plays list (applyPlays) and needs `why`.
 * Throws 404 for a business with no card, 400 for a refused edit (plays without a reason, an empty plays list, a bad play,
 * no playbook), 503 for an unread brain; nothing is saved then. Nothing changed → changed [], no revision.
 */
export async function saveStrategy(env: Env, input: { business: string; edit: { learned?: string[]; current_bet?: string; channels?: string; plays?: PlayInput[]; why?: string }; seed: string; now?: number }, map: any = BUSINESS_MAP) {
  const now = input.now ?? Date.now();
  const why = String(input.edit.why ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const day = dayWords(dayIdInZone(now));
  for (let attempt = 0; ; attempt++) {
    const reads = await readCardBrains(env, map);
    const card = cardFor(growthCards(reads, map), input.business, map);
    if (!card) throw notFound(`Noelle has no business called "${String(input.business).slice(0, 80)}"; nothing was saved.`);
    const read = reads[card.brain];
    if (!read || read.error != null || typeof read.md !== "string") throw new AppError(503, `The ${card.brain} brain could not be read, so the strategy edit was not saved.`);
    let next: { md: string; changed: string[] };
    try {
      next = applyStrategy(read.md, card, input.edit, day, map);
      if (input.edit.plays !== undefined) {
        const p = applyPlays(next.md, card, input.edit.plays, why, map);
        if (p.changed) next = { md: p.md, changed: [...next.changed, "plays"] };
      }
    } catch (err: any) {
      if (err?.code) throw badRequest(err.message);
      throw err;
    }
    if (!next.changed.length) return { card: { key: card.key, label: card.label, brain: card.brain }, day, changed: [], revision: null };
    const revision = `brv_${(await sha256Hex(JSON.stringify([input.seed, card.key, input.edit]))).slice(0, 32)}`;
    try {
      await saveBrainBody(env, card.brain, read.md, next.md, strategyNote(card.label, next.changed, why), "Noelle", { body: read.md, revision });
      return { card: { key: card.key, label: card.label, brain: card.brain }, day, changed: next.changed, revision };
    } catch (err) {
      if (attempt < 2 && err instanceof Error && /changed while/.test(err.message)) continue;
      throw err;
    }
  }
}

/**
 * NOELLE'S BRAIN WRITE (Open Loops 790zyz, 5 Dec 2026): Growth/<her business>/<her own field>, Numbers or Open questions,
 * checked again here on the real brain (src/shared/boss/growth/noelleBrainWrite.mjs), then the brains' one save path
 * with a revision by "Noelle", conditional on the brain not having changed since it was read (retried up to 3 times).
 * Every refusal is a 400 carrying its NAMED STOP; an unread brain is a 503; nothing is saved then.
 */
export async function saveNoelleBrainWrite(env: Env, input: { slug: unknown; section: unknown; text: unknown; now?: number }) {
  const now = input.now ?? Date.now();
  const day = dayIdInZone(now);
  const refuse = (err: unknown) => { if (err instanceof BrainWriteStop) throw badRequest(err.message); throw err; };
  let w: ReturnType<typeof checkBrainWrite>;
  try { w = checkBrainWrite(String(input.slug ?? ""), String(input.section ?? ""), typeof input.text === "string" ? input.text : ""); } catch (err) { return refuse(err); }
  for (let attempt = 0; ; attempt++) {
    let md: string;
    try { md = (await oneBrain(env, w.slug)).body_md; } catch {
      throw new AppError(503, `NAMED STOP [BRAIN_UNREAD] the ${w.slug} brain could not be read, so nothing was written.`);
    }
    let next: { md: string; note: string };
    try { next = applyBrainWrite(md, w, day); } catch (err) { return refuse(err); }
    if (next.md === md) return { slug: w.slug, section: w.section, day, revision: null, note: "nothing changed" };
    const revision = newId("brv");
    try {
      await saveBrainBody(env, w.slug, md, next.md, next.note, "Noelle", { body: md, revision });
      return { slug: w.slug, section: w.section, day, revision, note: next.note };
    } catch (err) {
      if (attempt < 2 && err instanceof Error && /changed while/.test(err.message)) continue;
      throw err;
    }
  }
}

/**
 * SCOOTER'S REPLY ON TOP BARZ'S HELD ITEMS (her ruling 5 Dec 2026: Top Barz's public-facing work waits on his yes).
 * Identity and structure in code (scooterReply: his address from the live friends brain's Settled decisions, the held-items
 * subject, words above the quote); his words are filed verbatim and dated on Top Barz's playbook as his reply, which
 * Noelle's next run reads. → { where } or null when it is not his reply to that email.
 */
/** The held-items email's subject, new or old (5 Dec 2026: "Top Barz: 2 post ideas for the week of 7 Dec. Yes, no or changes?"). */
export const SCOOTER_SUBJECT_TEST = (subject: string) => isScooterSubject(subject);
export async function fileScooterReply(env: Env, input: { from: string; subject: string; body: string; mailId: string; now: number }) {
  const friends = await brainMd(env.DB, "friends");
  const r = scooterReply({ from: input.from, subject: input.subject, body: input.body }, friends);
  if (!r) return null;
  const saved = await saveNote(env, { business: SCOOTER_YES[0] ?? "topbarz", text: `Scooter's reply on the ${r.items} held item(s): ${r.words}`, by: "Scooter", via: "by email", seed: input.mailId, now: input.now });
  return { where: `Scooter's reply filed on ${String(saved.where ?? "Top Barz's playbook").replace(/^Saved in /, "")}` };
}
