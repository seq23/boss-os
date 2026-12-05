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

/** The note every plays edit is saved with: the log the All plays view reads its "last changed" line from. */
export const PLAYS_EDIT_NOTE = "Noelle's plays edit on ";
export type PlaysEdit = { at: number; business: string; why: string } | null;

/** Noelle's newest plays edit, from the brains' revision log; null when she has made none, "unread" when the log could not be read. */
export async function lastPlaysEdit(env: Env): Promise<PlaysEdit | "unread"> {
  try {
    const r = await env.DB.prepare(`SELECT changed_at, note FROM brain_revisions WHERE changed_by = 'Noelle' AND note LIKE ? ORDER BY changed_at DESC LIMIT 1`)
      .bind(`${PLAYS_EDIT_NOTE}%`).first<{ changed_at: number; note: string }>();
    if (!r) return null;
    const m = /^Noelle's plays edit on (.+?): ([\s\S]*)$/.exec(r.note);
    return { at: r.changed_at, business: m?.[1] ?? "", why: m?.[2] ?? r.note };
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
 * Learned, the current bet and the channels of one business's playbook, through the brains' one save path (a
 * revision is the log). A new channel is hers to open (her ruling 5 Dec 2026); the card reports it.
 */
export async function saveStrategy(env: Env, input: { business: string; edit: { learned?: string[]; current_bet?: string; channels?: string; why?: string }; seed: string; now?: number }, map: any = BUSINESS_MAP) {
  const now = input.now ?? Date.now();
  const day = dayWords(dayIdInZone(now));
  for (let attempt = 0; ; attempt++) {
    const reads = await readCardBrains(env, map);
    const card = cardFor(growthCards(reads, map), input.business, map);
    if (!card) throw notFound(`Noelle has no business called "${String(input.business).slice(0, 80)}"; nothing was saved.`);
    const read = reads[card.brain];
    if (!read || read.error != null || typeof read.md !== "string") throw new AppError(503, `The ${card.brain} brain could not be read, so the strategy edit was not saved.`);
    let next: { md: string; changed: string[] };
    try { next = applyStrategy(read.md, card, input.edit, day, map); } catch (err: any) {
      if (err?.code) throw badRequest(err.message);
      throw err;
    }
    if (!next.changed.length) return { card: { key: card.key, label: card.label, brain: card.brain }, day, changed: [], revision: null };
    const revision = `brv_${(await sha256Hex(JSON.stringify([input.seed, card.key, input.edit]))).slice(0, 32)}`;
    try {
      await saveBrainBody(env, card.brain, read.md, next.md, `Noelle's weekly strategy edit on ${card.label}: ${next.changed.join(", ")}${input.edit.why ? ` (${String(input.edit.why).slice(0, 200)})` : ""}`, "Noelle", { body: read.md, revision });
      return { card: { key: card.key, label: card.label, brain: card.brain }, day, changed: next.changed, revision };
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

/**
 * NOELLE'S PLAYS EDIT (5 Dec 2026, her ask: the workflow is "what she will adj once data is in"). The whole plays list of
 * one business's playbook, through the brains' one save path; the revision note is the log, with her reason. #719's
 * weekly strategy edit (POST /noelle/strategy) is not on main yet; this is the save path it can call for plays.
 * Throws 404 for a business with no card, 400 for a refused edit (no reason, an empty list, a bad play), 503 for an
 * unread brain; nothing is saved then. Same plays again → changed false, no revision.
 */
export async function savePlays(env: Env, input: { business: string; plays: PlayInput[]; why: string; seed: string }, map: any = BUSINESS_MAP) {
  const why = String(input.why ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  for (let attempt = 0; ; attempt++) {
    const reads = await readCardBrains(env, map);
    const card = cardFor(growthCards(reads, map), input.business, map);
    if (!card) throw notFound(`Noelle has no business called "${String(input.business).slice(0, 80)}"; nothing was saved.`);
    const read = reads[card.brain];
    if (!read || read.error != null || typeof read.md !== "string") throw new AppError(503, `The ${card.brain} brain could not be read, so the plays were not saved.`);
    let next: { md: string; changed: boolean };
    try { next = applyPlays(read.md, card, input.plays, why, map); } catch (err: any) {
      if (err?.code) throw badRequest(err.message);
      throw err;
    }
    const out = { card: { key: card.key, label: card.label, brain: card.brain }, changed: next.changed, plays: input.plays.length };
    if (!next.changed) return { ...out, revision: null };
    const revision = `brv_${(await sha256Hex(JSON.stringify([input.seed, card.key, input.plays]))).slice(0, 32)}`;
    try {
      await saveBrainBody(env, card.brain, read.md, next.md, `${PLAYS_EDIT_NOTE}${card.label}: ${why}`, "Noelle", { body: read.md, revision });
      return { ...out, revision };
    } catch (err) {
      if (attempt < 2 && err instanceof Error && /changed while/.test(err.message)) continue;
      throw err;
    }
  }
}
