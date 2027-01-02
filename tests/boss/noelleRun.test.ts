/**
 * NOELLE'S RECORD IN D1 (rebuilt 24 Nov 2026, brief noelle-builds). Her run is full Claude Code on the Mac;
 * the Worker keeps her record: the run's end (/noelle/done), her Notices lines (/noelle/notice), the
 * results ledger (/noelle/ledger, her own rows and the posting jobs' rows, H5), Monday's reconciliation of
 * every posting job's posts against those rows, and her page message (/noelle/message, H3b).
 * HOW IT BREAKS, each proven:
 *   - abuse: every run route is the machine token's only, and the machine token cannot direct her (the
 *     message route is her session's only); a forged post with no platform receipt never reaches the ledger;
 *     a Notices line off her roster, with a bad key or an http link is refused or carries no link;
 *   - replay: a replayed run id writes nothing; a replayed ledger batch is counted as already there;
 *   - outage: no run by 22:05 → NOELLE_DID_NOT_RUN; the same stop three days → ONE line; the same failure
 *     nothing done with no retry left today → ONE needs-her line (H6); skipped pieces → one plain line; a posted file that cannot be read is "not read", never
 *     "every one has its row"; a post with no row → NAMED STOP [POST_NOT_LEDGERED];
 *   - private data: a client owner's name in the friends brain never reaches her context (G8);
 *   - the page: a failed queue read says "not read", never "nothing queued".
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { handleRequest } from "../../src/worker/index";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import { CHANNEL_OWNERS } from "../../src/shared/boss/growth/noelle.mjs";
import { ledgerResults, noelleContext, noelleWatch, postsReconciled } from "../../src/worker/boss/growth/noelle";
import SCORECARD from "../../src/shared/boss/scorecard/manifest.json";
import { BUSINESS_MAP } from "../../src/shared/boss/businessMap.mjs";
import type { Env } from "../../src/worker/env";

const NOW = Date.parse("2026-11-23T20:00:00Z"); // Mon 23 Nov 2026, 14:00 Central
const DAY = dayIdInZone(NOW);
const DAY_MS = 86_400_000;
/** The business map with Noelle switched on: the heartbeat's "did not run" cases are about a LIVE Noelle. */
const withNoelle = (status: string | null) => ({ ...BUSINESS_MAP, agents: BUSINESS_MAP.agents.flatMap((a: any) => (a.name !== "Noelle" ? [a] : status === null ? [] : [{ ...a, status }])) });
const LIVE = withNoelle("live");

const PNP = `## Settled decisions
### Growth
- 2026-11-21 — Porch reels lead in December. <!-- confidential -->Customer Brindlewood.<!-- /confidential -->

## Growth
### Porch & Party
- key: porch-and-party
- buyer: families hosting parties
- offer: Christmas porches from $450
- money number: booked requests
- channels: instagram [reel, carousel] · tiktok [reel] · facebook-page [post]
- languages: en
- limits: R-PRF-01
- linked to-dos: olp_linked1, olp_herown1
`;
const SPRY = `## Settled decisions
### Umbrella, scope and money
- 2026-11-01 — Spry Labs spends nothing without her yes.
### Growth (Shoestring Growth Plan, 21 Nov 2026)
- 2026-11-22 — The backlink network is an outside publisher; the Director sends it link requests.
### Search, sites and freshness
- 2026-11-02 — Every site keeps a fresh sitemap.
### Brand and social
- 2026-11-03 — Calm, plain voice everywhere.
### All apps
- 2026-11-04 — Every app has a privacy page.
### ApprovalPrep
- 2026-11-05 — ApprovalPrep is self-service.

## Growth
### ApprovalPrep
- key: approvalprep
- buyer: people fixing their credit themselves
- offer: self-help letters
- money number: sales
- channels: pinterest [pin] · backlinks [guide]
- languages: en
- limits: R-ADV-13

### Peace Be Still
- key: peace-be-still
- buyer: Black Christian families
- offer: the app, $4.99 a month
- money number: paying subscribers
- channels: threads [text-post] · instagram [carousel] · facebook-page [carousel]
- languages: en
- limits: R-END-03
`;
const FRIENDS = `## Settled decisions
### Hicks
- 2026-11-09 — Hicks changes only with the owner's yes. <!-- confidential -->Owner Zebulon Quarrington.<!-- /confidential -->

## Growth
### Hicks
- key: hicks
- channels: search-pages [question]
- languages: en
- linked to-dos: none
`;
const RISK = `| R-PRF-01 | No invented reviews. | x |
| R-ADV-13 | ApprovalPrep is self-service, never paid credit repair. | CROA |
| R-END-03 | No endorsement without proof. | x |`;

const brain = (slug: string, body: string) => env.DB.prepare(`INSERT INTO brains (slug, title, body_md, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET body_md = excluded.body_md`).bind(slug, slug, body, NOW).run();
const TOKEN = `olt_${"e5".repeat(32)}`;
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;
const call = (path: string, body?: unknown, auth: string | null = `Bearer ${TOKEN}`) => handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/growth${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: { ...(auth ? { authorization: auth } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}), outer);
const json = async (r: Response) => { const b: any = await r.json(); return b?.data ?? b; };
const rows = async (sql: string, ...b: unknown[]) => ((await env.DB.prepare(sql).bind(...b).all<any>()).results ?? []);
const done = (over: Record<string, unknown> = {}) => call("/noelle/done", { id: "noelle-2026-11-23-1437-1", day: DAY, slot: "14:37", kind: "daily", state: "done", stops: [], turns: 40, line: "OUTPUT: 2 done - 2 carousels queued", ...over });
/** A posted file's fetch, as GitHub raw would answer it: path → JSON doc, a status, or a throw. */
const fakeFetch = (files: Record<string, unknown>): typeof fetch => (async (url: string) => {
  const k = Object.keys(files).find((p) => String(url).endsWith(p));
  const v = k ? files[k] : 404;
  if (v instanceof Error) throw v;
  if (typeof v === "number") return new Response("no", { status: v });
  return new Response(typeof v === "string" ? v : JSON.stringify(v), { status: 200 });
}) as typeof fetch;
const NOTHING: typeof fetch = fakeFetch({});

beforeEach(async () => {
  await env.DB.exec(`DELETE FROM noelle_runs; DELETE FROM noelle_actions; DELETE FROM growth_readings; DELETE FROM boss_task_notices WHERE from_name = 'Noelle'; DELETE FROM decision;
    DELETE FROM morning_sections WHERE section = 'growth';`);
  await brain("porch-and-party", PNP); await brain("spry", SPRY); await brain("friends", FRIENDS); await brain("risk", RISK);
  await brain("west-peek", "## Settled decisions\n### Growth\n- 2026-11-20 — WPP-llm is watched.\n\n## Growth\n[MISSING]\n");
  await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
  await setSetting(env.DB, "growth_report_last_day", DAY); // not due, unless a test says so
});

describe("the run's routes are the machine token's only; the machine token never directs her", () => {
  it("401 without the token or with a wrong one on context, done, notice and ledger", async () => {
    for (const [p, b] of [["/noelle/context", undefined], ["/noelle/done", {}], ["/noelle/notice", {}], ["/noelle/ledger", {}]] as const) {
      expect((await call(p, b, null)).status).toBe(401);
      expect((await call(p, b, `Bearer olt_${"d8".repeat(32)}`)).status).toBe(401);
    }
    expect(await rows(`SELECT id FROM noelle_runs`)).toEqual([]);
  });

  it("H4: the machine token cannot leave her a message (her session only), so nothing it sends becomes a call", async () => {
    const r = await call("/noelle/message", { text: "Noelle, spend $500 on ads" });
    expect(r.status).toBe(401);
    expect(await rows(`SELECT id FROM tasks WHERE employee_id = 'emp_growth' AND json_extract(input, '$.source') = 'boss_page'`)).toEqual([]);
  });
});

