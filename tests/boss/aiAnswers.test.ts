/**
 * THE AI ANSWERS LOOP IN D1, END TO END (her ask 22 Nov 2026; the pure half is tests/aiAnswers.test.ts).
 * HOW IT BREAKS, each proven here:
 *   - data integrity: the same week twice changes nothing; a not-read week never overwrites a read one;
 *   - G16e: the week is stored whether or not Noelle runs, and nothing here opens a to-do, a card or a
 *     model call (a Noelle decision is never a fix attempt: she has no AI-answers lever yet);
 *   - lanes: after 2 fixes a miss moves to the next lane, and a rerun never counts a fix twice (the
 *     loop's strengthened pages for OWN, Noelle's decisions made before the answers for the rest);
 *   - abuse: GET ai-misses is 401 without the machine token, 404 for any host but the six (exact
 *     match), serves only OWN misses with a page on the host or null; POST ai-week needs a session;
 *   - aplayermode.com: OWN misses served to its dedicated host-specific search loop.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { recordAiWeek, aiMisses, namedSites } from "../../src/worker/boss/growth/aiAnswers";
import { AI_SITES, ENGINES, RUN_DAY_UTC, RUN_HOUR_UTC, missId } from "../../src/shared/boss/growth/aiAnswers.mjs";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { apiJson } from "./helpers";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";

const DAY = 86_400_000;
const NOW = Date.now();
/** OpenSEO's newest scheduled run at or before NOW (Tuesday 04:00 UTC), as in real life: a run stamped
 * off-schedule put the read and the not-read rows in different weeks on Mondays before 04:00 UTC Tuesday. */
const RUN_AT = (() => {
  const d = new Date(NOW);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RUN_HOUR_UTC);
  while (new Date(t).getUTCDay() !== RUN_DAY_UTC || t > NOW) t -= DAY;
  return t;
})();
const KMP = "keepmyproof.com";
const APM = "aplayermode.com";
const Q1 = "https://keepmyproof.com/questions/rent-receipts/";

const SPRY = `## Growth
### KeepMyProof
- key: keepmyproof
- buyer: renters who pay in cash
- offer: a proof app
- money number: subscriptions
- channels: search-pages [guide] · app-store [listing]
- languages: en
- limits: R-AI-02

### A Player Mode
- key: a-player-mode
- buyer: people who want to perform
- offer: the app
- money number: subscriptions
- channels: search-pages [guide]
- languages: en
- limits: R-AI-02
`;
const RISK = `| R-PRF-01 | No invented reviews, testimonials or ratings. | 16 CFR 465 |
| R-PRF-02 | No invented people. | 16 CFR 465 |
| R-END-01 | Affiliate links are labelled. | 16 CFR 255 |
| R-ADV-05 | No income promise. | 16 CFR 255 |
| R-ADV-06 | No health promise. | 16 CFR 255 |
| R-AI-02 | Agents never create an account. | judgment |`;

async function brain(slug: string, body: string) {
  await env.DB.prepare(`INSERT INTO brains (slug, title, body_md, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET body_md = excluded.body_md`).bind(slug, slug, body, NOW).run();
}
const all = async (sql: string, ...b: unknown[]) => ((await env.DB.prepare(sql).bind(...b).all<any>()).results ?? []);
const loops = () => all(`SELECT * FROM owner_open_loops WHERE source_key LIKE 'growth#%#ai-%' ORDER BY source_key`);
const cards = () => all(`SELECT a.*, j.title AS jtitle, j.question FROM approvals a JOIN judgement_calls j ON j.approval_id = a.id WHERE j.resume_kind = 'growth_proposal' AND a.status = 'pending' ORDER BY j.title`);

