/**
 * A refused Claude sign-in is remembered until a turn on the same side answers (30 Dec 2026: a stale GitHub secret failed
 * every agent turn for two days and nothing said so). The heartbeat checks read this and alert on the first refusal.
 * GitHub and her Mac sign in separately, so one answering never clears the other.
 */
import { getSetting, setSetting } from "../lib/settings";
import type { AgentKey } from "./heartbeat";

/** The launcher's and the runners' own stop codes for a sign-in that did not work; never a reading of prose. */
export const SEAT_REFUSED = /\b(SEAT_TOKEN_REFUSED|NO_SEAT_TOKEN|CLAUDE_SIGNED_OUT|CLAUDE_API_40[13])\b/;

export const SEAT_LANES = ["github", "mac"] as const;
export type SeatLane = (typeof SEAT_LANES)[number];

const key = (agent: AgentKey, lane: SeatLane) => `agent_seat_refused:${agent}:${lane}`;

/** Which side holds this task. Read before a release: releasing takes the GitHub turn mark off. */
export async function seatLane(db: D1Database, taskId: string): Promise<SeatLane> {
  const row = await db.prepare(`SELECT json_extract(input, '$.agent_dispatch') AS turn FROM tasks WHERE id = ?`)
    .bind(taskId).first<{ turn: string | null }>();
  return row?.turn ? "github" : "mac";
}

export async function noteSeatRefused(db: D1Database, agent: AgentKey, lane: SeatLane, stop: string, now = Date.now()): Promise<void> {
  const code = SEAT_REFUSED.exec(stop)?.[1];
  if (!code || (await getSetting(db, key(agent, lane)))) return;
  await setSetting(db, key(agent, lane), JSON.stringify({ code, at: now }));
}

export async function clearSeatRefused(db: D1Database, agent: AgentKey, lane: SeatLane): Promise<void> {
  if (await getSetting(db, key(agent, lane))) await setSetting(db, key(agent, lane), "");
}

export async function refusedSeats(db: D1Database, agent: AgentKey): Promise<{ lane: SeatLane; code: string }[]> {
  const out: { lane: SeatLane; code: string }[] = [];
  for (const lane of SEAT_LANES) {
    const raw = await getSetting(db, key(agent, lane));
    if (raw) out.push({ lane, code: (JSON.parse(raw) as { code: string }).code });
  }
  return out;
}
