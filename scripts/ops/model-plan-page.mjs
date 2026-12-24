#!/usr/bin/env node
/**
 * model-plan-page.mjs — the Model Plan page, GENERATED from the one chain list.
 *
 * Her ask, 12 Dec 2026: "after u update the model plan page u need to freeze it and copy it to a brain or some thing
 * so this cant regress". The page went wrong because it was hand-written HTML nobody checked against the real order
 * (it showed the Claude API third in first read while chains.json had it last). Now every order on the page is
 * rendered from src/shared/models/chains.json (every kind, step-up and deal step-up) and, read-only, from West Peek
 * OS's own src/shared/ai/modelOrder.json (snapshot in docs/model-plan/west-peek-os-modelOrder.json). The words around
 * the tables live in docs/model-plan/template.html and docs/model-plan/kinds.json; no order is written there.
 * `npm run validate:model-plan` (scripts/validate/model-plan-page.mjs) fails when the committed page differs from a
 * fresh generation, when claude_api is not the last step anywhere, or when the page names an order the sources do not.
 *
 *   npm run docs:model-plan                     write docs/model-plan/index.html
 *   npm run docs:model-plan -- --refresh-wpos   first re-read West Peek OS's order from its origin/main
 *
 * Pure functions are exported for the validator and its self-test.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const PATHS = {
  chains: "src/shared/models/chains.json",
  template: "docs/model-plan/template.html",
  kindsText: "docs/model-plan/kinds.json",
  wpos: "docs/model-plan/west-peek-os-modelOrder.json",
  page: "docs/model-plan/index.html",
};
export const WPOS_FILE = "src/shared/ai/modelOrder.json";
export const API = "claude_api";
const MARK = { chains: "<!--GENERATED:chains-->", wpos: "<!--GENERATED:wpos-->" };

/** Display words for a lane and its model key. An unknown pair throws: a new lane or model gets its words here first. */
const LABELS = {
  claude_seat: { "": "Claude (plan)", haiku: "Claude Haiku (plan)", sonnet: "Claude Sonnet (plan)", opus: "Claude Opus (plan)" },
  wp_claude_seat: { sonnet: "Claude Sonnet (West Peek's plan)" },
  agy_claude: { claude_opus: "Claude Opus (Antigravity allowance)", claude_sonnet: "Claude Sonnet (Antigravity allowance)" },
  agy_gemini: { neon_xhigh: "Gemini 4 Neon XHigh (Antigravity)", neon_high: "Gemini 4 Neon High (Antigravity)", carbon: "Gemini 4 Carbon (Antigravity)", hydrogen: "Gemini 4 Hydrogen (Antigravity)" },
  codex_seat: { "": "GPT via Codex" },
  gemini_free: { "": "Gemini free" },
  workers_ai_cf2: { "": "Workers AI, second account (free)", "@cf/google/gemma-4-26b-a4b-it": "Gemma 4 on Workers AI, second account" },
  workers_ai_main: { "": "Workers AI, main account", "@cf/google/gemma-4-26b-a4b-it": "Gemma 4 on Workers AI, main account" },
  openrouter_free: { "": "OpenRouter free" },
  claude_api: { haiku: "Claude API Haiku (capped)", sonnet: "Claude API Sonnet (capped)", opus: "Claude API Opus (capped)" },
};
const LANE_NAMES = {
  claude_seat: "Claude (plan)", wp_claude_seat: "Claude (West Peek's plan)", agy_claude: "Claude in Antigravity", agy_gemini: "Gemini in Antigravity", codex_seat: "Codex",
  gemini_free: "Gemini free", workers_ai_cf2: "Workers AI (second account)", workers_ai_main: "Workers AI (main account)",
  openrouter_free: "OpenRouter free", claude_api: "the Claude API",
};
const STEP_KEYS = [["order", ""], ["stepUp", "Step-up"], ["dealStepUp", "Deal step-up"], ["overnight", "Overnight build or repair"]];

