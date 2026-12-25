/**
 * THE MAC'S SIDE OF THE MODEL LEDGER (model plan draft 3; "claude api fallback is last resort but cap it").
 *
 * Boss OS holds the ledger (D1, /api/boss/model-ledger). This file is how the Mac's paths reach it:
 *   - any-model.mjs  gates before its claude_api lane and writes each use (`macLedger(env).gate()` / `.spend()`);
 *   - ai-run and talk spend on the API only through `npm run vault:run -- ai-run --credit-child …`, which the vault
 *     refuses at the cap (scripts/vault/credit-gate.mjs); their spend is the usage log's claude-credit lines
 *     (`engine=claude-credit … cost_usd=…`), posted by `syncLedger` with an id per line, so a line is counted once
 *     however often it is posted;
 *   - Toni's risk watch runs `syncLedger` daily, so the log's spend reaches the warn line even on a quiet day.
 *
 * OFFLINE (Boss OS unreachable): a spend or call is queued in ~/.boss-os/model-ledger/queue.jsonl and posted by the
 * next sync. The gate then reads the last total Boss OS gave (kept in state.json) plus everything not yet posted;
 * a total older than OFFLINE_TRUST_MS, from another month, or never read refuses: never open.
 */
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  OFFLINE_TRUST_MS, aiRunLineCents, aiRunLineLane, capDecision, ledgerMonth, parseAiRunLine,
} from "../../../src/shared/models/ledger.mjs";
import { bossApi } from "./duty-kit.mjs";

const BATCH = 200;
const API_TIMEOUT_MS = 15_000;
/** The queue's lock (a directory: mkdir is atomic): waited for this long, and broken when older than LOCK_STALE_MS. */
const LOCK_WAIT_MS = 2_000;
const LOCK_STALE_MS = 30_000;
const SLEEP = new Int32Array(new SharedArrayBuffer(4));

export function ledgerPaths(env = process.env) {
  const dir = env.BOSS_MODEL_LEDGER_DIR || join(homedir(), ".boss-os", "model-ledger");
  return {
    dir, state: join(dir, "state.json"), queue: join(dir, "queue.jsonl"),
    aiRunLog: env.AI_RUN_LOG || join(homedir(), "Library", "Logs", "ai-run.log"),
    // One line per sync and per gate: what was posted and what the gate decided (counts and cents, no secrets).
    log: env.MODEL_LEDGER_LOG || join(homedir(), "Library", "Logs", "model-ledger.log"),
  };
}

