#!/usr/bin/env node
/**
 * CONSTANCE'S MONTHLY LEGAL WATCH (her ask 11 Dec 2026: "make toni my Legal agent tehn and give her the POV of all
 * the best counsel types and my counsel and everything"; "i just want to know we are holding everythign and taking
 * away the stress from me"). duty_legal_watch (migration 0406), the 1st at 11:45 Central, launchd
 * com.seq.boss-legal-watch through duty-run.sh.
 *
 * What it does, code for structure and Claude for meaning:
 *   1. Reads the risk brain (GET /api/boss/brains/risk) and every rule row in it (`| R-AREA-NN | … | status |`).
 *   2. Re-counts the rows by area and status (code) and writes the "## Counts (checked <day>)" table.
 *   3. Every open gap becomes a dated Open Loops row: one row per area, every gap id named in it, upserted on
 *      seq23/boss-os#LEGAL_GAP_<AREA>; an area whose gaps are all closed has its row closed (cleared).
 *      Claude (her seat, then the capped Claude API; never a free or training route) writes each area's next step:
 *      a fix to build, a question for a lawyer, or her decision, and a date.
 *   4. New questions for a lawyer Claude finds are appended to "## Questions for a lawyer / compliance officer".
 *   5. Every "## Legal calendar" line (`- YYYY-MM-DD — what`) inside 45 days becomes a dated Open Loops row.
 *   The brain is read again right before it is saved, and every change above is made on that fresh text; the save names
 *   the text it was made from (expected_body_md), so an edit made in between is a 409 and one more read, never lost.
 *
 * Nothing it writes is legal advice; it never signs, files, sends to anyone but her, or pays.
 *
 * RULE 0. OUTPUT <n> rules … every run. The brain unread or zero rule rows → NAMED STOP [LEGAL_WATCH_READ_NOTHING]
 * exit 2. No Claude answer → the rows still go up with a plain next step, then NAMED STOP [LEGAL_WATCH_NO_CLAUDE]
 * exit 3 (never a pass). An Open Loops or brain write refused → NAMED STOP [LEGAL_WATCH_NOT_RECORDED] exit 9.
 *
 *   npm run -s vault:run -- node scripts/ops/legal-watch.mjs [--dry-run]
 */
import { pathToFileURL } from "node:url";
import { dayOf } from "../../src/shared/boss/schedule/clock.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { readJsonObject } from "../../src/worker/boss/router/types.ts";
import { readAnyModel, PRODUCTION_LANES } from "./lib/any-model.mjs";

const ORIGIN = process.env.BOSS_ORIGIN ?? "https://boss.sequoiataylor.com";
export const SLUG = "risk";
export const REPO = "seq23/boss-os";
export const OWNER = "emp_legal";
export const DUE_WITHIN_DAYS = 45;
const QUESTIONS_HEADING = "## Questions for a lawyer";
/** Claude routes only (her ruling, private-data-routes; the risk brain: judgment rows are Claude's): her seat, then the capped API. */
export const CLAUDE_ONLY = Object.freeze(["claude_seat", "claude_api"]);
/** The model the duty row asks for ($.requested.model, migration 0406): the first_read kind runs both Claude lanes on Sonnet (chains.json). */
export const MODEL = "sonnet";
export const KIND = "first_read";
const STATUSES = ["enforced", "judgment", "gap"];

/** Every rule row of the risk brain: { id, area, status } (status enforced | judgment | gap | retired | unknown). Pure. */
export function ruleRows(md) {
  const rows = [];
  for (const line of String(md ?? "").split("\n")) {
    const m = /^\|\s*(R-([A-Z]+)-\d+)\s*\|/.exec(line);
    if (!m) continue;
    const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
    const last = (cells[cells.length - 1] ?? "").toLowerCase();
    const status = /retired/.test(last) ? "retired" : STATUSES.find((s) => last.includes(s)) ?? "unknown";
    rows.push({ id: m[1], area: m[2], status });
  }
  return rows;
}

/** The Counts table, areas in brain order, retired rows left out. Pure. */
export function countsTable(rows) {
  const areas = [...new Set(rows.map((r) => r.area))];
  const live = rows.filter((r) => r.status !== "retired");
  const n = (list, s) => list.filter((r) => r.status === s).length;
  const lines = ["| Area | Rules | Enforced | Judgment | Gap |", "|---|---|---|---|---|"];
  for (const a of areas) {
    const in_ = live.filter((r) => r.area === a);
    lines.push(`| ${a} | ${in_.length} | ${n(in_, "enforced")} | ${n(in_, "judgment")} | ${n(in_, "gap")} |`);
  }
  lines.push(`| Total | ${live.length} | ${n(live, "enforced")} | ${n(live, "judgment")} | ${n(live, "gap")} |`);
  const unknown = live.filter((r) => r.status === "unknown").map((r) => r.id);
  if (unknown.length) lines.push("", `Status not readable (counted in Rules only): ${unknown.join(", ")}.`);
  return lines.join("\n");
}

