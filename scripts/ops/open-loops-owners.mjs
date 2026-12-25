#!/usr/bin/env node
/**
 * ZORA: EVERY OPEN LOOP HAS A NAMED OWNER (overhaul task 14, 12 Dec 2026; the overhaul page's Zora line "give the
 * 'claude' rows named seats"). Daily 19:47 Central, launchd com.seq.boss-open-loops-owners through duty-run.sh ->
 * duty_open_loops_owners (migration 0411).
 *
 * Open Loops already refuses a row with no owner and lists a row moved back twice, or owned by no seat, under
 * "To repair" (#844). What was left: most rows said only "claude" or "codex", the tool that builds, so nobody on
 * the team answered for them. Each day a model reads every open row still owned by a tool (or by a seat that does
 * not exist) against the working seats' jobs, and the row is given the seat whose job it is, through the one Open
 * Loops writer (PUT /api/boss/open-loops/:id). Never her rows, never a second list, never a keyword deciding.
 *
 * Private rows (brokerage, west-peek-ventures, wkys) are read only on the lanes private text may use, never a free
 * one (isPrivateLoop + PRIVATE_TEXT_READ). A row no reader placed keeps its owner and is counted, never guessed.
 *
 * Rule 0: `OUTPUT <n> rows checked` (every open row looked at). No open row is NAMED STOP [NO_OPEN_ROWS]; rows
 * needing a seat that no model read is NAMED STOP [NOTHING_READ]; the seats unreadable is NAMED STOP [SEATS_UNREAD].
 *
 *   npm run vault:run -- node scripts/ops/open-loops-owners.mjs          # name the owners
 *   npm run vault:run -- node scripts/ops/open-loops-owners.mjs --dry    # print who each row would go to
 */
import { pathToFileURL } from "node:url";
import { HER, OWNER_WORDS } from "../../src/shared/boss/openLoops/openLoops.mjs";
import { isPrivateLoop } from "../../src/shared/boss/openLoops/scope.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";

export const BATCH = 15;
/** Owners that name a tool, not a person who answers for the row. */
export const TOOL_OWNERS = Object.freeze(OWNER_WORDS.filter((o) => o !== HER));

/** Open rows that need a seat: owned by a tool, or by a seat that is not working. Never her rows. Pure. */
export function rowsNeedingSeat(loops, seatIds) {
  const seats = new Set(seatIds);
  return (loops ?? []).filter((l) => l?.status === "open" && l.owner !== HER && (TOOL_OWNERS.includes(l.owner) || !seats.has(l.owner)));
}

/** The seats a row may be given: working, with a job written. Pure. */
export const seatChoices = (employees) => (employees ?? [])
  .filter((e) => e?.id && /^emp_/.test(e.id) && e.lifecycle !== "retired" && e.lifecycle !== "merged" && e.status !== "retired")
  .map((e) => ({ id: e.id, name: e.name, role: e.role ?? "", job: String(e.charter ?? "").replace(/\s+/g, " ").slice(0, 500) }));

export const OWNER_INSTRUCTION = `You assign owners to rows on a founder's Open Loops list (approved work not yet finished).
Each row is owned today by a tool ("claude" or "codex") or by a seat that no longer works, so nobody answers for it.
You are given the working seats: each one's id, name, role and job. For each row, pick the ONE seat whose job this
work most belongs to (the seat that answers for it being finished, even when a tool does the typing). Read the
meaning of the row: what it is about and what finishing it means. Use only the seat ids given. If no seat's job
fits at all, leave the row out of your answer rather than guess.
Answer JSON only: {"owners":[{"id":"<row id>","seat":"<seat id>","why":"<one short sentence>"}]}`;

export const OWNER_JSON = Object.freeze({
  type: "object",
  properties: {
    owners: {
      type: "array",
      items: { type: "object", properties: { id: { type: "string" }, seat: { type: "string" }, why: { type: "string" } }, required: ["id", "seat", "why"] },
    },
  },
  required: ["owners"],
});

/** The answer, held to the rows asked about and the seats given. Anything else is dropped, never trusted. Pure. */
export function checkOwners(answer, rowIds, seatIds) {
  const rows = new Set(rowIds), seats = new Set(seatIds), out = new Map();
  for (const o of Array.isArray(answer?.owners) ? answer.owners : []) {
    if (!rows.has(o?.id) || !seats.has(o?.seat) || out.has(o.id)) continue;
    out.set(o.id, { seat: o.seat, why: String(o.why ?? "").slice(0, 200) });
  }
  return out;
}

