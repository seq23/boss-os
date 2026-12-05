/**
 * The Boss OS nightly copy's restore drill (scripts/backup/vault-drill.mjs, 4 Dec 2026): a copy counts
 * only when it restores into a scratch database with every table's rows counted back. Each broken shape
 * the copy failed in (missing, 0 bytes, short, wrong hash, rows lost, old) must fail the drill.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, truncateSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { drillSnapshot, main, KEY_TABLES } from "../scripts/backup/vault-drill.mjs";

const SCHEMA = [
  ...KEY_TABLES.map((t: string) => `CREATE TABLE ${t} (id TEXT PRIMARY KEY, body TEXT, n INTEGER);`),
  "CREATE TABLE brain_revisions (id TEXT PRIMARY KEY, body_md TEXT NOT NULL);",
  // A guard that would corrupt a faithful load if it were left on.
  "CREATE TABLE audit_shadow (id TEXT); CREATE TRIGGER tasks_shadow AFTER INSERT ON tasks BEGIN INSERT INTO tasks (id) VALUES (NEW.id || '-x'); END;",
].join("\n");

let dirs: string[] = [];
afterEach(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = []; });

function fixture(opts: { mutateFile?: (f: string) => void; mutateRow?: (r: any) => void; drop?: string } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "vault-drill-test-")); dirs.push(dir);
  const tables: Record<string, unknown[]> = {};
  for (const t of KEY_TABLES) tables[t] = Array.from({ length: 30 }, (_, i) => ({ id: `${t}_${i}`, body: `row ${i} é`, n: i }));
  tables.brain_revisions = Array.from({ length: 5 }, (_, i) => ({ id: `brv_${i}`, body_md: "x".repeat(2000) }));
  const counts = Object.fromEntries(Object.entries(tables).map(([t, l]) => [t, l.length]));
  if (opts.drop) tables[opts.drop] = (tables[opts.drop] as unknown[]).slice(1);
  const text = JSON.stringify({ snapshot_version: 2, ts: Date.now(), domain: "cloud", excluded_local_only: [], tables });
  const file = path.join(dir, "snap.json");
  writeFileSync(file, text);
  const row: any = { id: "snp_t", ts: Date.now() - 3600_000, status: "complete", bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), table_counts: JSON.stringify(counts) };
  opts.mutateFile?.(file);
  opts.mutateRow?.(row);
  const live = Object.fromEntries(KEY_TABLES.map((t: string) => [t, 31]));
  return { dir, file, row, live };
}

describe("the nightly copy's restore drill", () => {
  it("restores a good copy into scratch SQLite with every table counted back", () => {
    const f = fixture();
    const r = drillSnapshot({ file: f.file, row: f.row, schemaSql: SCHEMA, live: f.live });
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.tables).toBe(6);
    expect(r.rows).toBe(5 * 30 + 5);
    expect(r.keys.find((k: any) => k.table === "tasks")).toEqual({ table: "tasks", restored: 30, live: 31 });
  });

  it.each([
    ["the file is missing", { mutateFile: (f: string) => rmSync(f) }, /not in the vault bucket/],
    ["the file is 0 bytes", { mutateFile: (f: string) => truncateSync(f, 0) }, /0 bytes/],
    ["the file is short", { mutateFile: (f: string) => truncateSync(f, 5000) }, /bytes; the row says/],
    ["the hash does not match", { mutateRow: (r: any) => { r.sha256 = "0".repeat(64); } }, /does not match/],
    ["rows were lost from the file", { drop: "audit_log" }, /audit_log: 29 rows restored, 30 recorded/],
    ["the newest copy is a week old", { mutateRow: (r: any) => { r.ts = Date.now() - 7 * 86_400_000; } }, /older than 2 days/],
    ["the row records 0 bytes", { mutateRow: (r: any) => { r.bytes = 0; } }, /records 0 bytes/],
  ])("fails when %s", (_why, opts, msg) => {
    const f = fixture(opts as any);
    const r = drillSnapshot({ file: f.file, row: f.row, schemaSql: SCHEMA, live: f.live });
    expect(r.ok).toBe(false);
    expect(r.problems.join("; ")).toMatch(msg);
  });

  it("fails when a key table restores far below production", () => {
    const f = fixture();
    const r = drillSnapshot({ file: f.file, row: f.row, schemaSql: SCHEMA, live: { ...f.live, tasks: 400 } });
    expect(r.ok).toBe(false);
    expect(r.problems.join("; ")).toMatch(/key table tasks: 30 restored, production has 400/);
  });

  it("the command exits 0 with an OUTPUT line on a pass, 1 on a broken copy, 2 when it cannot read", () => {
    const f = fixture();
    writeFileSync(path.join(f.dir, "row.json"), JSON.stringify(f.row));
    writeFileSync(path.join(f.dir, "schema.sql"), SCHEMA);
    const args = ["--file", f.file, "--row", path.join(f.dir, "row.json"), "--schema", path.join(f.dir, "schema.sql"), "--scratch", path.join(f.dir, "s")];
    expect(main(args)).toBe(0);
    truncateSync(f.file, 0);
    expect(main(args)).toBe(1);
    expect(main(["--file", f.file])).toBe(2);
  });
});
