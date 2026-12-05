#!/usr/bin/env node
/**
 * vault-drill.mjs — RESTORE THE NEWEST BOSS OS NIGHTLY COPY INTO A SCRATCH DATABASE AND COUNT IT BACK.
 *
 * Why (4 Dec 2026): the nightly copy (routes/vault.ts takeSnapshot → R2 `snapshots/…json`) failed every
 * night from 6 Nov to 3 Dec while the monthly restore drill reported "3 of 3 backups proven": the drill
 * never looked at this copy. A backup counts only when a restore from it was tested, so this does the
 * restore, read-only against production:
 *
 *   1. the newest `complete` row of `vault_snapshots` in production (D1, a SELECT);
 *   2. it is no older than --max-age-days (default 2) and at least SNAPSHOT_MIN_BYTES;
 *   3. its file comes down from R2 at exactly the recorded size, and its SHA-256 matches the row;
 *   4. production's schema (`wrangler d1 export --no-data`) is built in a scratch SQLite file, every
 *      table in the copy is loaded into it, and each table's restored COUNT(*) equals both the file's
 *      rows and the counts the snapshot recorded when it was taken;
 *   5. five key tables are compared with production's live counts: none restored empty when production
 *      has rows, none below 75% of production (a day's growth is far less).
 *
 * Usage (on her Mac, through the vault so wrangler is signed in):
 *   npm run -s vault:run -- node scripts/backup/vault-drill.mjs [--scratch <dir>] [--max-age-days 2]
 * Offline (tests): --file <snapshot.json> --row <row.json> --schema <schema.sql> [--live <counts.json>]
 *
 * Rule 0: prints `OUTPUT vault copy <day> restored: <t> tables, <r> rows, <MB> MB`; exit 0 only on a pass.
 * Exit 1 NAMED STOP [VAULT_DRILL_FAILED] <why> (the copy is broken); exit 2 NAMED STOP [VAULT_DRILL_UNREAD]
 * (production, R2 or the schema could not be read: unknown, never a pass). The scratch folder is removed.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

// Loaded at run time: the test bundler does not yet know `node:sqlite` is built in.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

export const MIN_BYTES = 1024; // src/worker/boss/cron/cadence.ts SNAPSHOT_MIN_BYTES
export const KEY_TABLES = ["standing_duties", "employees", "owner_open_loops", "tasks", "audit_log"];
export const LIVE_FLOOR = 0.75;
const BUCKET = "boss-os-documents";

class Unread extends Error {}

/**
 * The drill itself, on files already on disk. Pure apart from the scratch SQLite file it writes.
 * Returns { ok, problems, tables, rows, bytes, day, keys }.
 */
export function drillSnapshot({ file, row, schemaSql, live = null, now = Date.now(), maxAgeDays = 2, dbPath = ":memory:" }) {
  const problems = [];
  const day = new Date(Number(row.ts)).toISOString().slice(0, 10);
  if (row.status !== "complete") problems.push(`the newest row is ${row.status}, not complete`);
  if (now - Number(row.ts) > maxAgeDays * 86_400_000) problems.push(`the newest complete copy is from ${day}, older than ${maxAgeDays} days`);
  if (!(Number(row.bytes) >= MIN_BYTES)) problems.push(`the row records ${row.bytes} bytes (floor ${MIN_BYTES})`);
  if (!existsSync(file)) return { ok: false, problems: [...problems, "the file is not in the vault bucket"], tables: 0, rows: 0, bytes: 0, day, keys: [] };
  const size = statSync(file).size;
  if (size !== Number(row.bytes)) problems.push(`the file is ${size} bytes; the row says ${row.bytes}`);
  if (size < MIN_BYTES) return { ok: false, problems: [...problems, `the file is ${size} bytes`], tables: 0, rows: 0, bytes: size, day, keys: [] };
  const buf = readFileSync(file);
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== row.sha256) problems.push(`SHA-256 ${sha.slice(0, 12)}… does not match the row's ${String(row.sha256).slice(0, 12)}…`);

  let snap;
  try { snap = JSON.parse(buf.toString("utf8")); } catch (e) { return { ok: false, problems: [...problems, `the file is not JSON (${e.message})`], tables: 0, rows: 0, bytes: size, day, keys: [] }; }
  const tables = snap?.tables && typeof snap.tables === "object" ? snap.tables : null;
  if (!tables || !Object.keys(tables).length) return { ok: false, problems: [...problems, "the file holds no tables"], tables: 0, rows: 0, bytes: size, day, keys: [] };
  let recorded = {};
  try { recorded = JSON.parse(row.table_counts ?? "{}"); } catch { problems.push("the row's table counts are unreadable"); }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec(schemaSql);
  // A scratch rebuild: triggers that guard the live system (append-only, audit) must not alter a load.
  for (const { name } of db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger'`).all()) db.exec(`DROP TRIGGER "${name.replace(/"/g, '""')}"`);
  const known = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name));

  let rows = 0;
  db.exec("BEGIN");
  for (const [t, list] of Object.entries(tables)) {
    if (!known.has(t)) { problems.push(`${t} is in the copy but not in production's schema`); continue; }
    if (!Array.isArray(list)) { problems.push(`${t} is not a list of rows`); continue; }
    const q = (n) => `"${n.replace(/"/g, '""')}"`;
    for (const r of list) {
      const cols = Object.keys(r);
      const vals = cols.map((c) => (r[c] !== null && typeof r[c] === "object" ? JSON.stringify(r[c]) : r[c]));
      db.prepare(`INSERT INTO ${q(t)} (${cols.map(q).join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...vals);
    }
    const n = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${q(t)}`).get().n);
    if (n !== list.length) problems.push(`${t}: ${n} rows restored, ${list.length} in the file`);
    if (t in recorded && Number(recorded[t]) !== n) problems.push(`${t}: ${n} rows restored, ${recorded[t]} recorded when the copy was taken`);
    rows += n;
  }
  db.exec("COMMIT");
  for (const t of Object.keys(recorded)) if (!(t in tables)) problems.push(`${t} was recorded but is not in the file`);

  const keys = [];
  for (const t of KEY_TABLES) {
    const restored = t in tables ? Number(db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n) : null;
    const prod = live ? (live[t] ?? null) : null;
    keys.push({ table: t, restored, live: prod });
    if (restored === null) { problems.push(`key table ${t} is not in the copy`); continue; }
    if (prod !== null && prod > 0 && restored === 0) problems.push(`key table ${t} restored empty; production has ${prod}`);
    else if (prod !== null && restored < prod * LIVE_FLOOR) problems.push(`key table ${t}: ${restored} restored, production has ${prod}`);
  }
  db.close();
  return { ok: problems.length === 0, problems, tables: Object.keys(tables).length, rows, bytes: size, day, keys };
}