/** Replace the "## Counts (checked …)" section, keeping every other byte. Null when there is no such section. Pure. */
export function withCounts(md, table, day) {
  const re = /^## Counts \(checked [^)]*\)\n[\s\S]*?(?=^## |(?![\s\S]))/m;
  if (!re.test(md)) return null;
  const tail = "\nA rule enforced in one place and open in another counts as a gap.\n\n";
  return md.replace(re, `## Counts (checked ${day})\n${table}\n${tail}`);
}

/** Open gaps grouped by area, in brain order: [{ area, ids }]. Pure. */
export function gapsByArea(rows) {
  const out = new Map();
  for (const r of rows) if (r.status === "gap") out.set(r.area, [...(out.get(r.area) ?? []), r.id]);
  return [...out].map(([area, ids]) => ({ area, ids }));
}

/** "## Legal calendar" lines `- YYYY-MM-DD — what` due within `days` of `today` (overdue included). Pure. */
export function calendarDue(md, today, days = DUE_WITHIN_DAYS) {
  const body = /^## Legal calendar[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(String(md ?? ""))?.[1] ?? "";
  const limit = Date.parse(`${today}T12:00:00Z`) + days * 86_400_000;
  const due = [];
  for (const line of body.split("\n")) {
    const m = /^-\s*(\d{4}-\d{2}-\d{2})\s*[—-]+\s*(.+)$/.exec(line.trim());
    if (m && Date.parse(`${m[1]}T12:00:00Z`) <= limit) due.push({ date: m[1], what: m[2].trim() });
  }
  return due;
}

export const INSTRUCTION = [
  "You are Constance, General Counsel to a founder who runs several small businesses. You read as a panel:",
  "securities and FINRA, FTC advertising, privacy, IP, contracts, corporate, nonprofit, platform terms, AI law,",
  "litigation defense, and LAST always as her own personal counsel protecting her personal downside first.",
  "The source is her risk brain: numbered rules, each enforced, judgment or gap. For EACH area listed under",
  "OPEN GAPS, write the single next step that closes the most exposure: a fix to build in code (say what and where),",
  "a question for a real lawyer, or a decision only she can make. Pick a date within 60 days, sooner for higher exposure.",
  "Then list any NEW question for a lawyer the brain does not already ask (zero is a fine answer).",
  "This is not legal advice; never say it is. Plain words, no jargon.",
  'Answer JSON only: {"areas":[{"area":"SEC","next_step":"…","next_date":"YYYY-MM-DD"}],"questions_add":["…"]}',
].join(" ");

/** The answer's shape, told to the seat; an answer missing a key is no answer (usableAnswer). */
export const ANSWER_SCHEMA = Object.freeze({
  name: "legal_watch",
  schema: {
    type: "object", additionalProperties: false, required: ["areas", "questions_add"],
    properties: {
      areas: { type: "array", items: { type: "object", required: ["area", "next_step", "next_date"], properties: { area: { type: "string" }, next_step: { type: "string" }, next_date: { type: "string" } } } },
      questions_add: { type: "array", items: { type: "string" } },
    },
  },
});

/** Claude's answer → { steps: Map(area → { next_step, next_date }), questions: string[] }, or null when unusable. Pure. */
export function readAnswer(text, gaps, today) {
  const j = readJsonObject(String(text ?? ""));
  if (!j || !Array.isArray(j.areas)) return null;
  const wanted = new Set(gaps.map((g) => g.area));
  const lo = Date.parse(`${today}T12:00:00Z`);
  const steps = new Map();
  for (const a of j.areas) {
    const area = String(a?.area ?? "").toUpperCase();
    const step = String(a?.next_step ?? "").trim();
    if (!wanted.has(area) || !step) continue;
    const t = Date.parse(`${a?.next_date}T12:00:00Z`);
    const date = Number.isFinite(t) && t >= lo && t <= lo + 120 * 86_400_000 ? String(a.next_date) : null;
    steps.set(area, { next_step: step.slice(0, 380), next_date: date });
  }
  const questions = (Array.isArray(j.questions_add) ? j.questions_add : [])
    .map((q) => String(q ?? "").trim()).filter((q) => q.length > 10).slice(0, 5);
  return { steps, questions };
}

