/** The Worker router tries its candidates in the model plan's order for the kind (chains.json, 4 Dec 2026). */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { routeCompletion } from "../../src/worker/boss/router";
import { GEMINI_HOST } from "../../src/worker/boss/router/backends";
import { stubFetch } from "./helpers";

let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; });

const keys = () => {
  const e = ({ ...env } as any);
  (e as any).GEMINI_API_KEY = "test-key-not-a-real-credential";
  (e as any).OPENROUTER_API_KEY = "test-key-not-a-real-credential";
  return e as typeof env;
};
const route = (extra: Record<string, unknown> = {}) => ({
  routeId: "rt_ops_default", lane: "ops", intakeKind: "research", sensitivity: "private", risk: "low", jobKey: "summarise",
  messages: [{ role: "user" as const, content: "Summarise this public article about rooftop gardens." }], ...extra,
});

/** Records which host each call reached, in order; every host answers. */
function stubBoth() {
  const hosts: string[] = [];
  restore = stubFetch(async (req) => {
    if (req.url.startsWith(GEMINI_HOST)) {
      hosts.push("gemini");
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "- one" }] } }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2 } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (req.url.includes("openrouter.ai")) {
      hosts.push("openrouter");
      return new Response(JSON.stringify({ choices: [{ message: { content: "- one" } }], usage: { cost: 0 } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    hosts.push(new URL(req.url).host);
    return new Response("not here", { status: 500 });
  });
  return hosts;
}

let rungs: { id: string; ladder_rung: number | null }[] = [];
beforeEach(async () => {
  await env.DB.exec("DELETE FROM model_job_outcome WHERE task_kind = 'research';");
  rungs = (await env.DB.prepare(`SELECT id, ladder_rung FROM models WHERE provider_id = 'prv_gemini'`).all<any>()).results;
});
afterEach(async () => {
  for (const r of rungs) await env.DB.prepare(`UPDATE models SET ladder_rung = ? WHERE id = ?`).bind(r.ladder_rung, r.id).run();
});

describe("the router walks chains.json's order for its kind", () => {
  it("kind 3 (the default): free Gemini is asked before OpenRouter, even when an OpenRouter model won this job last", async () => {
    // The free memory's last winner is an OpenRouter :free row; it may lead its own lane, never jump the plan's.
    await env.DB.prepare(`INSERT INTO model_job_outcome (id, ts, task_kind, model_id, outcome, source) VALUES ('mjo_plan_1', ?, 'research', 'mdl_or_deepseek_v4_free', 'succeeded', 'router')`).bind(Date.now() - 1000).run();
    const hosts = stubBoth();
    const r = await routeCompletion(keys(), route());
    expect(hosts[0]).toBe("gemini");
    expect(r.providerId).toBe("prv_gemini");
  });

  it("kind 4 (public writing in bulk) also starts on free Gemini, whatever the old ladder rungs say", async () => {
    // Before the plan, a lower ladder rung put a row first; the plan's lane order now comes before it.
    await env.DB.exec("UPDATE models SET ladder_rung = 999 WHERE provider_id = 'prv_gemini';");
    const hosts = stubBoth();
    const r = await routeCompletion(keys(), route({ kind: 4 }));
    expect(hosts[0]).toBe("gemini");
    expect(r.providerId).toBe("prv_gemini");
  });

  it("an unknown kind is refused before any model is called", async () => {
    const hosts = stubBoth();
    await expect(routeCompletion(keys(), route({ kind: "nonsense" }))).rejects.toThrow(/UNKNOWN_KIND/);
    expect(hosts).toEqual([]);
  });
});
