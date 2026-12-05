/**
 * NOELLE PHASE 2 READERS (her yes 4 Dec 2026): sources 2-7 of the seven she could not read. Rule 0 on every
 * one: a read that fails, answers nothing or has no writer is a named NOT READ, never a 0 or a pass.
 * Fixtures are invented; nothing here reads a customer's or Valerie's text.
 */
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no types
import * as R from "../scripts/ops/lib/noelle-reads.mjs";

const NOW = Date.parse("2026-12-04T18:00:00Z");
const DAY = 86_400_000;
const isNotRead = (r: any) => typeof r?.error === "string" && r.value === undefined && r.rows === undefined;

describe("src2 link-prospects: counted only when duty_link_prospects' last run is done", () => {
  it("a done run gives the 8-day count and the SQL carries the real window, not the placeholder", async () => {
    let seen = "";
    const r = await R.readLinkProspects({ query: async (db: string, sql: string) => { seen = `${db}|${sql}`; return [{ task: "tsk_ok", status: "done", n: 7 }]; }, now: NOW });
    expect(r).toMatchObject({ rows: 1, value: 7, file: "d1:boss-os link_prospects" });
    expect(seen.startsWith("boss-os|")).toBe(true);
    expect(seen).not.toContain(":since_ms");
    expect(seen).toContain(`created_at >= ${NOW - 8 * DAY}`);
    expect(seen).toContain("t.status = 'done'");
  });
  it("a done run that found nothing is a real 0", async () => {
    expect(await R.readLinkProspects({ query: async () => [{ task: "tsk_ok", status: "done", n: 0 }], now: NOW })).toMatchObject({ value: 0, rows: 1 });
  });
  it("the 3 Dec failure (never claimed, then failed) is NOT READ naming the run, never 0", async () => {
    const r = await R.readLinkProspects({ query: async () => [{ task: "tsk_m8y1jj4kpg6265y7", status: "failed", n: null }], now: NOW });
    expect(isNotRead(r)).toBe(true);
    expect(r.error).toContain("LAST_RUN_NOT_DONE");
    expect(r.error).toContain("tsk_m8y1jj4kpg6265y7");
    expect(r.error).toContain("failed");
  });
  it("a queued run, a task row gone, no last run, no duty row and a bad count are each named", async () => {
    const q = (row: any) => async () => (row ? [row] : []);
    expect((await R.readLinkProspects({ query: q({ task: "tsk_q", status: "queued", n: null }), now: NOW })).error).toMatch(/LAST_RUN_NOT_DONE.*tsk_q.*queued/);
    expect((await R.readLinkProspects({ query: q({ task: "tsk_gone", status: null, n: null }), now: NOW })).error).toMatch(/tsk_gone.*missing from tasks/);
    expect((await R.readLinkProspects({ query: q({ task: null, status: null, n: null }), now: NOW })).error).toContain("DUTY_NEVER_RAN");
    expect((await R.readLinkProspects({ query: q(null), now: NOW })).error).toContain("DUTY_NOT_FOUND");
    expect((await R.readLinkProspects({ query: q({ task: "t", status: "done", n: "7" }), now: NOW })).error).toContain("D1_SHAPE");
  });
  it("D1 down is NOT READ", async () => {
    const r = await R.readLinkProspects({ query: async () => { throw new Error("NAMED STOP [D1_QUERY_FAILED] boss-os: 503"); }, now: NOW });
    expect(isNotRead(r)).toBe(true);
    expect(r.error).toContain("D1_QUERY_FAILED");
  });
});

