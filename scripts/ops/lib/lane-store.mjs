/**
 * The lane state, as one runner turn reads and writes it (plan step p0-deadskip; the table and its rules are
 * src/shared/boss/laneState.mjs, the door is routes/agentLanes.ts).
 *
 * NEVER IN THE WAY OF A TURN. A state that cannot be read skips nothing, and a write that fails is dropped: the
 * next turn simply meets the lane itself.
 */
import { skipOf, rowsForStop, rowsForAnswer, rowForReading, rowForRateEvent, rowsForProbes, LANE_FAMILY, LANE_PLAN, LIMIT_STOPS } from "../../../src/shared/boss/laneState.mjs";

export const LANE_CALL_MS = 10_000;

const within = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("the lane state did not answer")), ms); })])
    .finally(() => clearTimeout(timer));
};

/**
 * @param {{ api: (method: string, path: string, body?: object) => Promise<any>, place: "mac"|"cloud", now?: () => number, ms?: number }} o
 *   `api` is bossMachine(…, "/agent-lanes"): the machine token, and a throw on anything but a yes.
 */
export function laneStore({ api, place, now = () => Date.now(), ms = LANE_CALL_MS }) {
  const skipped = new Set();
  let rows;
  const load = async () => {
    if (rows !== undefined) return rows;
    try {
      const got = await within(api("GET", "/state"), ms);
      rows = Array.isArray(got?.rows) ? got.rows : null;
    } catch {
      rows = null;
    }
    return rows;
  };
  const write = async (sent) => {
    if (!sent.length) return false;
    // What this turn just learned counts for the rest of it: the second Antigravity lane shares the first's sign-in.
    if (rows) rows = [...rows.filter((r) => !sent.some((s) => s.place === r.place && s.family === r.family)), ...sent];
    try {
      await within(api("POST", "/state", { rows: sent }), ms);
      return true;
    } catch {
      return false;
    }
  };
  return {
    /** The stop to record instead of launching this lane, or null to launch it. */
    async stopOf(lane) {
      const stop = skipOf(await load(), place, lane, now());
      if (stop) skipped.add(LIMIT_STOPS.includes(stop) ? LANE_PLAN[lane] : LANE_FAMILY[lane]);
      return stop;
    },
    mark: (lane, stop) => write(rowsForStop(place, lane, stop, now())),
    clear: (lane) => write(rowsForAnswer(place, lane, now())),
    reading: (reading) => {
      const row = rowForReading(reading);
      return write(row ? [row] : []);
    },
    /** A limited run's own reset time, over the two hours a bare stop code is believed for. */
    rateEvent: (log) => {
      const row = rowForRateEvent(log, now());
      return write(row ? [row] : []);
    },
    /** The sign-ins marked dead in this place, or null when the state cannot be read. */
    async dead() {
      const seen = await load();
      return seen ? seen.filter((r) => r.place === place && r.state === "dead") : null;
    },
    /** What the probe learned. Resolves to null when it had nothing to say, false when the write was lost. */
    probed: async (probes) => {
      const learned = rowsForProbes(probes, now());
      return learned.length ? write(learned) : null;
    },
    /** The families and plans this turn did not launch, for its status line. */
    skipped: () => [...skipped],
    async turn(agent, line, runId) {
      try {
        await within(api("POST", "/turn", { place, agent, line, skipped: [...skipped], ...(runId ? { run_id: String(runId) } : {}) }), ms);
        return true;
      } catch {
        return false;
      }
    },
  };
}
