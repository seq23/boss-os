/**
 * FULL AGENTS: ONE CAPABILITY LIST, CHECKED (owner, 5 Dec 2026: "i asked several timse for these to become full a
 * gents before today … how do i sotp this fucking stupidity form happening"; personal brain 2026-11-25: "Simone and
 * Noelle are the only full agents in Boss OS").
 *
 * The data is `full-agents.json` beside the business map. Each capability, for each full agent, is exactly one of:
 *   have        `proof`: files in this repo, each holding the text named in `shows` (the code that does it);
 *   missing     `loop` (its Open Loops row) and `due` (YYYY-MM-DD, Central), not yet past;
 *   her_ruling  her own `words`, with the `brain` and `date` they are recorded under.
 * Any entry may also carry `limits`: her rulings that narrow it (each words + brain + date), never a fourth state.
 *
 * ONLY A RULING NARROWS A FULL AGENT (27 Dec 2026). A question of hers was once recorded as her ruling and kept
 * Noelle out of a signed-in browser for two weeks. So every `her_ruling` and every limit also says
 * `"said_as": "ruling"`: whoever records it states what the words were. "question", anything else, or nothing is
 * refused. The words themselves are never read for it.
 *
 * THE MODEL ORDER IS POINTED AT, NEVER COPIED (1 Jan 2027). `lane_order` names the order file and kind the full agents
 * walk and the code that walks it. The list never names a lane: a second copy of the order would drift from the first.
 *
 * Pure: the file reader is passed in, so the Worker, the validator and the morning email share one rule.
 */
import DATA from "./full-agents.json" with { type: "json" };
import MAP from "./business-map.json" with { type: "json" };