export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function pillClass(lane, chains) {
  const def = chains.lanes?.[lane];
  if (!def) throw new Error(`lane "${lane}" is not in chains.json lanes`);
  if (lane === API) return "last";
  if (def.pay === "free") return "free";
  if (def.pay === "overage") return "over";
  if (lane === "codex_seat") return "sub";
  return "keep";
}

/** A step's words: lane + model key (Boss OS short key, or West Peek OS's full model id mapped back to the key). */
export function stepLabel(step, chains, { westPeek = false } = {}) {
  const byLane = LABELS[step.lane];
  if (!byLane) throw new Error(`no words for lane "${step.lane}" (add it to LABELS in scripts/ops/model-plan-page.mjs)`);
  let key = step.model ?? "";
  if (!(key in byLane) && step.lane.startsWith("agy_")) {
    const back = Object.entries(chains.models?.agy ?? {}).find(([, id]) => id === key);
    if (back) key = back[0];
  }
  if (!(key in byLane)) throw new Error(`no words for lane "${step.lane}" model "${step.model}" (add it to LABELS)`);
  let words = byLane[key];
  if (westPeek) words = words.replace(" (plan)", " (West Peek's account)").replace(" (capped)", " (capped, West Peek's key first)");
  return words + (step.maskedOnly || step.masked_only ? " (names masked)" : "");
}

function chainHtml(key, steps, chains, label = "") {
  const westPeek = key.startsWith("wpos.");
  const pills = steps.map((s) => `<span class="m ${pillClass(s.lane, chains)}" data-lane="${esc(s.lane)}">${esc(stepLabel(s, chains, { westPeek }))}</span>`);
  return `<div class="ch" data-chain="${esc(key)}">${label ? `<span class="chl">${esc(label)}:</span>` : ""}${pills.join('<span class="ar">→</span>')}</div>`;
}

/** Every chain the page must show, key → steps. Boss OS: kinds.<id>.<order|stepUp|dealStepUp>; West Peek OS: wpos.<KIND>[.switchOn]. */
export function expectedChains(chains, wpos) {
  const out = {};
  for (const [id, kind] of Object.entries(chains.kinds ?? {})) {
    for (const [k] of STEP_KEYS) if (Array.isArray(kind[k]) && kind[k].length) out[`kinds.${id}.${k}`] = kind[k];
  }
  if (wpos) for (const [k, v] of Object.entries(wposChains(wpos))) out[k] = v;
  return out;
}

/**
 * West Peek OS's kinds as they run today and with her switch flipped. Her ruling of 18 Dec 2026 made the switch for her
 * Codex and agy ON until she flips it (`backup.default` "on_until_flipped"): then `wpos.<KIND>` is the switch-on order and
 * `wpos.<KIND>.switchOff` the order once she turns it off. A file still saying "off" keeps the older shape (off shown,
 * `.switchOn` beside it).
 */
export const wposDefaultOn = (mo) => (mo.backup?.default ?? "off") !== "off";
export function wposChains(wpos) {
  const mo = wpos.modelOrder;
  const backup = mo.backup ?? { lanes: [], after: [] };
  const defaultOn = wposDefaultOn(mo);
  const out = {};
  for (const [name, kind] of Object.entries(mo.kinds ?? {})) {
    if (name.startsWith("$") || !Array.isArray(kind.lanes)) continue;
    const own = kind.lanes.filter((s) => !backup.lanes.includes(s.lane));
    const on = switchOn(kind.lanes, own, backup) ?? own;
    out[`wpos.${name}`] = defaultOn ? on : own;
    if (on.length !== own.length) out[`wpos.${name}.${defaultOn ? "switchOff" : "switchOn"}`] = defaultOn ? own : on;
  }
  const chief = chiefChain(mo);
  if (chief) out["wpos.chief_session"] = chief;
  return out;
}

