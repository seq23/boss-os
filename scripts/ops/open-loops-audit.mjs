#!/usr/bin/env node
/**
 * THE OPEN LOOPS AUDIT (her ask 11 Dec 2026: "maybe u need to add an overhaul to your openloops task about figuring
 * out wtf goes in as a row"). Read-only: it labels every open row and writes a report; it closes nothing. The
 * coordinator reads the report by hand and closes rows.
 *
 *   cd ~/GitHub/boss-os && npm run -s vault:run -- node scripts/ops/open-loops-audit.mjs [--out-dir <dir>] [--limit <n>]
 *
 * Each open row gets ONE label, read from its meaning by a model against LOOP_SCOPE (src/shared/boss/openLoops/scope.mjs):
 *   KEEP              a true loop: her decision, money, her accounts, a wait with its trigger, a long or multi-file build
 *   DONE              finished, AND the live proof this script checked says so (a merged or closed PR, a live link):
 *                     a model that says "done" with no checked proof is written KEEP, "reads as done, no live proof"
 *   RULING            a standing rule: it belongs in src/shared/boss/rules.json
 *   DO-NOW            a same-day task the team can just do
 *   DUPLICATE-OF <id> the same loop as another open row
 *   UNREAD            no model answered for it: never counted as any of the above
 * Cheapest capable model: kind 3 (free lanes first) for most rows; a brokerage, west-peek-ventures or wkys row is read
 * on the paid Claude route only (her plan seat, then the capped API), never a free or training lane.
 *
 * Writes <out-dir>/open-loops-audit-<day>.md (a table) and .json (default out-dir ~/Work/tasks, never the repo:
 * row titles may carry private words).
 * RULE 0: OUTPUT <n> rows_labelled · NAMED STOP [NO_PASSCODE] 4 · [BOSS_UNREACHABLE] 3 · [NO_OPEN_ROWS] 2 ·
 *         [NOTHING_READ] 5 (written, but no model read any row) · DONE open-loops-audit <day>, printed last.
 */
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { LOOP_SCOPE, isPrivateLoop } from "../../src/shared/boss/openLoops/scope.mjs";
import { proofVerdict } from "../../src/shared/boss/openLoops/openLoops.mjs";

const ORIGIN = process.env.BOSS_ORIGIN ?? "https://boss.sequoiataylor.com";
export const LABELS = Object.freeze(["KEEP", "DONE", "RULING", "DO-NOW", "DUPLICATE"]);
export const BATCH = 15;

/** Every GitHub PR a row names: proof_pr, its link, and owner/repo#N or a pull URL in its words. Pure. */
export function prRefs(row) {
  const text = [row.proof_pr, row.link, row.title, row.finish_line, row.next_step].filter(Boolean).join(" ");
  const out = new Set();
  for (const m of text.matchAll(/\b([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)\b/g)) out.add(`${m[1]}#${m[2]}`);
  for (const m of text.matchAll(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/g)) out.add(`${m[1]}#${m[2]}`);
  return [...out];
}

export const AUDIT_JSON = Object.freeze({
  name: "open_loops_audit",
  schema: {
    type: "object",
    properties: {
      rows: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            label: { type: "string", enum: [...LABELS] },
            duplicate_of: { type: ["string", "null"] },
            proof: { type: ["string", "null"] },
            reason: { type: "string" },
          },
          required: ["id", "label", "duplicate_of", "proof", "reason"],
        },
      },
    },
    required: ["rows"],
  },
});

export const AUDIT_INSTRUCTION = `${LOOP_SCOPE}

You are auditing her Open Loops list. You get "rows" to label, "evidence" this script checked live for each row
(keyed by row id: each item has a key, what was checked and what it found) and "index", the id and title of every
other open row. Label every row in "rows" exactly once:
- KEEP: a true loop by the definition above.
- DONE: the finish line is already reached. Only when an evidence item for THAT row proves it: a merged PR when the
  finish line is the change itself, a merged PR whose live check PASSED when the finish line is a live outcome, or a
  live page that is the finish line; put that evidence item's key in "proof". Without such evidence, do not say DONE.
- RULING: a standing rule, habit or instruction about how work is done.
- DO-NOW: a small task the team can finish the same day without her and without waiting on anyone.
- DUPLICATE: the same loop as another row; put that row's id (from "rows" or "index") in "duplicate_of". Keep the
  older or fuller row as KEEP and mark the other one.
Be strict: the list is meant to be short. KEEP only when you can name, from the row itself, the exact decision only she
can make, the money, the account step only she can do, who or what it waits on and what ends the wait, or why the build
cannot be finished today; put that in "reason". If you cannot name it, it is not KEEP. A recurring practice ("keep X
fresh", "every quarter", "always") is RULING. Work owned by "claude", "codex" or an employee seat that names no wait on
anyone is DO-NOW unless it is clearly a multi-file build. Owner, dates, section and business help you judge.
Judge the meaning, never the wording. "reason" is one short sentence. Answer with JSON only: {"rows": [...]}.`;

