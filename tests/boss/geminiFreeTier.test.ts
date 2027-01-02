/** Free Gemini model eligibility and the meeting-prep fallback, using synthetic names. */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { routeCompletion } from "../../src/worker/boss/router";
import { routeIsBilled } from "../../src/worker/boss/backends/guard";
import { GEMINI_FREE_MODELS, GEMINI_HOST } from "../../src/worker/boss/router/backends";
import { researchPerson } from "../../src/worker/boss/routes/research";
import { row, stubFetch } from "./helpers";

let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; });

const withKey = () => { const e = ({ ...env } as any); (e as any).GEMINI_API_KEY = "test-key-not-a-real-credential"; return e as typeof env; };

function geminiAnswer(text: string, sources: { uri: string; title: string }[] = []) {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text }] }, ...(sources.length ? { groundingMetadata: { groundingChunks: sources.map((web) => ({ web })) } } : {}) }],
    usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 20 },
  }), { status: 200, headers: { "content-type": "application/json" } });
}

/** Records every Gemini call (model, grounded?) and answers with `answer(model, body)`. */
function stubGemini(answer: (model: string, body: any) => Response) {
  const calls: { model: string; grounded: boolean }[] = [];
  const other: string[] = [];
  restore = stubFetch(async (req) => {
    if (!req.url.startsWith(GEMINI_HOST)) { other.push(req.url); return new Response("not here", { status: 500 }); }
    const model = decodeURIComponent(/models\/([^:]+):generateContent/.exec(req.url)![1]!);
    const body = await req.json() as any;
    calls.push({ model, grounded: Boolean(body.tools?.some((t: any) => t.google_search)) });
    return answer(model, body);
  });
  return { calls, other };
}

/** The free Gemini the grounded walk asks first (chains.json list, ordered inside the lane by the router). */
const FIRST_FREE = "gemini-3-flash-preview";
const FIRST_FREE_ID = "mdl_gemini_3_flash_preview_free";
/** The retired 2.5 model is disabled by migration 0395 and never asked (model plan, 4 Dec 2026). */

const route = (content: string, extra: Record<string, unknown> = {}) => ({
  routeId: "rt_ops_default", lane: "ops", intakeKind: "research", sensitivity: "private", risk: "low",
  messages: [{ role: "user" as const, content }], ...extra,
});

beforeEach(async () => {
  await env.DB.exec("DELETE FROM prospects; DELETE FROM lp_reply_drafts;");
});