/**
 * Wren's and Walker's own sessions (West Peek OS modelOrder.json chief_session, read by model-roles.mjs#chiefSeats and
 * partnerSession.ts): the seats, less her backup seats while her switch is off, then the lanes that draft when no seat
 * answers. Seat and draft names are West Peek OS's worker keys, mapped back to the plan's lane ids. Null when absent.
 */
export function chiefChain(mo) {
  const cs = mo.chief_session;
  // Since 18 Dec 2026 the file holds the chiefs' order as plain lanes (seat, API, Codex, agy, Workers AI).
  if (cs && Array.isArray(cs.lanes)) {
    const off = new Set(mo.backup?.lanes ?? []);
    return wposDefaultOn(mo) ? cs.lanes.map((l) => ({ ...l })) : cs.lanes.filter((l) => !off.has(l.lane)).map((l) => ({ ...l }));
  }
  if (!cs || !Array.isArray(cs.seats)) return null;
  const byWorker = Object.fromEntries(Object.entries(mo.lanes ?? {}).filter(([, l]) => l && typeof l === "object" && l.worker).map(([id, l]) => [l.worker, id]));
  const off = new Set(mo.backup?.seats ?? []);
  const lane = (k) => { const id = byWorker[k]; if (!id) throw new Error(`West Peek OS chief_session names "${k}", which no lane in its modelOrder.json serves`); return { lane: id }; };
  return [...cs.seats.filter((k) => !off.has(k)).map(lane), ...(cs.draftLanes ?? []).map(lane)];
}

/** seatOrder.ts#lanesFor with the switch on: backup lanes, in backup order, after the last of `after` in the kind's own lanes. */
function switchOn(all, own, backup) {
  const backups = all.filter((s) => backup.lanes.includes(s.lane)).sort((a, b) => backup.lanes.indexOf(a.lane) - backup.lanes.indexOf(b.lane));
  let at = -1;
  own.forEach((s, i) => { if ((backup.after ?? []).includes(s.lane)) at = i; });
  if (at < 0) return null;
  return [...own.slice(0, at + 1), ...backups, ...own.slice(at + 1)];
}

/** Problems with kinds.json: an entry for a kind chains.json does not hold. */
export function kindsTextProblems(kindsText, chains) {
  return Object.keys(kindsText.kinds ?? {}).filter((id) => !(id in (chains.kinds ?? {})))
    .map((id) => `docs/model-plan/kinds.json names kind "${id}", which chains.json does not hold`);
}

function chainsTable(chains, kindsText) {
  const rows = Object.entries(chains.kinds).map(([id, kind]) => {
    const words = kindsText.kinds?.[id] ?? {};
    const chainsCell = STEP_KEYS.filter(([k]) => Array.isArray(kind[k]) && kind[k].length)
      .map(([k, label]) => chainHtml(`kinds.${id}.${k}`, kind[k], chains, label)).join("");
    const notes = [];
    if (kind.secondOpinion) notes.push(`Second opinion: ${kind.secondOpinion}.`);
    if (Array.isArray(kind.privateLanes)) notes.push(`With private text, only ${listWords(kind.privateLanes.map((l) => LANE_NAMES[l] ?? l))}.`);
    if (words.note) notes.push(words.note);
    const noteHtml = notes.map((n) => `<p class="note">${esc(n)}</p>`).join("");
    return `<tr><td><b>${esc(words.title ?? kind.label)}</b></td><td>${esc(words.examples ?? kind.label)}</td><td>${chainsCell}${noteHtml}</td></tr>`;
  });
  return `<div class="scroll"><table><thead><tr><th>Kind of work</th><th>Examples (any business, any system)</th><th>Order (first → last)</th></tr></thead><tbody>\n${rows.join("\n")}\n</tbody></table></div>`;
}

const listWords = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

function wposKindTitle(name, kind, kindsText, chains) {
  const id = kind.kind === "LP" ? "wpos_lp" : String(kind.kind);
  return kindsText.kinds?.[id]?.title ?? chains.kinds?.[id]?.label ?? name;
}

