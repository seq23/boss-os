/**
 * A free lane reads, sorts and drafts for Simone; it never acts (build step p0-chains, 1 Jan 2027). Every name,
 * address and word here is invented, and every lane is a fake: no test reaches a model.
 */
import { describe, expect, it, vi } from "vitest";
import { freeDraft, refusedKind } from "../scripts/ops/lib/free-draft.mjs";
import { runSimone, simoneLanes } from "../scripts/ops/simone.mjs";
import { CHAINS } from "../src/shared/models/chains.mjs";

const mail = {
  source: "boss_inbound_mail", from: "Avery Quillon <avery@example.test>", to: "desk@example.test",
  subject: "Note for Avery", body: "Please write Avery Quillon a two line thank you.", context: "CONTEXT-ONLY-WORDS",
};
const answer = (over: Record<string, unknown> = {}) => ({ status: "ok", text: JSON.stringify({ draft: "TEST draft words.", needs_tools: false, ...over }) });
const reader = (reply: unknown = answer()) => vi.fn(async (_lane: string, _input: Record<string, unknown>, _env: unknown) => reply as never);
const draftOf = (message: Record<string, unknown>, deps: Record<string, unknown> = {}) =>
  freeDraft({ message }, "gemini_free", { env: {}, ...deps } as never);

describe("what a free lane is handed", () => {
  it("is her subject and own words with names and addresses masked, no context and no tools", async () => {
    const read = reader();
    const got = await draftOf(mail, { read });
    expect(got.draft).toEqual({ lane: "gemini_free", text: "TEST draft words.", needs_tools: false });
    const [lane, input] = read.mock.calls[0]!;
    expect(lane).toBe("gemini_free");
    // These fields and no other: there is nowhere for a tool to be.
    expect(Object.keys(input).sort()).toEqual(["instruction", "json", "maxOutputTokens", "source", "worker"]);
    expect(String(input.source)).not.toMatch(/avery|quillon|example\.test|CONTEXT-ONLY/i);
    expect(String(input.source)).toContain("thank you");
  });

  it("never gets the text when the masker fails or leaves a name in it", async () => {
    const read = reader();
    const threw = await draftOf(mail, { read, mask: () => { throw new TypeError("boom"); } });
    expect(threw.why).toMatch(/could not be masked/);
    const missed = await draftOf(mail, { read, mask: (parts: { instruction: string; source: string }) => ({ ...parts, restore: (t: string) => t }) });
    expect(missed.why).toMatch(/still readable after masking/);
    // An address alone left readable is refused too.
    const address = await draftOf({ ...mail, from: "avery@example.test", body: "Write to avery@example.test today." },
      { read, mask: (parts: { instruction: string; source: string }) => ({ ...parts, restore: (t: string) => t }) });
    expect(address.why).toMatch(/still readable after masking/);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ["a typed ask, which is chat", { source: "tell_simone" }],
    ["a page ask", { source: "boss_page" }],
    ["a spoken ask", { source: "voice" }],
    ["the daily run, which reads her calendar", { source: "simone_daily" }],
    ["a booked turn", { source: "simone_booked" }],
    ["a stuck turn", { source: "simone_stuck" }],
    ["an agent turn", { source: "agent_bridge" }],
    ["a tech report", { source: "tech_request" }],
    ["a kind added later", { source: "something_new" }],
    ["an item with no kind", { source: undefined }],
    ["a console box mailed in", { console: "nb" }],
    ["a spoken note's mail", { subject: "By voice: call the office" }],
    ["her answer to a spoken note", { subject: "Re: By voice: call the office" }],
  ])("is refused %s", async (_name, over) => {
    const read = reader();
    const got = await draftOf({ ...mail, ...over }, { read });
    expect(got.why).toMatch(/^refused: /);
    expect(read).not.toHaveBeenCalled();
    expect(refusedKind({ ...mail, ...over })).not.toBeNull();
  });

  it("is refused a secret, and a confidential span never leaves", async () => {
    const read = reader();
    expect((await draftOf(mail, { read, hasCredential: (t: string) => t.includes("thank you") })).why).toMatch(/credential/);
    expect(read).not.toHaveBeenCalled();
    await draftOf({ ...mail, body: "Say hello. <!-- confidential -->HIDDEN-SPAN<!-- /confidential -->" }, { read });
    expect(String(read.mock.calls[0]![1].source)).not.toContain("HIDDEN-SPAN");
  });

  it("gives no draft when the lane gives nothing usable, and never throws", async () => {
    for (const reply of [{ status: "unavailable", why: "no key" }, { status: "ok", text: "not json" }, answer({ draft: "  " })])
      expect((await draftOf(mail, { read: reader(reply) })).draft).toBeUndefined();
    expect((await draftOf(mail, { read: async () => { throw new Error("down"); } })).why).toMatch(/the lane failed/);
  });

  it("anything but a plain no says a tool is still needed", async () => {
    for (const needs_tools of [true, "false", undefined]) expect((await draftOf(mail, { read: reader(answer({ needs_tools })) })).draft?.needs_tools).toBe(true);
  });
});