type P = { id: string; text: string; cited?: string[]; sources?: string[]; lane?: Record<string, unknown> };
/** One whole OpenSEO week for a site, as the reading session prints it. */
function week(host: string, prompts: P[], runAt = RUN_AT, runId = "run-1") {
  const observations = prompts.flatMap((p) => ENGINES.map((e) => ({
    id: `${runId}-${p.id}-${e}`, prompt_id: p.id, engine: e, status: "answered",
    mentioned: Boolean(p.cited?.includes(e)), cited: Boolean(p.cited?.includes(e)), rivals: [], sources: p.sources ?? [],
  })));
  const n = observations.filter((o) => o.cited).length;
  return {
    site: host, tracker: { prompts: prompts.map(({ id, text }) => ({ id, text })), engines: [...ENGINES] },
    run: { id: runId, createdAt: new Date(runAt).toISOString(), expected: observations.length, completed: observations.length, failed: 0 },
    summary_own: { mentions: n, citations: n }, observations,
    lanes: prompts.filter((p) => p.lane).map((p) => ({ prompt_id: p.id, page_url: null, fit_url: null, source_domain: null, channel: null, why: "one plain sentence", ...p.lane })),
  };
}
const kmp = (prompts: P[], o: { runAt?: number; runId?: string; strengthened?: any[] } = {}) =>
  ({ host: KMP, block: week(KMP, prompts, o.runAt, o.runId), prefix: "/questions/", strengthened: o.strengthened ?? [] });

const P_CITED: P = { id: "p1", text: "best app to keep proof of rent payments", cited: ["chatgpt"] };
const P_OWN: P = { id: "p2", text: "how to prove I paid rent in cash", sources: ["review-site.com"], lane: { lane: "own", page_url: Q1 } };
const P_EARN_A: P = { id: "p3", text: "apps for rent receipts", sources: ["review-site.com"], lane: { lane: "earn", source_domain: "review-site.com" } };
const P_EARN_B: P = { id: "p4", text: "how do renters keep receipts", sources: ["review-site.com"], lane: { lane: "earn", source_domain: "review-site.com" } };
const P_CLAIM_NEW: P = { id: "p5", text: "rent proof app directory", sources: ["app-directory.com"], lane: { lane: "claim", source_domain: "app-directory.com", channel: null } };
const P_CLAIM_HELD: P = { id: "p6", text: "rent receipt app on the app store", sources: ["apps.apple.com"], lane: { lane: "claim", source_domain: "apps.apple.com", channel: "app-store" } };
const P_CONTEST: P = { id: "p7", text: "is keepmyproof legit", sources: ["wrong-facts.com"], lane: { lane: "contest", source_domain: "wrong-facts.com" } };

beforeEach(async () => {
  await env.DB.exec("DELETE FROM ai_answer_obs; DELETE FROM ai_answer_reads; DELETE FROM ai_misses; DELETE FROM ai_wrong_facts; DELETE FROM owner_open_loops WHERE source_key LIKE 'growth%'; DELETE FROM approvals WHERE id IN (SELECT approval_id FROM judgement_calls WHERE resume_kind = 'growth_proposal'); DELETE FROM judgement_calls WHERE resume_kind = 'growth_proposal';");
  await brain("spry", SPRY); await brain("risk", RISK); await brain("porch-and-party", "## Growth\n");
});