describe("src3 guide-pinterest-rss: the accounts map decides there is no channel", () => {
  it("today's real map has no guide-site Pinterest account: a read row saying so, with the map's hash", () => {
    const r = R.readGuidePinterest({ now: NOW });
    expect(r).toMatchObject({ rows: 0, channel: "none", file: "src/shared/boss/maps/accounts.json" });
    expect(r.sha).toMatch(/^[0-9a-f]{64}$/);
    expect(r.note).toMatch(/^no channel/);
  });
  const map = (rows: any[]) => () => JSON.stringify({ rows });
  it("a guide Pinterest account (by business or by a guide repo) with no reader is a NAMED STOP, never a pass", () => {
    const byBusiness = R.readGuidePinterest({ now: NOW, read: map([{ id: "pinterest-guides", business: "industry-guides", repos: ["outside"] }]) });
    expect(byBusiness.error).toMatch(/NO_READER.*pinterest-guides/);
    const byRepo = R.readGuidePinterest({ now: NOW, read: map([{ id: "pinterest", business: "spry", repos: ["local-guides-generator"] }]) });
    expect(byRepo.error).toContain("NO_READER");
  });
  it("another business's Pinterest row is not a guide channel", () => {
    expect(R.readGuidePinterest({ now: NOW, read: map([{ id: "pinterest", business: "spry", repos: ["outside"] }]) })).toMatchObject({ rows: 0, channel: "none" });
  });
  it("a map that cannot be read, is not JSON or has no rows is NOT READ", () => {
    expect(isNotRead(R.readGuidePinterest({ now: NOW, read: () => { throw new Error("ENOENT"); } }))).toBe(true);
    expect(isNotRead(R.readGuidePinterest({ now: NOW, read: () => "{not json" }))).toBe(true);
    expect(R.readGuidePinterest({ now: NOW, read: map([]) }).error).toContain("MAP_EMPTY");
  });
});

describe("src4 app-store: Apple's free public lookup, a failed or empty read is NOT READ", () => {
  const answer = (results: any[], status = 200) => async () => new Response(JSON.stringify({ resultCount: results.length, results }), { status });
  it("asks for every app id, keyless, and reads the listed app's ratings; the rest are named", async () => {
    let asked = "";
    const r = await R.readAppStore({ fetchImpl: async (u: string) => { asked = u; return answer([{ trackId: 6837331126, userRatingCount: 3, averageUserRating: 4.7 }])(); }, now: NOW });
    expect(asked.startsWith("https://itunes.apple.com/lookup?id=")).toBe(true);
    for (const id of Object.values(R.APP_STORE_IDS)) expect(asked).toContain(id as string);
    expect(r).toMatchObject({ rows: 1, value: 3, apps: [{ business: "peace-be-still", ratings: 3, average: 4.7 }] });
    expect(r.note).toContain("not found on the US App Store): a-player-mode, approvalprep, dream-wedding, keepmyproof");
    expect(r.note).toContain("Play listing is not read");
  });
  it("a listed app with zero ratings is a real 0", async () => {
    expect(await R.readAppStore({ fetchImpl: answer([{ trackId: 6837331126, userRatingCount: 0, averageUserRating: 0 }]), now: NOW })).toMatchObject({ value: 0, rows: 1 });
  });
  it("network down, a refusal, an empty answer, a row with no count and a stranger's app are each NOT READ", async () => {
    for (const fetchImpl of [
      async () => { throw new Error("offline"); },
      answer([], 503),
      answer([]),
      async () => new Response("<html>", { status: 200 }),
      answer([{ trackId: 6837331126 }]),
      answer([{ trackId: 1, userRatingCount: 900 }]),
    ]) {
      const r = await R.readAppStore({ fetchImpl, now: NOW });
      expect(isNotRead(r)).toBe(true);
      expect(r.error).toContain("APP_STORE_UNREAD");
    }
  });
});

describe("src5, src6 one-tap marks: no writer exists, so a NAMED STOP naming it", () => {
  it("the GBP post and Valerie's texts name the missing mark", () => {
    expect(R.MARK_WRITER_MISSING["pnp-gbp-post"]).toMatch(/^NAMED STOP \[MARK_WRITER_MISSING\].*"posted" mark/);
    expect(R.MARK_WRITER_MISSING["pnp-valerie-texts"]).toMatch(/^NAMED STOP \[MARK_WRITER_MISSING\].*"sent" mark/);
  });
});