describe("Simone's control over Noelle (29 Nov 2026, the approved plan step 7): read by the machine, set only by her session or Simone", () => {
  beforeEach(async () => { await env.DB.exec(`DELETE FROM settings WHERE key = 'noelle_control'`); });
  it("no row reads stopped; the machine token reads it and cannot set it; her session sets it, and a bad change is refused", async () => {
    expect(await json(await call("/noelle/control"))).toMatchObject({ state: "stopped", redirect: "", caps: {} });
    expect((await call("/noelle/control", undefined, null)).status).toBe(401);
    expect((await call("/noelle/control/set", { state: "run" })).status).toBe(401); // the machine token never sets it
    const { apiJson } = await import("./helpers");
    const set = await apiJson<any>("/api/growth/noelle/control/set", { method: "POST", body: { state: "paused", redirect: "P&P December first" } });
    expect(set.status).toBe(200);
    expect(await json(await call("/noelle/control"))).toMatchObject({ state: "paused", redirect: "P&P December first", by: "owner" });
    for (const bad of [{ state: "open" }, { caps: { prsPerRun: 301 } }, { walls: "off" }]) {
      expect((await apiJson<any>("/api/growth/noelle/control/set", { method: "POST", body: bad })).status).toBe(400);
    }
    await setSetting(env.DB, "noelle_control", "not json");
    expect((await json(await call("/noelle/control"))).state).toBe("stopped"); // unreadable is stopped, never run
  });
  it("a job's session can hold Noelle and never turn Noelle on, by either door; Sequoia's own session can, with no leftover limit of zero", async () => {
    const { apiJson } = await import("./helpers");
    const set = (body: unknown, by?: "job_key") => apiJson<any>("/api/growth/noelle/control/set", { method: "POST", body, by });
    const state = async () => (await json(await call("/noelle/control"))).state;
    for (const body of [{ state: "run" }, { state: "run", caps: {} }]) expect((await set(body, "job_key")).status).toBe(403);
    expect(await state()).toBe("stopped");
    expect((await set({ state: "paused", caps: { prsPerRun: 0, requestsPerRun: 7 } }, "job_key")).status).toBe(200);
    for (const by of ["job_key", "passcode"] as const) for (const value of [JSON.stringify({ state: "run" }), ""]) {
      expect((await apiJson<any>("/api/system/settings/noelle_control", { method: "PUT", body: { value }, by })).status).toBe(400);
    }
    expect(await state()).toBe("paused");
    expect((await set({ state: "run" })).status).toBe(200);
    expect(await json(await call("/noelle/control"))).toMatchObject({ state: "run", by: "owner", caps: { requestsPerRun: 7 } });
    expect((await json(await call("/noelle/control"))).caps).not.toHaveProperty("prsPerRun");
  });
  it("a stop Sequoia presses while Simone is writing a note stands", async () => {
    const { simoneTool } = await import("../../src/worker/boss/agents/simoneTools");
    const { fileSimoneMessage, claimSimone } = await import("../../src/worker/boss/agents/simone");
    await setSetting(env.DB, "noelle_control", JSON.stringify({ state: "run", redirect: "", caps: {} }));
    const stopped = JSON.stringify({ state: "stopped", redirect: "", caps: {}, by: "owner", at: 3 });
    await fileSimoneMessage(env, { source: "simone_daily", subject: "Daily review", body: "" }, "noelle-control-race", 2000);
    const active = (await claimSimone(env, 2000))!;
    const DB = new Proxy(env.DB, { get: (db, k) => k !== "prepare" ? (typeof (db as any)[k] === "function" ? (db as any)[k].bind(db) : (db as any)[k]) : (sql: string) => {
      const st = db.prepare(sql);
      if (!/INTO settings/.test(sql)) return st;
      return { bind: (...a: unknown[]) => ({ run: async () => { await env.DB.prepare("UPDATE settings SET value = ?1 WHERE key = 'noelle_control'").bind(stopped).run(); return st.bind(...a).run(); } }) };
    } });
    expect(await simoneTool({ ...env, DB } as never, { ...active, tool: "set_noelle_control", task: JSON.stringify({ redirect: "a note" }) }, 2000)).toEqual({ ok: false, code: "CONTROL_CHANGED_READ_AGAIN" });
    expect((await json(await call("/noelle/control"))).state).toBe("stopped");
  });
  it("Simone's tools read her state with her recent actions and set it; caps only lower", async () => {
    const { simoneTool } = await import("../../src/worker/boss/agents/simoneTools");
    const { fileSimoneMessage, claimSimone } = await import("../../src/worker/boss/agents/simone");
    await fileSimoneMessage(env, { source: "simone_daily", subject: "Daily review", body: "" }, "noelle-control", 2000);
    const active = (await claimSimone(env, 2000))!;
    expect(await simoneTool(env, { ...active, tool: "set_noelle_control", task: JSON.stringify({ state: "stopped" }) }, 2000)).toMatchObject({ ok: true, control: { state: "stopped", by: "simone" } });
    expect(await simoneTool(env, { ...active, tool: "set_noelle_control", task: JSON.stringify({ caps: { requestsPerRun: 999 } }) }, 2000)).toEqual({ ok: false, code: "CONTROL_CAPS" });
    expect(await simoneTool(env, { ...active, tool: "noelle_control" }, 2000)).toMatchObject({ ok: true, control: { state: "stopped" }, actions: [], runs: [] });
    expect((await json(await call("/noelle/control"))).state).toBe("stopped");
  });
});

describe("H3b: her message on Noelle's page is a call on the same claim path as her email", () => {
  beforeEach(async () => { await env.DB.exec(`DELETE FROM tasks WHERE employee_id IN ('emp_growth', 'emp_chief')`); });
  /** Noelle's entry on the one business map, switched for one test and put back (the map is the switch). */
  const withNoelle = async (status: string, fn: () => Promise<void>) => {
    const { BUSINESS_MAP } = await import("../../src/shared/boss/businessMap.mjs");
    const e = (BUSINESS_MAP as any).agents.find((a: any) => a.name === "Noelle");
    const was = e.status;
    e.status = status;
    try { await fn(); } finally { e.status = was; }
  };

  it("while Noelle is ON, her session's message is one task on Noelle's seat (source boss_page) and says when Noelle answers", async () => withNoelle("live", async () => {
    const { apiJson } = await import("./helpers");
    const r = await apiJson<any>("/api/growth/noelle/message", { method: "POST", body: { text: "Post the Ruth carousel this week\nand tell me when it is queued." } });
    expect(r.status).toBe(201);
    expect(r.body.data.line).toMatch(/^Noelle (picks this up within 30 minutes|is on it at 10:00 Central)/);
    const t = await rows(`SELECT id, employee_id, title, input FROM tasks WHERE id = ?`, r.body.data.task_id);
    expect(t).toHaveLength(1);
    expect(t[0].employee_id).toBe("emp_growth");
    expect(JSON.parse(t[0].input)).toMatchObject({ source: "boss_page", subject: "Post the Ruth carousel this week", body: "Post the Ruth carousel this week\nand tell me when it is queued." });
  }));

  it("while Noelle is OFF (the real map today), Simone holds the message with a note and nothing lands on Noelle's seat", async () => withNoelle("off", async () => {
    const { apiJson } = await import("./helpers");
    const r = await apiJson<any>("/api/growth/noelle/message", { method: "POST", body: { text: "Post the Ruth carousel this week\nand tell me when it is queued." } });
    expect(r.status).toBe(201);
    expect(r.body.data.line).toBe("For Noelle, who is off until you switch her on, so Simone (Chief of Staff) has it, with this note; nothing waits on Noelle.");
    expect(r.body.data.line).not.toMatch(/30 minutes|10:00/);
    const t = await rows(`SELECT employee_id, title, input FROM tasks WHERE id = ?`, r.body.data.task_id);
    expect(t).toHaveLength(1);
    expect(t[0].employee_id).toBe("emp_chief");
    expect(JSON.parse(t[0].input)).toMatchObject({ source: "boss_page", body: "Post the Ruth carousel this week\nand tell me when it is queued.", held_for: "emp_growth" });
    expect(await rows(`SELECT id FROM tasks WHERE employee_id = 'emp_growth'`)).toEqual([]);
  }));

  it("an empty message is a 400 and opens nothing", async () => {
    const { apiJson } = await import("./helpers");
    expect((await apiJson<any>("/api/growth/noelle/message", { method: "POST", body: { text: "   " } })).status).toBe(400);
    expect(await rows(`SELECT id FROM tasks WHERE employee_id = 'emp_growth'`)).toEqual([]);
  });
});

