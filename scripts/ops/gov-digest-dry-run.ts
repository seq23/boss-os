/**
 * GOV DIGEST DRY RUN: the real tick (runGovDigest) against the LIVE public feeds (SAM.gov when a key is
 * set, NYC City Record, USAspending) and the real free-Gemini writer, on a throwaway in-memory database
 * with one sample bidder record. Prints every email it would send. Sends nothing: there is no sender
 * here, only the gov_outbox rows the errand-reminders tick would pick up.
 *
 *   npm run -s vault:run -- npx vite-node scripts/ops/gov-digest-dry-run.ts [--at 2026-12-14T13:30:00Z] [--no-write]
 *
 * The sample record is invented (public repo): a Memphis janitorial business and a NYC goods supplier.
 */
import { layoutEmail } from "../../src/shared/boss/mail/plain.mjs";
import { readFileSync } from "node:fs";
import { runGovDigest, depsFor } from "../../src/worker/boss/gov/run";

// Vite does not know node:sqlite yet, so it is loaded from Node itself.
const { DatabaseSync } = (process as any).getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = InstanceType<typeof DatabaseSync>;

/** The slice of D1 the gov code uses, over node:sqlite. */
function d1(db: DatabaseSync) {
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async <T>() => (db.prepare(sql).get(...(args as any[])) as T) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...(args as any[])) as T[] }),
    run: async () => { const r = db.prepare(sql).run(...(args as any[])); return { meta: { changes: Number(r.changes) } }; },
  });
  return { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => Promise.all(s.map((x) => x.run())), exec: async (sql: string) => db.exec(sql) };
}

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const now = arg("--at") ? Date.parse(arg("--at")!) : Date.now();
const db = new DatabaseSync(":memory:");
db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER); CREATE TABLE data_policy (entity TEXT PRIMARY KEY, subsystem TEXT, residency TEXT, ai_processing TEXT, reason TEXT);
CREATE TABLE schema_version (migration TEXT PRIMARY KEY); CREATE TABLE audit_log (id TEXT, ts TEXT, actor TEXT, lane TEXT, entity_type TEXT, entity_id TEXT, action TEXT, detail TEXT);`);
db.exec(readFileSync(new URL("../../migrations/0413_boss_gov_digest.sql", import.meta.url), "utf8"));
const sample = [
  ["sample_mem", "sequoia", "Sample Memphis Cleaning Co", { naics: ["561720", "561730"], metros: ["memphis", "remote"], small: true, selfPerform: true, registrations: { sam: { activeThrough: null } } }],
  ["sample_nyc", "sequoia", "Sample NYC Supply Co", { categories: ["Goods"], metros: ["nyc"], small: true, selfPerform: true }],
] as const;
for (const [id, lane, name, facts] of sample) db.prepare(`INSERT INTO gov_entities (id, lane, name, facts_json, updated_at) VALUES (?,?,?,?,0)`).run(id, lane, name, JSON.stringify(facts));

const env = { ...process.env, DB: d1(db) } as any;
const deps = depsFor(env);
if (process.argv.includes("--no-write")) deps.write = async () => ({ ok: false, stop: "WAITING_FREE_ALLOWANCE", why: "dry run without a model" });
const r = await runGovDigest(env, now, deps);
console.log(`DRY RUN at ${new Date(now).toISOString()}: ${JSON.stringify({ ran: r.ran, scan: (r as any).scan, sent: (r as any).digest?.sent, waiting: (r as any).digest?.waiting })}`);
for (const row of db.prepare(`SELECT kind, lane, subject, body FROM gov_outbox ORDER BY lane`).all() as any[]) {
  console.log(`\n=== WOULD SEND (${row.kind}, lane ${row.lane}) ===\nSubject: ${row.subject}\n\n${layoutEmail({ who: "Camille", subject: row.subject, ...JSON.parse(row.body) }).text}`);
}
const items = (db.prepare(`SELECT COUNT(*) AS n FROM gov_items`).get() as any).n;
console.log(`\nOUTPUT ${items} notices read; 0 emails sent (dry run)`);