describe("src7 kdp: an unread KDP file is her sign-in, never a red or a 0", () => {
  it("missing, unread and stale all become KDP_SIGNIN_NEEDED keeping what the read said", () => {
    for (const code of ["KDP_UNITS_NOT_RECORDED", "KDP_UNITS_UNREAD", "SOURCE_STALE"]) {
      const r = R.kdpSignin({ error: `NAMED STOP [${code}] why` });
      expect(isNotRead(r)).toBe(true);
      expect(r.error).toMatch(new RegExp(`^NAMED STOP \\[KDP_SIGNIN_NEEDED\\].*${code}`));
    }
  });
  it("a read count passes through untouched; another failure keeps its own name", () => {
    const ok = { at: "x", sha: null, rows: 1, value: 19, file: "kdp-units:kdp" };
    expect(R.kdpSignin(ok)).toBe(ok);
    expect(R.kdpSignin({ error: "NAMED STOP [SOURCE_FAILED] bad json" }).error).toContain("SOURCE_FAILED");
  });
});

describe("collectReads wires all six: every outage ends NOT READ, and a live D1 answer is read", () => {
  const base = (over: any = {}) => ({
    context: { today: "2026-12-04", aiMisses: [], summaries: [], linkedOpen: [] },
    env: {}, gh: () => { throw new Error("offline"); }, d1: async () => { throw new Error("D1 timeout"); },
    fetchLoopWeeks: () => ({ problem: "offline" }), now: NOW, fileIo: { exists: () => false },
    readMetric: async (spec: any) => (spec.reader === "kdp-units" ? { raw: null, error: "NAMED STOP [KDP_UNITS_NOT_RECORDED] no file" } : { raw: null, error: "offline" }),
    fetchImpl: async () => { throw new Error("offline"); },
    metricCtx: { env: {}, now: NOW, fetch: async () => { throw new Error("offline"); } },
    ...over,
  });
  it("everything down: link-prospects, app-store, both marks and kdp are named NOT READ; the guide row still says no channel", async () => {
    const { reads } = await R.collectReads(base());
    for (const id of ["link-prospects", "app-store", "pnp-gbp-post", "pnp-valerie-texts", "kdp"]) expect(isNotRead(reads[id]), id).toBe(true);
    expect(reads["link-prospects"].error).toContain("KEY_MISSING");
    expect(reads["app-store"].error).toContain("APP_STORE_UNREAD");
    expect(reads.kdp.error).toContain("KDP_SIGNIN_NEEDED");
    expect(reads["guide-pinterest-rss"]).toMatchObject({ rows: 0, channel: "none" });
    for (const id of ["link-prospects", "app-store", "guide-pinterest-rss", "pnp-gbp-post", "pnp-valerie-texts", "kdp"]) expect(reads[id].error ?? "").not.toBe("no reader");
  });
  it("the link-prospects read goes through the Scorecard's D1 path on db boss-os", async () => {
    const urls: string[] = [];
    const fetch = async (u: string, init?: any) => {
      urls.push(u);
      if (u.endsWith("/d1/database?per_page=100")) return Response.json({ success: true, result: [{ name: "boss-os", uuid: "db-1" }] });
      if (u.endsWith("/d1/database/db-1/query")) {
        const sql = JSON.parse(init.body).sql;
        if (sql.includes("duty_link_prospects")) return Response.json({ success: true, result: [{ results: [{ task: "tsk_ok", status: "done", n: 4 }] }] });
      }
      return new Response(null, { status: 503 });
    };
    const { reads } = await R.collectReads(base({ metricCtx: { env: { CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_API_TOKEN: "t" }, now: NOW, fetch } }));
    expect(reads["link-prospects"]).toMatchObject({ rows: 1, value: 4, file: "d1:boss-os link_prospects" });
    expect(urls.some((u) => u.endsWith("/d1/database/db-1/query"))).toBe(true);
  });
});
