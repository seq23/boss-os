/**
 * Camille's Monday contracts and grants digest, step 2 (owner, 12 Dec 2026: "camille do all", "make sure
 * no paid models are used for it", "if usage is gone we can skip until its back"). The real tick, the real
 * D1 tables (migration 0413), the real tap route; the network and the free-Gemini writer are fakes.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import { apiJson } from "./helpers";
import { layoutEmail } from "../../src/shared/boss/mail/plain.mjs";
import { Hono } from "hono";
import { CLAIM_HOLD_MS, govTapPost, runGovDigest, type GovDeps } from "../../src/worker/boss/gov/run";
import type { GovWriteInput, GovWriteResult } from "../../src/worker/boss/gov/govWrite";

const MON_0730 = Date.UTC(2026, 11, 14, 13, 30); // Monday 14 Dec 2026, 07:30 Central
const DAY = 86_400_000;
const DUE = MON_0730 + 30 * DAY;

const ENTITY = {
  naics: ["561720"], pastNaics: ["561720"], metros: ["memphis"], small: true, selfPerform: true,
  registrations: { sam: { activeThrough: null } },
  certs: [{ kind: "WOSB", issuer: "SBA", expires: null, proof: "https://example.test/proof", confirmedAt: "2026-12-01" }],
};
const SAM_ROW = {
  noticeId: "abc123", title: "Janitorial services, federal building", fullParentPathName: "GENERAL SERVICES ADMINISTRATION.PBS",
  postedDate: "2026-12-13", type: "Solicitation", typeOfSetAside: "WOSB", responseDeadLine: new Date(DUE).toISOString(), naicsCode: "561720",
  placeOfPerformance: { city: { name: "Memphis" }, state: { code: "TN" } }, award: { amount: "50000.00" }, uiLink: "https://sam.gov/opp/abc123/view",
};

function net(o: { sam?: number; nyc?: unknown[] } = {}) {
  const urls: string[] = [];
  const f = (async (input: any) => {
    const url = String(input?.url ?? input);
    urls.push(url);
    if (url.startsWith("https://api.sam.gov/")) return o.sam && o.sam !== 200 ? new Response("down", { status: o.sam }) : Response.json({ totalRecords: 1, opportunitiesData: [SAM_ROW] });
    if (url.startsWith("https://data.cityofnewyork.us/")) return Response.json(o.nyc ?? []);
    return new Response("unexpected", { status: 599 });
  }) as typeof fetch;
  return { f, urls };
}
function deps(n: ReturnType<typeof net>, write: (i: GovWriteInput) => GovWriteResult): GovDeps & { writes: GovWriteInput[] } {
  const writes: GovWriteInput[] = [];
  return {
    writes, fetch: n.f,
    write: async (i) => { writes.push(i); return write(i); },
    price: async () => ({ read: true, agencyMatched: true, awards: [{ recipient: "Old Co", amountCents: 4_000_000, endDate: "2026-09-30" }], why: null }),
  };
}
const ok = (): GovWriteResult => ({ ok: true, text: "The agency wants its building cleaned five nights a week.", model: "gemini-test", lane: "gemini_free", costMode: "FREE_ONLY" });
const wait = (): GovWriteResult => ({ ok: false, stop: "WAITING_FREE_ALLOWANCE", why: "free allowance used up" });
const outbox = (key: string) => env.DB.prepare(`SELECT * FROM gov_outbox WHERE key = ?`).bind(key).first<any>();
/** What the reader sees: the stored layout laid out the way the sender lays it out. */
const seen = (row: any) => layoutEmail({ who: "Camille", subject: row.subject, ...JSON.parse(row.body) }).text;

async function tap(path: string, method = "GET", body?: URLSearchParams) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, { method, redirect: "manual", body, headers: body ? { "content-type": "application/x-www-form-urlencoded" } : {} }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, location: res.headers.get("location"), text: await res.text() };
}

beforeEach(async () => {
  await env.DB.exec("DELETE FROM gov_entities; DELETE FROM gov_items; DELETE FROM gov_cards; DELETE FROM gov_outbox; DELETE FROM gov_runs; DELETE FROM gov_feed_calls; DELETE FROM settings WHERE key = 'gov_lanes';");
  await env.DB.prepare(`INSERT INTO gov_entities (id, lane, name, facts_json, updated_at) VALUES ('rrh', 'sequoia', 'Redwood Test Holdings', ?, 0)`).bind(JSON.stringify(ENTITY)).run();
  (env as any).SAM_GOV_API_KEY = "test-key";
});
afterEach(() => { delete (env as any).SAM_GOV_API_KEY; });