/** Append new questions (exact repeats dropped) under the Questions heading. Pure. */
export function withQuestions(md, questions, day) {
  const at = md.indexOf(QUESTIONS_HEADING);
  if (at < 0) return { md, added: 0 };
  const fresh = [...new Set(questions)].filter((q) => !md.includes(q));
  if (!fresh.length) return { md, added: 0 };
  const end = (() => { const n = md.indexOf("\n## ", at + 1); return n < 0 ? md.length : n; })();
  const block = `\n\n**Added by Constance, ${day}**\n${fresh.map((q) => `- ${q}`).join("\n")}\n`;
  return { md: md.slice(0, end).replace(/\s*$/, "") + block + md.slice(end), added: fresh.length };
}

const plus = (day, n) => dayOf(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000);
const slugOf = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "DATE";

/** Every Open Loops intake body this run posts. Pure. */
export function loopBodies({ rows, gaps, steps, due, today }) {
  const bodies = [];
  const areas = [...new Set(rows.map((r) => r.area))];
  for (const area of areas) {
    const g = gaps.find((x) => x.area === area);
    const stop = `LEGAL_GAP_${area}`;
    if (!g) { bodies.push({ repo: REPO, stop, cleared: true }); continue; }
    const s = steps?.get(area);
    bodies.push({
      repo: REPO, stop, owner: OWNER, business: SLUG,
      title: `Legal gap, ${area}: ${g.ids.join(", ")}`,
      finish_line: `Each ${area} gap in the risk brain (${g.ids.join(", ")}) is enforced in code or answered by a lawyer.`,
      next_step: s?.next_step ?? `Read ${g.ids.join(", ")} in the risk brain and choose for each: a fix to build or a question for a lawyer.`,
      next_date: s?.next_date ?? plus(today, 14),
    });
  }
  for (const d of due) {
    bodies.push({
      repo: REPO, stop: `LEGAL_DATE_${d.date.replace(/-/g, "")}_${slugOf(d.what)}`.slice(0, 80), owner: OWNER, business: SLUG,
      title: `Legal date ${d.date}: ${d.what}`.slice(0, 200),
      finish_line: `${d.what} is done before ${d.date}.`.slice(0, 300),
      next_step: `Prepare ${d.what} for her (Constance never files, signs or pays).`.slice(0, 400),
      next_date: d.date < today ? today : d.date,
    });
  }
  return bodies;
}

/** This month's edits made on `md`: counts, questions, rows and Open Loops bodies, all from that one text. Pure. */
export function watchEdits(md, parsed, today) {
  const rows = ruleRows(md);
  const gaps = gapsByArea(rows);
  const due = calendarDue(md, today);
  const counted = withCounts(md, countsTable(rows), today) ?? md;
  const { md: next, added } = parsed ? withQuestions(counted, parsed.questions, today) : { md: counted, added: 0 };
  return { rows, gaps, due, next, added, bodies: loopBodies({ rows, gaps, steps: parsed?.steps, due, today }) };
}

/** How many times the save is tried when someone else keeps editing the brain between our read and our save. */
export const SAVE_TRIES = 3;

