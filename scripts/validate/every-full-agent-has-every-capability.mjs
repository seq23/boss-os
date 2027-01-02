#!/usr/bin/env node
/**
 * EVERY FULL AGENT HAS EVERY CAPABILITY, OR SAYS WHEN IT WILL, OR SHE SAID NO.
 *
 * "this was a huge fucking miss bc i asked several timse for these to become full a gents before today … how do i
 * sotp this fucking stupidity form happening" (5 Dec 2026). She ruled on 25 Nov 2026 that Simone and Noelle are the
 * full agents; on 5 Dec Noelle still had no browser and Simone's had landed that day. Nothing checked the promise.
 *
 * `src/shared/boss/full-agents.json` is the one list (rules: `src/shared/boss/fullAgents.mjs`). This fails when any
 * capability of any full agent is not one of: `have` with files that exist and still hold the named code; `missing`
 * with an Open Loops row and a due day not yet past (Central); `her_ruling` with her words. A past-due row FAILS, so a
 * gap can never sit unseen past its day. Zero capabilities or zero agents FAILS (Rule 0).
 *
 * It also fails when `lane_order` does not point at a readable model order, a lane there lacks its credential or floor,
 * the list itself names a lane, or a cited function is gone.
 *
 *   node scripts/validate/every-full-agent-has-every-capability.mjs
 *   node scripts/validate/every-full-agent-has-every-capability.mjs --self-test
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FULL_AGENTS, problems, laneOrderProblems, LANE_ORDER_FILE, centralToday, missingCapabilities } from "../../src/shared/boss/fullAgents.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readRepo = (p) => { const f = join(ROOT, p); return existsSync(f) ? readFileSync(f, "utf8") : null; };

function selfTest() {
  const files = { "a.mjs": "export const browse = 1;" };
  const read = (p) => files[p] ?? null;
  const base = () => ({
    ruling: { brain: "personal", date: "2026-11-25", words: "Simone and Noelle are the only full agents" },
    capabilities: [{ id: "browser", what: "a real browser" }, { id: "posting", what: "posts" }],
    agents: { Simone: {
      browser: { state: "have", proof: [{ path: "a.mjs", shows: "browse" }] },
      posting: { state: "her_ruling", brain: "spry", date: "2026-11-29", words: "she presses post herself", said_as: "ruling" },
    } },
  });
  const opts = { today: "2026-12-10", read, mapAgents: ["Simone"] };
  const cases = [];
  const check = (name, mutate, wantFail) => {
    const d = base(); mutate(d);
    const got = problems(d, opts);
    cases.push([name, wantFail ? got.length > 0 : got.length === 0, got.join(" | ")]);
  };
  check("a complete list passes", () => {}, false);
  check("missing due today still passes (the last day)", (d) => { d.agents.Simone.browser = { state: "missing", loop: "15s8rb", due: "2026-12-10" }; }, false);
  check("missing due yesterday fails", (d) => { d.agents.Simone.browser = { state: "missing", loop: "15s8rb", due: "2026-12-09" }; }, true);
  check("missing with no loop fails", (d) => { d.agents.Simone.browser = { state: "missing", due: "2026-12-20" }; }, true);
  check("missing with no due day fails", (d) => { d.agents.Simone.browser = { state: "missing", loop: "15s8rb" }; }, true);
  check("missing with an impossible day fails", (d) => { d.agents.Simone.browser = { state: "missing", loop: "15s8rb", due: "2026-02-30" }; }, true);
  check("have with a file that is gone fails", (d) => { d.agents.Simone.browser.proof[0].path = "gone.mjs"; }, true);
  check("have whose file no longer holds the code fails", (d) => { d.agents.Simone.browser.proof[0].shows = "launchBrowser"; }, true);
  check("have with no proof fails", (d) => { d.agents.Simone.browser.proof = []; }, true);
  check("have with a path outside the repo fails", (d) => { d.agents.Simone.browser.proof[0].path = "../a.mjs"; }, true);
  check("a capability left out fails", (d) => { delete d.agents.Simone.posting; }, true);
  check("a fourth state fails", (d) => { d.agents.Simone.browser = { state: "partial" }; }, true);
  check("her_ruling without her words fails", (d) => { d.agents.Simone.posting.words = ""; }, true);
  check("a limit without her words fails", (d) => { d.agents.Simone.browser.limits = [{ what: "Reddit", brain: "spry", date: "2026-11-29", said_as: "ruling" }]; }, true);
  const limit = (said_as) => (d) => { d.agents.Simone.browser.limits = [{ what: "Reddit", brain: "spry", date: "2026-11-29", words: "she presses post herself", said_as }]; };
  check("a limit she ruled passes", limit("ruling"), false);
  check("a limit resting on a question fails", limit("question"), true);
  check("a limit that does not say what the words were fails", limit(undefined), true);
  check("her_ruling resting on a question fails", (d) => { d.agents.Simone.posting.said_as = "question"; }, true);
  check("her_ruling that does not say what the words were fails", (d) => { delete d.agents.Simone.posting.said_as; }, true);
  check("an agent not on the business map fails", (d) => { d.agents.Zed = d.agents.Simone; }, true);
  check("a capability the list does not name fails", (d) => { d.agents.Simone.teleport = { state: "have", proof: [{ path: "a.mjs", shows: "browse" }] }; }, true);
  check("zero capabilities fails (Rule 0)", (d) => { d.capabilities = []; d.agents.Simone = {}; }, true);
  check("zero agents fails (Rule 0)", (d) => { d.agents = {}; }, true);
  const ordered = missingCapabilities({ capabilities: [{ id: "a", what: "A" }, { id: "b", what: "B" }],
    agents: { X: { a: { state: "missing", due: "2026-12-11", loop: "aaaaaa" }, b: { state: "have" } }, Y: { a: { state: "missing", due: "2026-12-10", loop: "bbbbbb" } } } });
  cases.push(["missing rows list only missing, soonest first", ordered.length === 2 && ordered[0].agent === "Y" && ordered[1].what === "A", JSON.stringify(ordered)]);
  cases.push(["Central day: 05:30 UTC on 11 Dec is still 10 Dec", centralToday(Date.parse("2026-12-11T05:30:00Z")) === "2026-12-10", centralToday(Date.parse("2026-12-11T05:30:00Z"))]);
  const order = () => ({
    lanes: { plan_lane: { pay: "plan", credential: "seat", floor: "any" }, free_lane: { pay: "free", credential: "pool", floor: "masked" } },
    kinds: { agents: { order: [{ lane: "plan_lane" }, { lane: "free_lane" }] } },
  });
  const contract = () => ({ lane_order: { path: LANE_ORDER_FILE, kind: "agents", proof: [{ path: "a.mjs", shows: "export const browse" }] } });
  const checkOrder = (name, mutate, want) => {
    const d = contract(); const c = order(); let raw = null;
    const set = mutate(d, c); if (typeof set === "string") raw = set;
    const got = laneOrderProblems(d, { read: (p) => p === LANE_ORDER_FILE ? (set === null ? null : raw ?? JSON.stringify(c)) : read(p) });
    cases.push([name, want ? got.some((line) => line.startsWith(want) || line.includes(want)) : got.length === 0, got.join(" | ")]);
  };
  checkOrder("a pointer to a complete order passes", () => {}, "");
  checkOrder("no pointer fails", (d) => { delete d.lane_order; }, "NO_LANE_ORDER");
  checkOrder("a pointer to another file fails", (d) => { d.lane_order.path = "a.mjs"; }, "LANE_ORDER_FILE");
  checkOrder("a lane list inside the pointer fails", (d) => { d.lane_order.lanes = []; }, "LANE_ORDER_SHAPE");
  checkOrder("an order file that cannot be read fails", () => null, "LANE_ORDER_UNREAD");
  checkOrder("an order file that is not JSON fails", () => "{", "LANE_ORDER_UNREAD");
  checkOrder("an order with no lanes fails (Rule 0)", (d, c) => { c.lanes = {}; }, "LANE_ORDER_UNREAD");
  checkOrder("a kind with no order fails (Rule 0)", (d, c) => { c.kinds.agents.order = []; }, "LANE_ORDER_UNREAD");
  checkOrder("a lane with no credential fails", (d, c) => { delete c.lanes.plan_lane.credential; }, "LANE_NO_CREDENTIAL");
  checkOrder("a lane with no floor fails", (d, c) => { delete c.lanes.plan_lane.floor; }, "LANE_NO_FLOOR");
  checkOrder("a free lane open to unmasked text fails", (d, c) => { c.lanes.free_lane.floor = "any"; }, "LANE_FLOOR_OPEN");
  checkOrder("a lane name in the list fails", (d) => { d.note = "falls back to free_lane last"; }, "LANE_NAMED");
  checkOrder("a setting that only contains a lane name passes", (d) => { d.note = "free_lane_cap_setting"; }, "");
  checkOrder("an order step with no lane row fails", (d, c) => { c.kinds.agents.order.push({ lane: "gone" }); }, "LANE_ORDER_UNKNOWN");
  checkOrder("a renamed cited function fails", (d) => { d.lane_order.proof[0].shows = "export function renamed"; }, "no longer holds");
  checkOrder("a pointer citing no code fails", (d) => { d.lane_order.proof = []; }, "LANE_ORDER_NO_PROOF");
  const bad = cases.filter(([, ok]) => !ok);
  for (const [name, ok, detail] of cases) console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — ${detail || "no problems reported"}`}`);
  if (bad.length) { console.log(`NAMED STOP [FULL_AGENTS_SELF_TEST] ${bad.length} of ${cases.length} cases wrong`); process.exit(1); }
  console.log(`OUTPUT ${cases.length} self-test cases`);
}

if (process.argv.includes("--self-test")) selfTest();
else {
  const today = process.env.FULL_AGENTS_TODAY || centralToday();
  const found = [...problems(FULL_AGENTS, { today, read: readRepo }), ...laneOrderProblems(FULL_AGENTS, { read: readRepo })];
  if (found.length) {
    for (const p of found) console.log(`FAIL ${p}`);
    console.log(`NAMED STOP [FULL_AGENT_GAP] ${found.length} problem(s) in src/shared/boss/full-agents.json (today ${today}, Central)`);
    process.exit(1);
  }
  const agents = Object.keys(FULL_AGENTS.agents).length;
  const caps = FULL_AGENTS.capabilities.length;
  const missing = missingCapabilities();
  for (const m of missing) console.log(`missing ${m.agent}: ${m.what} (due ${m.due}, Open Loops ${m.loop})`);
  console.log(`OUTPUT ${agents * caps} capabilities checked across ${agents} full agents; ${missing.length} missing, none past due; the model order pointer holds`);
}
