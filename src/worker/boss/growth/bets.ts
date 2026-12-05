import type { Env } from "../env";
import { newId } from "../lib/id";
import { dayIdInZone } from "../../../shared/boss/timezone";
import { BUSINESS_MAP } from "../../../shared/boss/businessMap.mjs";
import { noelleHomes } from "../../../shared/boss/growth/cards.mjs";
import { betRows, judgeBet, newBet, type BetRow } from "../../../shared/boss/growth/bets.mjs";

/**
 * NOELLE'S BET LOG, server side (Noelle plan phase 3). The rules are src/shared/boss/growth/bets.mjs; this file
 * reads and writes `growth_bets` (migration 0395). Her tool posts { action: "open" | "judge", … } with the machine
 * token (POST /growth/noelle/bet); the Growth page's Bets tab reads betTab. A refusal is { written: false, why }.
 */
const RUN_ID = /^noelle-[A-Za-z0-9_.:-]{1,120}$/;
const COLS = "id, business, channel, number, floor, start_day, judge_day, verdict, reading, lesson, changed_of, playbook_version";

export async function writeBet(env: Env, body: any, now = Date.now(), map: any = BUSINESS_MAP) {
  const db = env.DB;
  const today = dayIdInZone(now);
  const run = typeof body?.run === "string" && RUN_ID.test(body.run) ? body.run : null;
  if (!run) return { written: false, why: "NAMED STOP [BET_SHAPE] a bet is written by her run (run: noelle-…)" };
  if (body?.action === "open") {
    const business = String(body?.business ?? "");
    const open = await db.prepare(`SELECT ${COLS} FROM growth_bets WHERE business = ? AND (verdict IS NULL OR verdict = 'held') LIMIT 1`).bind(business).first<BetRow>();
    const parent = body?.changed_of ? await db.prepare(`SELECT ${COLS} FROM growth_bets WHERE id = ?`).bind(String(body.changed_of)).first<BetRow>() : null;
    const r = newBet(body, { today, open, parent, map });
    if (r.error) return { written: false, why: r.error };
    const id = newId("bet");
    const x = r.row!;
    const ins = await db.prepare(`INSERT OR IGNORE INTO growth_bets (id, business, channel, number, floor, start_day, judge_day, changed_of, playbook_version, run_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id, x.business, x.channel, x.number, x.floor, x.start_day, x.judge_day, x.changed_of, x.playbook_version, run, now).run();
    // The unique open-bet index refuses a second open bet that raced the read above.
    if (!ins.meta?.changes) return { written: false, why: `NAMED STOP [BET_OPEN] ${x.business} already has an open bet` };
    return { written: true, id, judge_day: x.judge_day, why: null };
  }
  if (body?.action === "judge") {
    const bet = await db.prepare(`SELECT ${COLS} FROM growth_bets WHERE id = ?`).bind(String(body?.id ?? "")).first<BetRow>();
    const r = judgeBet(body, { today, bet, map });
    if (r.error) return { written: false, why: r.error };
    const u = r.update!;
    await db.prepare(`UPDATE growth_bets SET verdict = ?, reading = ?, lesson = ?, playbook_version = ?, judged_at = ? WHERE id = ?`)
      .bind(u.verdict, u.reading, u.lesson, u.playbook_version, u.closed ? now : null, bet!.id).run();
    return { written: true, id: bet!.id, verdict: u.verdict, why: null };
  }
  return { written: false, why: "NAMED STOP [BET_SHAPE] action is open or judge" };
}

/** Every bet, oldest judge date first among the open ones: what her review and the Mac's triage read. */
export async function listBets(db: D1Database): Promise<BetRow[]> {
  const r = await db.prepare(`SELECT ${COLS} FROM growth_bets ORDER BY start_day DESC, id DESC LIMIT 500`).all<BetRow>();
  return r.results ?? [];
}

/** The Bets tab: the agreed columns, the rows in their keys. A table that cannot be read says so, never "no bets". */
export async function betTab(env: Env, columns: { key: string; label: string }[], now = Date.now(), map: any = BUSINESS_MAP) {
  const labels = Object.fromEntries(noelleHomes(map).map((h) => [h.key, h.label]));
  try {
    const rows = betRows(await listBets(env.DB), dayIdInZone(now), labels);
    return { state: "live" as const, why: rows.length ? "" : "No bets yet: Noelle writes each bet here when she starts it.", columns, rows };
  } catch (e) {
    return { state: "unread" as const, why: `The bet log could not be read (${String((e as Error)?.message ?? e).slice(0, 120)}).`, columns, rows: [] as Record<string, string>[] };
  }
}