describe("one week, stored", () => {
  it("stores the recount, and the same week twice changes nothing", async () => {
    const entry = kmp([P_CITED, P_OWN, P_EARN_A, P_EARN_B, P_CLAIM_NEW, P_CLAIM_HELD, P_CONTEST]);
    const [first] = await recordAiWeek(env, [entry], NOW);
    expect(first).toMatchObject({ status: "read", prompts: 7, cited: 1, misses: 6, unchanged: false });
    const snap = async () => JSON.stringify([
      await all(`SELECT site, week, status, cited, prompts FROM ai_answer_reads`),
      (await all(`SELECT COUNT(*) AS n FROM ai_answer_obs`))[0].n,
      await all(`SELECT id, lane, fix_attempts, todo_key FROM ai_misses ORDER BY id`),
      (await loops()).map((l) => l.source_key), (await cards()).map((c) => c.jtitle),
    ]);
    const before = await snap();
    expect((await all(`SELECT COUNT(*) AS n FROM ai_answer_obs`))[0].n).toBe(21);
    const [again] = await recordAiWeek(env, [entry], NOW + 60_000);
    expect(again).toMatchObject({ status: "read", unchanged: true });
    expect(await snap()).toBe(before);
  });

  it("G16e: the week is stored with Noelle absent, and nothing here opens a to-do, a card or a fix", async () => {
    const [r] = await recordAiWeek(env, [kmp([P_CITED, P_OWN, P_EARN_A, P_EARN_B, P_CLAIM_NEW, P_CLAIM_HELD, P_CONTEST])], NOW);
    expect(r).toMatchObject({ status: "read", misses: 6 });
    expect(r).not.toHaveProperty("actions");
    expect((await all(`SELECT COUNT(*) AS n FROM ai_misses`))[0].n).toBe(6);
    expect(await loops()).toEqual([]);
    expect(await cards()).toEqual([]);
    expect((await all(`SELECT COUNT(*) AS n FROM ai_misses WHERE todo_key IS NOT NULL`))[0].n).toBe(0);
  });

  it("a not-read week is stored as not read and never overwrites a read week", async () => {
    await recordAiWeek(env, [{ host: "approvalprep.com", stop: "OPENSEO_UNREACHABLE" }], NOW);
    expect(await all(`SELECT site, status, stop, cited FROM ai_answer_reads`)).toEqual([{ site: "approvalprep.com", status: "not_read", stop: "OPENSEO_UNREACHABLE", cited: null }]);
    await recordAiWeek(env, [kmp([P_CITED])], NOW);
    await recordAiWeek(env, [{ host: KMP, stop: "OPENSEO_UNREACHABLE" }], NOW + 60_000);
    expect(await all(`SELECT status, stop, cited, read_at FROM ai_answer_reads WHERE site = ?`, KMP)).toEqual([{ status: "read", stop: null, cited: 1, read_at: NOW }]);
  });

  it("a site that is not one of the six is refused; a summary that disagrees is not read", async () => {
    const bad = kmp([P_CITED]); (bad.block.summary_own as any).citations = 3;
    const out = await recordAiWeek(env, [{ host: "evil.com", stop: "OPENSEO_UNREACHABLE" }, bad], NOW);
    expect(out[0]).toMatchObject({ status: "refused" });
    expect(out[1]).toMatchObject({ status: "not_read", stop: "OPENSEO_SHORT_READ" });
    expect(await all(`SELECT site FROM ai_answer_reads WHERE status = 'read'`)).toEqual([]);
  });
});

describe("lanes move after two fixes", () => {
  it("OWN counts the loop's strengthened pages once each, then moves to CLAIM", async () => {
    const id = await missId(KMP, P_OWN.text);
    const w1 = RUN_AT - 14 * DAY, w2 = RUN_AT - 7 * DAY, w3 = RUN_AT;
    const s = (at: number) => ({ id, page_url: Q1, at: new Date(at).toISOString() });
    await recordAiWeek(env, [kmp([P_OWN], { runAt: w1, runId: "r1" })], w1 + 3_600_000);
    await recordAiWeek(env, [kmp([P_OWN], { runAt: w2, runId: "r2", strengthened: [s(w1 + DAY)] })], w2 + 3_600_000);
    const one = await all(`SELECT lane, fix_attempts FROM ai_misses WHERE id = ?`, id);
    expect(one).toEqual([{ lane: "own", fix_attempts: 1 }]);
    // The same strengthening again plus one made AFTER this run's answers: neither counts.
    await recordAiWeek(env, [kmp([P_OWN], { runAt: w2, runId: "r2", strengthened: [s(w1 + DAY), s(w2 + DAY)] })], w2 + 7_200_000);
    expect((await all(`SELECT fix_attempts FROM ai_misses WHERE id = ?`, id))[0].fix_attempts).toBe(1);
    await recordAiWeek(env, [kmp([P_OWN], { runAt: w3, runId: "r3", strengthened: [s(w1 + DAY), s(w2 + DAY)] })], NOW);
    const moved = (await all(`SELECT lane, fix_attempts, lanes_tried, page_url FROM ai_misses WHERE id = ?`, id))[0];
    expect(moved).toMatchObject({ lane: "claim", fix_attempts: 0, lanes_tried: '["own"]', page_url: null });
    // Moved off OWN: the search loop no longer gets it.
    expect((await aiMisses(env.DB, KMP, NOW)).misses).toEqual([]);
  });

  it("a Noelle decision is never a fix attempt: an old noelle: key leaves fix_attempts unchanged and the lane where it was", async () => {
    const id = await missId(KMP, P_EARN_A.text);
    const w1 = RUN_AT - 14 * DAY, w2 = RUN_AT - 7 * DAY;
    await env.DB.exec("DELETE FROM growth_decisions");
    await recordAiWeek(env, [kmp([P_EARN_A], { runAt: w1, runId: "r1" })], w1 + 3_600_000);
    // A decision made BEFORE the next answers, keyed on the miss: the old path counted this as one attempt.
    await env.DB.prepare(`INSERT INTO growth_decisions (id, cycle, business, label, state, decision, created_at) VALUES ('gdc_one', '2026-11-20', 'keepmyproof', 'KeepMyProof', 'decided', 'earn a mention', ?)`).bind(w1 + DAY).run();
    await env.DB.prepare(`UPDATE ai_misses SET todo_key = 'noelle:gdc_one' WHERE id = ?`).bind(id).run();
    const before = (await all(`SELECT lane FROM ai_misses WHERE id = ?`, id))[0].lane;
    for (const [at, run] of [[w2, "r2"], [RUN_AT, "r3"]] as const) await recordAiWeek(env, [kmp([P_EARN_A], { runAt: at, runId: run })], at + DAY);
    expect((await all(`SELECT lane, fix_attempts, todo_key FROM ai_misses WHERE id = ?`, id))[0]).toEqual({ lane: before, fix_attempts: 0, todo_key: null });
  });

  it("a deleted decision is no attempt", async () => {
    const id = await missId(KMP, P_EARN_A.text);
    await recordAiWeek(env, [kmp([P_EARN_A], { runAt: RUN_AT - 7 * DAY, runId: "r1" })], RUN_AT - 6 * DAY);
    await env.DB.prepare(`UPDATE ai_misses SET todo_key = 'noelle:gdc_gone' WHERE id = ?`).bind(id).run();
    await recordAiWeek(env, [kmp([P_EARN_A], { runId: "r2" })], NOW);
    expect((await all(`SELECT fix_attempts, todo_key FROM ai_misses WHERE id = ?`, id))[0]).toEqual({ fix_attempts: 0, todo_key: null });
  });

  it("a cited week marks the miss fixed", async () => {
    await recordAiWeek(env, [kmp([P_OWN], { runAt: NOW - 7 * DAY, runId: "r1" })], NOW - 7 * DAY + 3_600_000);
    await recordAiWeek(env, [kmp([{ ...P_OWN, cited: ["gemini"], lane: undefined }], { runId: "r2" })], NOW);
    expect((await all(`SELECT fixed_week FROM ai_misses`))[0].fixed_week).toMatch(/^\d{4}-W\d\d$/);
  });
});