describe("4a · Gemini direct, free tier", () => {
  it("only the verified free ids are free; gemini-4-argon and the 3.1 Pro previews never are", () => {
    for (const slug of GEMINI_FREE_MODELS) expect(routeIsBilled("bk_gemini", slug)).toBe(false);
    for (const slug of ["gemini-4-argon", "gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools", "gemini-2.5-pro", "gemini-2.5-flash-lite", "gemini-2.5-flash"]) {
      expect(routeIsBilled("bk_gemini", slug)).toBe(true);
    }
    // The same models through OpenRouter stay paid.
    expect(routeIsBilled("bk_openrouter", "google/gemini-2.5-flash")).toBe(true);
  });

  it("every Gemini row trains on prompts, and the backend reaches one host", async () => {
    const rows = (await env.DB.prepare(`SELECT slug, data_use FROM models WHERE provider_id = 'prv_gemini'`).all<any>()).results;
    const live = (await env.DB.prepare(`SELECT slug FROM models WHERE provider_id = 'prv_gemini' AND enabled = 1`).all<any>()).results;
    // The live rows are exactly chains.json's free Gemini list; the retired 2.5 row stays, disabled (0395).
    expect(live.map((r) => r.slug).sort()).toEqual([...GEMINI_FREE_MODELS].sort());
    expect(rows.map((r) => r.slug)).toContain("gemini-2.5-flash");
    expect(GEMINI_FREE_MODELS).not.toContain("gemini-2.5-flash");
    expect(new Set(rows.map((r) => r.data_use))).toEqual(new Set(["TRAINS_ON_PROMPTS"]));
    expect(GEMINI_HOST).toBe("https://generativelanguage.googleapis.com/v1beta");
    expect((await row<any>(`SELECT status FROM execution_backends WHERE id = 'bk_openai'`))!.status).not.toBe("enabled");
  });

  it("private work reaches a model that trains on prompts only with names masked, and the answer gets them back", async () => {
    let seen = "";
    stubGemini((_m, body) => { seen = JSON.stringify(body); return geminiAnswer(`Write to ${/\[Name \d+\]/.exec(seen)?.[0] ?? "nobody"} first.`); });
    const messages = [{ role: "system" as const, content: "You work for the owner." }, { role: "user" as const, content: "Draft a note to Jennifer about the lease." }];
    const r = await routeCompletion(withKey(), route("", { messages, jobKey: "summarise", taskId: "tsk_gem_masked" }));
    expect(r.providerId).toBe("prv_gemini");
    expect(seen).not.toContain("Jennifer");
    expect(r.text).toBe("Write to Jennifer first.");
    await routeCompletion(withKey(), route("", { messages, sensitivity: "public", jobKey: "summarise", taskId: "tsk_gem_open" }));
    expect(seen).toContain("Jennifer");
  });

  it("public summarise work can route to a free Gemini model", async () => {
    const g = stubGemini(() => geminiAnswer("- one\n- two"));
    const r = await routeCompletion(withKey(), route("Summarise this public article about rooftop gardens.", { jobKey: "summarise", taskId: "tsk_gem_public" }));
    expect(r.providerId).toBe("prv_gemini");
    expect(r.freeTier).toBe(true);
    expect(g.calls.length).toBe(1);
  });


  it("a grounded call is only ever made on a free-tier model id, never a billed one", async () => {
    const g = stubGemini(() => new Response("quota", { status: 429 }));
    const err = await routeCompletion(withKey(), route("Search for rooftop gardens.", { onlyProviderId: "prv_gemini", webSearch: true, jobKey: "summarise", taskId: "tsk_gem_search_paid" })).catch((e) => e);
    expect(err).toBeTruthy();
    expect(g.calls.filter((c) => c.grounded && !(GEMINI_FREE_MODELS as readonly string[]).includes(c.model))).toEqual([]);
  });
});