/** The whole order with every lane that has tools stopped, and the free lanes answering through fakes. */
function turn(opts: { out?: string; apiWorks?: boolean; read?: ReturnType<typeof reader>; message?: Record<string, unknown> } = {}) {
  const posts: { path: string; body?: any }[] = [];
  const prompts: Record<string, string> = {};
  const ran: string[] = [];
  const read = opts.read ?? reader(answer({ needs_tools: true }));
  const api = async (_method: string, path: string, body?: unknown) => {
    posts.push({ path, body });
    if (path === "/claim") return { call: { id: "tsk_free", lease: 1, roster: [], message: opts.message ?? mail } };
    return path === "/reply" ? { replied: true } : { released: true };
  };
  const lanes = simoneLanes((lane) => async (_call, prompt) => {
    ran.push(lane);
    prompts[lane] = prompt;
    if (lane === "claude_api" && opts.apiWorks) return { log: JSON.stringify({ type: "result", subtype: "success", result: "Done. TEST\nOUTPUT: 1 done" }), successful: true, receipts: ["read_personal_mail"] };
    return { log: "", successful: false, stop: opts.out ?? "CLAUDE_LIMIT" };
  }, () => {}, (lane) => (call, deps) => freeDraft(call, lane, { ...deps, read, env: {} }));
  const go = async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try { return await runSimone({ api, lanes } as never); } finally { err.mockRestore(); }
  };
  return { go, posts, ran, prompts, read };
}

describe("a turn with the lanes that have tools out", () => {
  it("leaves a draft, sends nothing and marks nothing done", async () => {
    const t = turn();
    const result = await t.go();
    expect(result).toEqual({ state: "retry", code: "CLAUDE_LIMIT", id: "tsk_free" });
    expect(t.posts.map((p) => p.path)).toEqual(["/claim", "/release"]);
    expect(t.posts[1]!.body).toEqual({ id: "tsk_free", lease: 1, code: "CLAUDE_LIMIT", draft: { lane: "gemini_free", text: "TEST draft words.", needs_tools: true } });
    // One draft is enough: the other free lanes are not asked. A tool is waiting, so the capped API was tried.
    expect(t.read).toHaveBeenCalledTimes(1);
    expect(t.ran).toEqual(["claude_seat", "agy_claude", "agy_gemini", "codex_seat", "claude_api"]);
  });

  it("is not a run that produced nothing: two of those would fail the item", async () => {
    const t = turn({ out: "RUN_FAILED" });
    expect(await t.go()).toEqual({ state: "retry", code: "RUN_FAILED", id: "tsk_free" });
    expect(t.posts[1]!.body).not.toHaveProperty("zero");
    expect(t.posts[1]!.body.draft.lane).toBe("gemini_free");
  });

  it("asks the next free lane when one is down", async () => {
    const read = vi.fn(async (lane: string) => (lane === "gemini_free" ? { status: "unavailable", why: "no key" } : answer()) as never);
    const t = turn({ read: read as never });
    await t.go();
    expect(t.posts[1]!.body.draft.lane).toBe("workers_ai_cf2");
  });

  it("does not pay the capped API for a draft that needs no tool, and pays it when one does", async () => {
    const words = turn({ read: reader(answer({ needs_tools: false })), apiWorks: true });
    expect(await words.go()).toMatchObject({ state: "retry" });
    expect(words.ran).not.toContain("claude_api");
    expect(words.posts.map((p) => p.path)).not.toContain("/reply");
    const acts = turn({ apiWorks: true });
    expect(await acts.go()).toMatchObject({ state: "done" });
    expect(acts.ran.at(-1)).toBe("claude_api");
  });

  it("keeps an earlier draft: no free lane reads again, and no lane with tools is handed the draft's words", async () => {
    const simone_draft = { lane: "gemini_free", text: "FREE-DRAFT-WORDS", needs_tools: true, lease: 0 };
    const t = turn({ message: { ...mail, simone_draft }, apiWorks: true });
    await t.go();
    expect(t.read).not.toHaveBeenCalled();
    for (const prompt of Object.values(t.prompts)) expect(prompt).not.toContain("FREE-DRAFT-WORDS");
    expect(t.prompts.claude_api).toBeTruthy();
  });
});

describe("the free lanes' places", () => {
  const run = () => async () => ({ log: "", successful: false, stop: null });

  it("are left out when the order file does not say they are handed masked text", () => {
    const log = vi.fn();
    const rows = { ...CHAINS.lanes, gemini_free: { floor: "any" }, workers_ai_cf2: {} } as never;
    const lanes = simoneLanes(run, log, undefined, rows);
    expect(lanes.filter((l) => l.free).map((l) => l.lane)).toEqual(["openrouter_free"]);
    expect(log.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/gemini_free[\s\S]*workers_ai_cf2/);
  });
});