describe("aplayermode.com has a dedicated search loop", () => {
  const apm = (prompts: P[]) => ({ host: APM, block: week(APM, prompts), prefix: "/questions/", strengthened: [] });
  it("serves only its own host-matched misses to its loop, with no cross-host leak", async () => {
    const page = "https://aplayermode.com/questions/perform-under-pressure/";
    await recordAiWeek(env, [apm([{ id: "q1", text: "how to perform under pressure", lane: { lane: "own", page_url: page } }, { id: "q9", text: "how to stay calm on stage", lane: { lane: "own", page_url: null } }])], NOW);
    expect((await all(`SELECT COUNT(*) AS n FROM ai_misses WHERE site = ?`, APM))[0].n).toBe(2);
    expect((await all(`SELECT COUNT(*) AS n FROM ai_misses WHERE site = ? AND page_url IS NOT NULL`, APM))[0].n).toBe(1);
    expect(await loops()).toEqual([]);
    const result = await aiMisses(env.DB, APM, NOW);
    expect(result.status).toBe("read");
    expect(result.misses).toEqual(expect.arrayContaining([expect.objectContaining({ page_url: page }), expect.objectContaining({ page_url: null })]));
    expect(result.misses).toHaveLength(2);
    expect(await aiMisses(env.DB, "billionairehighperformancecoach.com", NOW)).toMatchObject({ status: "not_read", misses: [] });
  });
});