describe("meeting-prep research: Google-grounded, then their pages, then a named stop", () => {
  const who = { name: "Pat Example", email: "pat@familyoffice.example", firm: "Example Family Office", domain: "familyoffice.example", today: "2026-11-04" };
  const GROUNDED = '```json\n{"found":true,"title":{"text":"Managing Director","url":"https://news.example/pat"},"firm":{"text":"Example Family Office","url":"https://made-up.example/never-returned"},"background":null,"focus":null,"upcoming":[]}\n```';

  it("grounded on a free Gemini: only facts on a page Google returned survive", async () => {
    const g = stubGemini(() => geminiAnswer(GROUNDED, [{ uri: "https://news.example/pat", title: "News" }]));
    const r = await researchPerson(withKey(), who, async () => { throw new Error("no browsing needed"); });
    expect(r.ok).toBe(true);
    expect(r.via).toBe("google_search");
    expect(g.calls).toEqual([{ model: FIRST_FREE, grounded: true }]);
    expect(r.json.title).toEqual({ text: "Managing Director", url: "https://news.example/pat" });
    expect(r.json.firm).toBeNull(); // its link was never a page Google returned: dropped, not written from memory
  });

  it("search unavailable: their pages are fetched and a free Gemini 3 Flash writes only from them", async () => {
    const PAGE = "Example Family Office invests in late-stage software. Pat Example, Managing Director, leads secondaries. ".repeat(4);
    const written = '```json\n{"found":true,"title":{"text":"Managing Director","url":"https://familyoffice.example/team"},"firm":{"text":"Example Family Office","url":"https://familyoffice.example/"},"background":{"text":"Invented history","url":"https://elsewhere.example/"},"focus":null,"upcoming":[]}\n```';
    const g = stubGemini((_model, body) => (body.tools?.some((t: any) => t.google_search) ? new Response("quota", { status: 429 }) : geminiAnswer(written)));
    const fetched: string[] = [];
    const r = await researchPerson(withKey(), who, async (_e, url) => { fetched.push(url); return { ok: url.endsWith("/team") || url.endsWith(".example/"), text: PAGE, finalUrl: url }; });
    expect(r.ok).toBe(true);
    expect(r.via).toBe("their_pages");
    expect(fetched).toEqual(["https://familyoffice.example/", "https://familyoffice.example/about", "https://familyoffice.example/team"]);
    expect(g.calls.some((c) => ["gemini-3.6-flash", "gemini-3-flash-preview"].includes(c.model) && !c.grounded)).toBe(true);
    expect(r.json.title.url).toBe("https://familyoffice.example/team");
    expect(r.json.background).toBeNull();
  });

  it("neither works: a named stop with the reason, and nothing written", async () => {
    stubGemini(() => new Response("quota", { status: 429 }));
    const r = await researchPerson(withKey(), who, async () => ({ ok: false, text: null, finalUrl: null }));
    expect(r).toMatchObject({ ok: false, stop: "RESEARCH_NO_SOURCES" });
    expect(r.why).toMatch(/Google search was not available/);
    expect(r.why).toMatch(/their website \(familyoffice.example\) could not be read/);
  });

  // Loop olp_m6mnjapa3tdhv3d3: a retired free model's errors must not end prep.
  const PAGE2 = "Example Family Office invests in late-stage software. Pat Example, Managing Director, leads secondaries. ".repeat(4);
  const WRITTEN = '```json\n{"found":true,"title":{"text":"Managing Director","url":"https://familyoffice.example/team"},"firm":null,"background":null,"focus":null,"upcoming":[]}\n```';
  const readsPages = async (_e: unknown, url: string) => ({ ok: url.endsWith("/team"), text: PAGE2, finalUrl: url });

  it("the first free model retired (404): the next free Gemini writes the prep from their pages", async () => {
    const g = stubGemini((model, body) => (model === FIRST_FREE ? new Response(`models/${FIRST_FREE} is not found for API version v1beta`, { status: 404 })
      : body.tools?.some((t: any) => t.google_search) ? new Response("quota", { status: 429 }) : geminiAnswer(WRITTEN)));
    const r = await researchPerson(withKey(), who, readsPages);
    expect(r).toMatchObject({ ok: true, via: "their_pages" });
    expect(r.json.title.url).toBe("https://familyoffice.example/team");
    const writers = g.calls.filter((c) => c.model !== FIRST_FREE && !c.grounded);
    expect(writers.length).toBeGreaterThan(0);
    expect(["gemini-3.8-flash", "gemini-3.6-flash"]).toContain(writers[0]!.model);
    expect(writers[0]!.grounded).toBe(false);
    for (const c of g.calls.filter((x) => x.grounded)) expect(GEMINI_FREE_MODELS as readonly string[]).toContain(c.model); // never a billed grounded search
  });

  it("every free Gemini failing: an OpenRouter free model writes it, never a paid one", async () => {
    const e = withKey() as any; e.OPENROUTER_API_KEY = "test-key-not-a-real-credential";
    const gem: string[] = [], or: string[] = [];
    restore = stubFetch(async (req) => {
      if (req.url.startsWith(GEMINI_HOST)) { gem.push(req.url); return new Response("gone", { status: 404 }); }
      if (req.url.includes("openrouter.ai")) {
        const body = await req.json() as any; or.push(body.model);
        return new Response(JSON.stringify({ choices: [{ message: { content: WRITTEN } }], usage: { cost: 0 } }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("not here", { status: 500 });
    });
    const r = await researchPerson(e, who, readsPages);
    expect(r).toMatchObject({ ok: true, via: "their_pages" });
    expect(gem.length).toBeGreaterThan(1); // the free Gemini models, before OpenRouter
    expect(or.length).toBeGreaterThan(0);
    for (const m of or) expect(m).toMatch(/:free$/);
  });

  it("the same free research route serves a committed LP with verified sources", async () => {
    await env.DB.prepare(`INSERT INTO prospects (id, email, name, firm, source, created_at, updated_at, committed_at) VALUES ('prs_t2', 'pat@familyoffice.example', 'Pat Example', 'Example Family Office', 'test', 0, 0, ?)`).bind(Date.now()).run();
    const g = stubGemini(() => geminiAnswer(GROUNDED, [{ uri: "https://news.example/pat", title: "News" }]));
    const r = await researchPerson(withKey(), who, readsPages, undefined, async (url) => url);
    expect(r).toMatchObject({ ok: true });
    expect(g.calls.length).toBeGreaterThan(0);
  });
});


/**
 * FREE GROUNDED SEARCH WALKS THE FREE MODELS AND LEARNS (repair, 13 Nov 2026). It asked one model,
 * the one that retires 1 Dec 2026; with that model gone, free research had none. Before the fix the
 * first test below ended in an error after one call.
 */
describe("free Google-grounded search: the key's answers decide which model is asked", () => {
  const grounded = (taskId: string) => route("What changed in rooftop garden rules this year?", { onlyProviderId: "prv_gemini", webSearch: true, freeOnly: true, jobKey: "research_grounded_search", taskId });
  const enabled = async (id: string) => (await row<{ enabled: number }>(`SELECT enabled FROM models WHERE id = ?`, id))?.enabled;
  const SRC = [{ uri: "https://news.example/gardens", title: "News" }];

  beforeEach(async () => {
    await env.DB.exec("UPDATE models SET enabled = 1 WHERE provider_id = 'prv_gemini' AND id <> 'mdl_gemini_25_flash_free'; DELETE FROM model_job_outcome WHERE task_kind = 'grounded_search';");
  });

  it("the first model is retired (404): it is dropped for good and the next free model answers with sources", async () => {
    const g = stubGemini((model) => (model === FIRST_FREE ? new Response(`models/${FIRST_FREE} is no longer available to new users`, { status: 404 }) : geminiAnswer("Rules changed in March.", SRC)));
    const r = await routeCompletion(withKey(), grounded("tsk_ground_retired"));
    expect(r.text).toBe("Rules changed in March.");
    expect(r.sources?.map((x) => x.url)).toEqual(["https://news.example/gardens"]);
    expect(await enabled(FIRST_FREE_ID)).toBe(0);

    g.calls.length = 0;
    await routeCompletion(withKey(), grounded("tsk_ground_retired_2"));
    expect(g.calls.map((c) => c.model)).not.toContain(FIRST_FREE); // never asked again
  });

  it("a model whose grounding is out for today (429) is passed over until the reset, and stays enabled", async () => {
    const capped = FIRST_FREE;
    const g = stubGemini((model) => (model === capped ? new Response("RESOURCE_EXHAUSTED", { status: 429 }) : geminiAnswer("Rules changed in March.", SRC)));
    await routeCompletion(withKey(), grounded("tsk_ground_capped"));
    expect(g.calls[0]).toEqual({ model: capped, grounded: true });
    expect(await enabled(FIRST_FREE_ID)).toBe(1);

    g.calls.length = 0;
    const r = await routeCompletion(withKey(), grounded("tsk_ground_capped_2"));
    expect(r.text).toBe("Rules changed in March.");
    expect(g.calls.map((c) => c.model)).not.toContain(capped);
  });

  it("every free model refusing: the call fails (the caller walks on), and nothing is ever asked of a paid model", async () => {
    const g = stubGemini(() => new Response("RESOURCE_EXHAUSTED", { status: 429 }));
    const err = await routeCompletion(withKey(), grounded("tsk_ground_all_out")).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(g.calls.length).toBeGreaterThan(1);
    for (const c of g.calls) expect(GEMINI_FREE_MODELS as readonly string[]).toContain(c.model);
    expect(g.other).toEqual([]);
  });
});