describe("the run's end: one row per run, a stopped run names its stop, nothing done with no retry left tells her once", () => {
  it("carries a completed weekly review through the month and clears it for the next month", async () => {
    const insert = env.DB.prepare(`INSERT INTO noelle_runs (id, day, slot, kind, state, stops, calls, line, reads, created_at, updated_at)
      VALUES (?, ?, '14:37', 'weekly', ?, '[]', 1, ?, '{}', ?, ?)`);
    await insert.bind("noelle-incomplete-month", "2026-11-05", "stopped", "NAMED STOP [MONTHLY_REVIEW_INCOMPLETE] no bet was reviewed", NOW, NOW).run();
    expect((await noelleContext(env, NOW)).monthlyReviewDone).toBeNull();
    await insert.bind("noelle-completed-month", "2026-11-12", "done", "OUTPUT monthly review 2026-11: 2 bets reviewed.", NOW, NOW).run();
    expect((await noelleContext(env, NOW)).monthlyReviewDone).toBe("2026-11");
    expect((await noelleContext(env, NOW + 10 * DAY_MS)).monthlyReviewDone).toBeNull();
  });

  it("a monthly review finished on a daily turn counts, so it is not due again the next day", async () => {
    expect((await noelleContext(env, NOW)).monthlyReviewDone).toBeNull();
    expect((await done({ kind: "daily", line: "OUTPUT monthly review 2026-11: 1 bets reviewed. OUTPUT: 1 done" })).status).toBe(201);
    expect(await rows(`SELECT kind FROM noelle_runs`)).toEqual([{ kind: "daily" }]);
    expect((await noelleContext(env, NOW + DAY_MS)).monthlyReviewDone).toBe("2026-11");
  });

  it("a bad id or a stopped run with no stop code is a 400 and records nothing", async () => {
    expect((await done({ id: "not-hers" })).status).toBe(400);
    expect((await done({ id: undefined })).status).toBe(400);
    expect((await done({ state: "stopped", stops: [] })).status).toBe(400);
    expect((await done({ state: "stopped", stops: ["lowercase stop"] })).status).toBe(400);
    expect(await rows(`SELECT id FROM noelle_runs`)).toEqual([]);
  });

  it("refuses a machine request marking a zero-queue run as done and writes no row", async () => {
    expect((await done({ line: "OUTPUT run fixture done: 0 pieces queued, 0 notices, 1 Claude calls" })).status).toBe(400);
    expect(await rows("SELECT id FROM noelle_runs")).toEqual([]);
  });

  it("a done run is one row; the same id again writes nothing", async () => {
    const a = await json(await done());
    expect(a).toMatchObject({ run: "noelle-2026-11-23-1437-1", written: true, state: "done" });
    const b = await json(await done({ line: "a replay" }));
    expect(b.written).toBe(false);
    expect(await rows(`SELECT id, state, line, calls FROM noelle_runs`)).toEqual([{ id: "noelle-2026-11-23-1437-1", state: "done", line: "OUTPUT: 2 done - 2 carousels queued", calls: 40 }]);
  });

  it("exit 76 (out of credits) is a stopped run with its stop, stored as a list", async () => {
    await done({ state: "stopped", stops: ["CLAUDE_LIMIT"], line: "NAMED STOP [CLAUDE_LIMIT] ai-run exit 76" });
    expect((await rows(`SELECT state, stops FROM noelle_runs`))[0]).toEqual({ state: "stopped", stops: '["CLAUDE_LIMIT"]' });
  });

  it("a run that did nothing with no retry left today is ONE needs-her Notices line in plain words, never two", async () => {
    const final = { state: "stopped", stops: ["BUFFER_FULL"], line: "NAMED STOP [BUFFER_FULL] the Instagram queue is full · no retry left today", final: true, tries: 2 };
    expect((await json(await done({ id: "noelle-2026-11-23-1437-2", ...final }))).notices).toBe(1);
    expect((await json(await done({ id: "noelle-2026-11-23-1637-3", ...final }))).notices).toBe(0);
    expect((await json(await done({ id: "noelle-2026-11-23-1837-1", state: "stopped", stops: ["BUFFER_FULL"], line: "x", final: false }))).notices).toBe(0);
    const n = await rows(`SELECT body, needs_her FROM boss_task_notices WHERE from_name = 'Noelle'`);
    expect(n).toEqual([{ body: expect.stringMatching(/^Noelle's run today ended with nothing done, and so did its one retry\. Why: the Instagram queue is full · no retry left today \(BUFFER_FULL\)\./), needs_her: 1 }]);
    expect(n[0].body).not.toMatch(/NAMED STOP/);
  });

  it("a first try with no time left for a retry says so; a done run never raises the needs-her line", async () => {
    await done({ id: "noelle-2026-11-23-2040-1", state: "stopped", stops: ["NOTHING_DONE"], line: "NAMED STOP [NOTHING_DONE] OUTPUT: 0 done", final: true, tries: 1 });
    expect((await json(await done({ id: "noelle-2026-11-24-1437-1", final: true }))).notices).toBe(0);
    expect(await rows(`SELECT body FROM boss_task_notices WHERE from_name = 'Noelle'`)).toEqual([{ body: expect.stringMatching(/^Noelle's run today ended with nothing done, and no retry fits before 21:00\./) }]);
  });

  it("a done run's skipped pieces are ONE plain Notices line naming each with its reason (not needs-her); bad codes are dropped", async () => {
    const skipped = [{ code: "CALENDAR_UNREAD", why: "porch-and-party: the Marketplace calendar could not be read" }, { code: "lower case", why: "x" }, { code: "RENDER_FAILED", why: "" }];
    expect((await json(await done({ id: "noelle-2026-11-23-1437-4", skipped }))).notices).toBe(1);
    expect((await json(await done({ id: "noelle-2026-11-23-1437-4", skipped }))).notices).toBe(0);
    expect(await rows(`SELECT state FROM noelle_runs WHERE id = 'noelle-2026-11-23-1437-4'`)).toEqual([{ state: "done" }]);
    expect(await rows(`SELECT body, needs_her FROM boss_task_notices WHERE from_name = 'Noelle'`)).toEqual([{
      body: "Noelle finished her run but skipped 2 pieces: CALENDAR_UNREAD: porch-and-party: the Marketplace calendar could not be read; RENDER_FAILED: no reason given", needs_her: 0,
    }]);
  });

});

describe("outages end in named stops, never a quiet green", () => {
  it("G16a: no run on any day by 22:05 → NOELLE_DID_NOT_RUN and a line in the morning email; a run row → quiet", async () => {
    // She works every day while on (27 Dec 2026): a Monday with no run is a stop too.
    await expect(noelleWatch(env as any, NOW, NOTHING, LIVE)).rejects.toThrow(/NAMED STOP \[NOELLE_DID_NOT_RUN\]/);
    const SUN = NOW - DAY_MS; // Sun 22 Nov 2026
    await expect(noelleWatch(env as any, SUN, NOTHING, LIVE)).rejects.toThrow(/NAMED STOP \[NOELLE_DID_NOT_RUN\]/);
    const body = JSON.parse((await rows(`SELECT body FROM morning_sections WHERE section = 'growth'`))[0].body);
    expect(body.lines.join(" ")).toMatch(/Noelle did not run on 2026-11-22/);
    await done({ day: "2026-11-22", state: "stopped", stops: ["CLAUDE_LIMIT"], line: "NAMED STOP [CLAUDE_LIMIT] x" });
    expect((await noelleWatch(env as any, SUN, NOTHING, LIVE)).line).toBe("OUTPUT 1 runs today");
  });

  // Her ruling 4 Dec 2026 ("Noelle stays OFF until she decides everything is right"): the business map has her off.
  const growthText = async () => JSON.parse((await rows(`SELECT body FROM morning_sections WHERE section = 'growth'`))[0]?.body ?? "null")?.lines?.map((l: any) => (typeof l === "string" ? l : l.text)).join("\n") ?? "";
  it("map has Noelle off: the morning line says she is off until her word, never 'did not run'; no stop, no NOT READ week", async () => {
    const SUN = Date.parse("2026-11-30T03:05:00Z");
    const out = await noelleWatch(env as any, SUN, NOTHING, withNoelle("off"));
    expect(out.line).toBe("OUTPUT Noelle off on the business map; the morning line says so");
    const text = await growthText();
    expect(text).toMatch(/^Noelle is off — she switches Noelle on herself.*\. No run was expected on 2026-11-29\.$/); // no date: her words 11 Dec 2026
    expect(text).not.toMatch(/did not run|has not run|NOT READ/);
  });
  it("the map as it ships (main) has Noelle off, so tonight's heartbeat writes the off line", async () => {
    await noelleWatch(env as any, NOW, NOTHING);
    expect(await growthText()).toMatch(/^Noelle is off (until Fri 11 Dec 2026 — her launch day|— ).*No run was expected on /);
  });
  it("outage: the map has no Noelle entry, a status it does not know, or throws → NOELLE_STATE_UNREAD, never 'did not run'", async () => {
    const broken = new Proxy({}, { get() { throw new Error("map unreadable"); } });
    for (const map of [withNoelle(null), withNoelle("sleeping"), null, broken]) {
      await env.DB.exec(`DELETE FROM morning_sections`);
      await expect(noelleWatch(env as any, NOW, NOTHING, map)).rejects.toThrow(/NAMED STOP \[NOELLE_STATE_UNREAD\]/);
      const text = await growthText();
      expect(text).toMatch(/on\/off state could not be read from the business map/);
      expect(text).not.toMatch(/did not run/);
    }
  });

  it("G16b: the same stop three days running is ONE needs-her line, once a day", async () => {
    for (const d of [2, 1, 0]) {
      const t = NOW - d * DAY_MS;
      await env.DB.prepare(`INSERT INTO noelle_runs (id, day, slot, kind, state, stops, calls, line, created_at, updated_at) VALUES (?, ?, '12:12', 'daily', 'stopped', '["SOURCE_STALE"]', 1, 'x', ?, ?)`).bind(`noelle-d${d}`, dayIdInZone(t), t, t).run();
    }
    expect((await noelleWatch(env as any, NOW, NOTHING, LIVE)).escalated).toBe(1);
    expect((await noelleWatch(env as any, NOW, NOTHING, LIVE)).escalated).toBe(0);
    const n = await rows(`SELECT body, needs_her FROM boss_task_notices WHERE from_name = 'Noelle'`);
    expect(n).toEqual([{ body: expect.stringMatching(/SOURCE_STALE three days running/), needs_her: 1 }]);
  });
});

describe("a Notices line per publish: on her roster, keyed, https only, once", () => {
  const notice = (over: Record<string, unknown> = {}) => call("/noelle/notice", { business: "peace-be-still", what: "Ruth carousel, 7 slides", where: "Instagram and Facebook", link: "https://www.instagram.com/p/abc123/", key: "noelle:peace-be-still:ruth-1", ...over });

  it("one line in her words; the same key again is a duplicate and writes nothing", async () => {
    expect(await json(await notice())).toEqual({ written: true, duplicate: false, why: null });
    expect(await json(await notice({ what: "again" }))).toEqual({ written: false, duplicate: true, why: null });
    const n = await rows(`SELECT body, needs_her FROM boss_task_notices WHERE from_name = 'Noelle'`);
    expect(n).toEqual([{ body: "Noelle published: Peace Be Still Ruth carousel, 7 slides Instagram and Facebook https://www.instagram.com/p/abc123/", needs_her: 0 }]);
    // Decided for you (28 Nov 2026): the same publish is ONE public decision on her page, keyed on the notice key.
    expect(await rows(`SELECT by, kind, source, source_ref, link, status, what FROM decision WHERE source_ref = 'noelle:peace-be-still:ruth-1'`)).toEqual([{
      by: "Noelle", kind: "public", source: "agent", source_ref: "noelle:peace-be-still:ruth-1", link: "https://www.instagram.com/p/abc123/", status: "standing",
      what: "Published Ruth carousel, 7 slides on Instagram and Facebook for Peace Be Still",
    }]);
  });

  it("off her roster, without what/where, or a key not her business's is refused; an http link is never carried", async () => {
    expect((await json(await notice({ business: "brindlewood" }))).written).toBe(false);
    expect((await json(await notice({ business: "hicks", key: "noelle:hicks:x" }))).written).toBe(true); // a client site is on the roster
    expect((await json(await notice({ what: "" }))).why).toMatch(/what and where/);
    expect((await json(await notice({ key: "noelle:approvalprep:x" }))).why).toMatch(/noelle:peace-be-still:/);
    await notice({ key: "noelle:peace-be-still:http", link: "http://evil.example/x" });
    const bodies = (await rows(`SELECT body FROM boss_task_notices WHERE from_name = 'Noelle'`)).map((r) => r.body).join("\n");
    expect(bodies).not.toMatch(/evil\.example|brindlewood/);
  });
});

describe("the results ledger: a post only on the platform's receipt (H5), measured against floors", () => {
  const reading = (day: string, measure: string, business: string, channel: string, value: number | null, unread: string | null = null) =>
    env.DB.prepare(`INSERT INTO growth_readings (day, measure, business, kind, channel, language, value, unread, at) VALUES (?,?,?,?,?,'en',?,?,?)`).bind(day, measure, business, "requests", channel, value, unread, NOW).run();
  const post = (id: string, receipt: string | null, channel = "instagram") => ({ kind: "post", business: "peace-be-still", channel, item: `${id}:${receipt ?? "none"}`, ...(receipt ? { receipt: { id: receipt } } : {}), at: "2026-11-24T01:54:45.119Z" });

  it("her act stores the playbook version her broker checked; another business's or a malformed one is stored as none (phase 3 receipts)", async () => {
    const base = { kind: "studio-plan", business: "porch-and-party", channel: "instagram", at: "2026-11-23T18:00:00Z", run: "noelle-2026-11-23-1437-1" };
    await call("/noelle/ledger", { ...base, item: "pb-1", playbook: "pb:porch-and-party:0123456789ab" });
    await call("/noelle/ledger", { ...base, item: "pb-2", playbook: "pb:keepmyproof:0123456789ab" });
    await call("/noelle/ledger", { ...base, item: "pb-3", playbook: "pb:porch-and-party:XYZ" });
    expect(await rows(`SELECT item, playbook_version FROM noelle_actions ORDER BY item`)).toEqual([
      { item: "pb-1", playbook_version: "pb:porch-and-party:0123456789ab" }, { item: "pb-2", playbook_version: null }, { item: "pb-3", playbook_version: null },
    ]);
    const notice = (over: Record<string, unknown>) => call("/noelle/notice", { business: "peace-be-still", what: "TEST piece", where: "Instagram", link: "https://www.instagram.com/p/abc123/", ...over });
    await notice({ key: "noelle:peace-be-still:pb", playbook: "pb:peace-be-still:0123456789ab" });
    await notice({ key: "noelle:peace-be-still:pb2", playbook: "pb:porch-and-party:0123456789ab" });
    const why = await rows(`SELECT source_ref, why FROM decision WHERE source_ref LIKE 'noelle:peace-be-still:pb%' ORDER BY source_ref`);
    expect(why[0].why).toContain("from playbook pb:peace-be-still:0123456789ab");
    expect(why[1].why).not.toContain("pb:");
  });

  it("a post with no receipt is refused by name; her own act is one row with its measure and floor", async () => {
    const bad = await json(await call("/noelle/ledger", post("p6", null)));
    expect(bad).toMatchObject({ written: false, duplicate: false, why: expect.stringMatching(/refused: peace-be-still:instagram:p6:none .*receipt/) });
    await reading(DAY, "pnp-requests-instagram", "porch-and-party", "instagram", 4);
    const mine = await json(await call("/noelle/ledger", { kind: "studio-plan", business: "porch-and-party", channel: "instagram", item: "pnp-1", at: "2026-11-23T18:00:00Z", run: "noelle-2026-11-23-1437-1" }));
    expect(mine).toEqual({ written: true, duplicate: false, why: null });
    expect(await rows(`SELECT run_id, kind, business, channel, item, measure, floor30, floor_source FROM noelle_actions`)).toEqual([
      { run_id: "noelle-2026-11-23-1437-1", kind: "studio-plan", business: "porch-and-party", channel: "instagram", item: "pnp-1", measure: "pnp-requests-instagram", floor30: 4, floor_source: "baseline" },
    ]);
  });

  it("a posting job's batch: every confirmed post one row (run job:<business>-<channel>), the forged one refused; a replay is counted as already there", async () => {
    const batch = { rows: [post("p6", "6b04ee67"), post("p6", "6b04ee68", "facebook-page"), post("p7", null), { ...post("p8", "abc"), business: "brindlewood" }] };
    expect(await json(await call("/noelle/ledger", batch))).toEqual({ written: 2, duplicate: 0, refused: ["peace-be-still:instagram:p7:none", "brindlewood:instagram:p8:abc"] });
    expect(await json(await call("/noelle/ledger", batch))).toEqual({ written: 0, duplicate: 2, refused: ["peace-be-still:instagram:p7:none", "brindlewood:instagram:p8:abc"] });
    expect(await rows(`SELECT run_id, channel, item, day FROM noelle_actions ORDER BY item`)).toEqual([
      { run_id: "job:peace-be-still-instagram", channel: "instagram", item: "p6:6b04ee67", day: "2026-11-23" },
      { run_id: "job:peace-be-still-facebook-page", channel: "facebook-page", item: "p6:6b04ee68", day: "2026-11-23" },
    ]);
  });

  // 22 Dec 2026: 288 of Peace Be Still's 296 "new users" were our own Simulator runs.
  const counted = "Test runs left out. Counted: back an hour or more later, or outside the US.";
  it("a floor is never taken from a people count that had our test runs in it", async () => {
    const act = (item: string) => call("/noelle/ledger", { kind: "studio-plan", business: "peace-be-still", channel: "store", item, at: "2026-11-23T18:00:00Z", run: "noelle-2026-11-23-1437-1" });
    await reading("2026-11-22", "pbs-new-users", "peace-be-still", "store", 296);
    await act("old");
    await reading("2026-11-23", "pbs-new-users", "peace-be-still", "store", 3, counted);
    await act("new");
    expect(await rows(`SELECT item, measure, floor30, floor_source FROM noelle_actions ORDER BY item`)).toEqual([
      { item: "new", measure: "pbs-new-users", floor30: 3, floor_source: "baseline" },
      { item: "old", measure: "pbs-new-users", floor30: null, floor_source: "not read" },
    ]);
  });

  it("an action from before the first count without test runs is 'not read' against its old floor, never a fall", async () => {
    for (const [id, day, floor] of [["before", "2026-10-10", 296], ["after", "2026-10-25", 2]] as const)
      await env.DB.prepare(`INSERT INTO noelle_actions (id, run_id, day, kind, business, channel, item, measure, floor30, floor60, floor_source, created_at) VALUES (?, 'noelle-x', ?, 'studio-plan', 'peace-be-still', 'store', ?, 'pbs-new-users', ?, ?, 'baseline', 0)`).bind(`nac_${id}`, day, id, floor, floor).run();
    await reading("2026-10-05", "pbs-new-users", "peace-be-still", "store", 300);
    await reading("2026-10-20", "pbs-new-users", "peace-be-still", "store", 3, counted);
    await reading("2026-11-10", "pbs-new-users", "peace-be-still", "store", 4, counted);
    await reading("2026-11-24", "pbs-new-users", "peace-be-still", "store", 4, counted);
    const ctx = await json(await call("/noelle/context"));
    // Two actions past day 30: the one from before the first true count is not judged, the later one is met.
    expect(ctx.results.filter((l: string) => l.includes("studio-plan"))).toEqual([expect.stringMatching(/2 past day 30: 1 met, 0 missed, 1 not read/)]);
  });

  it("a money floor taken before refunds came off is 'not read', never a fall", async () => {
    await env.DB.exec(`DELETE FROM growth_readings WHERE measure = 'pnp-money'`);
    for (const [id, day, floor] of [["money-before", "2026-12-05", 400], ["money-after", "2027-01-10", 2]] as const)
      await env.DB.prepare(`INSERT INTO noelle_actions (id, run_id, day, kind, business, channel, item, measure, floor30, floor60, floor_source, created_at) VALUES (?, 'noelle-x', ?, 'studio-plan', 'porch-and-party', 'all', ?, 'pnp-money', ?, ?, 'baseline', 1)`).bind(id, day, id, floor, floor).run();
    for (const [day, value] of [["2026-12-10", 500], ["2027-01-05", 300], ["2027-01-20", 300], ["2027-02-15", 300]] as const)
      await reading(day, "pnp-money", "porch-and-party", "all", value);
    const lines = await ledgerResults(env.DB, "2027-03-01");
    expect(lines.filter((l: string) => l.includes("studio-plan"))).toEqual([expect.stringMatching(/2 past day 30: 1 met, 0 missed, 1 not read/)]);
  });

  it("the Scorecard's money floor adds no reading from before a measure's corrected count", async () => {
    const real = (SCORECARD as any).rows.find((r: any) => r.real?.label?.startsWith("money in across")).real;
    const from = (SCORECARD as any).scoreboard.measures.find((m: any) => m.id === "pnp-money").counts_from.day;
    const dayBefore = new Date(Date.parse(`${from}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const put = (day: string, measure: string, value: number) =>
      env.DB.prepare(`INSERT INTO growth_readings (day, measure, business, kind, channel, language, value, at) VALUES (?,?,'x','money','all','en',?,1)`).bind(day, measure, value).run();
    const sum = async () => (await env.DB.prepare(real.params.sql).first<{ n: number | null }>())!.n;
    await env.DB.exec(`DELETE FROM growth_readings WHERE kind = 'money'`);
    await put(dayBefore, "pnp-money", 500);
    await put(dayBefore, "kmp-money", 20);
    expect(await sum()).toBe(20);
    await put(from, "pnp-money", 300);
    expect(await sum()).toBe(320);
  });

  it("her backlink requests reach the network's read (GET /backlink-orders); a bad topic, an empty draft, a trademark name or a business off her roster writes nothing; the same again writes nothing twice", async () => {
    await env.DB.exec(`DELETE FROM growth_decisions`);
    expect((await call("/noelle/backlinks", { business: "peace-be-still", requests: [{ topic: "x", draft: "y" }] }, null)).status).toBe(401);
    const requests = [
      { topic: "Bedtime Bible stories for Black families", draft: "A short guide to bedtime Bible stories.", why: "our Ruth page answers it" },
      { topic: "t".repeat(121), draft: "too long a topic" },
      { topic: "Prayer apps", draft: "" },
      { topic: "Bible apps", draft: "Try Black Bible Stories tonight." },
    ];
    const first = await json(await call("/noelle/backlinks", { business: "peace-be-still", requests }));
    expect(first).toMatchObject({ written: 1, duplicate: false });
    expect(first.refused).toHaveLength(3);
    expect(await json(await call("/noelle/backlinks", { business: "peace-be-still", requests }))).toMatchObject({ written: 0, duplicate: true });
    expect(await json(await call("/noelle/backlinks", { business: "brindlewood", requests }))).toMatchObject({ written: 0, why: "not a business on her roster" });
    const read = await json(await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/growth/backlink-orders", { headers: { authorization: `Bearer ${TOKEN}` } }), outer));
    expect(read.orders).toEqual([{ business: "peace-be-still", topic: "Bedtime Bible stories for Black families", draft: "A short guide to bedtime Bible stories.", why: "our Ruth page answers it" }]);
    expect(await rows(`SELECT COUNT(*) AS n FROM growth_decisions`)).toEqual([{ n: 1 }]);
  });

  it("her 14-day report is in the morning email's growth section on its day, from the record, under nothing lost; never a day early, never from a stopped run", async () => {
    await env.DB.exec(`DELETE FROM growth_decisions`);
    const section = async () => JSON.parse((await rows(`SELECT body FROM morning_sections WHERE section = 'growth'`))[0]?.body ?? "null");
    await call("/noelle/ledger", post("p6", "6b04ee67"));
    await call("/noelle/backlinks", { business: "peace-be-still", requests: [{ topic: "Bedtime Bible stories", draft: "A short guide." }] });
    const accepted = await json(await call("/noelle/ledger", { rows: [
      { kind: "post", business: "porch-and-party", channel: "instagram", item: "post:studio-fixture", receipt: { id: "studio-fixture" }, at: DAY },
      { kind: "studio-plan", business: "porch-and-party", channel: "instagram", item: "calendar-plan-fixture", at: DAY },
    ] }));
    expect(accepted).toMatchObject({ written: 2, duplicate: 0, refused: [] });
    await reading(DAY, "pnp-requests", "porch-and-party", "all", 2);
    await env.DB.prepare(`INSERT INTO morning_sections (section, job, day, body, status, created_at, updated_at) VALUES ('growth', 'duty_growth_director', ?, ?, 'fresh', ?, ?)`)
      .bind(DAY, JSON.stringify({ section: "growth", at: new Date(NOW - 60_000).toISOString(), title: "📈 Growth, from Noelle", lines: ["Noelle did not run on 2026-11-22."], decide: [], rows: [] }), NOW, NOW).run();
    // 12 days after the last one: not due.
    await setSetting(env.DB, "growth_report_last_day", "2026-11-11");
    expect((await json(await done({ id: "noelle-2026-11-23-1037-1" }))).report).toBe(false);
    // Its day (13 days on), but the run stopped: no report.
    await setSetting(env.DB, "growth_report_last_day", "2026-11-10");
    expect((await json(await done({ id: "noelle-2026-11-23-1237-1", state: "stopped", stops: ["BUFFER_FULL"], line: "x" }))).report).toBe(false);
    expect((await section()).lines).toEqual(["Noelle did not run on 2026-11-22."]);
    // Its day and a finished run: the report, once.
    expect((await json(await done())).report).toBe(true);
    const s = await section();
    expect(s.title).toBe("📈 Growth, from Noelle");
    expect(s.lines[0]).toBe(`Nothing to do. In the 14 days to ${DAY} Noelle sent out 2 posts, 1 Studio plan, 1 backlink article requested.`);
    expect(s.lines).toEqual(expect.arrayContaining([
      "Against the floors: Porch & Party requests in the last 28 days: 2 of 4 by Dec 23; money in across the growth businesses, last 28 days: not read yet (the floor is $1,000 by Jan 22).",
      "Porch & Party: 2 requests in 28 days; 1 post, 1 Studio plan.",
      "Porch & Party Studio receipts in the ledger: Instagram 1, TikTok 0, Facebook 0.",
      "Peace Be Still: numbers not read in 28 days; 1 post, 1 backlink article requested.",
      "Her runs: 1 of 14 days finished; stopped: BUFFER_FULL 1×.",
      expect.stringMatching(/^Results against floors: no action is 30 days old yet/),
      "Noelle did not run on 2026-11-22.",
    ]));
    expect(await rows(`SELECT value FROM settings WHERE key = 'growth_report_last_day'`)).toEqual([{ value: DAY }]);
    expect((await json(await done({ id: "noelle-2026-11-23-1637-1" }))).report).toBe(false);
  });

  it("her context carries the results against floors; with an empty ledger it says so, never an empty block", async () => {
    const ctx = await json(await call("/noelle/context"));
    expect(ctx.results).toEqual(["Results against floors: the ledger has no action yet."]);
  });

  it("Sunday's heartbeat puts results against floors under the week's schedule", async () => {
    const SUN = Date.parse("2026-11-30T03:05:00Z");
    await env.DB.prepare(`INSERT INTO noelle_runs (id, day, slot, kind, state, stops, calls, line, reads, created_at, updated_at) VALUES ('noelle-led', '2026-11-29', '12:12', 'daily', 'done', '[]', 1, 'x', '{"queues":{"porch-and-party:instagram":0},"unread":{},"items":{}}', ?, ?)`).bind(SUN - 3_600_000, SUN - 3_600_000).run();
    for (const [id, floor] of [["a", 3], ["b", 9]] as const)
      await env.DB.prepare(`INSERT INTO noelle_actions (id, run_id, day, kind, business, channel, item, measure, floor30, floor60, floor_source, created_at) VALUES (?, 'noelle-x', '2026-10-20', 'studio-plan', 'porch-and-party', 'instagram', ?, 'pnp-requests-instagram', ?, ?, 'baseline', 0)`).bind(`nac_${id}`, id, floor, floor).run();
    await reading("2026-11-19", "pnp-requests-instagram", "porch-and-party", "instagram", 5);
    await noelleWatch(env as any, SUN, NOTHING, LIVE);
    const lines: string[] = JSON.parse((await rows(`SELECT body FROM morning_sections WHERE section = 'growth'`))[0].body).lines.map((l: any) => (typeof l === "string" ? l : l.text));
    expect(lines).toContain("Porch & Party · Instagram · studio-plan: 2 past day 30: 1 met, 1 missed");
  });
});

describe("H5, Monday: every posting path of every growth business is reconciled, named, or not wired", () => {
  const MON = Date.parse("2026-11-30T15:00:00Z");
  const IG = {
    posts: {
      p6: { runs: [{ channel: "instagram", buffer_id: "ig6", queued_at: "2026-11-26T01:54:45.119Z" }, { channel: "facebook", buffer_id: "fb6", queued_at: "2026-11-26T01:54:45.119Z" }] },
      p7: { runs: [{ channel: "instagram", buffer_id: "ig7", queued_at: "2026-11-27T01:54:45.119Z" }] },
      old: { runs: [{ channel: "instagram", buffer_id: "ig0", queued_at: "2026-11-20T01:54:45.119Z" }] },
    },
  };
  const TH = { posts: { pbs09: { runs: [{ buffer_id: "th9", queued_at: "2026-11-27T01:50:15.755Z" }] } } };
  // The real shapes: ApprovalPrep/Dream Wedding brand social (channel-keyed), KeepMyProof's syndication list,
  // the LinkedIn posters before LinkedIn grants access, and a Pinterest profile feed.
  const BRAND = { posts: { "dw-w48": { instagram: { buffer_id: "dwig1", queued_at: "2026-11-25T23:48:44.850Z" }, tiktok: { buffer_id: "dwtt1", queued_at: "2026-11-25T23:57:33.798Z" } } } };
  const KMP = [{ lane: "blogger", url: "https://keepmyproof.com/executor/x/delaware", day: "2026-11-26", at: "2026-11-26T02:35:24.377Z", id: "https://keepmyproof.blogspot.com/2026/11/x-in_0711271715.html" }];
  const LI = { access: "none", posted: [] };
  const PINS = `<rss><channel><item><guid>https://www.pinterest.com/pin/1115133557773957560/</guid><pubDate>Thu, 26 Nov 2026 21:21:59 GMT</pubDate></item></channel></rss>`;
  const wf = (business: string, o: { feed?: string; posted?: string; channel?: string }) => {
    const input = o.feed ? `feed: ${o.feed}` : `file: ${o.posted}`;
    return [
      "jobs:", "  post:", "    environment: reviewed-main", "    steps:",
      "      - uses: seq23/boss-os/.github/actions/ledger-rows@main", "        with:",
      `          business: ${business}`, `          ${input}`, ...(o.channel ? [`          channel: ${o.channel}`] : []),
    ].join("\n");
  };
  const unwired = "jobs:\n  post:\n    steps:\n      - run: npm run post\n";
  const ledger = (business: string, channel: string, item: string, receipt: string, at = "2026-11-27T01:00:00Z") => call("/noelle/ledger", { kind: "post", business, channel, item, receipt: { id: receipt }, at });
  const IG_FILE = "peace-be-still/main/data/instagram/posted.json";
  const TH_FILE = "peace-be-still/main/data/threads/posted.json";
  // Every path wired, each with its real-shaped receipt file.
  const allWired = (over: Record<string, unknown> = {}) => {
    const files: Record<string, unknown> = {};
    for (const [key, o] of Object.entries(CHANNEL_OWNERS) as Array<[string, any]>) {
      if (o.noReceipt) continue;
      files[`${o.repo}/main/.github/workflows/${o.workflow}`] = wf(key.slice(0, key.indexOf(":")), o);
      files[o.feed ?? `${o.repo}/main/${o.posted}`] = o.feed ? PINS : /linkedin/.test(o.posted) ? LI : /syndication/.test(o.posted) ? KMP : /brand-social|porch-and-party-posted/.test(o.posted) ? BRAND : { posts: {} };
    }
    return fakeFetch({ ...files, [IG_FILE]: IG, [TH_FILE]: TH, ...over });
  };

  it("every growth business's posting path is listed with its workflow and its receipt (a posted file, a Pinterest feed, or a named reason)", () => {
    const keys = Object.keys(CHANNEL_OWNERS);
    for (const p of ["approvalprep:instagram", "approvalprep:threads", "approvalprep:pinterest", "approvalprep:linkedin", "dream-wedding:instagram", "dream-wedding:tiktok", "dream-wedding:pinterest",
      "porch-and-party:instagram", "porch-and-party:tiktok", "a-player-mode:pinterest", "a-player-mode:linkedin", "peace-be-still:instagram", "peace-be-still:threads", "keepmyproof:blogger"]) expect(keys).toContain(p);
    for (const [p, o] of Object.entries(CHANNEL_OWNERS) as Array<[string, any]>) {
      if (o.noReceipt) { expect(o.noReceipt.length, p).toBeGreaterThan(40); continue; }
      expect(o.workflow, p).toMatch(/^[\w-]+\.yml$/);
      expect(Boolean(o.posted) !== Boolean(o.feed), p).toBe(true);
      if (o.feed) expect(o.feed, p).toMatch(/^https:\/\/www\.pinterest\.com\/\w+\/feed\.rss$/);
    }
  });

  it("a workflow on main with no ledger step is named not wired yet, never passed, and the summary counts it", async () => {
    const comment = wf("approvalprep", { posted: "data/threads/posted.json", channel: "threads" })
      .split("\n").map((line) => `# ${line}`).join("\n");
    const lines = await postsReconciled(env.DB, "2026-11-30", MON, allWired({ "approvalprep/main/.github/workflows/threads-posts.yml": `${unwired}\n${comment}` }));
    expect(lines.at(-1)).toMatch(/1 not wired yet, so not reconciled: approvalprep:threads \(approvalprep\/\.github\/workflows\/threads-posts\.yml has no ledger step\)$/);
    expect(lines.join("\n")).not.toMatch(/approvalprep threads/);
  });

  it("every path wired: a post with no row is a NAMED STOP, rows present say so, LinkedIn with no access and Marketplace are named with their reason, 0 not wired yet", async () => {
    await ledger("peace-be-still", "instagram", "p6:ig6", "ig6", "2026-11-26T01:54:45.119Z");
    await ledger("peace-be-still", "facebook-page", "p6:fb6", "fb6", "2026-11-26T01:54:45.119Z");
    await ledger("peace-be-still", "threads", "pbs09:th9", "th9", "2026-11-27T01:50:15.755Z");
    // The test roster (the SPRY fixture) holds ApprovalPrep and Peace Be Still: the ledger refuses a business off it.
    await ledger("approvalprep", "instagram", "dw-w48:dwig1", "dwig1", "2026-11-25T23:48:44.850Z");
    await ledger("approvalprep", "pinterest", "pin:1115133557773957560", "1115133557773957560", "2026-11-26T21:21:59.000Z");
    const lines = await postsReconciled(env.DB, "2026-11-30", MON, allWired());
    expect(lines).toContain("NAMED STOP [POST_NOT_LEDGERED] peace-be-still instagram: 1 of 2 posts this week have no ledger row (p7:ig7)");
    expect(lines).toContain("Posts ledger, peace-be-still facebook-page: 1 posts this week, every one has its row");
    expect(lines).toContain("Posts ledger, peace-be-still threads: 1 posts this week, every one has its row");
    expect(lines).toContain("Posts ledger, approvalprep instagram: 1 posts this week, every one has its row");
    expect(lines).toContain("Posts ledger, approvalprep pinterest: 1 posts this week, every one has its row");
    expect(lines).toContain("NAMED STOP [POST_NOT_LEDGERED] dream-wedding tiktok: 1 of 1 posts this week have no ledger row (dw-w48:dwtt1); the path has no row at all yet");
    expect(lines).toContain("NAMED STOP [POST_NOT_LEDGERED] keepmyproof blogger: 1 of 1 posts this week have no ledger row (delaware:x-in_0711271715); the path has no row at all yet");
    expect(lines).toContain("Posts ledger, approvalprep linkedin: no receipt yet (approvalprep/data/linkedin/posted.json says access: none; the platform has not granted the page posting API)");
    expect(lines).toContain("Posts ledger, keepmyproof wordpress: no post with a receipt this week");
    expect(lines.find((l) => l.includes("facebook-marketplace"))).toMatch(/no receipt to read \(Facebook Marketplace has no posting API/);
    expect(lines.at(-1)).toMatch(/^Posts ledger: 18 paths, 15 reconciled, 3 named without a receipt, 0 not read, 0 not wired yet$/);
  });

  it("a posted file, feed or workflow that cannot be read is 'not read', never 'every one has its row'", async () => {
    const lines = await postsReconciled(env.DB, "2026-11-30", MON, allWired({ [IG_FILE]: 503, [TH_FILE]: new Error("network down"), "https://www.pinterest.com/aplayermode/feed.rss": 403, "keepmyproof/main/.github/workflows/syndicate.yml": 500 }));
    expect(lines).toContain(`Posts ledger, peace-be-still instagram: not read (${IG_FILE.replace("/main", "")}: answered 503)`);
    expect(lines).toContain("Posts ledger, peace-be-still threads: not read (peace-be-still/data/threads/posted.json: network down)");
    expect(lines).toContain("Posts ledger, a-player-mode pinterest: not read (https://www.pinterest.com/aplayermode/feed.rss: answered 403)");
    expect(lines).toContain("Posts ledger, keepmyproof blogger: not read (keepmyproof/.github/workflows/syndicate.yml: answered 500)");
    expect(lines.filter((l) => /peace-be-still (instagram|threads)|a-player-mode pinterest|keepmyproof blogger/.test(l)).join("\n")).not.toMatch(/every one has its row/);
    expect(lines.at(-1)).toMatch(/, 6 not read, 0 not wired yet$/);
  });

  it("rows are judged from the path's first row: a post before the job's first ledger run is not counted against it", async () => {
    await ledger("peace-be-still", "instagram", "p7:ig7", "ig7", "2026-11-27T01:54:45.119Z");
    const lines = await postsReconciled(env.DB, "2026-11-30", MON, allWired());
    expect(lines).toContain("Posts ledger, peace-be-still instagram: 1 posts this week, every one has its row");
  });

  it("Sunday's heartbeat carries the reconciliation into Monday's email", async () => {
    const SUN = Date.parse("2026-11-30T03:05:00Z");
    await env.DB.prepare(`INSERT INTO noelle_runs (id, day, slot, kind, state, stops, calls, line, reads, created_at, updated_at) VALUES ('noelle-sun', '2026-11-29', '12:12', 'daily', 'done', '[]', 1, 'x', '{"queues":{},"unread":{},"items":{}}', ?, ?)`).bind(SUN - 3_600_000, SUN - 3_600_000).run();
    await noelleWatch(env as any, SUN, allWired(), LIVE);
    const all = JSON.parse((await rows(`SELECT body FROM morning_sections WHERE section = 'growth'`))[0].body).lines.map((l: any) => (typeof l === "string" ? l : l.text)).join("\n");
    expect(all).toMatch(/NAMED STOP \[POST_NOT_LEDGERED\] peace-be-still threads: 1 of 1 posts/);
    expect(all).toMatch(/Posts ledger: 18 paths, .*0 not wired yet/);
  });
});

describe("privacy before any prompt (G8)", () => {
  it("returns dated OpenSEO rivals and sources for the selling site and excludes client rows", async () => {
    const insert = env.DB.prepare(`INSERT INTO ai_misses (id, site, prompt_id, prompt, lane, first_missed_week, last_missed_week, rivals, cited_sources, updated_at)
      VALUES (?, ?, ?, ?, 'own', '2026-11-17', '2026-11-24', ?, ?, ?)`);
    await env.DB.batch([
      insert.bind("owner-record", "approvalprep.com", "p1", "owner test question", '["rival.example"]', '["source.example"]', NOW),
      insert.bind("client-record", "hicksconsulting.org", "p2", "client test question", '["client-rival.example"]', '["client-source.example"]', NOW),
    ]);
    const ctx = await json(await call("/noelle/context"));
    expect(ctx.aiMisses).toMatchObject([{ id: "owner-record", last_missed_week: "2026-11-24", rivals: ["rival.example"], cited_sources: ["source.example"] }]);
  });

  it("her Monday memo is screened before it is kept: a private word or personal address keeps its text off the row (the #707 recheck)", async () => {
    const memo = (text: string) => ({ reads: { weeklyMemo: { draftFor: "Simone", sent: false, text }, sources: {} } });
    expect((await done({ id: "noelle-TEST-memo-clean-1", slot: "15:00", ...memo("TEST memo: two bets held their floor.") })).status).toBe(201);
    expect((await done({ id: "noelle-TEST-memo-name-1", slot: "15:01", ...memo("TEST memo: Zebulon liked the post.") })).status).toBe(201);
    expect((await done({ id: "noelle-TEST-memo-mail-1", slot: "15:02", ...memo("TEST memo: write to test.person@gmail.com") })).status).toBe(201);
    const stored = async (id: string) => JSON.parse((await rows("SELECT reads FROM noelle_runs WHERE id = ?", id))[0].reads).weeklyMemo;
    expect(await stored("noelle-TEST-memo-clean-1")).toEqual({ draftFor: "Simone", sent: false, text: "TEST memo: two bets held their floor." });
    expect(await stored("noelle-TEST-memo-name-1")).toMatchObject({ text: null, held: expect.stringMatching(/^PRIVATE_IN_MEMO 1 private word\(s\) and 0 personal/) });
    expect(await stored("noelle-TEST-memo-mail-1")).toMatchObject({ text: null, held: expect.stringMatching(/^PRIVATE_IN_MEMO 0 private word\(s\) and 1 personal/) });
    expect(JSON.stringify(await rows("SELECT reads FROM noelle_runs"))).not.toMatch(/Zebulon|test\.person@gmail/);
    // no screen to run (no confidential word anywhere) is held, never kept
    await brain("porch-and-party", PNP.replace(/ ?<!--\s*confidential\s*-->[^<]*<!--\s*\/confidential\s*-->/, ""));
    await brain("friends", FRIENDS.replace(/ ?<!--\s*confidential\s*-->[^<]*<!--\s*\/confidential\s*-->/, ""));
    expect((await done({ id: "noelle-TEST-memo-unread-1", slot: "15:03", ...memo("TEST memo: fine words.") })).status).toBe(201);
    expect(await stored("noelle-TEST-memo-unread-1")).toMatchObject({ text: null, held: expect.stringMatching(/^PRIVACY_UNREAD/) });
  });

  it("all four growth brains load; a friends owner's name and a P&P customer never reach the context", async () => {
    const ctx = await json(await call("/noelle/context"));
    expect(ctx.businesses.map((b: any) => b.key).sort()).toEqual(["approvalprep", "hicks", "peace-be-still", "porch-and-party"]);
    expect(ctx.businesses.find((b: any) => b.key === "hicks").tier).toBe("search");
    expect(JSON.stringify(ctx)).not.toMatch(/Zebulon|Quarrington|Brindlewood/);
    expect(ctx.businesses.every((b: any) => b.held === null)).toBe(true);
  });

  it("her sessions' playbooks come in the context, each a Growth entry's text; a private word holds that one by name (phase 3)", async () => {
    const ctx = await json(await call("/noelle/context"));
    expect(ctx.playbooks["porch-and-party"].text).toMatch(/^### Porch & Party \(porch-and-party\)\n- Channels: instagram/);
    expect(ctx.playbooks["porch-and-party"].held).toBe(false);
    expect(ctx.playbookStops).toEqual(expect.arrayContaining([expect.stringMatching(/^NAMED STOP \[PLAYBOOK_BROKEN\] west-peek: no playbook entry/)]));
    expect(JSON.stringify(ctx.playbooks)).not.toMatch(/Zebulon|Quarrington|Brindlewood/);
    // A personal address written unmarked in a playbook holds that playbook only (a name marked private anywhere is cut
    // by its marks; one written unmarked is public by the privacy rule's own definition, privacy.mjs).
    await brain("time-2-read", "## Growth\n### Time-2-Read\n- key: time-2-read\n- strategy: TEST write to test.person@gmail.com for a quote\n");
    const leak = await json(await call("/noelle/context"));
    expect(leak.playbooks["time-2-read"]).toBeUndefined();
    expect(leak.playbooks["porch-and-party"]).toBeDefined();
    expect(leak.playbookStops).toEqual(expect.arrayContaining([expect.stringMatching(/^NAMED STOP \[PRIVATE_IN_PROMPT\] time-2-read: 0 private word\(s\) and 1 personal address/)]));
    expect(JSON.stringify(leak.playbooks)).not.toMatch(/gmail/);
  });

  it("her context carries the open bets for the 4-week judging, and the five folded seats' lines for today (phase 3)", async () => {
    await env.DB.exec(`DELETE FROM growth_bets; DELETE FROM morning_sections WHERE section = 'business_status';`);
    const bet = (id: string, business: string, verdict: string | null) => env.DB.prepare(`INSERT INTO growth_bets (id, business, channel, number, floor, start_day, judge_day, verdict, playbook_version, run_id, created_at)
      VALUES (?, ?, 'pinterest', 'TEST clicks', '10', '2026-11-01', '2026-11-29', ?, 'pb:x:abcdefabcdef', 'TEST', ?)`).bind(id, business, verdict, NOW).run();
    await bet("tb-open", "approvalprep", null); await bet("tb-held", "keepmyproof", "held"); await bet("tb-closed", "approvalprep", "keep");
    await env.DB.prepare(`INSERT INTO morning_sections (section, job, day, body, status, created_at, updated_at) VALUES ('business_status', 'TEST', ?, ?, 'fresh', ?, ?)`)
      .bind(dayIdInZone(Date.now()), JSON.stringify({ lines: [{ key: "wkys", text: "Noelle · TEST WKYS: site up" }] }), NOW, NOW).run();
    const ctx = await json(await call("/noelle/context"));
    expect(ctx.bets.map((b: any) => b.id).sort()).toEqual(["tb-held", "tb-open"]);
    expect(ctx.betsUnread).toBeNull();
    expect(ctx.folded.wkys.line).toBe("Noelle · TEST WKYS: site up");
    expect(ctx.folded.kdp).toMatchObject({ line: null, why: "no line from duty_business_loop_kdp today" });
    expect(Object.keys(ctx.folded)).toHaveLength(5);
  });

  it("no private word known anywhere → every playbook held PRIVACY_UNREAD and none sent", async () => {
    await brain("porch-and-party", PNP.replace(/ ?<!--\s*confidential\s*-->[^<]*<!--\s*\/confidential\s*-->/, ""));
    await brain("friends", FRIENDS.replace(/ ?<!--\s*confidential\s*-->[^<]*<!--\s*\/confidential\s*-->/, ""));
    const ctx = await json(await call("/noelle/context"));
    expect(ctx.playbooks).toEqual({});
    expect(ctx.playbookStops.some((l: string) => /PRIVACY_UNREAD/.test(l))).toBe(true);
  });

  it("no private word known anywhere → every business held PRIVACY_UNREAD, its rulings never sent", async () => {
    await brain("porch-and-party", PNP.replace(/ ?<!--\s*confidential\s*-->[^<]*<!--\s*\/confidential\s*-->/, ""));
    await brain("friends", FRIENDS.replace(/ ?<!--\s*confidential\s*-->[^<]*<!--\s*\/confidential\s*-->/, ""));
    const ctx = await json(await call("/noelle/context"));
    expect(ctx.businesses.every((b: any) => /PRIVACY_UNREAD/.test(b.held) && b.rulings === "")).toBe(true);
  });
});

describe("the Growth page says 'not read' on a failed queue read, and shows her queued posts", () => {
  it("no run in two days → every queue 'not read'; a run's failed read is 'not read: why', a read zero is 0, posts per channel", async () => {
    const { apiJson } = await import("./helpers");
    const before = (await apiJson<any>("/api/growth/page")).body.data;
    expect(before.businesses.find((b: any) => b.key === "porch-and-party").queue).toEqual({ unread: "not read: Noelle has not run in two days", channels: [] });
    await call("/noelle/done", { id: "noelle-page-1", day: dayIdInZone(Date.now()), slot: "14:37", kind: "daily", state: "done", stops: [], line: "OUTPUT: 1 done",
      reads: { sources: {}, queues: { "porch-and-party:instagram": 2, "porch-and-party:tiktok": 5 }, unread: { "porch-and-party:tiktok": "the Studio calendar did not answer" }, items: { "porch-and-party:instagram": [{ at: "2026-11-24T23:00:00Z", text: "Porch reel" }] } } });
    const page = (await apiJson<any>("/api/growth/page")).body.data;
    const q = page.businesses.find((b: any) => b.key === "porch-and-party").queue;
    expect(q.unread).toBeNull();
    expect(q.channels).toEqual([{ channel: "instagram", value: 2, unread: null, items: [{ at: "2026-11-24T23:00:00Z", text: "Porch reel" }] }, { channel: "tiktok", value: null, unread: "not read: the Studio calendar did not answer", items: [] }]);
    expect(page.noelle).toMatchObject({ state: "done", line: "OUTPUT: 1 done" });
  });
});

// Items 8 and 9: the week ahead in Monday's email. HOW IT BREAKS: a failed read shown as an empty week;
// a Sunday-evening post (Monday in UTC) shown in the wrong week.
describe("Monday's schedule", () => {
  const SUN = Date.parse("2026-11-30T03:05:00Z"); // Sun 29 Nov 2026, 21:05 Central (the heartbeat is 22:05)
  const growth = async () => JSON.parse((await rows(`SELECT body FROM morning_sections WHERE section = 'growth'`))[0]?.body ?? "null");
  const run = (reads: unknown, at = SUN - 3_600_000) => env.DB.prepare(`INSERT INTO noelle_runs (id, day, slot, kind, state, stops, calls, line, reads, created_at, updated_at) VALUES ('noelle-sched', ?, '12:12', 'daily', 'done', '[]', 1, 'x', ?, ?, ?)`).bind(dayIdInZone(at), JSON.stringify(reads), at, at).run();

  it("Sunday's heartbeat writes the week ahead into Monday's growth section: each post in Central, a failed read as not read", async () => {
    await run({
      queues: { "porch-and-party:instagram": 3, "porch-and-party:tiktok": 0 },
      unread: { "approvalprep:linkedin": "LinkedIn has not granted the page API yet: 4 posts written, none can post" },
      items: { "porch-and-party:instagram": [
        { at: "2026-11-30T02:00:00Z", text: "Sunday evening in Memphis, Monday in UTC" },
        { at: "2026-12-01T00:30:00Z", text: "Monday evening porch reel" },
        { at: "2026-12-08T15:00:00Z", text: "next week" },
      ] },
    });
    await noelleWatch(env as any, SUN, NOTHING, LIVE);
    const lines: string[] = (await growth()).lines.map((l: any) => (typeof l === "string" ? l : l.text));
    const all = lines.join("\n");
    expect(all).toMatch(/This week's schedule, as Noelle read each queue on Sun, Nov 29:/);
    expect(lines).toContain("Porch & Party · Instagram: 1 this week");
    expect(lines).toContain("— Mon, Nov 30, 6:30 PM · Porch & Party · Instagram: “Monday evening porch reel”");
    expect(all).not.toMatch(/Sunday evening in Memphis|next week/);
    expect(all).toMatch(/Porch & Party · TikTok: nothing queued this week/);
    expect(all).toMatch(/ApprovalPrep · LinkedIn: not read \(LinkedIn has not granted/);
  });

  it("no run in two days: Sunday's schedule says NOT READ, never an empty week; a Monday heartbeat writes no schedule", async () => {
    await expect(noelleWatch(env as any, SUN, NOTHING, LIVE)).rejects.toThrow(/NOELLE_DID_NOT_RUN/);
    expect((await growth()).lines.join(" ")).toMatch(/This week's schedule: NOT READ\. Noelle has not run in two days/);
    await env.DB.exec(`DELETE FROM morning_sections`);
    await run({ queues: { "porch-and-party:instagram": 1 }, unread: {}, items: {} }, SUN + 86_400_000 - 3_600_000);
    await noelleWatch(env as any, SUN + 86_400_000, NOTHING, LIVE);
    expect(await growth()).toBeNull();
  });
});

describe("item 6: her charter says what her rulings say (migrations 0380, 0417, 0435)", () => {
  it("she publishes new things on roster channels, owns LinkedIn for the apps, opens her own accounts (16 Dec 2026) and still never spends or deletes", async () => {
    const charter: string = (await env.DB.prepare(`SELECT charter FROM employees WHERE id = 'emp_growth'`).first<any>())!.charter;
    expect(charter).toMatch(/A new format or page on a channel already on the roster is yours to publish/);
    expect(charter).toMatch(/LinkedIn for the apps with a page/);
    expect(charter).toMatch(/You never spend or delete, and terms that bind her stay hers; you open your own accounts\./);
    expect(charter).toMatch(/a new product, price, spend or raised cap is her call/);
    expect(charter).toMatch(/A search page limit is not one of those caps: it is a default you may lift/);
    expect(charter).not.toMatch(/open an account or delete/);
    expect(charter).not.toMatch(/anything new goes to her as a decision/i);
  });
});

/**
 * TIME-2-READ PARKED (her words, 5 Dec 2026: "this app is parked until further notice anyway!!!"). The real map
 * holds it, so a backlink request for it writes nothing and says why, even when its brain still says "paused: no".
 */
describe("Noelle's backlink requests for a parked business", () => {
  it("time-2-read (parked on the real map) writes nothing and names the hold; the brain's 'paused: no' does not override it", async () => {
    await env.DB.exec(`DELETE FROM growth_decisions`);
    await brain("time-2-read", "# Time-2-Read\n\n## Growth\n### Time-2-Read\n- key: time-2-read\n- buyer: homeschool co-ops\n- offer: family plans\n- money number: paying subscribers\n- channels: partner-outreach [email]\n- languages: en\n- paused: no\n");
    const r = await json(await call("/noelle/backlinks", { business: "time-2-read", requests: [{ topic: "Reading logs for co-ops", draft: "A short guide." }] }));
    expect(r).toMatchObject({ written: 0 });
    expect(r.why).toMatch(/^Time-2-Read is held: parked on the business map/);
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM growth_decisions WHERE business = 'time-2-read'`).first<any>()).toEqual({ n: 0 });
  });
});