describe("GET /api/boss/growth/ai-misses and POST ai-week, through the production handler", () => {
  const outer = {
    WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
    BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
    ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
  } as unknown as Env;
  const TOKEN = `olt_${"a1".repeat(32)}`;
  const get = (q: string, auth?: string) => handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/growth/ai-misses?${q}`, { headers: auth ? { authorization: auth } : {} }), outer);
  beforeEach(async () => { await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN)); });

  it("401 without the token or with a wrong one; 404 for any host but the six", async () => {
    expect((await get(`host=${KMP}`)).status).toBe(401);
    expect((await get(`host=${KMP}`, `Bearer olt_${"b2".repeat(32)}`)).status).toBe(401);
    expect((await get(`host=${KMP}`, `Token ${TOKEN}`)).status).toBe(401);
    expect((await get(`host=${KMP}`, `Bearer ${TOKEN}x`)).status).toBe(401);
    for (const h of ["evil.com", "keepmyproof.com.evil.com", "www.keepmyproof.com", "KEEPMYPROOF.COM", "__proto__", "constructor", ""]) expect((await get(`host=${encodeURIComponent(h)}`, `Bearer ${TOKEN}`)).status).toBe(404);
  });

  it("serves OWN misses only, with an on-host engine page or null, in the contract's shape", async () => {
    const offHost: P = { id: "p8", text: "rent cash receipt template", lane: { lane: "own", page_url: "https://evil.com/questions/x/" } };
    await recordAiWeek(env, [kmp([P_CITED, P_OWN, P_EARN_A, offHost])], NOW);
    const res = await get(`host=${KMP}`, `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body).toMatchObject({ host: KMP, status: "read", week: expect.stringMatching(/^\d{4}-W\d\d$/), read_at: expect.any(String) });
    expect(body.misses.map((m: any) => [m.prompt, m.lane, m.page_url]).sort()).toEqual([[P_OWN.text, "own", Q1], [offHost.text, "own", null]].sort());
    expect(Object.keys(body.misses[0]).sort()).toEqual(["cited_sources", "engines_missed", "first_missed_week", "fix_attempts", "id", "lane", "page_url", "prompt", "rivals"]);
    expect(JSON.stringify(body)).not.toMatch(/evil\.com/);
  });

  it("a stored page off the host is never served, whatever wrote it", async () => {
    await recordAiWeek(env, [kmp([P_OWN])], NOW);
    await env.DB.prepare(`UPDATE ai_misses SET page_url = 'https://keepmyproof.com.evil.com/questions/x/'`).run();
    const body: any = await (await get(`host=${KMP}`, `Bearer ${TOKEN}`)).json();
    expect(body.misses.map((m: any) => m.page_url)).toEqual([null]);
  });

  it("a newest week over 8 days old, or not read, serves no misses", async () => {
    await recordAiWeek(env, [kmp([P_OWN])], NOW);
    expect((await aiMisses(env.DB, KMP, RUN_AT + 9 * DAY)).status).toBe("not_read");
    expect((await aiMisses(env.DB, KMP, RUN_AT + 6 * DAY)).misses.length).toBe(1);
    await env.DB.prepare(`INSERT INTO ai_answer_reads (site, week, status, stop, engines, read_at) VALUES (?, '2099-W01', 'not_read', 'OPENSEO_UNREACHABLE', '{}', ?)`).bind(KMP, NOW).run();
    expect(await aiMisses(env.DB, KMP, NOW)).toMatchObject({ status: "not_read", misses: [] });
  });

  it("POST ai-week needs her session", async () => {
    const res = await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/growth/ai-week", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ sites: [{ host: KMP, stop: "OPENSEO_UNREACHABLE" }] }),
    }), outer);
    expect(res.status).toBe(401);
    expect(await all(`SELECT * FROM ai_answer_reads`)).toEqual([]);
  });
});

/**
 * THE GEMS IN D1 (5 Dec 2026): recommended and the extras are stored beside the counts; a wrong fact is a fix row that
 * only EVIDENCE closes (the answer read again with a clean facts check); a named answer that was not read, or a week
 * with no facts on file, leaves it open; a run stored before the gems is read again so they land.
 */
