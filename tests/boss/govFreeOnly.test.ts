/**
 * govWrite is the gov work's only model call, and it reaches free Gemini only (rule gov-free-only; panel
 * Decisions 3, 4 and 17). These run the REAL reader (router/freeModel.ts readFreeLane) against a stubbed
 * network, so the request that would leave is the one inspected.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stubFetch } from "./helpers";
import { govWrite, WAIT_STOP } from "../../src/worker/boss/gov/govWrite";
import { resetFreeLanes } from "../../src/worker/boss/router/freeModel";
import { CHAINS } from "../../src/shared/models/chains.mjs";

const creds = { GEMINI_API_KEY: "test-key-1", APM_GEMINI_API_KEY: "test-key-2", OPENROUTER_API_KEY: "test-or", CF2_ACCOUNT_ID: "acct", CF2_WORKERS_AI_TOKEN: "tok" };
const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "The city wants holiday decor for two buildings." }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } }), { status: 200, headers: { "content-type": "application/json" } });
let restore: () => void = () => {};
beforeEach(() => resetFreeLanes());
afterEach(() => restore());

describe("govWrite", () => {
  it("calls only free Gemini, with a free slug", async () => {
    const hosts: string[] = [];
    restore = stubFetch((req) => { hosts.push(req.url); return ok(); });
    const r = await govWrite(creds, { instruction: "Summarise", fields: [{ text: "Holiday decor for City Hall, public notice." }] });
    expect(r.ok).toBe(true);
    expect(hosts.length).toBe(1);
    expect(hosts[0]).toContain("generativelanguage.googleapis.com");
    expect(CHAINS.models.gemini_free.some((s: string) => hosts[0]!.includes(s))).toBe(true);
    if (r.ok) expect(r.costMode).toBe("FREE_ONLY");
  });

  it("waits when every pooled key is out of allowance, and never tries another lane", async () => {
    const hosts: string[] = [];
    restore = stubFetch((req) => { hosts.push(new URL(req.url).host); return new Response(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota" } }), { status: 429 }); });
    const r = await govWrite(creds, { instruction: "Summarise", fields: [{ text: "Public notice text." }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.stop).toBe(WAIT_STOP);
    expect(hosts.length).toBeGreaterThan(0);
    expect(hosts.every((h) => h === "generativelanguage.googleapis.com")).toBe(true);
  });

  it("never sends a private field, and refuses text holding an EIN or a bank number", async () => {
    const bodies: string[] = [];
    restore = stubFetch(async (req) => { bodies.push(await req.text()); return ok(); });
    const r = await govWrite(creds, { instruction: "Summarise", fields: [{ text: "Public notice." }, { text: "Revenue 412000", private: true }] });
    expect(r.ok).toBe(true);
    expect(bodies.join(" ")).not.toContain("412000");
    for (const leak of ["EIN 12-3456789", "routing number 021000021"]) {
      const x = await govWrite(creds, { instruction: "Summarise", fields: [{ text: `Public notice. ${leak}` }] });
      expect(x.ok).toBe(false);
      if (!x.ok) expect(x.stop).toBe("GOV_WRITE_PRIVATE_REFUSED");
    }
    expect(bodies.length).toBe(1);
  });

  it("a public notice that carries its contracting officer's address is still summarised, with the address taken out", async () => {
    const bodies: string[] = [];
    restore = stubFetch(async (req) => { bodies.push(await req.text()); return ok(); });
    const r = await govWrite(creds, { instruction: "Summarise", fields: [{ text: "Sources sought for banners. Questions to Jane.Officer@agency.example.gov by Friday." }] });
    expect(r.ok).toBe(true);
    expect(bodies.length).toBe(1);
    expect(bodies[0]).not.toContain("Jane.Officer");
    expect(bodies[0]).toContain("Sources sought for banners");
  });
  it("the instruction every writer shares invites no placeholder, and one that wants them names its own", async () => {
    const seen: string[] = [];
    const read = (async (_lane: unknown, req: { instruction: string }) => { seen.push(req.instruction); return { status: "ok", provider: "gemini", text: "x" }; }) as never;
    const fields = [{ text: "Public notice text." }];
    await govWrite(creds, { instruction: "Answer the owner's question about this notice in two sentences, only from the notice.", fields }, read);
    await govWrite(creds, { instruction: "Draft a quote email. Use {{price}}, {{date}} and {{name}}.", fields }, read);
    expect(seen[0]).not.toContain("{{");
    expect(seen[1]).toContain("{{name}}");
  });
});

