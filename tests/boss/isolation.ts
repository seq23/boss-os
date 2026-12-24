/**
 * EVERY TEST GETS THE STORAGE IT STARTED WITH BACK. The old pool did this itself (`isolatedStorage`, on by
 * default); the Cloudflare vitest plugin isolates per test FILE only, so the suites, written against a
 * per-test rollback, would read each other's rows. D1, KV and R2 are copied before each test and put back
 * after it. What a file's `beforeAll` seeded is part of the copy; what a `beforeEach` or a test wrote is not.
 *
 * WHEN IT PUTS BACK MATTERS. The old pool rolled back after the test body and before any `afterEach`, so what
 * an `afterEach` wrote stayed. Vitest has no hook of that name, so the restore is added as the LAST
 * `afterEach` of the test's innermost suite: hooks run innermost first and newest first, so it runs before
 * every other one. Imported first by setup.ts, so its `beforeEach` runs before any other.
 *
 * A `describe` HAD A COPY OF ITS OWN TOO: what its tests' `afterEach` wrote lasted to the end of the
 * `describe`, not the file. The copy is taken at its first test and put back when a test outside it starts
 * (no Boss suite seeds storage in a `beforeAll` inside a `describe`; one that did would need it kept).
 *
 * `env` IS NOT A PLAIN OBJECT EITHER: a property set on `Object.create(env)` lands on `env` itself and leaks
 * into the next test. A test that needs other bindings copies it: `{ ...env }`.
 */
import { env } from "cloudflare:test";
import { beforeEach, TestRunner } from "vitest";

const db = env.DB;
const prepare = db.prepare.bind(db);
const batch = db.batch.bind(db);
/*
 * Tests wrap env.DB in a Proxy and call methods through it. D1's methods read private fields now, so the
 * methods are bound to the real database here, once, or a wrapped call throws before it reaches D1.
 */
db.prepare = prepare;
db.batch = batch;
db.exec = db.exec.bind(db);

/*
 * KV's and R2's own methods, kept from before any test can mock one. This restore runs before a file's own
 * `afterEach`, so a test's mock of `env.VAULT.delete` is still in place when it does.
 */
function unmocked<T extends object, K extends keyof T>(binding: T, ...names: K[]): Pick<T, K> {
  const own = names.map((n) => [n, (binding[n] as unknown as (...args: unknown[]) => unknown).bind(binding)]);
  return Object.fromEntries(own) as Pick<T, K>;
}
const sessions = unmocked(env.SESSIONS, "list", "get", "put", "delete");
const vault = unmocked(env.VAULT, "list", "get", "put", "delete");

type Schema = { type: string; name: string; tbl_name: string; sql: string };
type Row = Record<string, unknown>;
type KvEntry = { key: string; bytes: number[]; expiration?: number; metadata?: unknown };
type R2Entry = { key: string; etag: string; bytes: ArrayBuffer; httpMetadata?: R2HTTPMetadata; customMetadata?: Record<string, string> };
type Snapshot = { schema: Schema[]; rows: Map<string, Row[]>; kv: KvEntry[]; r2: R2Entry[] };

