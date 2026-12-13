#!/usr/bin/env node
/**
 * SELF-TEST OF THE BRIEF GATE, ONE SET PER SEAT (agents measured, her words 11 Dec 2026: "each agent gets a job
 * description, a scored test set and a trace of every run").
 *
 * WHAT IT DOES NOT SAY: how good the agent is. No agent and no model runs here; every case is a brief typed into the
 * file, so the result moves only when the gate or the file does. The Agents page shows it under that name, never green,
 * and judges the seat by what it really made (src/shared/boss/agents/measured.mjs).
 *
 * Every `<agent>.json` beside this file is one seat's test set, in the format of ~/bin/agent-tests (a `seat` key names
 * its employees row). The shared gate scores it (`score` in ~/bin/pov-gates.mjs, the one module every deliverable run
 * passes; never a copy of it here), and the results go to Boss OS (POST /api/boss/employees/scores) for the Agents page.
 *
 *   npm run vault:run -- node scripts/ops/agent-tests/score.mjs          score and record
 *   node scripts/ops/agent-tests/score.mjs --dry                          score and print, record nothing
 *
 * Rule 0: no test set, or a gate that cannot be loaded, is a NAMED STOP (never "0 scored, fine"); a set that cannot
 * be read is named and the others still go. Prints `OUTPUT <n> gate self-tests run`.
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The test sets beside this file: each must name its seat and hold at least one case. */
export function testSets(dir = HERE) {
  const sets = [], bad = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    try {
      const s = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (typeof s.seat !== "string" || !/^emp_[a-z0-9_]+$/.test(s.seat) || !Array.isArray(s.cases) || s.cases.length === 0) bad.push(`${f}: no seat or no cases`);
      else sets.push({ file: join(dir, f), name: f, set: s });
    } catch (e) { bad.push(`${f}: ${e.message}`); }
  }
  return { sets, bad };
}

/** One scored set as the API takes it. */
export function toScore(seat, s) {
  return {
    employee_id: seat, agent: s.agent, ok: s.ok, total: s.total, gate: "pov-gates.mjs",
    rows: s.rows.map((r) => ({ name: r.name, ok: r.ok === true, want: r.expect, got: r.got })),
  };
}

async function main() {
  const dry = process.argv.includes("--dry");
  const gatePath = process.env.POV_GATES ?? join(homedir(), "bin", "pov-gates.mjs");
  let gate;
  try { gate = await import(pathToFileURL(gatePath).href); } catch (e) {
    console.log(`NAMED STOP [GATE_UNREAD] the shared gate ${gatePath} could not be loaded (${e.message}); nothing scored.`);
    process.exit(75);
  }
  if (typeof gate.score !== "function") { console.log(`NAMED STOP [GATE_UNREAD] ${gatePath} has no score(); nothing scored.`); process.exit(75); }
  const { sets, bad } = testSets();
  for (const b of bad) console.log(`NOTE [SET_UNREAD] ${b}`);
  if (sets.length === 0) { console.log("NAMED STOP [NO_TEST_SETS] no seat test set could be read; nothing scored."); process.exit(2); }
  const scores = [];
  for (const { file, set } of sets) {
    const s = gate.score(file);
    console.log(`${s.ok === s.total ? "ok  " : "MISS"} ${set.seat} ${s.agent}: ${s.ok}/${s.total}`);
    scores.push(toScore(set.seat, s));
  }
  if (!dry) {
    const { bossApi } = await import("../lib/duty-kit.mjs");
    const api = await bossApi();
    const r = await api.post("/employees/scores", { scores });
    console.log(`Recorded ${r.recorded} gate self-tests.`);
  }
  console.log(`OUTPUT ${scores.length} gate self-tests run (typed examples; no agent ran)`);
}

const isMain = (() => { try { return realpathSync(process.argv[1] ?? "") === fileURLToPath(import.meta.url); } catch { return false; } })();
if (isMain) main().catch((e) => { console.log(`NAMED STOP [SCORES_NOT_RECORDED] ${e?.message ?? e}`); process.exit(1); });