describe("the Monday digest", () => {
  it("scans, judges, writes on free Gemini and parks one email for her lane with taps, not-read feeds and the health line", async () => {
    const n = net();
    const d = deps(n, ok);
    const r = await runGovDigest(env as any, MON_0730, d);
    expect(r.ran).toBe(true);
    const row = await outbox("digest:sequoia:2026-12-14");
    expect(row.subject).toMatch(/week of December 14: 1 bid worth a Yes/);
    const text = seen(row);
    expect(text.trimEnd().split("\n").at(-1)).toBe("Sent by Camille, an AI assistant for Sequoia Taylor.");
    expect(text).toContain("Janitorial services");
    expect(text).toContain("Bid as Redwood Test Holdings");
    expect(text).toMatch(/Yes, build my kit: https:\/\/boss\.sequoiataylor\.com\/tap\/gv[A-Za-z0-9]{28}\?do=yes/);
    expect(text).toContain("The agency wants its building cleaned");
    expect(text).toMatch(/Past prices: 1 past award at this agency/);
    expect(text).toMatch(/Not read this week[\s\S]*City of Memphis[\s\S]*Shelby County/);
    expect(text).toMatch(/2 of 4 sources read/);
    expect(text).toMatch(/Valerie: 0 bids worth a Yes, not sent: no address on file/);
    expect(text).toMatch(/Stop this weekly email: https:\/\/boss\.sequoiataylor\.com\/tap\/gv/);
    expect(await outbox("digest:valerie:2026-12-14")).toBeNull();
    expect(d.writes).toHaveLength(1);
    expect((await env.DB.prepare(`SELECT calls FROM gov_feed_calls WHERE source = 'sam'`).first<any>()).calls).toBe(1);
  });

  it("runs each step once a day: a second tick neither re-scans nor composes a second digest", async () => {
    const n = net();
    await runGovDigest(env as any, MON_0730, deps(n, ok));
    const calls = n.urls.length;
    await runGovDigest(env as any, MON_0730 + 3_600_000, deps(n, ok));
    expect(n.urls.length).toBe(calls);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM gov_outbox WHERE kind = 'digest'`).first<any>()).n).toBe(1);
  });

  it("before 05:00 Central nothing runs; on a Tuesday the scan runs and no digest is composed", async () => {
    const n = net();
    expect((await runGovDigest(env as any, Date.UTC(2026, 11, 14, 10, 30), deps(n, ok))).ran).toBe(false); // 04:30 Central
    expect(n.urls).toHaveLength(0);
    await runGovDigest(env as any, MON_0730 + DAY, deps(n, ok));
    expect(n.urls.some((u) => u.startsWith("https://api.sam.gov/"))).toBe(true);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM gov_outbox`).first<any>()).n).toBe(0);
  });
});

