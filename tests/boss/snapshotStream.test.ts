/**
 * THE NIGHTLY COPY AT PRODUCTION SIZE (4 Dec 2026). Every Boss OS nightly copy from 6 Nov to 3 Dec
 * failed: `brain_revisions` had grown to 70 MB, the snapshot read each table with one `SELECT *`, and
 * D1 refuses any read over 50 MB ("D1 query result exceeded the maximum response size limit"). These
 * tests hold a table far bigger than one read is allowed to be and prove the copy is still whole:
 * read in pages, written to R2 in parts, byte-identical JSON, hash that verifies, and a short or
 * failed write recorded as failed, never complete.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  takeSnapshot, snapshotPageRows, SNAPSHOT_PAGE_BYTES,
} from "../../src/worker/boss/routes/vault";
import type { Env } from "../../src/worker/boss/env";

const ROW_CHARS = 150_000;
const ROWS = 100; // 15 MB in one table: three 5 MiB parts and a dozen reads

/** env.DB, but every read's size is measured, and one table can be made to fail on its Nth read. */
function spyEnv(opts: { failTable?: string; failOnRead?: number } = {}) {
  const seen = { maxReadBytes: 0, reads: 0, tableReads: 0 };
  const wrap = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => new Proxy(stmt, {
    get(target, prop) {
      if (prop === "bind") return (...args: unknown[]) => wrap(target.bind(...args), sql);
      if (prop === "all") {
        return async () => {
          if (opts.failTable && sql.includes(`FROM "${opts.failTable}"`) && sql.includes("__snapshot_rowid")) {
            seen.tableReads++;
            if (seen.tableReads === opts.failOnRead) throw new Error("D1_ERROR: simulated outage mid-copy");
          }
          const r = await target.all();
          seen.reads++;
          seen.maxReadBytes = Math.max(seen.maxReadBytes, JSON.stringify(r.results ?? []).length);
          return r;
        };
      }
      const v = Reflect.get(target, prop);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const db = new Proxy(env.DB, {
    get(target, prop) {
      if (prop === "prepare") return (sql: string) => wrap(target.prepare(sql), sql);
      const v = Reflect.get(target, prop);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { env: { ...env, DB: db } as unknown as Env, seen };
}

async function seedBigTable(): Promise<string> {
  const slug = (await env.DB.prepare(`SELECT slug FROM brains LIMIT 1`).first<{ slug: string }>())!.slug;
  await env.DB.prepare(`DELETE FROM brain_revisions`).run();
  const stmts = [];
  for (let i = 0; i < ROWS; i++) {
    // Distinct, non-ASCII-bearing text so a page boundary or an encoding slip cannot hide.
    const body = `rev ${i} — ` + String.fromCharCode(97 + (i % 26)).repeat(ROW_CHARS);
    stmts.push(env.DB.prepare(`INSERT INTO brain_revisions (id, slug, body_md, changed_at, changed_by, note) VALUES (?,?,?,?,?,?)`)
      .bind(`brv_test_${String(i).padStart(3, "0")}`, slug, body, 1_700_000_000_000 + i, "test", i % 3 ? null : "n"));
  }
  for (let i = 0; i < stmts.length; i += 10) await env.DB.batch(stmts.slice(i, i + 10));
  return slug;
}

async function sha256HexOf(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("the nightly copy at production size", () => {
  it("copies a table far bigger than one read, in pages, through R2 parts, whole and verifiable", async () => {
    await seedBigTable();
    const { env: spied, seen } = spyEnv();
    const snap = await takeSnapshot(spied, "big", { partBytes: 5 * 1024 * 1024 });

    // Never one read anywhere near D1's 50 MB refusal: each page stays inside the planned budget.
    expect(seen.maxReadBytes).toBeLessThanOrEqual(SNAPSHOT_PAGE_BYTES);
    expect(snap.bytes).toBeGreaterThan(ROWS * ROW_CHARS); // the whole table is in the file

    const obj = await env.VAULT.get(snap.r2Key);
    expect(obj).not.toBeNull();
    const buf = await obj!.arrayBuffer();
    expect(buf.byteLength).toBe(snap.bytes);
    expect(await sha256HexOf(buf)).toBe(snap.sha256);

    const text = new TextDecoder().decode(buf);
    const parsed = JSON.parse(text);
    // Canonical JSON, exactly what one JSON.stringify of the whole would have written.
    expect(JSON.stringify(parsed)).toBe(text);
    const revs = parsed.tables.brain_revisions as { id: string; body_md: string; note: string | null }[];
    expect(revs).toHaveLength(ROWS);
    expect(snap.counts.brain_revisions).toBe(ROWS);
    expect(new Set(revs.map((r) => r.id)).size).toBe(ROWS); // no page read twice
    expect(revs[57]!.body_md).toBe(`rev 57 — ` + "f".repeat(ROW_CHARS));
    expect(Object.keys(revs[0]!)).not.toContain("__snapshot_rowid");

    const rec = await env.DB.prepare(`SELECT status, bytes, sha256 FROM vault_snapshots WHERE id = ?`).bind(snap.id).first<{ status: string; bytes: number; sha256: string }>();
    expect(rec).toEqual({ status: "complete", bytes: snap.bytes, sha256: snap.sha256 });
  });

  it("plans pages from the largest row, never zero rows and never more than the cap", () => {
    expect(snapshotPageRows(200_000)).toBe(10);
    expect(snapshotPageRows(0)).toBe(2000);
    expect(snapshotPageRows(50 * 1024 * 1024)).toBe(1);
  });

  it("an outage mid-copy is recorded failed, and no part of the file is left in the bucket", async () => {
    await seedBigTable();
    const before = new Set((await env.VAULT.list({ prefix: "snapshots/" })).objects.map((o) => o.key));
    const { env: spied } = spyEnv({ failTable: "brain_revisions", failOnRead: 6 });
    await expect(takeSnapshot(spied, "outage", { partBytes: 5 * 1024 * 1024 })).rejects.toThrow(/simulated outage/);

    const rec = await env.DB.prepare(`SELECT status, bytes FROM vault_snapshots WHERE label = 'outage'`).first<{ status: string; bytes: number }>();
    expect(rec).toEqual({ status: "failed", bytes: 0 });
    const after = (await env.VAULT.list({ prefix: "snapshots/" })).objects.map((o) => o.key).filter((k) => !before.has(k));
    expect(after).toEqual([]);
    const ev = await env.DB.prepare(`SELECT detail FROM system_events WHERE event = 'snapshot_failed' ORDER BY ts DESC LIMIT 1`).first<{ detail: string }>();
    expect(ev?.detail).toContain("simulated outage");
  });

  it("a 0-byte or short file in the bucket is a failed copy, named, and the short file is removed", async () => {
    await takeSnapshot(env, "control"); // a good copy beside it, so the listing below is not empty by accident
    const shortVault = new Proxy(env.VAULT, {
      get(target, prop) {
        if (prop === "head") return async (key: string) => { const h = await target.head(key); return h ? { ...h, size: 0 } : h; };
        const v = Reflect.get(target, prop);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    await expect(takeSnapshot({ ...env, VAULT: shortVault } as unknown as Env, "short")).rejects.toThrow(/NAMED STOP \[SNAPSHOT_SHORT\]/);
    const rec = await env.DB.prepare(`SELECT id, status, r2_key FROM vault_snapshots WHERE label = 'short'`).first<{ id: string; status: string; r2_key: string | null }>();
    expect(rec).toMatchObject({ status: "failed", r2_key: null });
    const all = (await env.VAULT.list({ prefix: "snapshots/", include: ["customMetadata"] })).objects;
    expect(all.length).toBeGreaterThan(0); // the listing sees the bucket at all
    expect(all.filter((o) => o.customMetadata?.snapshotId === rec!.id)).toEqual([]);
  });
});
