/**
 * The agents' lane state (plan steps p0-deadskip and r3-d1). Her Mac's runner, the daily lane probe and the GitHub
 * runner read and write it with the machine token; nothing else gets in.
 *
 *   GET  /state  every row, and the server's clock
 *   POST /state  { rows: [{ place, family, state, reason, read_at, until?, used_pct? }] }
 *   POST /turn   { place, agent, line, skipped?, run_id? }   the redacted status line of one turn
 *
 * A sign-in that turns dead raises one card for Simone (alertCards.ts); an answer closes it. No email is added.
 */
import { Hono } from "hono";
import type { Env } from "../env";
import { AppError, badRequest, ok } from "../lib/http";
import { machineTokenOk } from "./openLoops";
import { closeAlertCard, raiseAlertCard, ringForAlerts } from "../alarms/alertCards";
import { checkRow, checkTurn } from "../../../shared/boss/laneState.mjs";

export const AGENT_LANE_PATHS: ReadonlySet<string> = new Set(["/api/agent-lanes/state", "/api/agent-lanes/turn"]);

const KIND = "sign-in-dead";
const cardKey = (place: string, family: string) => `lane:${place}:${family}`;
const WHERE: Record<string, string> = { mac: "her Mac", cloud: "GitHub" };

async function applyRow(env: Env, row: NonNullable<ReturnType<typeof checkRow>["row"]>, now: number): Promise<boolean> {
  const was = await env.DB.prepare(`SELECT state, read_at FROM agent_lane_state WHERE place = ? AND family = ?`)
    .bind(row.place, row.family).first<{ state: string; read_at: number }>();
  let raised = false;
  // Raised before the row is written: if the write fails, the next refusal raises into the same card.
  // Every newer refusal, not only the first: a card closed by hand while the sign-in is still dead is raised again.
  // An open card takes the repeat itself, and a card already rung does not ring again (alertCards.ts).
  if (row.state === "dead" && row.read_at >= (was?.read_at ?? 0)) {
    await raiseAlertCard(env, { kind: KIND, subject: `The ${row.family} sign-in was refused on ${WHERE[row.place]}`, sender: "lane-state", key: cardKey(row.place, row.family) }, now);
    raised = true;
  }
  // Only a newer reading is applied, and her plan's own "not full" reading never lifts a limit a turn just met.
  await env.DB.prepare(`INSERT INTO agent_lane_state (place, family, state, until, reason, used_pct, read_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
    ON CONFLICT (place, family) DO UPDATE SET state = excluded.state, until = excluded.until, reason = excluded.reason,
      used_pct = excluded.used_pct, read_at = excluded.read_at
    WHERE excluded.read_at >= agent_lane_state.read_at
      AND NOT (excluded.reason = 'READING' AND agent_lane_state.state = 'limit' AND agent_lane_state.until > ?8)`)
    .bind(row.place, row.family, row.state, row.until, row.reason, row.used_pct, row.read_at, now).run();
  if (row.state === "ok" && row.place !== "plan") {
    // Read back, not assumed: an older "ok" that was not applied must not close the card.
    const card = await env.DB.prepare(`SELECT c.id FROM alert_cards c JOIN agent_lane_state s ON s.place = ? AND s.family = ? AND s.state = 'ok'
      WHERE c.kind = ? AND c.dedupe = ? AND c.closed_at IS NULL`)
      .bind(row.place, row.family, KIND, cardKey(row.place, row.family)).first<{ id: string }>();
    if (card) await closeAlertCard(env, card.id, "lane-state", "The sign-in answered again.", now);
  }
  return raised;
}

export const agentLanes = new Hono<{ Bindings: Env }>();

agentLanes.use("*", async (c, next) => {
  if (!(await machineTokenOk(c as never))) throw new AppError(401, "Locked");
  await next();
});

agentLanes.get("/state", async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT place, family, state, until, reason, used_pct, read_at FROM agent_lane_state ORDER BY place, family`).all();
  return ok(c, { rows: results ?? [], now: Date.now() });
});

agentLanes.post("/state", async (c) => {
  const b = (await c.req.json().catch(() => null)) as { rows?: unknown } | null;
  const sent = Array.isArray(b?.rows) ? b.rows : null;
  if (!sent || !sent.length || sent.length > 16) throw badRequest("Send { rows: […] }", "One to sixteen lane rows.");
  const now = Date.now();
  const checked = sent.map((r) => checkRow(r, now));
  // All or nothing, and the refusal never repeats what was sent.
  const bad = checked.find((r) => r.refused);
  if (bad) throw badRequest("A lane row was refused", bad.refused);
  let raised = false;
  for (const { row } of checked) raised = (await applyRow(c.env, row!, now)) || raised;
  // The card is kept whatever the ring does; the hourly pass rings again.
  if (raised) await ringForAlerts(c.env, now).catch((e: unknown) => console.error(`agent-lanes: Simone was not rung (${e instanceof Error ? e.name : "unknown"})`));
  return ok(c, { applied: checked.length });
});

agentLanes.post("/turn", async (c) => {
  const { turn, refused } = checkTurn(await c.req.json().catch(() => null));
  if (!turn) throw badRequest("The turn was refused", refused);
  await c.env.DB.prepare(`INSERT INTO agent_turn_status (at, place, agent, line, skipped, run_id) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(Date.now(), turn.place, turn.agent, turn.line, turn.skipped, turn.run_id).run();
  return ok(c, { recorded: true }, 201);
});