/**
 * The model's labels for one batch, checked: one per id asked; DUPLICATE names another known open row; DONE cites a
 * positive evidence item of that row, else it is KEEP with "reads as done, no live proof". Pure.
 */
export function checkLabels(answer, batchIds, evidence, openIds) {
  const out = new Map();
  const rows = Array.isArray(answer?.rows) ? answer.rows : [];
  for (const r of rows) {
    if (!r || !batchIds.includes(r.id) || out.has(r.id) || !LABELS.includes(r.label)) continue;
    const reason = typeof r.reason === "string" ? r.reason.trim().slice(0, 300) : "";
    if (r.label === "DUPLICATE") {
      if (typeof r.duplicate_of === "string" && r.duplicate_of !== r.id && openIds.has(r.duplicate_of)) out.set(r.id, { label: `DUPLICATE-OF ${r.duplicate_of}`, reason });
      else out.set(r.id, { label: "KEEP", reason: `named a duplicate that is not an open row; kept. ${reason}`.trim() });
      continue;
    }
    if (r.label === "DONE") {
      const item = (evidence[r.id] ?? []).find((e) => e.key === r.proof && e.positive);
      if (item) out.set(r.id, { label: "DONE", proof: `${item.what}: ${item.found}`, reason });
      else out.set(r.id, { label: "KEEP", reason: `reads as done, no live proof found; check by hand. ${reason}`.trim() });
      continue;
    }
    out.set(r.id, { label: r.label, reason });
  }
  return out;
}

/** Counts per label (DUPLICATE-OF folded into DUPLICATE). Pure. */
export function countLabels(results) {
  const c = { KEEP: 0, DONE: 0, RULING: 0, "DO-NOW": 0, DUPLICATE: 0, UNREAD: 0 };
  for (const r of results) { const k = r.label.startsWith("DUPLICATE-OF") ? "DUPLICATE" : r.label; c[k] = (c[k] ?? 0) + 1; }
  return c;
}

const cell = (s) => String(s ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();

/** The Markdown report. Pure. */
export function renderReport(day, results, counts) {
  const lines = [
    `# Open Loops audit, ${day}`,
    "",
    `Read-only. ${results.length} open rows: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}. Nothing was closed; the coordinator closes by hand.`,
    "",
    "| id | label | business | owner | section | title | proof | reason |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.label} | ${cell(r.business)} | ${cell(r.owner)} | ${cell(r.section)} | ${cell(r.title)} | ${cell(r.proof)} | ${cell(r.reason)} |`),
    "",
  ];
  return lines.join("\n");
}

// ─── live evidence ───────────────────────────────────────────────────────────────────────────────
const run = promisify(execFile);

/**
 * WHAT A PR PROVES FOR A ROW. A merge proves the code landed; a row waiting on proof (section "proving") is done only
 * on its live check, the owner's `Outcome check (live): PASS` comment (`proofVerdict`). Closed without merging,
 * unread or open proves nothing. Pure.
 */
export function prPositive(row, st) {
  if (!st?.merged) return false;
  return row?.section !== "proving" || st.verdict === "PASS";
}

/** A PR's state and newest live verdict from GitHub. A failed read is "not read", never a proof. */
async function prState(ref) {
  const [repo, n] = ref.split("#");
  try {
    const { stdout } = await run("gh", ["pr", "view", n, "-R", repo, "--json", "state,mergedAt"], { timeout: 30_000 });
    const j = JSON.parse(stdout);
    const merged = j.state === "MERGED";
    let verdict = null;
    if (merged) {
      const c = await run("gh", ["api", `repos/${repo}/issues/${n}/comments?per_page=100`], { timeout: 30_000 }).catch(() => null);
      const v = c ? proofVerdict(JSON.parse(c.stdout), ref) : null;
      verdict = c ? (v?.verdict ?? "none") : "not read";
    }
    const found = merged ? `merged ${String(j.mergedAt ?? "").slice(0, 10)}, live check ${verdict}` : j.state === "CLOSED" ? "closed without merging" : "open";
    return { found, merged, verdict };
  } catch (e) {
    return { found: `not read (${String(e?.stderr ?? e?.message ?? e).split("\n")[0].slice(0, 80)})`, merged: false, verdict: null };
  }
}

/** A link's status: positive only on a 2xx. */
async function linkState(url) {
  try {
    const r = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(15_000) });
    return { found: `HTTP ${r.status}`, positive: r.ok };
  } catch (e) {
    return { found: `not read (${e?.name ?? "error"})`, positive: false };
  }
}

async function evidenceFor(rows) {
  const cache = new Map();
  const once = (k, f) => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k); };
  const ev = {};
  for (const row of rows) {
    const items = [];
    let i = 1;
    for (const ref of prRefs(row)) {
      const st = await once(ref, () => prState(ref));
      items.push({ key: `E${i++}`, what: `PR ${ref}`, found: st.found, positive: prPositive(row, st) });
    }
    if (/^https?:\/\//.test(String(row.link ?? "")) && !/github\.com\/.+\/pull\//.test(row.link)) {
      items.push({ key: `E${i++}`, what: `link ${row.link}`, ...(await once(row.link, () => linkState(row.link))) });
    }
    ev[row.id] = items;
  }
  return ev;
}

