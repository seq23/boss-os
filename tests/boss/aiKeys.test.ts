/**
 * THE AI KEYS MAP'S PRIVATE STORE (routes/aiKeys.ts, migration 0405): behind the sign-in, whole or
 * refused, never more than a last 4, and ONE notice for her when a key no longer matches the map.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import map from "../../src/shared/boss/maps/ai-keys.json";
import { apiJson } from "./helpers";

const whole = () => (map as any).rows.map((r: any) => ({ name: r.name, probe: "live", last4: "ab12", observed_tier: null, detail: null }));
const notices = async (checkId: string) =>
  (await env.DB.prepare(`SELECT subject, body, needs_her, from_name FROM boss_task_notices WHERE task_id = ?`).bind(`ai-keys-${checkId}`).all<any>()).results ?? [];

describe("the AI keys store", () => {
  it("is behind the sign-in: no session, no last 4", async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request("https://boss.test/api/ai-keys"), env as any, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(401);
  });

  it("refuses a report that drops a key, carries more than a last 4, or forges an unmapped name", async () => {
    const dropped = await apiJson("/api/ai-keys/check", { method: "POST", body: { results: whole().slice(1) } });
    expect(dropped.status).toBe(400);
    const long = whole(); long[0].last4 = "abc123";
    expect((await apiJson("/api/ai-keys/check", { method: "POST", body: { results: long } })).status).toBe(400);
    const forged = [...whole(), { name: "SOMETHING_ELSE_KEY", probe: "live" }];
    expect((await apiJson("/api/ai-keys/check", { method: "POST", body: { results: forged } })).status).toBe(400);
    expect((await apiJson("/api/ai-keys/check", { method: "POST", body: {} })).status).toBe(400);
    const stored = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ai_key_checks`).first<{ n: number }>();
    expect(stored?.n).toBe(0);
  });

  it("stores a clean check, raises nothing, and the page reads it back", async () => {
    const post = await apiJson("/api/ai-keys/check", { method: "POST", body: { results: whole() } });
    expect(post.status).toBe(200);
    expect(post.body.data.mismatches).toEqual([]);
    expect(await notices(post.body.data.check_id)).toEqual([]);
    const got = await apiJson("/api/ai-keys");
    expect(got.body.data.check_id).toBe(post.body.data.check_id);
    expect(got.body.data.rows).toHaveLength((map as any).rows.length);
    expect(got.body.data.rows[0].last4).toBe("ab12");
  });

  it("a paid key reading free, a dead key and an unmapped key raise ONE notice for her, names only", async () => {
    const r = whole();
    r.find((x: any) => x.name === "PBS_GEMINI_API_KEY").observed_tier = "free";
    r.find((x: any) => x.name === "TAVUS_API_KEY").probe = "dead";
    r.find((x: any) => x.name === "HEYGEN_API_KEY").probe = "unknown";
    r.push({ name: "NEW_GEMINI_API_KEY", probe: "unmapped", last4: null, observed_tier: null, detail: null });
    const post = await apiJson("/api/ai-keys/check", { method: "POST", body: { results: r } });
    expect(post.status).toBe(200);
    expect(post.body.data.mismatches.map((m: any) => m.name).sort()).toEqual(["NEW_GEMINI_API_KEY", "PBS_GEMINI_API_KEY", "TAVUS_API_KEY"]);
    const told = await notices(post.body.data.check_id);
    expect(told).toHaveLength(1);
    expect(told[0].needs_her).toBe(1);
    expect(told[0].from_name).toBe("Toni");
    expect(told[0].body).toContain("PBS_GEMINI_API_KEY");
    expect(told[0].body).not.toContain("ab12");
    expect(told[0].body).not.toContain("HEYGEN_API_KEY");
  });
});