// ─── Reading production (her Mac, through the vault) ──────────────────────────────────────────────

function wrangler(args, { cwd } = {}) {
  try {
    return execFileSync("npx", ["wrangler", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
  } catch (e) {
    // Only the first line: wrangler's signed links and account ids stay out of the log.
    throw new Unread(`wrangler ${args.slice(0, 3).join(" ")} failed: ${String(e.stderr || e.message).split("\n").find((l) => /error|✘/i.test(l)) ?? "no error line"}`.slice(0, 300));
  }
}
function d1(sql) {
  const out = wrangler(["d1", "execute", "WP_OS_DB", "--env", "production", "--remote", "--json", "--command", sql]);
  try { return JSON.parse(out.slice(out.indexOf("[")))[0].results; } catch { throw new Unread("production's answer was not JSON"); }
}

function parseArgs(argv) {
  const at = (f) => { const i = argv.indexOf(f); return i === -1 ? null : argv[i + 1] ?? null; };
  return { file: at("--file"), row: at("--row"), schema: at("--schema"), live: at("--live"), scratch: at("--scratch"), maxAgeDays: Number(at("--max-age-days") ?? 2) };
}

export function main(argv = process.argv.slice(2)) {
  const a = parseArgs(argv);
  const scratch = a.scratch ?? mkdtempSync(path.join(tmpdir(), "vault-drill-"));
  mkdirSync(scratch, { recursive: true });
  try {
    let input;
    if (a.file || a.row || a.schema) {
      if (!a.file || !a.row || !a.schema) throw new Unread("--file, --row and --schema go together");
      input = { file: a.file, row: JSON.parse(readFileSync(a.row, "utf8")), schemaSql: readFileSync(a.schema, "utf8"), live: a.live ? JSON.parse(readFileSync(a.live, "utf8")) : null };
    } else {
      const [row] = d1(`SELECT id, ts, label, r2_key, bytes, sha256, table_counts, status FROM vault_snapshots WHERE status = 'complete' AND r2_key IS NOT NULL ORDER BY ts DESC LIMIT 1`);
      if (!row) {
        console.log("NAMED STOP [VAULT_DRILL_FAILED] production holds no complete nightly copy");
        return 1;
      }
      const file = path.join(scratch, "snapshot.json");
      try { wrangler(["r2", "object", "get", `${BUCKET}/${row.r2_key}`, "--remote", "--file", file]); } catch (e) {
        if (!/not found|does not exist|NoSuchKey|404/i.test(e.message)) throw e;
      }
      const schemaFile = path.join(scratch, "schema.sql");
      wrangler(["d1", "export", "WP_OS_DB", "--env", "production", "--remote", "--no-data", "--output", schemaFile]);
      const counts = d1(`SELECT ${KEY_TABLES.map((t) => `(SELECT COUNT(*) FROM "${t}") AS "${t}"`).join(", ")}`)[0];
      input = { file, row, schemaSql: readFileSync(schemaFile, "utf8"), live: counts };
    }
    const r = drillSnapshot({ ...input, maxAgeDays: a.maxAgeDays, dbPath: path.join(scratch, "restore.sqlite") });
    for (const k of r.keys) console.log(`  ${k.table}: ${k.restored ?? "missing"} restored, ${k.live ?? "not read"} in production`);
    if (!r.ok) {
      console.log(`NAMED STOP [VAULT_DRILL_FAILED] copy of ${r.day}: ${r.problems.slice(0, 5).join("; ")}${r.problems.length > 5 ? ` (+${r.problems.length - 5} more)` : ""}`);
      return 1;
    }
    console.log(`OUTPUT vault copy ${r.day} restored: ${r.tables} tables, ${r.rows} rows, ${(r.bytes / 1e6).toFixed(1)} MB`);
    return 0;
  } catch (e) {
    console.log(`NAMED STOP [VAULT_DRILL_UNREAD] ${e instanceof Unread ? e.message : `the drill could not run: ${e.message}`}`);
    return 2;
  } finally {
    if (!a.scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