// ─── the readers ─────────────────────────────────────────────────────────────────────────────────
async function readBatch(batch, evidence, index, priv) {
  const { readAnyModel, claudeSeat, apiCredit, seatPrompt, usableAnswer } = await import("./lib/any-model.mjs");
  const { readJsonObject } = await import("../../src/worker/boss/router/types.ts");
  const ev = Object.fromEntries(batch.map((r) => [r.id, evidence[r.id] ?? []]));
  const pick = ({ id, title, finish_line, next_step, owner, next_date, due_date, business, section, long_build, created_at }) =>
    ({ id, title, finish_line, next_step, owner, next_date, due_date, business, section, long_build: Boolean(long_build), opened: new Date(created_at).toISOString().slice(0, 10) });
  const input = {
    worker: "danielle", kind: 3, instruction: AUDIT_INSTRUCTION, maxOutputTokens: 4000, json: AUDIT_JSON,
    source: JSON.stringify({ rows: batch.map(pick), evidence: ev, index }),
  };
  if (!priv) {
    const r = await readAnyModel(input, process.env);
    return r.status === "ok" ? { answer: readJsonObject(r.text), reader: r.provider } : { why: r.why ?? r.status };
  }
  // Private rows: the paid Claude route only (her plan seat, then the capped API), never a free lane.
  const seat = claudeSeat(seatPrompt(input), { env: process.env });
  if (seat.text && usableAnswer(seat.text, input)) return { answer: readJsonObject(seat.text), reader: "claude_seat" };
  const api = await apiCredit(input, process.env);
  if (api.text && usableAnswer(api.text, input)) return { answer: readJsonObject(api.text), reader: "claude_api" };
  return { why: `claude_seat: ${seat.why ?? "unusable"}; claude_api: ${api.why ?? "unusable"}` };
}

function centralDay(at = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

async function main(argv) {
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const outDir = arg("--out-dir") ?? join(homedir(), "Work", "tasks");
  const limit = Number(arg("--limit") ?? 0);
  process.env.AI_RUN_CALLER ??= "open-loops-audit";
  if (!process.env.BOSS_PASSCODE) { console.log("NAMED STOP [NO_PASSCODE] run through npm run -s vault:run"); return 4; }
  let rows;
  try {
    const u = await fetch(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE }) });
    if (!u.ok) throw new Error(`unlock ${u.status}`);
    const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
    const r = await fetch(`${ORIGIN}/api/boss/open-loops`, { headers: { cookie } });
    if (!r.ok) throw new Error(`open-loops ${r.status}`);
    rows = ((await r.json())?.data?.loops ?? []).filter((l) => l.status === "open");
  } catch (e) {
    console.log(`NAMED STOP [BOSS_UNREACHABLE] ${e?.message ?? e}`);
    return 3;
  }
  if (!rows.length) { console.log("NAMED STOP [NO_OPEN_ROWS] Boss OS answered with no open row"); return 2; }
  if (limit > 0) rows = rows.slice(0, limit);
  const openIds = new Set(rows.map((r) => r.id));
  const evidence = await evidenceFor(rows);
  const results = new Map();
  for (const priv of [false, true]) {
    const group = rows.filter((r) => isPrivateLoop(r) === priv);
    // A free reader sees only the other non-private titles; the paid Claude reader may see every title.
    const index = rows.filter((r) => priv || !isPrivateLoop(r)).map((r) => ({ id: r.id, title: r.title }));
    for (let i = 0; i < group.length; i += BATCH) {
      const batch = group.slice(i, i + BATCH);
      const read = await readBatch(batch, evidence, index, priv);
      const labels = read.answer ? checkLabels(read.answer, batch.map((r) => r.id), evidence, openIds) : new Map();
      for (const r of batch) {
        const l = labels.get(r.id) ?? { label: "UNREAD", reason: read.answer ? "the reader left this row out" : `no reader answered (${read.why})` };
        results.set(r.id, { id: r.id, title: r.title, business: r.business, owner: r.owner, section: r.section, reader: read.reader ?? null, ...l });
      }
      console.error(`batch ${priv ? "private" : "plain"} ${i / BATCH + 1}: ${read.answer ? `read by ${read.reader}` : `UNREAD (${read.why})`}`);
    }
  }
  const list = rows.map((r) => results.get(r.id));
  const counts = countLabels(list);
  const day = centralDay();
  mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `open-loops-audit-${day}`);
  writeFileSync(`${base}.json`, JSON.stringify({ day, counts, rows: list }, null, 2));
  writeFileSync(`${base}.md`, renderReport(day, list, counts));
  console.log(`OUTPUT ${list.length - counts.UNREAD} rows_labelled (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}) → ${base}.md`);
  if (counts.UNREAD === list.length) { console.log("NAMED STOP [NOTHING_READ] no model read any row"); return 5; }
  console.log(`DONE open-loops-audit ${day}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