function wposSection(wpos, chains, kindsText) {
  const mo = wpos.modelOrder;
  const backup = mo.backup ?? { lanes: [], after: [] };
  const defaultOn = wposDefaultOn(mo);
  const chainsByKey = wposChains(wpos);
  const rows = [];
  for (const [name, kind] of Object.entries(mo.kinds ?? {})) {
    if (name.startsWith("$") || !Array.isArray(kind.lanes)) continue;
    let cell = chainHtml(`wpos.${name}`, chainsByKey[`wpos.${name}`], chains);
    if (chainsByKey[`wpos.${name}.switchOn`]) cell += chainHtml(`wpos.${name}.switchOn`, chainsByKey[`wpos.${name}.switchOn`], chains, "Switch on");
    if (chainsByKey[`wpos.${name}.switchOff`]) cell += chainHtml(`wpos.${name}.switchOff`, chainsByKey[`wpos.${name}.switchOff`], chains, "If you turn your switch off");
    if (kind.second_opinion) cell += `<p class="note">Second opinion: another company's top model checks it before it goes out.</p>`;
    rows.push(`<tr><td><b>${esc(wposKindTitle(name, kind, kindsText, chains))}</b></td><td>${cell}</td></tr>`);
  }
  if (chainsByKey["wpos.chief_session"]) rows.push(`<tr><td><b>Wren's and Walker's own sessions (the chiefs)</b></td><td>${chainHtml("wpos.chief_session", chainsByKey["wpos.chief_session"], chains)}<p class="note">Their seats run with tools; when no seat answers, the free lanes write a draft from the text alone.</p></td></tr>`);
  const names = listWords(backup.lanes.map((l) => LANE_NAMES[l] ?? l));
  const intro = defaultOn
    ? `<div class="card"><p>Read from West Peek OS's own chain file (seq23/west-peek-os ${esc(WPOS_FILE)}, commit ${esc(wpos.commit.slice(0, 7))}). Shown as it runs today: West Peek's own Claude seat first, then West Peek's Claude API key only while it has credit, then your ${esc(names)}, which stay on until you turn your switch off (your ruling, 18 Dec 2026). Your own Claude login is never used. This section only shows West Peek OS's order; it never changes it.</p></div>`
    : `<div class="card"><p>Read from West Peek OS's own chain file (seq23/west-peek-os ${esc(WPOS_FILE)}, commit ${esc(wpos.commit.slice(0, 7))}). Shown as it runs today, with your switch for ${esc(names)} off (its default), so every step is West Peek's own. This section only shows West Peek OS's order; it never changes it.</p></div>`;
  return `${intro}\n<div class="scroll"><table><thead><tr><th>Kind of work</th><th>Order (first → last)</th></tr></thead><tbody>\n${rows.join("\n")}\n</tbody></table></div>`;
}

/** The whole page. Pure: same inputs, same bytes. `wpos` null leaves the West Peek OS section out with a line saying so. */
export function renderPage({ chains, template, kindsText, wpos }) {
  for (const m of Object.values(MARK)) if (template.split(m).length !== 2) throw new Error(`template must hold ${m} exactly once`);
  const wposHtml = wpos ? wposSection(wpos, chains, kindsText)
    : `<div class="card"><p>West Peek OS's own order is not shown: its chain file could not be read when this page was generated.</p></div>`;
  return template.replace(MARK.chains, chainsTable(chains, kindsText)).replace(MARK.wpos, wposHtml);
}

/** The chains a page shows: key → lane ids, in page order. */
export function chainsOnPage(html) {
  const out = [];
  const re = /<div class="ch" data-chain="([^"]*)">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(html))) out.push({ key: m[1], lanes: [...m[2].matchAll(/data-lane="([^"]*)"/g)].map((x) => x[1]) });
  return out;
}