describe("outages end unsure, never 'nothing found'", () => {
  it("out of free allowance: the summary is skipped and said so, no second write is tried, the digest still goes", async () => {
    const d = deps(net(), wait);
    await runGovDigest(env as any, MON_0730, d);
    const row = await outbox("digest:sequoia:2026-12-14");
    expect(seen(row)).toMatch(/summaries were left out this week: free allowance used up/);
    expect(seen(row)).toContain("Janitorial services");
    expect(d.writes).toHaveLength(1);
  });

  it("SAM.gov down: named as not read with its status, never as zero found", async () => {
    await runGovDigest(env as any, MON_0730, deps(net({ sam: 503 }), ok));
    const row = await outbox("digest:sequoia:2026-12-14");
    expect(seen(row)).toMatch(/Not read this week[\s\S]*SAM\.gov[^\n]*answered 503/);
    expect(row.subject).toMatch(/nothing to bid on/);
  });

  it("an expired SAM key: SAM_KEY_REFUSED names the rotation, never zero found", async () => {
    await runGovDigest(env as any, MON_0730, deps(net({ sam: 403 }), ok));
    expect(seen(await outbox("digest:sequoia:2026-12-14"))).toMatch(/SAM\.gov[^\n]*refused the API key \(403\)[^\n]*expire every 90 days/);
  });

  it("no SAM key: SAM_KEY_MISSING, SAM is never called, NYC still runs", async () => {
    delete (env as any).SAM_GOV_API_KEY;
    const n = net();
    await runGovDigest(env as any, MON_0730, deps(n, ok));
    expect(n.urls.some((u) => u.startsWith("https://api.sam.gov/"))).toBe(false);
    expect(n.urls.some((u) => u.startsWith("https://data.cityofnewyork.us/"))).toBe(true);
    expect(seen(await outbox("digest:sequoia:2026-12-14"))).toMatch(/couldn't read SAM\.gov[^\n]*no SAM\.gov API key is set yet/);
  });

  it("the daily cap of 10 SAM calls is kept: at the cap no call is made", async () => {
    await env.DB.prepare(`INSERT INTO gov_feed_calls (day, source, calls) VALUES ('2026-12-14', 'sam', 10)`).run();
    const n = net();
    await runGovDigest(env as any, MON_0730, deps(n, ok));
    expect(n.urls.some((u) => u.startsWith("https://api.sam.gov/"))).toBe(false);
    expect(seen(await outbox("digest:sequoia:2026-12-14"))).toMatch(/10-calls-a-day cap/);
  });
});

describe("taps: a GET never acts; Yes builds a paste-only kit; Stop pauses the lane", () => {
  it("Yes: GET only confirms; POST builds the kit (owner's steps never filled) and sets T-3 and T-1 reminders", async () => {
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE kind = 'bid'`).first<any>();
    const g = await tap(`/api/auth/tap/${card.tap_token}?do=yes`);
    expect(g.text).toContain('method="post"');
    expect((await env.DB.prepare(`SELECT status FROM gov_cards WHERE id = ?`).bind(card.id).first<any>()).status).toBe("open");
    const p = await tap(`/api/auth/tap/${card.tap_token}?do=yes`, "POST");
    expect(p.status).toBe(303);
    const kit = await tap(`/api/auth/tap/${card.tap_token}?do=kit`);
    expect(kit.text).toContain("Copy");
    expect(kit.text).toContain("Owner&#39;s step");
    expect(kit.text).not.toContain("This kit is held");
    const rem = (await env.DB.prepare(`SELECT key, send_after FROM gov_outbox WHERE kind = 'reminder' ORDER BY send_after`).all<any>()).results;
    expect(rem.map((x: any) => x.send_after)).toEqual([DUE - 3 * DAY, DUE - DAY]);
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=yes`, "POST")).text).toContain("Already a Yes");
  });

  it("a Yes that fails half way can be tapped again, and ends with one kit and its reminders", async () => {
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE kind = 'bid'`).first<any>();
    // As a failed write leaves it: said Yes, no kit.
    await env.DB.prepare(`UPDATE gov_cards SET status = 'yes', kit_json = NULL WHERE id = ?`).bind(card.id).run();
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=kit`)).text).toContain("did not finish");
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=yes`, "POST")).status).toBe(303);
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=kit`)).text).toContain("Copy");
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM gov_outbox WHERE kind = 'reminder'`).first<any>()).n).toBe(2);
  });

  /** The real tap handler with a writer that waits to be told, so a second tap lands while the first is still writing. */
  function slowTap(write: () => Promise<GovWriteResult>) {
    const d: GovDeps = { ...deps(net(), ok), write };
    const app = new Hono<any>().post("/tap/:token", (c) => govTapPost(c, c.req.param("token"), d));
    return async (token: string) => app.request(`https://boss.test/tap/${token}?do=yes`, { method: "POST" }, env, createExecutionContext());
  }
  const bid = async () => {
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    return env.DB.prepare(`SELECT * FROM gov_cards WHERE kind = 'bid'`).first<any>();
  };

  it("a second Yes while the first is still writing the kit makes no second writer call", async () => {
    const card = await bid();
    let calls = 0;
    let started!: () => void;
    let release!: () => void;
    const writing = new Promise<void>((r) => { started = r; });
    const gate = new Promise<void>((r) => { release = r; });
    const post = slowTap(async () => { calls++; started(); await gate; return ok(); });

    const first = post(card.tap_token);
    await writing;
    const second = await post(card.tap_token);
    expect(second.status).toBe(200);
    expect(await second.text()).toContain("building your kit");
    const look = await tap(`/api/auth/tap/${card.tap_token}?do=kit`);
    expect(look.text).toContain("building your kit");
    expect(look.text).not.toContain("did not finish");
    release();
    expect((await first).status).toBe(303);
    expect(calls).toBe(1);
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=kit`)).text).toContain("Copy");
  });

  it("a build that throws is free to tap again at once", async () => {
    const card = await bid();
    let calls = 0;
    const post = slowTap(async () => { calls++; if (calls === 1) throw new Error("writer down"); return ok(); });
    expect((await post(card.tap_token)).status).toBe(500);
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=kit`)).text).toContain("did not finish");
    expect((await post(card.tap_token)).status).toBe(303);
    expect(calls).toBe(2);
  });

  it("a tap that read the card just before the first one finished writes nothing again", async () => {
    const card = await bid();
    // The first tap finishes between this tap's read of the card and its claim.
    const gapDb = new Proxy(env.DB, {
      get(db, key) {
        if (key !== "prepare") return (db as any)[key].bind(db);
        return (sql: string) => {
          if (!sql.startsWith("INSERT OR IGNORE INTO gov_runs")) return db.prepare(sql);
          return { bind: (...a: unknown[]) => ({ run: async () => {
            await db.prepare(`UPDATE gov_cards SET kit_json = '{}' WHERE id = ?`).bind(card.id).run();
            return db.prepare(sql).bind(...a).run();
          } }) };
        };
      },
    });
    let calls = 0;
    const d: GovDeps = { ...deps(net(), ok), write: async () => { calls++; return ok(); } };
    const app = new Hono<any>().post("/tap/:token", (c) => govTapPost(c, c.req.param("token"), d));
    const res = await app.request(`https://boss.test/tap/${card.tap_token}?do=yes`, { method: "POST" }, { ...env, DB: gapDb }, createExecutionContext());
    expect(res.status).toBe(303);
    expect(calls).toBe(0);
  });

  it("a build that died holding its claim can be tapped again once the hold has passed", async () => {
    const card = await bid();
    await env.DB.prepare(`UPDATE gov_cards SET status = 'yes' WHERE id = ?`).bind(card.id).run();
    await env.DB.prepare(`INSERT INTO gov_runs (kind, day, status, claimed_at) VALUES ('kit', ?, 'running', ?)`).bind(card.id, Date.now() - CLAIM_HOLD_MS - 1000).run();
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=kit`)).text).toContain("did not finish");
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=yes`, "POST")).status).toBe(303);
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=kit`)).text).toContain("Copy");
  });

  it("the health line reports what was queued, held and really sent, never a queued digest as sent", async () => {
    const first: any = await runGovDigest(env as any, MON_0730, deps(net(), ok));
    expect(first.digest!.health).toMatch(/\d digests? queued to send, \d lanes? held/);
    expect(first.digest!.health).not.toContain(" sent");
    const rows = (await env.DB.prepare(`SELECT id FROM gov_outbox WHERE kind = 'digest'`).all<any>()).results;
    const next: any = await runGovDigest(env as any, MON_0730 + 7 * DAY, deps(net(), ok));
    expect(next.digest!.health).toContain(`of the 2026-12-14 digests, 0 of ${rows.length} sent`);
    await env.DB.prepare(`UPDATE gov_outbox SET emailed_at = 1 WHERE id = ?`).bind(rows[0].id).run();
    const third: any = await runGovDigest(env as any, MON_0730 + 14 * DAY, deps(net(), ok));
    const last = (await env.DB.prepare(`SELECT COUNT(*) AS n, COUNT(emailed_at) AS s FROM gov_outbox WHERE kind = 'digest' AND key LIKE '%:2026-12-21'`).first<any>());
    expect(third.digest!.health).toContain(`of the 2026-12-21 digests, ${last.s} of ${last.n} sent`);
  });

  it("an oversized tap submission is refused before it is read, and records nothing", async () => {
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE kind = 'bid'`).first<any>();
    const big = await tap(`/api/auth/tap/${card.tap_token}?do=no`, "POST", new URLSearchParams({ reason: "x".repeat(20_000) }));
    expect(big.status).toBe(413);
    expect((await env.DB.prepare(`SELECT status FROM gov_cards WHERE id = ?`).bind(card.id).first<any>()).status).toBe("open");
  });

  it("No records the reason chip; Stop pauses the lane and the outbox holds its digests", async () => {
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE kind = 'bid'`).first<any>();
    await tap(`/api/auth/tap/${card.tap_token}?do=no`, "POST", new URLSearchParams({ reason: "not_ours" }));
    expect(await env.DB.prepare(`SELECT status, reason FROM gov_cards WHERE id = ?`).bind(card.id).first<any>()).toEqual({ status: "no", reason: "not_ours" });
    const ob = await outbox("digest:sequoia:2026-12-14");
    expect((await tap(`/api/auth/tap/${ob.stop_token}?do=stop`)).text).toContain('method="post"');
    await tap(`/api/auth/tap/${ob.stop_token}?do=stop`, "POST");
    await env.DB.prepare(`UPDATE gov_outbox SET send_after = 0`).run(); // the test clock is ahead of the real one
    const next = await apiJson("/api/gov/outbox/next");
    expect(next.body.data.rows).toHaveLength(0);
    expect(next.body.data.held[0]).toMatchObject({ lane: "sequoia", why: "lane paused" });
  });
});

describe("a reminder's answers after a Yes: Already sent and Not bidding are recorded and stop what is still to come", () => {
  async function saidYes() {
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE kind = 'bid'`).first<any>();
    await tap(`/api/auth/tap/${card.tap_token}?do=yes`, "POST");
    return card;
  }
  const reminders = async () => (await env.DB.prepare(`SELECT key, emailed_at FROM gov_outbox WHERE kind = 'reminder' ORDER BY send_after`).all<any>()).results;
  const row = (id: string) => env.DB.prepare(`SELECT status, reason FROM gov_cards WHERE id = ?`).bind(id).first<any>();

  it("the reminder carries both answers as taps on this bid's own token", async () => {
    const card = await saidYes();
    const text = seen(await outbox(`reminder:${card.id}:t3`));
    for (const d of ["sent", "drop"]) expect(text).toContain(`/tap/${card.tap_token}?do=${d}`);
  });

  it("Already sent: a GET only confirms; the POST records it, keeps the reminder already emailed, cancels the one to come, and the kit still opens", async () => {
    const card = await saidYes();
    await env.DB.prepare(`UPDATE gov_outbox SET emailed_at = 1 WHERE key = ?`).bind(`reminder:${card.id}:t3`).run();
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=sent`)).text).toContain('method="post"');
    expect(await row(card.id)).toEqual({ status: "yes", reason: null });
    expect(await reminders()).toHaveLength(2);
    await tap(`/api/auth/tap/${card.tap_token}?do=sent`, "POST");
    expect(await row(card.id)).toEqual({ status: "yes", reason: "sent" });
    expect((await reminders()).map((r: any) => r.key)).toEqual([`reminder:${card.id}:t3`]);
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=kit`)).text).toContain("Copy");
  });

  it("Not bidding: recorded and every unsent reminder cancelled; the first answer wins over a second tap", async () => {
    const card = await saidYes();
    await tap(`/api/auth/tap/${card.tap_token}?do=drop`, "POST");
    expect(await row(card.id)).toEqual({ status: "yes", reason: "not_bidding" });
    expect(await reminders()).toHaveLength(0);
    const again = await tap(`/api/auth/tap/${card.tap_token}?do=sent`, "POST");
    expect(again.text).toContain("Already answered");
    expect(await row(card.id)).toEqual({ status: "yes", reason: "not_bidding" });
  });

  it("a forged answer on a bid never said Yes to changes nothing and cancels nothing", async () => {
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE kind = 'bid'`).first<any>();
    await env.DB.prepare(`INSERT INTO gov_outbox (id, key, kind, lane, subject, body, send_after, created_at) VALUES ('r1', ?, 'reminder', 'sequoia', 's', '{}', 0, 0)`).bind(`reminder:${card.id}:t1`).run();
    for (const d of ["sent", "drop"]) await tap(`/api/auth/tap/${card.tap_token}?do=${d}`, "POST");
    expect(await row(card.id)).toEqual({ status: "open", reason: null });
    expect(await reminders()).toHaveLength(1);
  });
});

describe("the API and the kill rule", () => {
  it("a bidder record with an EIN or the brokerage is refused; a lane address on the brokerage is refused", async () => {
    expect((await apiJson("/api/gov/entities/kers", { method: "PUT", body: { lane: "valerie", name: "Test Co", facts: { note: "EIN 12-3456789" } } })).status).toBe(400);
    expect((await apiJson("/api/gov/entities/kers", { method: "PUT", body: { lane: "valerie", name: "Spry Ventures desk", facts: {} } })).status).toBe(400);
    expect((await apiJson("/api/gov/lanes", { method: "PUT", body: { valerie: { to: "x@spry.vc" } } })).status).toBe(400);
    expect((await apiJson("/api/gov/entities/kers", { method: "PUT", body: { lane: "valerie", name: "Test Co", facts: { small: true } } })).status).toBe(200);
  });

  it("26 weeks of digests with no card pauses the lane and tells her", async () => {
    await env.DB.prepare(`DELETE FROM gov_entities`).run();
    for (let i = 0; i < 26; i++) await env.DB.prepare(`INSERT INTO gov_outbox (id, key, kind, lane, subject, body, send_after, created_at, emailed_at) VALUES (?,?,'digest','scooter','s','b',0,0,1)`).bind(`o${i}`, `k${i}`).run();
    await apiJson("/api/gov/lanes", { method: "PUT", body: { scooter: { to: "scooter@example.test" } } });
    await runGovDigest(env as any, MON_0730, deps(net(), ok));
    expect(await outbox("digest:scooter:2026-12-14")).toBeNull();
    expect(seen(await outbox("digest:sequoia:2026-12-14"))).toMatch(/Scooter: 0 bids worth a Yes, paused \(no biddable card in 6 months/);
  });
});

describe("Amber kits", () => {
  const AMBER_DAY = Date.UTC(2026, 11, 15, 14, 0); // Tuesday 15 Dec, 08:00 Central
  it("her kit is built from public About text; Valerie's waits for her tap; an answer like last month's is held", async () => {
    await env.DB.prepare(`UPDATE gov_entities SET facts_json = ? WHERE id = 'rrh'`).bind(JSON.stringify({ ...ENTITY, about: "We make planners for busy owners.", amber: { eligible: true } })).run();
    await env.DB.prepare(`INSERT INTO gov_entities (id, lane, name, facts_json, updated_at) VALUES ('kers', 'valerie', 'Kers Test', ?, 0)`).bind(JSON.stringify({ about: "Event rentals.", amber: { eligible: true } })).run();
    const d = deps(net(), ok);
    await runGovDigest(env as any, AMBER_DAY, d);
    const mine = await env.DB.prepare(`SELECT * FROM gov_cards WHERE id = 'gva_rrh_2026-12'`).first<any>();
    const kit = JSON.parse(mine.kit_json);
    expect(kit.refused).toEqual([]);
    expect(kit.fields.find((f: any) => f.label === "Payment ($15 fee)").owner).toBe(true);
    expect(d.writes.every((w) => w.fields.every((f) => !/EIN|@/.test(f.text)))).toBe(true);
    expect(await outbox("amber-kit:rrh:2026-12")).not.toBeNull();
    const hers = await env.DB.prepare(`SELECT status, kit_json FROM gov_cards WHERE id = 'gva_kers_2026-12'`).first<any>();
    expect(hers).toEqual({ status: "open", kit_json: null });
    expect(seen(await outbox("amber-confirm:kers:2026-12"))).toMatch(/\/tap\/gv[A-Za-z0-9]{28}\?do=yes/);

    // Next month the writer repeats December's words twice: the kit is held, never sent with a stale answer.
    const jan = Date.UTC(2027, 0, 15, 14, 0);
    await runGovDigest(env as any, jan, deps(net(), ok));
    const held = JSON.parse((await env.DB.prepare(`SELECT kit_json FROM gov_cards WHERE id = 'gva_rrh_2027-01'`).first<any>()).kit_json);
    expect(held.refused.join(" ")).toMatch(/too close to last month/);
  });

  it("Valerie's No: a GET only confirms; the POST records not eligible, no kit is written, and the monthly check stops", async () => {
    await env.DB.prepare(`INSERT INTO gov_entities (id, lane, name, facts_json, updated_at) VALUES ('kers', 'valerie', 'Kers Test', ?, 0)`).bind(JSON.stringify({ about: "Event rentals.", amber: { eligible: true } })).run();
    const d = deps(net(), ok);
    await runGovDigest(env as any, AMBER_DAY, d);
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE id = 'gva_kers_2026-12'`).first<any>();
    expect(seen(await outbox("amber-confirm:kers:2026-12"))).toContain(`/tap/${card.tap_token}?do=no`);
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=no`)).text).toContain('method="post"');
    expect((await env.DB.prepare(`SELECT status FROM gov_cards WHERE id = ?`).bind(card.id).first<any>()).status).toBe("open");
    await tap(`/api/auth/tap/${card.tap_token}?do=no`, "POST");
    expect(await env.DB.prepare(`SELECT status, reason, kit_json FROM gov_cards WHERE id = ?`).bind(card.id).first<any>()).toEqual({ status: "no", reason: "not_eligible", kit_json: null });
    // A Yes after the No changes nothing: the first answer stands.
    await tap(`/api/auth/tap/${card.tap_token}?do=yes`, "POST");
    await runGovDigest(env as any, AMBER_DAY + 3_600_000, d);
    expect(await env.DB.prepare(`SELECT status, kit_json FROM gov_cards WHERE id = ?`).bind(card.id).first<any>()).toEqual({ status: "no", kit_json: null });
    expect(await outbox("amber-kit:kers:2026-12")).toBeNull();
    await runGovDigest(env as any, Date.UTC(2027, 0, 15, 14, 0), deps(net(), ok));
    expect(await outbox("amber-confirm:kers:2027-01")).toBeNull();
  });

  it("Stop on an Amber email: a GET only confirms; the POST ends the series, even for a month already confirmed", async () => {
    await env.DB.prepare(`INSERT INTO gov_entities (id, lane, name, facts_json, updated_at) VALUES ('kers', 'valerie', 'Kers Test', ?, 0)`).bind(JSON.stringify({ about: "Event rentals.", amber: { eligible: true } })).run();
    await runGovDigest(env as any, AMBER_DAY, deps(net(), wait)); // no kit yet: the free allowance is out
    const card = await env.DB.prepare(`SELECT * FROM gov_cards WHERE id = 'gva_kers_2026-12'`).first<any>();
    expect(seen(await outbox("amber-confirm:kers:2026-12"))).toContain(`/tap/${card.tap_token}?do=stop`);
    await tap(`/api/auth/tap/${card.tap_token}?do=yes`, "POST");
    expect((await tap(`/api/auth/tap/${card.tap_token}?do=stop`)).text).toContain('method="post"');
    const facts = async () => JSON.parse((await env.DB.prepare(`SELECT facts_json FROM gov_entities WHERE id = 'kers'`).first<any>()).facts_json).amber;
    expect((await facts()).stopped).toBeUndefined();
    await tap(`/api/auth/tap/${card.tap_token}?do=stop`, "POST");
    expect(await facts()).toMatchObject({ eligible: true, stopped: true });
    await runGovDigest(env as any, AMBER_DAY + 3_600_000, deps(net(), ok));
    expect(await outbox("amber-kit:kers:2026-12")).toBeNull();
    await runGovDigest(env as any, Date.UTC(2027, 0, 15, 14, 0), deps(net(), ok));
    expect(await outbox("amber-confirm:kers:2027-01")).toBeNull();
  });

  it("out of free allowance: no kit is written and the next tick retries", async () => {
    await env.DB.prepare(`UPDATE gov_entities SET facts_json = ? WHERE id = 'rrh'`).bind(JSON.stringify({ ...ENTITY, about: "We make planners.", amber: { eligible: true } })).run();
    await runGovDigest(env as any, AMBER_DAY, deps(net(), wait));
    expect((await env.DB.prepare(`SELECT kit_json FROM gov_cards WHERE id = 'gva_rrh_2026-12'`).first<any>()).kit_json).toBeNull();
    await runGovDigest(env as any, AMBER_DAY + 3_600_000, deps(net(), ok));
    expect((await env.DB.prepare(`SELECT kit_json FROM gov_cards WHERE id = 'gva_rrh_2026-12'`).first<any>()).kit_json).not.toBeNull();
  });
});