export const FULL_AGENTS = DATA;
export const STATES = Object.freeze(["have", "missing", "her_ruling"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LOOP_ID = /^[a-z0-9]{6}$/;
const SLUG = /^[a-z0-9-]+$/;

const realDay = (s) => typeof s === "string" && DAY.test(s) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
const said = (r) => r && typeof r.words === "string" && r.words.trim().length >= 8 && SLUG.test(String(r.brain ?? "")) && realDay(r.date);
/** Words that may narrow what an agent can do: hers, dated, and stated to be a ruling. */
const ruled = (r) => said(r) && r.said_as === "ruling";

/** The one order file this repo's contract may point at. West Peek OS keeps its own file and its own contract. */
export const LANE_ORDER_FILE = "src/shared/models/chains.json";

/** Each proof is a file in this repo that still holds the named text. */
function proofProblems(at, proof, read) {
  const out = [];
  for (const p of proof) {
    const text = typeof p?.path === "string" && !p.path.includes("..") ? read(p.path) : null;
    if (text == null) out.push(`${at}: proof ${p?.path ?? "(none)"} does not exist`);
    else if (typeof p.shows !== "string" || !p.shows.trim()) out.push(`${at}: proof ${p.path} names no text to find`);
    else if (!text.includes(p.shows)) out.push(`${at}: proof ${p.path} no longer holds ${JSON.stringify(p.shows)}`);
  }
  return out;
}

/**
 * Every problem with the contract's pointer to the model order. Empty = it points at a readable order whose every lane
 * says which allowance it spends and how low private text may go, and the contract names no lane itself. Anything that
 * cannot be read is a problem, never a pass.
 */
export function laneOrderProblems(data, { read }) {
  const pointer = data?.lane_order;
  if (!pointer || typeof pointer !== "object") return ["NO_LANE_ORDER: the list does not point at a model order"];
  const out = [];
  for (const key of Object.keys(pointer)) if (!["path", "kind", "proof"].includes(key)) out.push(`LANE_ORDER_SHAPE: "${key}" is not part of a pointer (path, kind, proof)`);
  if (pointer.path !== LANE_ORDER_FILE) out.push(`LANE_ORDER_FILE: the pointer must be ${LANE_ORDER_FILE}`);
  let chains = null;
  try { chains = JSON.parse(read(LANE_ORDER_FILE) ?? ""); } catch { chains = null; }
  const lanes = Object.entries(chains?.lanes ?? {});
  const order = chains?.kinds?.[pointer.kind]?.order;
  if (!lanes.length || !Array.isArray(order) || !order.length) {
    return [...out, `LANE_ORDER_UNREAD: ${LANE_ORDER_FILE} has no readable lanes and order for kind "${pointer.kind}"`];
  }
  const whole = JSON.stringify(data);
  for (const [id, lane] of lanes) {
    if (typeof lane?.credential !== "string" || !lane.credential.trim()) out.push(`LANE_NO_CREDENTIAL: lane ${id} names no credential`);
    if (!["any", "masked"].includes(lane?.floor)) out.push(`LANE_NO_FLOOR: lane ${id} needs floor "any" or "masked"`);
    else if (["free", "overage"].includes(lane.pay) && lane.floor !== "masked") out.push(`LANE_FLOOR_OPEN: free lane ${id} must take private text masked only`);
    if (new RegExp(`(?<![a-z0-9_])${id}(?![a-z0-9_])`, "i").test(whole)) out.push(`LANE_NAMED: the list names the lane ${id}; it points at the order instead`);
  }
  for (const step of order) if (!chains.lanes[step?.lane]) out.push(`LANE_ORDER_UNKNOWN: kind ${pointer.kind} names a lane with no row`);
  const proof = Array.isArray(pointer.proof) ? pointer.proof : [];
  if (!proof.length) out.push("LANE_ORDER_NO_PROOF: the pointer cites no code that walks the order");
  return [...out, ...proofProblems("lane_order", proof, read)];
}

/** Today in Central, YYYY-MM-DD: a due day is "past" only once Central has moved on from it. */
export function centralToday(now = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}

/**
 * Every problem with the list, as plain strings. Empty = every full agent has every capability accounted for.
 * `read(path)` returns the file's text, or null when it does not exist.
 */
export function problems(data, { today, read, mapAgents = (MAP.agents ?? []).map((a) => a.name) }) {
  const out = [];
  const caps = Array.isArray(data?.capabilities) ? data.capabilities : [];
  const agents = data?.agents && typeof data.agents === "object" ? Object.entries(data.agents) : [];
  // Rule 0: a list with nothing in it is broken, never satisfied.
  if (!caps.length) out.push("NO_CAPABILITIES: the capability list is empty");
  if (!agents.length) out.push("NO_AGENTS: no full agent is listed");
  if (!said(data?.ruling)) out.push("NO_RULING: the ruling that names the full agents needs her words, brain and date");
  const ids = caps.map((c) => c?.id);
  for (const c of caps) if (!c?.id || !String(c.what ?? "").trim()) out.push(`CAPABILITY_SHAPE: ${JSON.stringify(c)} needs id and what`);
  if (new Set(ids).size !== ids.length) out.push("CAPABILITY_TWICE: a capability id is listed twice");
  for (const [name, rows] of agents) {
    if (!mapAgents.includes(name)) out.push(`${name}: not an agent on the business map`);
    for (const key of Object.keys(rows ?? {})) if (!ids.includes(key)) out.push(`${name}.${key}: not a capability on the list`);
    for (const id of ids) {
      const e = rows?.[id];
      const at = `${name}.${id}`;
      if (!e) { out.push(`${at}: not accounted for (have, missing or her_ruling)`); continue; }
      if (!STATES.includes(e.state)) { out.push(`${at}: state "${e.state}" is not have, missing or her_ruling`); continue; }
      for (const l of e.limits ?? []) if (!ruled(l) || !String(l.what ?? "").trim()) out.push(`${at}: a limit needs what, her words, brain, date and said_as "ruling" (a question is not a ruling)`);
      if (e.state === "have") {
        const proof = Array.isArray(e.proof) ? e.proof : [];
        if (!proof.length) out.push(`${at}: have, with no file that proves it`);
        out.push(...proofProblems(at, proof, read));
      } else if (e.state === "missing") {
        if (!LOOP_ID.test(String(e.loop ?? ""))) out.push(`${at}: missing, with no Open Loops row`);
        if (!realDay(e.due)) out.push(`${at}: missing, with no due day`);
        else if (e.due < today) out.push(`${at}: PAST DUE (was due ${e.due}, Open Loops ${e.loop})`);
      } else if (!ruled(e)) {
        out.push(`${at}: her_ruling needs her words, brain, date and said_as "ruling" (a question is not a ruling)`);
      }
    }
  }
  return out;
}

/** The missing capabilities, soonest due first: [{ agent, id, what, due, loop }]. */
export function missingCapabilities(data = DATA) {
  const what = Object.fromEntries((data?.capabilities ?? []).map((c) => [c.id, c.what]));
  const rows = [];
  for (const [agent, caps] of Object.entries(data?.agents ?? {})) {
    for (const [id, e] of Object.entries(caps ?? {})) {
      if (e?.state === "missing") rows.push({ agent, id, what: what[id] ?? id, due: e.due, loop: e.loop });
    }
  }
  return rows.sort((a, b) => String(a.due).localeCompare(String(b.due)) || a.agent.localeCompare(b.agent));
}