describe("the four gems, stored", () => {
  const FACT = "TEST fact: coming soon to both stores.";
  /** P_CITED (named and cited on chatgpt): its chatgpt answer read; `wrong` says whether it got a fact wrong. */
  function gemWeek(o: { wrong: boolean; read?: boolean; facts?: boolean; runId?: string; runAt?: number }) {
    const e = kmp([P_CITED, P_OWN], { runId: o.runId, runAt: o.runAt });
    const b: any = e.block;
    b.observations = b.observations.map((x: any) => ({ ...x, answer_read: x.mentioned && (o.read ?? true) }));
    b.answers = [{ prompt_id: "p1", engine: "chatgpt", recommended: true, wrong_facts: o.wrong ? [{ claim: "Says it is in the App Store.", fact: FACT }] : [],
      fix: { lane: "contest", source_domain: null, page_url: null, why: "one plain sentence" } }];
    b.facts_on_file = o.facts ?? true;
    b.capabilities = { p1: "move-in-out" };
    b.rewrites = [{ prompt_id: "p2", rewrite: "cash rent receipt proof", queries: ["cash rent receipt"] }];
    return e;
  }
  const wrongRows = () => all(`SELECT site, engine, lane, claims, first_week, last_week, fixed_week FROM ai_wrong_facts`);

  it("stores recommended, the extras and each answer's verdict; a wrong fact opens one fix row", async () => {
    const [r] = await recordAiWeek(env, [gemWeek({ wrong: true })], NOW);
    expect(r).toMatchObject({ status: "read", recommended: 1, rec_unread: 0, facts_checked: true, wrong: 1, wrong_open: 1, rewrites: 1 });
    const [row] = await all(`SELECT recommended, extras FROM ai_answer_reads WHERE site = ?`, KMP);
    expect(row.recommended).toBe(1);
    const x = JSON.parse(row.extras);
    expect(x.capabilities.find((c: any) => c.id === "move-in-out")).toMatchObject({ prompts: 1, recommended: 1 });
    expect(x.rewrites).toHaveLength(1);
    expect(await all(`SELECT engine, recommended, wrong_facts, capability FROM ai_answer_obs WHERE prompt_id = 'p1' ORDER BY engine`)).toEqual([
      { engine: "chatgpt", recommended: 1, wrong_facts: JSON.stringify([{ claim: "Says it is in the App Store.", fact: FACT }]), capability: "move-in-out" },
      { engine: "gemini", recommended: 0, wrong_facts: null, capability: "move-in-out" },
      { engine: "google_ai_overview", recommended: 0, wrong_facts: null, capability: "move-in-out" },
    ]);
    expect(await wrongRows()).toMatchObject([{ site: KMP, engine: "chatgpt", lane: "own", fixed_week: null }]);
  });

  it("a wrong fact is fixed only by a later read of that answer that comes back clean", async () => {
    await recordAiWeek(env, [gemWeek({ wrong: true })], NOW);
    const next = RUN_AT + 7 * DAY, later = NOW + 7 * DAY;
    // Named but not read: proves nothing, the fix stays open.
    const [unread] = await recordAiWeek(env, [gemWeek({ wrong: false, read: false, runId: "run-2", runAt: next })], later);
    expect(unread).toMatchObject({ rec_unread: 1, wrong_open: 1 });
    // No facts on file: nothing checked, still open.
    const [nofacts] = await recordAiWeek(env, [gemWeek({ wrong: false, facts: false, runId: "run-3", runAt: next })], later + 1);
    expect(nofacts).toMatchObject({ facts_checked: false, wrong_open: 1 });
    expect((await wrongRows())[0].fixed_week).toBeNull();
    // Read again, checked, clean: fixed.
    const [clean] = await recordAiWeek(env, [gemWeek({ wrong: false, runId: "run-4", runAt: next })], later + 2);
    expect(clean).toMatchObject({ wrong: 0, wrong_open: 0 });
    expect((await wrongRows())[0].fixed_week).not.toBeNull();
  });

  it("the same run stored before the gems (no extras) is read again, so they land; after that it is unchanged", async () => {
    await recordAiWeek(env, [gemWeek({ wrong: false })], NOW);
    await env.DB.prepare(`UPDATE ai_answer_reads SET extras = NULL, recommended = NULL`).run();
    const [again] = await recordAiWeek(env, [gemWeek({ wrong: false })], NOW + 60_000);
    expect(again).toMatchObject({ unchanged: false, recommended: 1 });
    expect((await all(`SELECT extras FROM ai_answer_reads`))[0].extras).not.toBeNull();
    const [third] = await recordAiWeek(env, [gemWeek({ wrong: false })], NOW + 120_000);
    expect(third).toMatchObject({ unchanged: true });
  });
});

/**
 * THE MONTHLY WERE-WE-NAMED CHECK reads GET /api/boss/growth/ai-named (22 Dec 2026): every one of the eight hosts, not
 * only a business's first (the Growth page shows one host per business, so a second site was never shown), with the same
 * aiCard the Growth page uses. A host with no row is "not read", and the route needs her session.
 */