const SEQUENCE = "sqlite_sequence";
const ROWID = "__rowid__";
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function readSchema(): Promise<Schema[]> {
  const { results } = await prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid`).all<Schema>();
  return results.filter((o) => !o.name.startsWith("_cf_") && (o.name === SEQUENCE || (o.sql && !o.name.startsWith("sqlite_"))));
}

async function readRows(tables: string[]): Promise<Map<string, Row[]>> {
  if (!tables.length) return new Map();
  const read = await batch<Row>(
    tables.map((t) => prepare(t === SEQUENCE ? `SELECT * FROM ${t}` : `SELECT rowid AS ${ROWID}, * FROM ${quoted(t)} ORDER BY rowid`)),
  );
  return new Map(tables.map((t, i) => [t, read[i]!.results]));
}

const tablesOf = (schema: Schema[]) => new Map(schema.filter((o) => o.type === "table").map((o) => [o.name, o.sql]));

async function readKv(): Promise<KvEntry[]> {
  const out: KvEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await sessions.list({ cursor });
    for (const k of page.keys) {
      const value = await sessions.get(k.name, "arrayBuffer");
      if (value) out.push({ key: k.name, bytes: [...new Uint8Array(value)], expiration: k.expiration, metadata: k.metadata });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

async function listR2(): Promise<R2Object[]> {
  const out: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const page = await vault.list({ cursor });
    out.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

async function snapshot(): Promise<Snapshot> {
  const schema = await readSchema();
  const r2: R2Entry[] = [];
  for (const { key } of await listR2()) {
    const object = await vault.get(key);
    if (object) r2.push({ key, etag: object.etag, bytes: await object.arrayBuffer(), httpMetadata: object.httpMetadata, customMetadata: object.customMetadata });
  }
  return { schema, rows: await readRows([...tablesOf(schema).keys()]), kv: await readKv(), r2 };
}

/** Which tables lose rows when a given table's rows are deleted (ON DELETE CASCADE), read once per file. */
let cascades: Map<string, string[]> | undefined;
async function cascadeChildren(tables: string[]): Promise<Map<string, string[]>> {
  if (cascades) return cascades;
  const found = new Map<string, string[]>();
  const keys = await batch<{ table: string; on_delete: string }>(
    tables.filter((t) => t !== SEQUENCE).map((t) => prepare(`PRAGMA foreign_key_list(${quoted(t)})`)),
  );
  tables.filter((t) => t !== SEQUENCE).forEach((child, i) => {
    for (const k of keys[i]!.results) if (k.on_delete === "CASCADE") found.set(k.table, [...(found.get(k.table) ?? []), child]);
  });
  return (cascades = found);
}

async function restoreDb(before: Snapshot): Promise<void> {
  const now = await readSchema();
  const was = tablesOf(before.schema);
  const is = tablesOf(now);
  const unaltered = [...is.keys()].filter((t) => was.get(t) === is.get(t));
  const rows = await readRows(unaltered);
  const changed = new Set([...was.keys()].filter((t) => was.get(t) !== is.get(t) || !same(rows.get(t), before.rows.get(t))));
  const extraTables = [...is.keys()].filter((t) => !was.has(t));
  const others = (schema: Schema[]) => schema.filter((o) => o.type !== "table");
  const asBefore = (o: Schema) => others(before.schema).some((b) => same(b, o));
  if (!changed.size && !extraTables.length && same(others(now), others(before.schema))) return;

  const children = await cascadeChildren([...was.keys()]);
  for (const t of changed) for (const child of children.get(t) ?? []) changed.add(child);

  /* Triggers come off the tables being rewritten (several refuse UPDATE or DELETE), and go back after. */
  const dropped = new Set([...extraTables, ...[...changed].filter((t) => is.has(t) && is.get(t) !== was.get(t))]);
  const removed = new Set(others(now).filter((o) => !asBefore(o) || (o.type === "trigger" && changed.has(o.tbl_name)) || dropped.has(o.tbl_name)).map((o) => o.name));
  const work: D1PreparedStatement[] = [prepare(`PRAGMA defer_foreign_keys = true`)];
  for (const o of others(now)) {
    if (removed.has(o.name) && !dropped.has(o.tbl_name)) work.push(prepare(`DROP ${o.type.toUpperCase()} IF EXISTS ${quoted(o.name)}`));
  }
  for (const t of dropped) work.push(prepare(`DROP TABLE IF EXISTS ${quoted(t)}`));
  for (const t of changed) if (t !== SEQUENCE && (!is.has(t) || dropped.has(t))) work.push(prepare(was.get(t)!));
  for (const t of changed) if (t !== SEQUENCE && is.has(t) && !dropped.has(t)) work.push(prepare(`DELETE FROM ${quoted(t)}`));
  const insert = (t: string, row: Row) => {
    const columns = Object.keys(row);
    const names = columns.map((c) => (c === ROWID ? "rowid" : quoted(c))).join(", ");
    const values = columns.map((c) => (Array.isArray(row[c]) ? new Uint8Array(row[c] as number[]).buffer : row[c]));
    return prepare(`INSERT INTO ${t === SEQUENCE ? t : quoted(t)} (${names}) VALUES (${columns.map(() => "?").join(", ")})`).bind(...values);
  };
  for (const t of changed) if (t !== SEQUENCE) for (const row of before.rows.get(t) ?? []) work.push(insert(t, row));
  /* Last: every insert above moves an AUTOINCREMENT counter. */
  if (was.has(SEQUENCE)) {
    work.push(prepare(`DELETE FROM ${SEQUENCE}`));
    for (const row of before.rows.get(SEQUENCE) ?? []) work.push(insert(SEQUENCE, row));
  }
  const present = new Set(others(now).filter((o) => !removed.has(o.name)).map((o) => o.name));
  for (const o of others(before.schema)) if (!present.has(o.name)) work.push(prepare(o.sql));
  await batch(work);
}

async function restoreKv(before: KvEntry[]): Promise<void> {
  const now = await readKv();
  if (same(now, before)) return;
  for (const { key } of now) await sessions.delete(key);
  for (const { key, bytes, expiration, metadata } of before) {
    await sessions.put(key, new Uint8Array(bytes).buffer, { expiration, metadata });
  }
}

async function restoreR2(before: R2Entry[]): Promise<void> {
  const now = await listR2();
  const kept = new Set(now.filter((o) => before.some((b) => b.key === o.key && b.etag === o.etag)).map((o) => o.key));
  for (const { key } of now) if (!kept.has(key)) await vault.delete(key);
  for (const { key, bytes, httpMetadata, customMetadata } of before) {
    if (!kept.has(key)) await vault.put(key, bytes, { httpMetadata, customMetadata });
  }
}

let taken: Snapshot | undefined;
async function putBack(): Promise<void> {
  const before = taken;
  taken = undefined;
  if (!before) return;
  await restoreDb(before);
  await restoreKv(before.kv);
  await restoreR2(before.r2);
}

/** The `describe`s the last test sat in, outermost first, each with the storage it started with. */
const frames: { suite: unknown; before: Snapshot }[] = [];
function suitesAround(task: { suite?: unknown }): unknown[] {
  const around: unknown[] = [];
  for (let s = task.suite as { suite?: unknown } | undefined; s; s = s.suite as typeof s) around.unshift(s);
  return around;
}

/** The suites that already carry the restore hook. */
const hooked = new WeakSet<object>();
beforeEach(async ({ task }) => {
  const around = suitesAround(task);
  let stillIn = 0;
  while (stillIn < frames.length && frames[stillIn]?.suite === around[stillIn]) stillIn++;
  const left = frames[stillIn];
  if (left) {
    taken = left.before;
    frames.length = stillIn;
    await putBack();
  }
  const started = await snapshot();
  taken = started;
  for (const suite of around.slice(stillIn)) frames.push({ suite, before: started });

  const innermost = task.suite ?? task.file;
  if (!hooked.has(innermost)) {
    const hooks = TestRunner.getSuiteHooks(innermost);
    if (!hooks) throw new Error("isolation: the suite's hooks could not be read, so storage cannot be rolled back");
    hooks.afterEach.push(putBack);
    hooked.add(innermost);
  }
});