/** Problems with a page against its sources: an order they do not hold, a different order, a missing one, the API not last. Pure. */
export function pageProblems(html, chains, wpos) {
  const want = expectedChains(chains, wpos);
  const seen = chainsOnPage(html);
  const out = [];
  const seenKeys = new Set();
  for (const { key, lanes } of seen) {
    seenKeys.add(key);
    const api = lanes.indexOf(API);
    // Boss OS: the capped API is last everywhere. West Peek OS (her ruling 18 Dec 2026: "api plan can come before free but
    // only the api credits given by claude"): West Peek's own API key follows its Claude seat, never ahead of it.
    if (key.startsWith("wpos.")) {
      const seat = lanes.indexOf("claude_seat");
      if (api !== -1 && (seat === -1 || api < seat)) out.push(`page ${key}: claude_api is step ${api + 1} of ${lanes.length}; West Peek's Claude seat must come before it`);
    } else if (api !== -1 && api !== lanes.length - 1) out.push(`page ${key}: claude_api is step ${api + 1} of ${lanes.length}; it must be last`);
    if (!(key in want)) { out.push(`page names an order its sources do not hold: ${key}`); continue; }
    const w = want[key].map((s) => s.lane);
    if (w.join(">") !== lanes.join(">")) out.push(`page ${key} shows ${lanes.join(" → ")}; the source says ${w.join(" → ")}`);
  }
  for (const key of Object.keys(want)) if (!seenKeys.has(key)) out.push(`page is missing the order ${key}`);
  if (!seen.length) out.push("page shows no orders at all");
  return out;
}

/** West Peek OS's order file at its origin/main, read from the local checkout. Returns { commit, modelOrder } or { error }. */
export function readWposOrigin({ repo = process.env.WPOS_REPO || path.join(os.homedir(), "GitHub/west-peek-os"), fetch = false } = {}) {
  try {
    if (fetch) { try { execFileSync("git", ["-C", repo, "fetch", "-q", "origin", "main"], { stdio: "ignore", timeout: 60_000 }); } catch { /* read what is there */ } }
    const commit = execFileSync("git", ["-C", repo, "rev-parse", "origin/main"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const raw = execFileSync("git", ["-C", repo, "show", `origin/main:${WPOS_FILE}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return { source: `seq23/west-peek-os ${WPOS_FILE}`, commit, modelOrder: JSON.parse(raw) };
  } catch (e) {
    return { error: `${repo} origin/main:${WPOS_FILE} not readable (${String(e.message).split("\n")[0]})` };
  }
}

export function readSources(root = ROOT) {
  const read = (p) => readFileSync(path.join(root, p), "utf8");
  let wpos = null;
  try { wpos = JSON.parse(read(PATHS.wpos)); } catch { wpos = null; }
  return { chains: JSON.parse(read(PATHS.chains)), template: read(PATHS.template), kindsText: JSON.parse(read(PATHS.kindsText)), wpos };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--refresh-wpos")) {
    const got = readWposOrigin({ fetch: true });
    if (got.error) { console.error(`NAMED STOP [WPOS_ORDER_UNREAD] ${got.error}; the snapshot is unchanged`); process.exit(2); }
    writeFileSync(path.join(ROOT, PATHS.wpos), JSON.stringify(got, null, 2) + "\n");
    console.log(`west-peek-os order snapshot: ${got.commit.slice(0, 7)}`);
  }
  const src = readSources();
  const html = renderPage(src);
  const problems = [...kindsTextProblems(src.kindsText, src.chains), ...pageProblems(html, src.chains, src.wpos)];
  if (problems.length) { console.error(`NAMED STOP [MODEL_PLAN_REFUSED] not written:\n- ${problems.join("\n- ")}`); process.exit(1); }
  writeFileSync(path.join(ROOT, PATHS.page), html);
  console.log(`wrote ${PATHS.page} (${chainsOnPage(html).length} orders)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
