import { describe, expect, it } from "vitest";
import { LANES, apiCredit, claudeSeat, codexSeat, readAnyModel } from "../scripts/ops/lib/any-model.mjs";

// Her order (29 Nov 2026): "claude is first choice but once its out then codex and gemini and cloudflare and any
// others"; "she should use the claude api as an absolute last resort".
const input = { worker: "toni", instruction: "Classify.", source: "a message", maxOutputTokens: 64 } as any;

function lanes(answers: { claude?: string | null; codex?: string | null; free?: any; api?: string | null }) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      claude: () => { calls.push("claude"); return answers.claude ?? null; },
      codex: () => { calls.push("codex"); return answers.codex ?? null; },
      free: async () => { calls.push("free"); return answers.free ?? { status: "allowance-exhausted", provider: "gemini" }; },
      api: async () => { calls.push("api"); return answers.api ? { text: answers.api } : null; },
    },
  };
}

describe("every model before a stop (owner, 29 Nov 2026)", () => {
  it("walks her order: Claude seat, Codex, the free lanes, and the Claude API last", async () => {
    expect(LANES).toEqual(["claude", "codex", "free", "api"]);
    const all = lanes({});
    const result = await readAnyModel(input, {}, undefined, all.deps);
    expect(all.calls).toEqual(["claude", "codex", "free", "api"]);
    // Every lane out: the caller still hears the free reader's own stop, so its named stop is unchanged.
    expect(result).toEqual({ status: "allowance-exhausted", provider: "gemini" });
  });

  it("stops at the first lane that answers, so a later lane is never used", async () => {
    const first = lanes({ claude: "yes" });
    expect(await readAnyModel(input, {}, undefined, first.deps)).toMatchObject({ status: "ok", provider: "claude-seat", text: "yes" });
    expect(first.calls).toEqual(["claude"]);

    const second = lanes({ codex: "yes" });
    expect(await readAnyModel(input, {}, undefined, second.deps)).toMatchObject({ provider: "codex-seat" });
    expect(second.calls).toEqual(["claude", "codex"]);

    const third = lanes({ free: { status: "ok", provider: "gemini", text: "yes" } });
    expect(await readAnyModel(input, {}, undefined, third.deps)).toMatchObject({ provider: "gemini" });
    expect(third.calls).toEqual(["claude", "codex", "free"]);
  });

  it("reaches the Claude API only when every other lane is out, and says so", async () => {
    const last = lanes({ api: "yes" });
    const recorded: any[] = [];
    const result = await readAnyModel(input, {}, (r) => { recorded.push(r); }, last.deps);
    expect(result).toMatchObject({ status: "ok", provider: "anthropic-api", text: "yes" });
    expect(last.calls).toEqual(["claude", "codex", "free", "api"]);
    expect(recorded).toHaveLength(1);
  });

  it("moves past an answer the caller cannot use", async () => {
    const asked = { ...input, json: { name: "verdict", schema: { type: "object" } } };
    const run = lanes({ claude: "not json", codex: '{"verdict":"keep"}' });
    expect(await readAnyModel(asked, {}, undefined, run.deps)).toMatchObject({ provider: "codex-seat" });
    const picky = lanes({ claude: "maybe", codex: "yes" });
    expect(await readAnyModel({ ...input, accept: (t: string) => t === "yes" }, {}, undefined, picky.deps)).toMatchObject({ provider: "codex-seat" });
  });

  it("shows a seat the JSON Schema and moves on when a required key is missing", async () => {
    const asked = { ...input, json: { name: "verdict", schema: { type: "object", required: ["verdict"], properties: { verdict: { type: "string" } } } } };
    let prompt = "";
    const run = lanes({ codex: '{"verdict":"keep"}' });
    (run.deps as any).claude = (p: string) => { prompt = p; run.calls.push("claude"); return '{"answer":"keep"}'; };
    expect(await readAnyModel(asked, {}, undefined, run.deps)).toMatchObject({ provider: "codex-seat" });
    expect(prompt).toContain('"required":["verdict"]');
  });

  it("tries a seat whose run failed only once per run, not once per message", async () => {
    const run = lanes({ free: { status: "ok", provider: "gemini", text: "yes" } });
    for (let i = 0; i < 3; i++) await readAnyModel(input, {}, undefined, run.deps);
    expect(run.calls).toEqual(["claude", "codex", "free", "free", "free"]);
  });

  it("sends a web-search read to the free lanes alone (only they search)", async () => {
    const run = lanes({ claude: "yes", api: "yes" });
    await readAnyModel({ ...input, worker: "monique", webSearch: true }, {}, undefined, run.deps);
    expect(run.calls).toEqual(["free"]);
  });
});

describe("the seats never bill and never get a tool", () => {
  it("runs Claude one tool-less turn with no API key in its environment", () => {
    let seen: any = null;
    const out = claudeSeat("p", {
      env: { ANTHROPIC_API_KEY: "sk-test", HOME: "/tmp" },
      run: (_bin: string, args: string[], opts: any) => {
        seen = { args, opts };
        return { status: 0, stdout: `${JSON.stringify({ type: "result", result: "answer" })}\n` };
      },
    });
    expect(out).toBe("answer");
    expect(seen.args).toEqual(expect.arrayContaining(["--max-turns", "1", "--permission-mode", "dontAsk"]));
    expect(seen.args.join(" ")).toContain("text-only-permissions.json");
    expect(seen.opts.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(seen.opts.input).toBe("p");
  });

  it("returns nothing from a failed or refused Claude run", () => {
    expect(claudeSeat("p", { run: () => ({ status: 1, stdout: "" }) })).toBeNull();
    expect(claudeSeat("p", { run: () => ({ error: new Error("ENOENT") }) })).toBeNull();
  });

  it("runs Codex only on the subscription, read-only, with credentials stripped", () => {
    let ran = false;
    expect(codexSeat("p", { usable: () => ({ ok: false }), run: () => { ran = true; return { status: 0 }; } })).toBeNull();
    expect(ran).toBe(false);

    let seen: any = null;
    codexSeat("p", {
      env: { OPENAI_API_KEY: "sk-test", PATH: "/bin" },
      usable: () => ({ ok: true }),
      run: (_bin: string, args: string[], opts: any) => { seen = { args, opts }; return { status: 1 }; },
    });
    expect(seen.args).toEqual(expect.arrayContaining(["--sandbox", "read-only", "--ephemeral"]));
    expect(seen.opts.env.OPENAI_API_KEY).toBeUndefined();
    expect(seen.opts.env.PATH).toBe("/bin");
  });

  it("never calls the API without the credit's key, and a refused call is no answer", async () => {
    let called = false;
    const post = (async () => { called = true; return new Response("{}", { status: 200 }); }) as typeof fetch;
    expect(await apiCredit(input, {}, post)).toBeNull();
    expect(called).toBe(false);
    const spent = (async () => new Response('{"error":{"message":"credit balance is too low"}}', { status: 400 })) as typeof fetch;
    expect(await apiCredit(input, { ANTHROPIC_API_KEY: "k" }, spent)).toBeNull();
    const ok = (async () => new Response(JSON.stringify({ content: [{ type: "text", text: "yes" }] }), { status: 200 })) as typeof fetch;
    expect(await apiCredit(input, { ANTHROPIC_API_KEY: "k" }, ok)).toEqual({ text: "yes" });
  });
});