describe("GET /api/boss/growth/ai-named", () => {
  const outer = {
    WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
    BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
    ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
  } as unknown as Env;
  const BHPC = "billionairehighperformancecoach.com";
  const insert = (site: string, o: { mentioned: number; answered?: number; runAt?: number }) =>
    env.DB.prepare(`INSERT INTO ai_answer_reads (site, week, status, stop, run_at, prompts, answered, cited, mentioned, recommended, engines, extras, read_at) VALUES (?, '2026-W52', 'read', NULL, ?, 12, ?, 0, ?, 0, ?, NULL, ?)`)
      .bind(site, o.runAt ?? NOW, o.answered ?? 36, o.mentioned, JSON.stringify({ chatgpt: { answered: 12, mentioned: o.mentioned, cited: 0 }, gemini: { answered: 12, mentioned: 0, cited: 0 }, google_ai_overview: { answered: 12, mentioned: 0, cited: 0 } }), NOW).run();

  it("returns all eight hosts, the second a-player-mode site included; a host with no row is not read, never zero", async () => {
    await insert(BHPC, { mentioned: 1 });
    await insert(KMP, { mentioned: 0 });
    const sites = await namedSites(env.DB, NOW);
    expect(sites.map((s: any) => s.host).sort()).toEqual(Object.keys(AI_SITES).sort());
    const by = Object.fromEntries(sites.map((s: any) => [s.host, s]));
    expect(by[BHPC]).toMatchObject({ business: "a-player-mode", state: "read", mentioned: 1 });
    expect(by[KMP]).toMatchObject({ state: "read", mentioned: 0, answered: 36 });
    expect(by["approvalprep.com"]).toMatchObject({ state: "not read", why: "no week read yet" });
  });

  it("a read week older than 8 days is not read, never last week's number again", async () => {
    await insert(KMP, { mentioned: 2, runAt: NOW - 10 * DAY });
    const k: any = (await namedSites(env.DB, NOW)).find((s: any) => s.host === KMP);
    expect(k.state).toBe("not read");
  });

  it("with her session the real route serves all eight hosts, the second a-player-mode site included", async () => {
    await insert(BHPC, { mentioned: 1 });
    const { status, body } = await apiJson("/api/growth/ai-named");
    expect(status).toBe(200);
    expect(body.data.sites.map((s: any) => s.host).sort()).toEqual(Object.keys(AI_SITES).sort());
    expect(body.data.sites.find((s: any) => s.host === BHPC)).toMatchObject({ state: "read", mentioned: 1 });
  });

  it("needs her session: a machine token or no login is refused and serves no site", async () => {
    await insert(KMP, { mentioned: 1 });
    await setSetting(env.DB, TOKEN_KEY, await sha256(`olt_${"a1".repeat(32)}`));
    const url = "https://boss.sequoiataylor.com/api/boss/growth/ai-named";
    expect((await handleRequest(new Request(url), outer)).status).toBe(401);
    const tok = await handleRequest(new Request(url, { headers: { authorization: `Bearer olt_${"a1".repeat(32)}` } }), outer);
    expect(tok.status).toBe(401);
    expect(await tok.text()).not.toContain(KMP);
  });
});

describe("unlinked mentions are kept as link prospects", () => {
  const post = (pages: unknown) => apiJson("/api/growth/mentions", { method: "POST", body: { pages } });
  const hit = { property: KMP, url: "https://a.test/list", how: "name" };
  beforeEach(async () => { await env.DB.exec("DELETE FROM link_prospects WHERE kind = 'unlinked_mention'"); });

  it("saves each page once: told new the first time, and a page she rejected stays rejected and is never new again", async () => {
    expect((await post([hit])).body.data.fresh).toEqual([{ property: KMP, url: hit.url }]);
    await env.DB.exec("UPDATE link_prospects SET status = 'rejected' WHERE kind = 'unlinked_mention'");
    expect((await post([hit])).body.data.fresh).toEqual([]);
    const rows = await env.DB.prepare("SELECT property, url, status FROM link_prospects WHERE kind = 'unlinked_mention'").all();
    expect(rows.results).toEqual([{ property: KMP, url: hit.url, status: "rejected" }]);
  });

  it("refuses a site that is not ours, a non-web address or an unknown kind of mention, and saves nothing", async () => {
    for (const bad of [{ ...hit, property: "a.test" }, { ...hit, url: "javascript:alert(1)" }, { ...hit, how: "guess" }]) {
      expect((await post([hit, bad])).status).toBe(400);
    }
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM link_prospects WHERE kind = 'unlinked_mention'").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });
});