function readJson(file, fallback) { try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback; } catch { return fallback; } }
function writeJson(file, obj) { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(obj)); renameSync(tmp, file); }
function readQueue(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

/** A name the ledger accepts (letters, digits, ._:/ -), at most 80 characters, or null. */
const shortName = (v) => { const t = String(v ?? "").replace(/[^A-Za-z0-9._:\/ -]/g, "-").slice(0, 80); return t || null; };
const lineId = (line) => `airun:${createHash("sha256").update(line).digest("hex").slice(0, 32)}`;

/**
 * Spend and call rows from the usage log's lines from `since` (ms) on, less the lines in `seen` (ids of lines AT
 * `since` already posted). ai-run logs to the second, so a line written in the same second as the last posted one is
 * new, never skipped. Returns `last` (the newest line's time) and `lastIds` (the ids posted at it). Pure.
 */
export function aiRunRows(text, since = 0, seen = []) {
  const done = new Set(seen);
  const spend = [], calls = [];
  let last = since, lastIds = [...done];
  for (const line of String(text ?? "").split("\n")) {
    const p = parseAiRunLine(line);
    if (!p || p.at < since) continue;
    const id = lineId(line);
    if (p.at === since && done.has(id)) continue;
    if (p.at > last) { last = p.at; lastIds = []; }
    if (p.at === last && !lastIds.includes(id)) lastIds.push(id);
    const source = p.fields.caller === "talk" ? "talk" : "ai-run";
    const cost = aiRunLineCents(p.fields);
    if (cost) spend.push({ id, at: p.at, source, caller: shortName(p.fields.caller), kind: shortName(p.fields.kind ?? p.fields.role), model: null, cents: cost.cents, costKnown: cost.known });
    const lane = aiRunLineLane(p.fields);
    // A lane ai-run skipped made no call and is not counted: on its own usage read ("skipped, not called") or in a
    // cached cooldown ("skipped without calling Claude / Codex / agy / West Peek's Claude").
    if (lane && p.fields.exit === "0" && !/\bnot called\b|\bwithout calling\b/.test(p.fields.why ?? "")) calls.push({ id: `${id}:c`, at: p.at, lane, kind: shortName(p.fields.kind ?? p.fields.role) ?? "unknown", source });
  }
  return { spend, calls, last, lastIds };
}

const withTimeout = (f) => (u, o = {}) => f(u, { ...o, signal: AbortSignal.timeout(API_TIMEOUT_MS) });

/**
 * The Mac's ledger. `deps` replaces the API, the paths and the clock for tests. Never reaches the network in a test
 * run unless the test hands in its own `api`.
 */
export function macLedger(env = process.env, deps = {}) {
  const paths = deps.paths ?? ledgerPaths(env);
  const now = deps.now ?? Date.now;
  const testing = !!(process.env.VITEST || env.VITEST);
  // A test that hands in neither an API nor paths gets an inert ledger: nothing leaves the test, nothing is written.
  if (testing && !deps.api && !deps.paths) {
    const refused = capDecision({ totalCents: null, enforced: true });
    return { gate: async () => ({ ...refused, totalCents: null, enforced: true, from: "none" }), spend: async () => "dropped", call: async () => "dropped", sync: async () => ({ spend: 0, calls: 0 }), pendingCents: () => 0, paths };
  }
  let apiP = null;
  // A failed sign-in is not kept: the next gate or spend tries Boss OS again.
  const api = () => (apiP ??= (deps.api ? Promise.resolve(deps.api)
    : testing ? Promise.reject(new Error("no Boss OS in a test run"))
      : bossApi(withTimeout(fetch), env)).catch((e) => { apiP = null; throw e; }));
  const state = () => readJson(paths.state, {});
  const save = (patch) => { mkdirSync(paths.dir, { recursive: true }); writeJson(paths.state, { ...state(), ...patch }); };
  /**
   * The queue's lock, so a sync's rewrite never drops a row another process appends meanwhile. Returns whether it is
   * held; a lock older than LOCK_STALE_MS (a process that died holding it) is broken.
   */
  const lockPath = `${paths.queue}.lock`;
  const lock = () => {
    mkdirSync(paths.dir, { recursive: true });
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try { mkdirSync(lockPath); return true; } catch (e) { if (e?.code !== "EEXIST") return false; }
      try { if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) { rmSync(lockPath, { recursive: true, force: true }); continue; } } catch { continue; }
      if (Date.now() >= until) return false;
      Atomics.wait(SLEEP, 0, 0, 20);
    }
  };
  const unlock = () => { try { rmSync(lockPath, { recursive: true, force: true }); } catch { /* gone already */ } };
  // An append waits for the lock, and appends anyway when it cannot get it: a spend row is never dropped.
  const queue = (entry) => { const held = lock(); try { appendFileSync(paths.queue, `${JSON.stringify(entry)}\n`); } finally { if (held) unlock(); } };
  const note = (line) => { try { appendFileSync(paths.log ?? join(paths.dir, "model-ledger.log"), `${new Date(now()).toISOString()}\t${line}\n`); } catch { /* a log line never fails the ledger */ } };
  const logText = () => { try { return existsSync(paths.aiRunLog) ? readFileSync(paths.aiRunLog, "utf8") : ""; } catch { return ""; } };

  /** Spend in Boss OS's hands not yet: queued rows and log lines past the sync cursor, this month. */
  const pendingCents = () => {
    const month = ledgerMonth(now());
    const queued = readQueue(paths.queue).filter((e) => e.type === "spend").map((e) => e.row);
    const s = state();
    const logged = aiRunRows(logText(), Number(s.aiRunSyncedThrough) || 0, s.aiRunSyncedIds ?? []).spend;
    return [...queued, ...logged].filter((r) => ledgerMonth(r.at) === month).reduce((s, r) => s + Number(r.cents || 0), 0);
  };

  /** Post the queue and the usage log's new lines. Returns counts; throws when Boss OS cannot be reached. */
  async function sync() {
    const a = await api();
    const entries = readQueue(paths.queue);
    const s = state();
    const fromLog = aiRunRows(logText(), Number(s.aiRunSyncedThrough) || 0, s.aiRunSyncedIds ?? []);
    const spend = [...entries.filter((e) => e.type === "spend").map((e) => e.row), ...fromLog.spend];
    const calls = [...entries.filter((e) => e.type === "call").map((e) => e.row), ...fromLog.calls];
    for (let i = 0; i < spend.length; i += BATCH) await a.post("/model-ledger/claude-api/spend", { rows: spend.slice(i, i + BATCH) });
    for (let i = 0; i < calls.length; i += BATCH) await a.post("/model-ledger/calls", { rows: calls.slice(i, i + BATCH) });
    // Only the entries this sync posted are cleared, by content, under the lock: a row queued during the posts, or
    // one left by an overlapping sync, stays. Without the lock nothing is rewritten: a row posted twice counts once.
    if (lock()) {
      try {
        const posted = new Map();
        for (const e of entries) { const k = JSON.stringify(e); posted.set(k, (posted.get(k) ?? 0) + 1); }
        const keep = readQueue(paths.queue).filter((e) => { const k = JSON.stringify(e); const n = posted.get(k) ?? 0; if (n) posted.set(k, n - 1); return !n; });
        writeFileSync(paths.queue, keep.map((e) => `${JSON.stringify(e)}\n`).join(""));
        save({ aiRunSyncedThrough: fromLog.last, aiRunSyncedIds: fromLog.lastIds });
      } finally { unlock(); }
    }
    note(`sync posted spend=${spend.length} calls=${calls.length}`);
    return { spend: spend.length, calls: calls.length };
  }

  /** May a claude_api call go out now? `{ allow, stop, line, totalCents, enforced, from }`. Never throws. */
  async function gate() {
    try {
      const a = await api();
      await sync().catch(() => undefined); // a failed post still lets the gate count what is pending
      const g = await a.get("/model-ledger/claude-api");
      const total = typeof g?.totalCents === "number" ? g.totalCents : null;
      const cap = { stopCents: Number.isFinite(g?.stopCents) ? g.stopCents : undefined, warnCents: Number.isFinite(g?.warnCents) ? g.warnCents : undefined };
      const creditOut = g?.creditOut === true;
      if (total !== null) save({ gate: { at: now(), month: g.month, totalCents: total, enforced: g.enforced === true, creditOut, ...cap } });
      // Boss OS's own no (a credit-out key, a pool stop) stands even when the Mac's count would say yes.
      if (g?.allow === false) {
        const stop = typeof g?.stop === "string" && g.stop ? g.stop : "CLAUDE_API_REFUSED";
        note(`gate from=boss-os allow=false stop=${stop} total_cents=${total}`);
        return { allow: false, warn: total !== null && Number.isFinite(cap.warnCents) && total >= cap.warnCents, key: "seq", stop, line: String(g.line ?? `NAMED STOP [${stop}] Boss OS said no`), totalCents: total, enforced: g?.enforced === true, from: "boss-os" };
      }
      const d = capDecision({ totalCents: total === null ? null : total + pendingCents(), enforced: g?.enforced === true, creditOut, ...cap });
      note(`gate from=boss-os allow=${d.allow} total_cents=${total} enforced=${g?.enforced === true}`);
      return { ...d, totalCents: total, enforced: g?.enforced === true, from: "boss-os" };
    } catch (e) {
      const c = state().gate;
      const fresh = c && c.month === ledgerMonth(now()) && now() - Number(c.at) <= OFFLINE_TRUST_MS && typeof c.totalCents === "number";
      if (!fresh) {
        const d = capDecision({ totalCents: null, enforced: true });
        note(`gate from=none allow=false stop=${d.stop}`);
        return { ...d, line: `${d.line} (Boss OS unreachable: ${String(e?.message ?? e).slice(0, 80)}; no total from the last 6 hours)`, totalCents: null, enforced: true, from: "none" };
      }
      const d = capDecision({ totalCents: c.totalCents + pendingCents(), enforced: c.enforced, creditOut: c.creditOut === true, stopCents: Number.isFinite(c.stopCents) ? c.stopCents : undefined, warnCents: Number.isFinite(c.warnCents) ? c.warnCents : undefined });
      note(`gate from=last-known allow=${d.allow} total_cents=${c.totalCents} enforced=${c.enforced}`);
      return { ...d, totalCents: c.totalCents, enforced: c.enforced, from: "last-known" };
    }
  }

  /** Write one spend row; queued when Boss OS cannot take it. Never throws. */
  async function spend(row) {
    const r = { id: row.id ?? `mac:${randomUUID()}`, at: row.at ?? now(), ...row };
    try { await (await api()).post("/model-ledger/claude-api/spend", { rows: [r] }); return "posted"; } catch { queue({ type: "spend", row: r }); return "queued"; }
  }

  /** Count one answered call by lane and kind; queued when Boss OS cannot take it. Never throws. */
  async function call(row) {
    const r = { id: row.id ?? `mac:${randomUUID()}`, at: row.at ?? now(), ...row };
    try { await (await api()).post("/model-ledger/calls", { rows: [r] }); return "posted"; } catch { queue({ type: "call", row: r }); return "queued"; }
  }

  return { gate, spend, call, sync, pendingCents, paths };
}