/** What one batch sends to a reader. Pure. */
export function batchInput(batch, seats, priv, privateRead) {
  const pick = ({ id, title, finish_line, next_step, business, section }) => ({ id, title, finish_line, next_step, business, section });
  const base = { worker: "danielle", kind: 3, instruction: OWNER_INSTRUCTION, maxOutputTokens: 2500, json: OWNER_JSON, source: JSON.stringify({ seats, rows: batch.map(pick) }) };
  return priv ? { ...base, ...privateRead } : base;
}

/**
 * One pass. deps: `read` (any-model's readAnyModel), `parse` (text -> object or null), `put(id, body)` (the Open
 * Loops writer), `privateRead`. Returns { checked, needing, named: [{id, seat}], unplaced, unread }.
 */
export async function nameOwners({ loops, employees, read, parse, put, privateRead }) {
  const seats = seatChoices(employees);
  if (!seats.length) return { stop: "SEATS_UNREAD" };
  const open = (loops ?? []).filter((l) => l?.status === "open");
  const needing = rowsNeedingSeat(open, seats.map((s) => s.id));
  const out = { checked: open.length, needing: needing.length, named: [], unplaced: 0, unread: 0, readers: new Set() };
  for (const priv of [false, true]) {
    const group = needing.filter((r) => isPrivateLoop(r) === priv);
    for (let i = 0; i < group.length; i += BATCH) {
      const batch = group.slice(i, i + BATCH);
      const r = await read(batchInput(batch, seats, priv, privateRead));
      const answer = r?.status === "ok" ? parse(r.text) : null;
      if (!answer) { out.unread += batch.length; continue; }
      out.readers.add(r.provider ?? "model");
      const owners = checkOwners(answer, batch.map((b) => b.id), seats.map((s) => s.id));
      for (const row of batch) {
        const o = owners.get(row.id);
        if (!o) { out.unplaced += 1; continue; }
        await put(row.id, { owner: o.seat });
        out.named.push({ id: row.id, seat: o.seat, title: row.title });
      }
    }
  }
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const dry = argv.includes("--dry"); // read and print who each row would go to; write nothing
  process.env.AI_RUN_CALLER ??= "open-loops-owners";
  const { bossApi } = await import("./lib/duty-kit.mjs");
  let api, loops, employees;
  try {
    api = await bossApi();
    loops = (await api.get("/open-loops"))?.loops ?? [];
  } catch (e) { console.log(owedLines(null, "rows checked")); console.log(`NAMED STOP [BOSS_UNREACHABLE] ${String(e?.message ?? e).slice(0, 200)}`); return 3; }
  try { employees = await api.get("/employees"); } catch (e) { console.log(owedLines(null, "rows checked")); console.log(`NAMED STOP [SEATS_UNREAD] ${String(e?.message ?? e).slice(0, 200)}`); return 3; }
  if (!loops.some((l) => l.status === "open")) { console.log("NAMED STOP [NO_OPEN_ROWS] Boss OS answered with no open row"); return 2; }
  const { readAnyModel, PRIVATE_TEXT_READ } = await import("./lib/any-model.mjs");
  const { readJsonObject } = await import("../../src/worker/boss/router/types.ts");
  const r = await nameOwners({
    loops, employees, privateRead: PRIVATE_TEXT_READ,
    read: (input) => readAnyModel(input, process.env),
    parse: (t) => { try { return readJsonObject(t); } catch { return null; } },
    put: (id, body) => (dry ? Promise.resolve(null) : api.put(`/open-loops/${encodeURIComponent(id)}`, body)),
  });
  if (r.stop) { console.log(`NAMED STOP [${r.stop}] Boss OS returned no working seat to give a row to`); return 3; }
  for (const n of r.named) console.log(`${dry ? "WOULD NAME" : "NAMED"} ${n.id} -> ${n.seat}: ${String(n.title).slice(0, 80)}`);
  // Owed is every open row; a row no reader answered for was not checked.
  console.log(owedLines(loops.filter((l) => l.status === "open").length, "rows checked"));
  console.log(outputLine(r.checked - r.unread, "rows checked"));
  console.log(`OWNERS ${r.needing} needed a seat: ${r.named.length} named, ${r.unplaced} no seat fits, ${r.unread} not read${r.readers.size ? ` (read by ${[...r.readers].join(", ")})` : ""}`);
  if (r.needing && r.unread === r.needing) { console.log(`NAMED STOP [NOTHING_READ] ${r.needing} rows need a seat and no reader answered; they keep their owner until tomorrow`); return 5; }
  console.log("DONE open-loops-owners");
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
