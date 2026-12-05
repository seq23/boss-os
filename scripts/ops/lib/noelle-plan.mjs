/**
 * NOELLE'S PLAYBOOK VERSIONS AND HER DAY'S SESSIONS (Noelle phase 3, steps 3 and 5; her yes "i want it all
 * done", 4 Dec 2026).
 *
 * Versions: the Worker hands her context's playbooks (src/shared/boss/growth/sessionPlaybooks.mjs, built from the
 * brains and privacy-screened there); here, outside her sandbox, each text is issued `pb:<key>:<12 hex of
 * sha256(text)>` and the versions go to her guard (`~/.boss-os/noelle/guard/playbooks.json`, which her sandbox
 * cannot write). Her broker refuses an outward act whose `--playbook` receipt was not issued there. A context
 * with no playbooks issues nothing (fail closed): every outward act that wake is refused.
 */
import { createHash } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PLAYBOOKS_FILE = "playbooks.json";

export const versionOf = (key, text) => `pb:${key}:${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;

/** { playbooks: { key: { version, held, label, text } }, stops } from her context. */
export function playbookVersions(context) {
  const given = context?.playbooks;
  if (!given || typeof given !== "object" || Array.isArray(given)) return { playbooks: {}, stops: ["NAMED STOP [PLAYBOOKS_UNREAD] her context carried no playbooks, so none was issued and nothing outward runs this wake"] };
  const playbooks = {};
  for (const [key, p] of Object.entries(given)) {
    if (!/^[a-z0-9-]{1,60}$/.test(key) || typeof p?.text !== "string" || !p.text.trim()) continue;
    playbooks[key] = { version: versionOf(key, p.text), held: p.held === true, label: String(p.label ?? key), text: p.text };
  }
  return { playbooks, stops: Array.isArray(context.playbookStops) ? context.playbookStops.map(String) : [] };
}

/** The guard copy: versions and held only (the text stays in her run folder), written whole or not at all. */
export function writeIssued(guardDir, runId, playbooks, nowMs = Date.now()) {
  mkdirSync(guardDir, { recursive: true });
  const issued = Object.fromEntries(Object.entries(playbooks).map(([k, p]) => [k, { version: p.version, held: p.held }]));
  const tmp = join(guardDir, `${PLAYBOOKS_FILE}.tmp`);
  writeFileSync(tmp, JSON.stringify({ runId, at: nowMs, playbooks: issued }));
  renameSync(tmp, join(guardDir, PLAYBOOKS_FILE));
  return issued;
}

// ─── Her day: one short session per piece of work (step 5) ─────────────────────────────────────────────────
// The plan's rhythm (her yes 4 Dec 2026): a triage session first, then the 4-week judging of every bet due, the
// Monday review (a draft for Simone, never sent), the 3 focus bets daily, and an autopilot business only when its
// trigger fires (its calendar has under 7 days queued, or cannot be read) or triage picks it. Sessions are added in
// that order while her turn budget lasts; one that does not fit is NAMED STOP [TURN_BUDGET], named, never dropped.

/** The 3 focus bets (the plan's "3 bets at a time"): each gets a session every day. */
export { FOCUS } from "../../../src/shared/boss/growth/roster.mjs";
import { FOCUS } from "../../../src/shared/boss/growth/roster.mjs";
export const TURNS = Object.freeze({ triage: 30, judge: 30, monthly: 40, review: 40, focus: 40, autopilot: 25, pick: 25, call: 60 });
export const TURN_BUDGET = 200;
export const MAX_PICKS = 6;
export const QUEUE_DAYS = 7;
export const PLAN_FILE = "plan.json";

/**
 * The one line `next` hands the shell, "<id> <turns>", or a NAMED STOP. Her plan lives where her sandbox cannot write,
 * and it is still read as hostile (the #707 review): the id is s<n>-<kind>[-<business>] matching the session's own
 * kind and business, so it can never name a path outside her run; turns is a whole number from 1 to TURNS[kind],
 * so it can never carry a flag.
 */
export const SESSION_ID_RE = /^s([0-9]{1,2})-(triage|judge|monthly|review|focus|autopilot|pick|call)(?:-([a-z0-9-]{1,60}))?$/;
export function sessionLine(s) {
  const id = typeof s?.id === "string" ? s.id : "";
  const m = SESSION_ID_RE.exec(id);
  const shown = JSON.stringify(String(s?.id ?? "")).slice(0, 80);
  if (!m || m[2] !== s.kind || (m[3] ?? null) !== (s.business ?? null)) return { stop: `NAMED STOP [PLAN_REFUSED] session id ${shown} is not s<n>-<kind>[-<business>] for its own kind and business` };
  const max = TURNS[s.kind];
  if (!Number.isInteger(s.turns) || s.turns < 1 || s.turns > max) return { stop: `NAMED STOP [PLAN_REFUSED] ${id}: turns ${JSON.stringify(s.turns ?? null).slice(0, 40)} is not a whole number from 1 to ${max}` };
  return { line: `${id} ${s.turns}` };
}

/** 1 = Monday, from the Central day id (noon UTC is the same day in Central). */
export const weekdayOf = (today) => new Date(`${today}T12:00:00Z`).getUTCDay();

/** Days queued from today on, per business: { business: { short: [channel…], unread: [channel…] } }. */
export function calendarTriggers(calendar, today) {
  const out = {};
  const at = (k) => (out[k.split(":")[0]] ??= { short: [], unread: [] });
  for (const [k, days] of Object.entries(calendar?.days ?? {})) {
    const ahead = new Set((days ?? []).filter((d) => String(d) >= today)).size;
    if (ahead < QUEUE_DAYS) at(k).short.push(`${k.split(":")[1]} (${ahead} days)`);
  }
  for (const k of Object.keys(calendar?.unread ?? {})) at(k).unread.push(k.split(":")[1]);
  return out;
}

/**
 * { sessions: [{ id, kind, business, turns, why }], stops } for one daily run. `bets` is her context's open bets
 * (null when unread: no judging is planned and the stop says the log was not read, never "nothing due").
 */
export function planDay({ today, playbooks = {}, bets, betsUnread = null, calendar = {}, monthly = false, budget = TURN_BUDGET }) {
  const sessions = []; const stops = [];
  let left = budget;
  const add = (kind, business, why) => {
    const turns = TURNS[kind];
    const id = `s${sessions.length}-${kind}${business ? `-${business}` : ""}`;
    if (turns > left) { stops.push(`NAMED STOP [TURN_BUDGET] ${kind}${business ? ` ${business}` : ""} needs ${turns} turns and ${left} are left today; it is first in line tomorrow`); return false; }
    sessions.push({ id, kind, business: business ?? null, turns, why }); left -= turns; return true;
  };
  const live = (k) => playbooks[k] && !playbooks[k].held;
  add("triage", null, "read the sheet and pick the autopilot businesses that need a session today");
  if (!Array.isArray(bets)) stops.push(betsUnread ?? "NAMED STOP [BETS_UNREAD] her context carried no bet log, so no bet was judged");
  else {
    const due = {};
    for (const b of bets) if ((!b.verdict || b.verdict === "held") && today >= b.judge_day) (due[b.business] ??= []).push(b.id);
    for (const [biz, ids] of Object.entries(due)) {
      if (!playbooks[biz]) { stops.push(`NAMED STOP [PLAYBOOK_BROKEN] ${biz}: ${ids.length} bet(s) due to judge, but its playbook was not issued`); continue; }
      add("judge", biz, `${ids.length} bet(s) reached their 4-week judge date: ${ids.join(", ")}`);
    }
  }
  if (monthly) add("monthly", null, "the monthly review is due (today.md)");
  if (weekdayOf(today) === 1) add("review", null, "Monday: grade the bets, write Learned lines and the 5-line memo for Simone (a draft only)");
  for (const k of FOCUS) {
    if (live(k)) add("focus", k, "a focus bet: a session every day");
    else stops.push(`NAMED STOP [FOCUS_HELD] ${k}: ${playbooks[k] ? "its business is held" : "its playbook was not issued"}, so it has no session today`);
  }
  const triggers = calendarTriggers(calendar, today);
  for (const [biz, t] of Object.entries(triggers)) {
    if (FOCUS.includes(biz) || !live(biz)) continue;
    add("autopilot", biz, [t.short.length ? `under ${QUEUE_DAYS} days queued: ${t.short.join(", ")}` : "", t.unread.length ? `queue not read: ${t.unread.join(", ")}` : ""].filter(Boolean).join("; "));
  }
  return { today, budget, sessions, stops, picked: false };
}

/** A call: one session, her call first, every issued version listed. */
export function planCall({ today, budget = TURN_BUDGET }) {
  return { today, budget, sessions: [{ id: "s0-call", kind: "call", business: null, turns: Math.min(TURNS.call, budget), why: "Sequoia called" }], stops: [], picked: true };
}

/**
 * Triage's picks (<dir>/triage.json, { sessions: [{ business, why }] } as the charter says) added after s0. Each pick must have an issued, live
 * playbook, not be a focus bet, not be planned already; at most MAX_PICKS. Read once (picked); every refusal named.
 */
export function addTriage(plan, picksText, playbooks = {}) {
  if (plan.picked) return plan;
  const next = { ...plan, sessions: [...plan.sessions], stops: [...plan.stops], picked: true };
  let picks;
  try { const j = JSON.parse(picksText); picks = Array.isArray(j?.sessions) ? j.sessions : j; } catch { picks = null; } // the charter's shape { sessions: [...] }; a bare list is read the same
  if (!Array.isArray(picks)) { next.stops.push("NAMED STOP [TRIAGE_UNREAD] triage.json was missing or not a JSON list, so no autopilot business was picked"); return next; }
  const used = next.sessions.reduce((n, s) => n + s.turns, 0);
  let left = next.budget - used;
  const planned = new Set(next.sessions.map((s) => s.business).filter(Boolean));
  for (const p of picks.slice(0, MAX_PICKS)) {
    const biz = String(p?.business ?? "");
    const why = String(p?.why ?? "").replace(/\s+/g, " ").slice(0, 200);
    const refuse = !playbooks[biz] ? "its playbook was not issued" : playbooks[biz].held ? "its business is held" : FOCUS.includes(biz) ? "it is a focus bet (already has a session)" : planned.has(biz) ? "it already has a session today" : !why ? "the pick gave no why" : null;
    if (refuse) { next.stops.push(`NAMED STOP [PICK_REFUSED] ${biz || "(no business)"}: ${refuse}`); continue; }
    if (TURNS.pick > left) { next.stops.push(`NAMED STOP [TURN_BUDGET] pick ${biz} needs ${TURNS.pick} turns and ${left} are left today`); continue; }
    next.sessions.push({ id: `s${next.sessions.length}-pick-${biz}`, kind: "pick", business: biz, turns: TURNS.pick, why });
    planned.add(biz); left -= TURNS.pick;
  }
  if (picks.length > MAX_PICKS) next.stops.push(`NAMED STOP [PICKS_OVER] triage picked ${picks.length}; the first ${MAX_PICKS} were taken`);
  return next;
}

const versionsList = (playbooks) => Object.entries(playbooks).map(([k, p]) => `- ${p.label} (${k}): --playbook ${p.version}${p.held ? " (HELD: no outward act)" : ""}`).join("\n") || "- none issued: every outward act is refused this wake";

/** The block her session's system prompt ends with: what this session is, its playbook and its receipt. */
export function sessionBlock(s, { dir, playbooks = {}, bets = [], plan }) {
  const p = s.business ? playbooks[s.business] : null;
  const head = [`## THIS SESSION: ${s.kind}${p ? ` for ${p.label}` : ""} (${s.turns} turns; ${s.why})`,
    "This run is a row of short sessions; this is one. Do only this session's work, rewrite the handoff with what is left, and end with your OUTPUT or NAMED STOP line."];
  const book = p ? [`### Its playbook, version ${p.version} (every outward act this session carries \`--playbook ${p.version}\`)`, p.text] : [];
  const planned = plan.sessions.map((x) => `- ${x.id}: ${x.kind}${x.business ? ` ${x.business}` : ""}`).join("\n");
  const body = {
    triage: [`Read ${join(dir, "today.md")} (numbers, queues, red jobs, the five folded businesses' signal lines, her new notes). Pick up to ${MAX_PICKS} businesses that need a session today and are not planned below and not a focus bet. Write them to ${join(dir, "triage.json")} as {"sessions":[{"business":"<key>","why":"<the trigger, one line from the sheet>"}]}, or {"sessions":[]} when none needs one. Do no other work in this session.`,
      "Planned today:", planned, "Playbooks issued this wake:", versionsList(playbooks)],
    judge: [`These bets reached their 4-week judge date. For each, read its number and write the verdict with noelle-tool bet <file.json> (action judge; your charter's Memory section has the shape). A number you cannot read is the verdict held, never a guess.`,
      untrusted("due-bets", JSON.stringify(bets.filter((b) => b.business === s.business && today(plan) >= b.judge_day), null, 1))],
    monthly: [`Do the monthly review in ${join(dir, "today.md")}, as your charter says.`, "Playbooks issued this wake:", versionsList(playbooks)],
    review: [`Write this week's review as a DRAFT for Simone at ${join(dir, "review-memo.md")}: grade each running bet against its floor, write each Learned line, and end with a 5-line memo. It is a draft only: never email, post or send it; Simone reads it on Boss OS.`, "Playbooks issued this wake:", versionsList(playbooks)],
    focus: ["A focus bet: do today's work for it from its playbook."],
    autopilot: ["An autopilot business whose trigger fired: fix what the trigger names from its playbook (fill the queue, or find why it cannot be read), nothing more."],
    pick: ["Triage picked this business for today: do what the pick names, from its playbook, nothing more."],
    call: ["Sequoia's call above is this session's work. Playbooks issued this wake:", versionsList(playbooks)],
  }[s.kind] ?? [];
  return [...head, ...body, ...book].join("\n");
}
const today = (plan) => plan.today;
const untrusted = (source, text) => `<untrusted source="${source}">\n${String(text ?? "").replace(/<\/?untrusted[^>]*>/gi, "[mark removed]")}\n</untrusted>`;