/** One run. Returns { code, lines }; never throws for an outside failure. */
export async function run({ env = process.env, fetchImpl = fetch, now = Date.now(), read = readAnyModel, dryRun = false } = {}) {
  const lines = [];
  const today = dayOf(now);
  if (!env.BOSS_PASSCODE) return { code: 2, lines: ["NAMED STOP [LEGAL_WATCH_READ_NOTHING] BOSS_PASSCODE is not set; run through the vault.", outputLine(0, "rules")] };
  let cookie = "";
  let md = null;
  const readBrain = async () => {
    const g = await fetchImpl(`${ORIGIN}/api/boss/brains/${SLUG}`, { headers: { cookie } });
    return g?.ok ? (await g.json())?.data?.body_md ?? null : null;
  };
  try {
    const u = await fetchImpl(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE, jobKey: env.BOSS_JOB_KEY }) });
    cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
    md = u.ok ? await readBrain() : null;
  } catch (e) { lines.push(`risk brain: ${String(e?.message ?? e).slice(0, 120)}`); }
  const rows = ruleRows(md);
  if (!md || rows.length === 0) return { code: 2, lines: [...lines, `NAMED STOP [LEGAL_WATCH_READ_NOTHING] the risk brain ${md ? "has no rule rows" : "could not be read"}; nothing was written.`, outputLine(0, "rules")] };

  const gaps = gapsByArea(rows);
  const gapList = gaps.map((g) => `${g.area}: ${g.ids.join(", ")}`).join("\n");
  const answer = await read(
    { instruction: INSTRUCTION, source: `TODAY: ${today}\nOPEN GAPS:\n${gapList || "(none)"}\n\nRISK BRAIN:\n${md}`, kind: KIND, private: true, json: ANSWER_SCHEMA },
    env, undefined, { lanes: Object.fromEntries(CLAUDE_ONLY.map((l) => [l, PRODUCTION_LANES[l]])) },
  ).catch(() => null);
  const parsed = answer?.status === "ok" ? readAnswer(answer.text, gaps, today) : null;

  let edits = watchEdits(md, parsed, today);
  const countsOf = (e) => `${outputLine(e.rows.length, "rules")} (gaps ${e.gaps.reduce((n, g) => n + g.ids.length, 0)} in ${e.gaps.length} areas, dates due ${e.due.length}, questions added ${e.added})`;
  if (dryRun) {
    for (const b of edits.bodies) lines.push(`would post ${b.stop}${b.cleared ? " (cleared)" : ` → ${b.next_date}: ${b.next_step}`}`);
    return { owed: rows.length, code: parsed ? 0 : 3, lines: [...lines, ...(parsed ? [] : [`NAMED STOP [LEGAL_WATCH_NO_CLAUDE] no Claude answer (${answer?.status ?? "none"})`]), `${countsOf(edits)}, dry run, nothing written`] };
  }

  let put = null;
  for (let attempt = 1; attempt <= SAVE_TRIES; attempt++) {
    // Claude took minutes: someone may have edited the brain since. Every edit goes on the text as it is now.
    const fresh = await readBrain().catch(() => null);
    if (!fresh || ruleRows(fresh).length === 0) { put = null; lines.push("risk brain could not be read again before the save, so it was left as it is"); break; }
    edits = watchEdits(fresh, parsed, today);
    put = await fetchImpl(`${ORIGIN}/api/boss/brains/${SLUG}`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ body_md: edits.next, expected_body_md: fresh, note: `Constance's monthly legal watch ${today} (legal-watch.mjs)` }),
    }).catch(() => null);
    if (put?.status !== 409) break;
  }
  const counts = countsOf(edits);
  if (!put?.ok) {
    lines.push(`risk brain not saved (${put?.status ?? "no answer"})`);
    return { owed: rows.length, code: 9, lines: [...lines, "NAMED STOP [LEGAL_WATCH_NOT_RECORDED] 1 write(s) refused", counts] };
  }
  let failed = 0;
  const token = env.BOSS_OPEN_LOOPS_TOKEN;
  const posted = { opened: 0, kept: 0, closed: 0 };
  for (const b of edits.bodies) {
    const r = await fetchImpl(`${ORIGIN}/api/boss/open-loops/intake`, {
      method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : { cookie }) },
      body: JSON.stringify(b),
    }).catch(() => null);
    if (!r?.ok) { failed++; lines.push(`${b.stop}: not posted (${r?.status ?? "no answer"})`); continue; }
    const action = (await r.json().catch(() => null))?.data?.action ?? "kept";
    if (action === "opened" || action === "reopened") posted.opened++; else if (action === "closed") posted.closed++; else posted.kept++;
  }
  lines.push(`Open Loops: ${posted.opened} opened, ${posted.kept} kept, ${posted.closed} closed`);
  if (failed) return { owed: rows.length, code: 9, lines: [...lines, `NAMED STOP [LEGAL_WATCH_NOT_RECORDED] ${failed} write(s) refused`, `${counts}`] };
  if (!parsed) return { owed: rows.length, code: 3, lines: [...lines, `NAMED STOP [LEGAL_WATCH_NO_CLAUDE] no Claude answer (${answer?.status ?? "none"}); the gap rows carry a plain next step and nothing went to a free model`, `${counts}`] };
  return { owed: rows.length, code: 0, lines: [...lines, `${counts}`] };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run({ dryRun: process.argv.includes("--dry-run") })
    // Owed: every rule row in the risk brain. A brain that was not read gives no `owed`, which reads unknown.
    .then(({ code, lines, owed }) => {
      console.log(owedLines(owed ?? null, "rules"));
      for (const l of lines) console.log(l);
      process.exit(code);
    })
    .catch((e) => { console.error(`NAMED STOP [LEGAL_WATCH_CRASHED] ${String(e?.message ?? e).slice(0, 200)}`); process.exit(2); });
}
