/**
 * MONTHLY REAL-WORK PHOTO ASK TO VALERIE (owner ruling, 8 Dec 2026 — kills the 1 Nov 2026 "never
 * Valerie" / weekly Sequoia Decide-item rule): when nothing new has come in for 30 days, email
 * Valerie (hello@porchandparty901.com) at most once a month with the direct P&P Studio upload link.
 */
import { describe, expect, it } from "vitest";
import {
  NOTHING_NEW_DAYS,
  ASK_EVERY_DAYS,
  PHOTO_ASK_TO,
  STUDIO_URL,
  photoAskDue,
  photoAskEmail,
  STUDIO_PHOTOS_SQL,
  d1Time,
} from "../src/shared/boss/pnp/photoAsk.mjs";

const DAY = 86_400_000;
const now = Date.parse("2026-12-08T20:00:00Z");

describe("the monthly Porch & Party photo ask to Valerie", () => {
  it("uses a 30-day cadence (NOTHING_NEW_DAYS = 30, ASK_EVERY_DAYS = 30) and targets hello@porchandparty901.com", () => {
    expect(NOTHING_NEW_DAYS).toBe(30);
    expect(ASK_EVERY_DAYS).toBe(30);
    expect(PHOTO_ASK_TO).toBe("hello@porchandparty901.com");

    expect(photoAskDue({ newest: now - 29 * DAY, lastAsked: null, now }).ask).toBe(false);
    expect(photoAskDue({ newest: now - 30 * DAY, lastAsked: null, now }).ask).toBe(true);
    expect(photoAskDue({ newest: null, lastAsked: null, now }).ask).toBe(true);
    expect(photoAskDue({ newest: now - 45 * DAY, lastAsked: now - 29 * DAY, now }).ask).toBe(false);
    expect(photoAskDue({ newest: now - 45 * DAY, lastAsked: now - 30 * DAY, now }).ask).toBe(true);

    const email = photoAskEmail({ days: 34 });
    expect(email.to).toBe("hello@porchandparty901.com");
    expect(email.subject).toMatch(/camera roll/i);
    // What she reads is this layout, finished by the send door (tests/aiLine.test.ts opens the finished letter).
    expect(email.owner.why).toMatch(/Valerie/);
    expect(email.layout.happened).toMatch(/about a month/i);
    expect(email.layout.decide[0]!.body).toContain(STUDIO_URL);
    expect(email.layout.details.join(" ")).toMatch(/inspiration/i);
  });
});

/**
 * A PHOTO SET IS REAL WORK (13 Nov 2026). P&P Studio's photo sets (`pack_photos`) were not counted, so
 * the newest real work read stale even when photos had just come in. The job's own SQL is run here
 * against P&P Studio's table shapes (creator-studios migrations 0001, 0020 and 0043), then judged
 * by the job's own 30-day rule.
 */
describe("P&P Studio photo sets count as new real work", () => {
  const studio = (rows: { assets?: string[]; clips?: string[]; sets?: [string, string, string?][] }) => {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE assets (id INTEGER PRIMARY KEY, mime_type TEXT, upload_status TEXT, created_at TEXT); CREATE TABLE clips (id INTEGER PRIMARY KEY, status TEXT, created_at TEXT); CREATE TABLE photo_packs (id TEXT PRIMARY KEY, made_by TEXT NOT NULL DEFAULT 'studio'); CREATE TABLE pack_photos (id INTEGER PRIMARY KEY, pack_id TEXT, upload_status TEXT, created_at TEXT);");
    for (const at of rows.assets ?? []) db.prepare("INSERT INTO assets (mime_type, upload_status, created_at) VALUES ('image/jpeg', 'uploaded', ?)").run(at);
    for (const at of rows.clips ?? []) db.prepare("INSERT INTO clips (status, created_at) VALUES ('approved', ?)").run(at);
    (rows.sets ?? []).forEach(([status, at, madeBy = "studio"], i) => {
      db.prepare("INSERT INTO photo_packs (id, made_by) VALUES (?, ?)").run(`pck_${i}`, madeBy);
      db.prepare("INSERT INTO pack_photos (pack_id, upload_status, created_at) VALUES (?, ?, ?)").run(`pck_${i}`, status, at);
    });
    const r = db.prepare(STUDIO_PHOTOS_SQL).get() as { n: number; newest: string | null };
    return { n: Number(r.n), newest: d1Time(r.newest) };
  };
  const old = "2026-10-24T15:00:00.000Z";
  it("a photo set uploaded within 30 days → no ask", () => {
    const got = studio({ assets: [old], clips: ["2026-10-20 12:00:00"], sets: [["uploaded", "2026-11-20T18:30:00.000Z"]] });
    expect(got.n).toBe(3);
    expect(got.newest).toBe(Date.parse("2026-11-20T18:30:00.000Z"));
    expect(photoAskDue({ newest: got.newest, lastAsked: null, now }).ask).toBe(false);
  });
  it("negative: with no recent photo set the same shelf IS asked about; a set still uploading does not count", () => {
    expect(photoAskDue({ newest: studio({ assets: [old] }).newest, lastAsked: null, now }).ask).toBe(true);
    const half = studio({ assets: [old], sets: [["uploading", "2026-11-20T18:30:00.000Z"], ["failed", "2026-11-21T09:00:00.000Z"]] });
    expect(half.n).toBe(1);
    expect(photoAskDue({ newest: half.newest, lastAsked: null, now }).ask).toBe(true);
  });
  it("a content-engine carousel (made_by engine, 20 Nov 2026) is not real work: Valerie is still asked", () => {
    const got = studio({ assets: [old], sets: [["uploaded", "2026-11-20T18:30:00.000Z", "engine"]] });
    expect(got.n).toBe(1);
    expect(photoAskDue({ newest: got.newest, lastAsked: null, now }).ask).toBe(true);
  });
});
