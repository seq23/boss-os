/**
 * THE NIGHTLY COPY IS READ BACK THE WAY IT IS WRITTEN: STREAMED (4 Dec 2026). #685 made the copy
 * stream to R2 because the database outgrew one D1 read; the verify button, the restore drill and the
 * restore route still read the whole ~140 MB file into a 128 MB Worker with `obj.text()` and
 * `JSON.parse`. These tests hold the streamed scan to what a full parse says, on awkward input cut
 * into awkward chunks, and hold verify, drill and restore to the copy's real size.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { takeSnapshot, scanSnapshotStream, MAX_RESTORE_BYTES } from "../../src/worker/boss/routes/vault";
import { apiJson } from "./helpers";

const post = (path: string, body?: unknown) => apiJson(path, { method: "POST", body: body ?? {} });

/** A stream of `text` cut into chunks of `size` bytes, so a token can straddle any boundary. */
function chunked(text: string | Uint8Array, size: number): ReadableStream<Uint8Array> {
  const bytes = typeof text === "string" ? new TextEncoder().encode(text) : text;
  let at = 0;
  return new ReadableStream({
    pull(ctrl) {
      if (at >= bytes.length) return ctrl.close();
      ctrl.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

async function sha(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function seedBigTable(rows = 60, chars = 150_000): Promise<void> {
  const slug = (await env.DB.prepare(`SELECT slug FROM brains LIMIT 1`).first<{ slug: string }>())!.slug;
  await env.DB.prepare(`DELETE FROM brain_revisions`).run();
  const stmts = [];
  for (let i = 0; i < rows; i++) {
    stmts.push(env.DB.prepare(`INSERT INTO brain_revisions (id, slug, body_md, changed_at, changed_by, note) VALUES (?,?,?,?,?,?)`)
      .bind(`brv_rb_${String(i).padStart(3, "0")}`, slug, `rev ${i} — {"[` + "x".repeat(chars), 1_700_000_000_000 + i, "test", null));
  }
  for (let i = 0; i < stmts.length; i += 10) await env.DB.batch(stmts.slice(i, i + 10));
}

const AWKWARD = JSON.stringify({
  snapshot_version: 2,
  version: "1.2.3",
  ts: 1764892800123,
  domain: "cloud",
  excluded_local_only: ["coach_sessions", "odd \"name\" ✓"],
  tables: {
    plain: [{ id: 1, v: "a" }, { id: 2, v: null }],
    empty: [],
    tricky: [
      { id: "t1", text: "brackets in text: ] } [ { and a quote \" and a backslash \\", nested: { a: [1, [2, { b: "]" }]] } },
      { id: "t2", text: "emoji 🌙 and accents é ü and \\u escapes \u0001", arr: [] },
      { id: "t3", n: -12.5e3, ok: true, no: false },
    ],
    "name with \"quotes\" and :colon,": [{ id: 9 }],
  },
});

describe("reading a copy back without holding it whole", () => {
  it("the streamed scan says what a full parse says, however the bytes are cut", async () => {
    const doc = JSON.parse(AWKWARD);
    const want: Record<string, number> = {};
    for (const [t, rows] of Object.entries(doc.tables)) want[t] = (rows as unknown[]).length;
    for (const size of [1, 2, 3, 7, 64, 1 << 20]) {
      const s = await scanSnapshotStream(chunked(AWKWARD, size));
      expect(s.reason).toBeUndefined();
      expect(s.ok).toBe(true);
      expect(s.tables).toEqual(want);
      expect(s.totalRows).toBe(6);
      expect(s.ts).toBe(1764892800123);
      expect(s.excludedLocalOnly).toEqual(["coach_sessions", "odd \"name\" ✓"]);
      expect(s.bytes).toBe(new TextEncoder().encode(AWKWARD).length);
      expect(s.sha256).toBe(await sha(AWKWARD));
    }
  });

  it("whitespace after the end is allowed (a copy saved with a final newline still reads)", async () => {
    const s = await scanSnapshotStream(chunked(AWKWARD + "\n  ", 3));
    expect(s.ok).toBe(true);
    expect(s.totalRows).toBe(6);
  });

  it("holds one row at a time: a table of many big rows reads without growing", async () => {
    // 2,000 rows of 64 KB each (~128 MB were they all kept): the scan drops each row once counted.
    const row = JSON.stringify({ id: 0, body: "x".repeat(64 * 1024) });
    const enc = new TextEncoder();
    const N = 2000;
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(ctl) {
        if (i === 0) ctl.enqueue(enc.encode(`{"ts":1,"tables":{"big":[`));
        if (i < N) ctl.enqueue(enc.encode((i ? "," : "") + row));
        else { ctl.enqueue(enc.encode(`],"small":[]}}`)); ctl.close(); }
        i++;
      },
    });
    const s = await scanSnapshotStream(body);
    expect(s.reason).toBeUndefined();
    expect(s.tables).toEqual({ big: N, small: 0 });
  });

  it("names a broken file, and still hashes all of it", async () => {
    const cases: [string, RegExp][] = [
      [AWKWARD.slice(0, -40), /not valid JSON/],
      [AWKWARD + "x", /not valid JSON/],
      [`{"ts":1,"tables":{"a":{"id":1}}}`, /Table a is not an array of rows/],
      [`{"ts":1,"tables":{"a":5}}`, /Table a is not an array of rows/],
      [`{"ts":1,"tables":{"a":[1,2]}}`, /Table a holds a row that is not an object/],
      [`{"ts":1,"rows":[{"id":1}]}`, /no `tables` object/],
      [`[{"tables":{}}]`, /is a list/],
      [`{"tables":{"a":[{"s":"unterminated}]}}`, /not valid JSON/],
      // engfix #715: mismatched bracket kinds and a string row were passing.
      [`{"ts":1,"tables":{"a":[{"id":1]}}}`, /not valid JSON/],
      [`{"ts":1,"tables":{"a":["row"]}}`, /Table a holds a row that is not an object/],
    ];
    for (const [text, why] of cases) {
      const s = await scanSnapshotStream(chunked(text, 3));
      expect(s.ok, text).toBe(false);
      expect(s.reason, text).toMatch(why);
      expect(s.sha256).toBe(await sha(text));
    }
  });

  it("verify reads a copy far bigger than one part, and every table's rows match what was recorded", async () => {
    await seedBigTable();
    const snap = await takeSnapshot(env, "big-verify", { partBytes: 5 * 1024 * 1024 });
    expect(snap.bytes).toBeGreaterThan(9_000_000);
    const { status, body } = await apiJson(`/api/vault/snapshots/${snap.id}/verify`);
    expect(status).toBe(200);
    expect(body.data.ok).toBe(true);
    expect(body.data.sha_match).toBe(true);
    expect(body.data.bytes).toBe(snap.bytes);
    expect(body.data.parse.ok).toBe(true);
    expect(body.data.parse.rows).toBe(Object.values(snap.counts).reduce((a, b) => a + b, 0));
  });

  it("verify fails a file that hashes right but lost rows (a row rewritten with a matching hash)", async () => {
    const snap = await takeSnapshot(env, "lost-rows");
    const text = await (await env.VAULT.get(snap.r2Key))!.text();
    const doc = JSON.parse(text);
    const victim = Object.keys(doc.tables).find((t) => doc.tables[t].length > 0)!;
    doc.tables[victim].pop();
    const cut = JSON.stringify(doc);
    await env.VAULT.put(snap.r2Key, cut);
    await env.DB.prepare(`UPDATE vault_snapshots SET sha256 = ? WHERE id = ?`).bind(await sha(cut), snap.id).run();

    const { body } = await apiJson(`/api/vault/snapshots/${snap.id}/verify`);
    expect(body.data.sha_match).toBe(true);
    expect(body.data.ok).toBe(false);
    expect(body.data.parse.reason).toContain(`Table ${victim} holds`);
  });

  it("the drill passes on a big copy and counts every table back", async () => {
    await seedBigTable();
    const { status, body } = await post("/api/vault/drill");
    expect(status).toBe(200);
    expect(body.data.passed).toBe(true);
    expect(body.data.sha_match).toBe(true);
    expect(body.data.missing_tables).toEqual([]);
    expect(body.data.miscounted_tables).toEqual([]);
    expect(body.data.total_rows).toBeGreaterThanOrEqual(60);
  });

  it("a restore of a copy too big to hold is refused by name before it is read, and nothing is written", async () => {
    const snap = await takeSnapshot(env, "too-big");
    await env.VAULT.put(snap.r2Key, new Uint8Array(MAX_RESTORE_BYTES + 1).fill(0x20));
    const before = await env.DB.prepare(`SELECT COUNT(*) AS n FROM vault_restores`).first<{ n: number }>();
    const { status, body } = await post("/api/vault/restore", { snapshot_id: snap.id, mode: "verify" });
    expect(status).toBe(413);
    expect(JSON.stringify(body)).toMatch(/over the 24 MB a restore inside Boss OS can hold/);
    expect(JSON.stringify(body)).toMatch(/vault-drill/);
    const after = await env.DB.prepare(`SELECT COUNT(*) AS n FROM vault_restores`).first<{ n: number }>();
    expect(after!.n).toBe(before!.n);
  });
});
