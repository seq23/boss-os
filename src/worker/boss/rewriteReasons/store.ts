/*
 * The one writer and reader of her rewrite reasons (owner_rewrite_reasons, migration 0412; rules in
 * src/shared/boss/rewriteReasons/reasons.mjs). Every place her correction of an agent's work arrives calls
 * saveRewriteReason; buildPromptParts (every employee prompt) and Simone's claim call rewriteReasonsBlock.
 */
import type { D1Database } from "@cloudflare/workers-types";
import {
  RECENT_DAYS, RECENT_LIMIT, cleanNote, reasonIsPrivate, reasonsBlock, type ReasonKind,
} from "../../../shared/boss/rewriteReasons/reasons.mjs";

export type RewriteReason = {
  agent: string | null | undefined;
  business?: string | null;
  surface: string;
  itemId: string | null | undefined;
  kind: ReasonKind;
  note: unknown;
};

/**
 * Saves one reason. Her decision itself never waits on this: a reason that cannot be saved is logged loudly and
 * reported as false, never thrown into the path that acts on her answer. Thread items identify a job and email,
 * so concurrent retries keep the first reason even if they quote different text. Other surfaces dedupe by note.
 */
export async function saveRewriteReason(db: D1Database, reason: RewriteReason, now = Date.now()): Promise<boolean> {
  const note = cleanNote(reason.note);
  if (!note || !reason.agent || !reason.itemId) return false;
  const business = typeof reason.business === "string" && reason.business.trim() ? reason.business.trim() : null;
  try {
    await db.prepare(`INSERT INTO owner_rewrite_reasons
        (id, agent, business, surface, item_id, kind, note, private, created_at)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
        WHERE ?4 <> 'email_thread' OR NOT EXISTS (
          SELECT 1 FROM owner_rewrite_reasons WHERE surface = 'email_thread' AND item_id = ?5
        )
        ON CONFLICT (surface, item_id, note) DO NOTHING`)
      .bind(`rr_${crypto.randomUUID()}`, reason.agent, business, reason.surface, reason.itemId, reason.kind, note,
        reasonIsPrivate({ business, surface: reason.surface }) ? 1 : 0, now)
      .run();
    return true;
  } catch (error) {
    console.error(`NAMED STOP [REWRITE_REASON_UNSAVED] ${reason.surface} ${reason.itemId}: ${String(error)}`);
    return false;
  }
}

type Row = { business: string | null; kind: string; note: string; private: number; created_at: number };

/**
 * Her recent reasons for one agent. business: a slug (that business and the ones with none named), null (only those
 * with none named), or "any" (every business: Simone, who serves them all). Newest first, last RECENT_DAYS days.
 */
export async function recentRewriteReasons(db: D1Database, agent: string, business: string | null | "any", now = Date.now()): Promise<Row[]> {
  const since = now - RECENT_DAYS * 86_400_000;
  const scope = business === "any" ? "" : business ? "AND (business = ? OR business IS NULL)" : "AND business IS NULL";
  const binds: unknown[] = [agent, since, ...(business && business !== "any" ? [business] : []), RECENT_LIMIT];
  const { results } = await db.prepare(`SELECT business, kind, note, private, created_at FROM owner_rewrite_reasons
      WHERE agent = ? AND created_at >= ? ${scope} ORDER BY created_at DESC LIMIT ?`)
    .bind(...binds).all<Row>();
  return results ?? [];
}

/** The prompt block for that agent and business. A store that cannot be read throws: no run goes on quietly without it. */
export async function rewriteReasonsBlock(db: D1Database, agent: string | null | undefined, business: string | null | "any", keepPrivate: boolean): Promise<string> {
  if (!agent) return "";
  return reasonsBlock(await recentRewriteReasons(db, agent, business), { keepPrivate });
}
