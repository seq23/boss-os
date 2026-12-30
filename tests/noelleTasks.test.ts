// Noelle's tasks, each on its kind's chain (her words 4 Dec 2026: "EVERY TASKS HAS A CHAIN SOMETIMES IT WOULD MAKE
// SENSE TO NOT USE FREE"): the table row by row, the private flag through the REAL shared router (readAnyModel with
// stand-in lanes), where a source sits deciding free lanes (fail closed), and the step-up check before any draft.
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs, no types
import { TASKS, taskKind, sourceLane, readTask, draftTask, verdictOf, OPEN_INSTRUCTION_MAX } from "../scripts/ops/lib/noelle-tasks.mjs";
import { readAnyModel, resetAnyModel } from "../scripts/ops/lib/any-model.mjs";
import { chainFor, KIND_IDS } from "../src/shared/models/chains.mjs";
// @ts-expect-error plain .mjs, no types
import { handle } from "../scripts/ops/noelle-broker.mjs";
import { readWorkerSource } from "../src/worker/boss/router/freeModel.ts";
// @ts-expect-error plain .mjs, no types
import { request } from "../scripts/ops/noelle-broker-client.mjs";

const FREE = ["gemini_free", "workers_ai_cf2", "workers_ai_main", "openrouter_free"];

describe("the table: each task walks its kind's chain from chains.json", () => {
  const WANT: Record<string, string> = {
    session: "1", "pick-bets": "1", "bet-verdict": "1", "monday-review": "1", "ship-decision": "1", "step-up": "1", "brand-piece": "1",
    build: "2", fix: "2", read: "3", sort: "3", summary: "3", "pin-captions": "4", "question-pages": "4", "social-variants": "4",
  };
  it.each(Object.entries(WANT))("%s -> kind %s", (task, kind) => {
    expect(taskKind(task)).toBe(kind);
    expect(KIND_IDS).toContain(kind);
  });
  it("no task outside the table, and an unknown task has no kind (never a guessed one)", () => {
    expect(Object.keys(TASKS).sort()).toEqual(Object.keys(WANT).sort());
    expect(taskKind("anything")).toBe(null);
    expect(taskKind("__proto__")).toBe(null);
  });
  it("her persona points at chains.json's agents kind for her session's order and writes no order out by hand", () => {
    const persona = readFileSync(join(__dirname, "..", "scripts", "ops", "noelle", "charter.md"), "utf8");
    const para = /- \*\*Your lanes:\*\*[\s\S]*?(?=\n- \*\*)/.exec(persona)?.[0] ?? "";
    expect(para.length).toBeGreaterThan(100);
    expect(para).toContain("src/shared/models/chains.json");
    expect(para).toMatch(/kind `agents`/); // the agents' one order (her ask 9 Dec 2026)
    expect(para).not.toMatch(/\b(Claude|Antigravity|Gemini|Codex|capped API|OpenRouter|Workers AI)\b/);
  });
  it("her judgement (kind 1) reaches a free lane only after every plan seat; her main session walks the same order as her brain chain", () => {
    const lanes = chainFor("1").map((s: { lane: string }) => s.lane);
    expect(lanes.findIndex((l: string) => FREE.includes(l))).toBe(4); // after Claude, Antigravity and Codex (her ask 14 Dec 2026)
    expect(lanes).toEqual(["claude_seat", "agy_claude", "agy_gemini", "codex_seat", "workers_ai_cf2", "openrouter_free", "gemini_free", "claude_api"]);
    expect(chainFor("2")[0]?.lane).toBe("claude_seat"); // builds start on Claude's plan, off the Mac too (her ruling 15 Dec 2026)
    expect(chainFor("2")[1]?.lane).toBe("codex_seat");
    expect(chainFor("3")[0]?.lane).toBe("gemini_free");
    expect(chainFor("4")[0]?.lane).toBe("gemini_free");
  });
});

// The real router with stand-in lanes: each records that it was asked, and answers.
function router(answers: Record<string, string>) {
  const asked: string[] = [];
  const lanes = Object.fromEntries([...FREE, "agy_gemini", "agy_claude", "claude_seat", "codex_seat", "claude_api"].map((l) => [l, async (_s: unknown, input: { kind?: string | number }) => {
    asked.push(`${input.kind}:${l}`);
    return answers[l] !== undefined ? { text: answers[l] } : { why: "TEST lane out" };
  }]));
  const read = (input: Parameters<typeof readAnyModel>[0], env: Parameters<typeof readAnyModel>[1]) => {
    resetAnyModel();
    return readAnyModel(input, env, undefined, { lanes, mac: true, log: () => {}, agyUsage: () => ({ "Gemini Models": 0.5, "Claude and GPT models": 0.5 }) });
  };
  return { asked, read };
}

describe("the private flag: a private source never reaches a free lane, in any kind", () => {
  it("read: an open source is read free first; a private one skips every free lane", async () => {
    const open = router({ gemini_free: "TEST summary", claude_seat: "TEST summary (seat)" });
    const a = await readTask({ task: "summary", instruction: "TEST", source: "TEST public page", lane: "open" }, { read: open.read });
    expect(a).toMatchObject({ ok: true, text: "TEST summary" });
    expect(open.asked).toEqual(["3:gemini_free"]);
    const shut = router({ gemini_free: "TEST summary", claude_seat: "TEST summary (seat)" });
    const b = await readTask({ task: "summary", instruction: "TEST", source: "TEST client notes", lane: "private" }, { read: shut.read });
    expect(b).toMatchObject({ ok: true, text: "TEST summary (seat)" });
    expect(shut.asked.filter((x) => FREE.includes(x.split(":")[1] ?? ""))).toEqual([]);
    expect(shut.asked.length).toBeGreaterThan(0);
  });
  it("a long instruction (it can carry a pasted note) makes the task private: read and draft ask no free lane", async () => {
    const long = `TEST ${"x".repeat(OPEN_INSTRUCTION_MAX)}`;
    const r = router({ gemini_free: "TEST free", claude_seat: '{"verdict":"PASS","why":"TEST"}' });
    const a = await readTask({ task: "summary", instruction: long, source: "TEST public page", lane: "open" }, { read: r.read });
    const d = await draftTask({ task: "pin-captions", business: "keepmyproof", instruction: long, source: "TEST public page", lane: "open" }, { read: r.read });
    expect(a).toMatchObject({ ok: true, private: true });
    expect(d).toMatchObject({ ok: true, private: true });
    expect(r.asked.filter((x) => FREE.includes(x.split(":")[1] ?? ""))).toEqual([]);
    expect(r.asked.length).toBeGreaterThan(0);
    // at the line itself: exactly OPEN_INSTRUCTION_MAX characters still goes free first; a non-string never does
    const edge = router({ gemini_free: "TEST free" });
    expect(await readTask({ task: "read", instruction: "x".repeat(OPEN_INSTRUCTION_MAX), source: "TEST", lane: "open" }, { read: edge.read })).toMatchObject({ private: false });
    expect(edge.asked).toEqual(["3:gemini_free"]);
    const odd = router({ gemini_free: "TEST free", claude_seat: "TEST seat" });
    await readTask({ task: "read", instruction: ["TEST"], source: "TEST", lane: "open" }, { read: odd.read });
    expect(odd.asked.filter((x) => FREE.includes(x.split(":")[1] ?? ""))).toEqual([]);
  });
  it("no lane answers: a named stop, never text", async () => {
    const none = router({});
    expect(await readTask({ task: "read", instruction: "TEST", source: "TEST", lane: "open" }, { read: none.read })).toMatchObject({ ok: false, stop: expect.stringMatching(/READ_NO_MODEL/) });
  });
  it("a task of another kind is refused by each verb", async () => {
    const r = router({ gemini_free: "x" });
    expect((await readTask({ task: "pin-captions", instruction: "x", source: "x", lane: "open" }, { read: r.read })).stop).toMatch(/TASK_KIND/);
    expect((await draftTask({ task: "summary", business: "keepmyproof", instruction: "x", source: "x", lane: "open" }, { read: r.read })).stop).toMatch(/TASK_KIND/);
    expect(r.asked).toEqual([]);
  });
});

describe("what the verbs send, the real free reader accepts (4 Dec dry run: every free lane said 'refused the input')", () => {
  it("each read and draft input passes the free reader's own field check", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const capture = async (input: Record<string, unknown>) => { sent.push(input); return { status: "ok", text: '{"verdict":"PASS","why":"TEST"}', provider: "test" }; };
    await readTask({ task: "read", instruction: "TEST", source: "TEST", lane: "open" }, { read: capture });
    await draftTask({ task: "pin-captions", business: "keepmyproof", instruction: "TEST", source: "TEST", lane: "open" }, { read: capture });
    const open = sent.filter((i) => !i.private);
    expect(open.length).toBe(2); // the read and the draft; the step-up check is private
    for (const input of open) {
      const r = await readWorkerSource(input as unknown as Parameters<typeof readWorkerSource>[0], {} as Parameters<typeof readWorkerSource>[1]);
      expect(r.status, JSON.stringify(Object.keys(input))).not.toBe("refused");
    }
  });
});

describe("the step-up check: a draft comes back only on a kind-1 PASS", () => {
  const draft = (answers: Record<string, string>, lane = "open") => {
    const r = router(answers);
    return draftTask({ task: "pin-captions", business: "keepmyproof", instruction: "TEST recipe", source: "TEST source", lane }, { read: r.read }).then((out: Record<string, unknown>) => ({ out, asked: r.asked }));
  };
  it("PASS: the free draft comes back, checked on kind 1 with no free lane asked", async () => {
    const { out, asked } = await draft({ gemini_free: "TEST caption", claude_seat: '{"verdict":"PASS","why":"fine"}' });
    expect(out).toMatchObject({ ok: true, text: "TEST caption" });
    expect(asked[0]).toBe("4:gemini_free");
    const check = asked.filter((x: string) => x.startsWith("1:"));
    expect(check).toEqual(["1:claude_seat"]);
  });
  it("FAIL, an unreadable verdict, or no check lane at all: STEP_UP_REFUSED and no text", async () => {
    for (const seat of ['{"verdict":"FAIL","why":"TEST claim not in source"}', "looks good to me", undefined]) {
      const answers: Record<string, string> = { gemini_free: "TEST caption" };
      if (seat !== undefined) answers.claude_seat = seat;
      const { out } = await draft(answers);
      expect(out.ok, String(seat)).toBe(false);
      expect(out.stop).toMatch(/^NAMED STOP \[STEP_UP_REFUSED\]/);
      expect(JSON.stringify(out)).not.toContain("TEST caption");
    }
  });
  it("the check never asks a free lane, even if a free lane would say PASS", async () => {
    const { out, asked } = await draft({ gemini_free: '{"verdict":"PASS","why":"free"}' });
    expect(out.ok).toBe(false);
    expect(asked.filter((x: string) => x.startsWith("1:") && FREE.includes(x.split(":")[1] ?? ""))).toEqual([]);
  });
  it("a private source: neither the draft nor the check touches a free lane", async () => {
    const { out, asked } = await draft({ gemini_free: "TEST free", agy_gemini: "TEST caption", claude_seat: '{"verdict":"PASS","why":"ok"}' }, "private");
    expect(out).toMatchObject({ ok: true, text: "TEST caption" });
    expect(asked.filter((x: string) => FREE.includes(x.split(":")[1] ?? ""))).toEqual([]);
  });
  it("verdictOf reads only PASS or FAIL", () => {
    expect(verdictOf('x {"verdict":"PASS","why":"a"} y')?.verdict).toBe("PASS");
    expect(verdictOf('{"verdict":"pass"}')).toBe(null);
    expect(verdictOf("")).toBe(null);
  });
});

describe("where a source sits decides free lanes, fail closed (never its words)", () => {
  const home = mkdtempSync(join(tmpdir(), "noelle-tasks-"));
  const mine = join(home, "Work", "noelle");
  const env = { NOELLE_HOME: mine, NOELLE_RUNS: join(home, ".boss-os", "noelle", "runs") };
  mkdirSync(join(mine, "notes"), { recursive: true }); mkdirSync(join(mine, "private"), { recursive: true });
  mkdirSync(join(home, "Work", "wkys"), { recursive: true }); mkdirSync(env.NOELLE_RUNS, { recursive: true });
  const put = (p: string, t = "TEST source") => { writeFileSync(p, t); return p; };
  const open = put(join(mine, "notes", "page.md"));
  const lane = (o: Record<string, unknown>) => sourceLane({ business: "keepmyproof", content: "TEST source", ...o }, { env, home }).lane;
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it("her own file, bytes as sent: open", () => expect(lane({ path: open })).toBe("open"));
  it("WKYS as the business: private, wherever the file sits, however it is spelt", () => {
    for (const business of ["WKYS", "wkys", " wkys", "wkys ", "\tWkYs\n"]) expect(lane({ path: open, business }), JSON.stringify(business)).toBe("private");
  });
  it("a business that is not one of hers: private (never guessed open)", () => {
    for (const business of ["", undefined, "brokerage", "west-peek-ventures", "keepmyproof-x", "../keepmyproof"]) expect(lane({ path: open, business }), String(business)).toBe("private");
    expect(lane({ path: open, business: " KeepMyProof " })).toBe("open"); // her own, padded: still hers
  });
  it("a relative or missing path: private", () => {
    expect(lane({ path: "notes/page.md" })).toBe("private");
    expect(lane({ path: join(mine, "notes", "gone.md") })).toBe("private");
    expect(lane({ path: undefined })).toBe("private");
  });
  it("outside both her folders and every private place: private", () => {
    mkdirSync(join(home, "Elsewhere"), { recursive: true });
    expect(lane({ path: put(join(home, "Elsewhere", "notes.md")) })).toBe("private");
  });
  it("her private folder spelt another way (Private/, PRIVATE/): still private", () => {
    const f = put(join(mine, "private", "names.md"));
    expect(lane({ path: f })).toBe("private");
    for (const spelt of ["Private", "PRIVATE"]) {
      const p = join(mine, spelt, "names.md");
      // a case-blind disk (APFS) finds the file; a case-true one (CI's Linux) does not, which is private too
      if (existsSync(p)) expect(readFileSync(p, "utf8")).toBe("TEST source");
      expect(lane({ path: p }), spelt).toBe("private");
    }
  });
  it("a hard link in her folder to a WKYS file: private (it has another name elsewhere)", () => {
    const target = put(join(home, "Work", "wkys", "hard.md"));
    const link = join(mine, "notes", "hard.md");
    linkSync(target, link);
    expect(lane({ path: link })).toBe("private");
  });
  it("outside her folders, or in a private place: private", () => {
    expect(lane({ path: put(join(home, "Work", "wkys", "client.md")) })).toBe("private");
    expect(lane({ path: put(join(mine, "private", "customers.md")) })).toBe("private");
  });
  it("a link in her folder to a WKYS file: private (where it really sits)", () => {
    const target = put(join(home, "Work", "wkys", "brief.md"));
    const link = join(mine, "notes", "linked.md");
    symlinkSync(target, link);
    expect(lane({ path: link })).toBe("private");
  });
  it("inside a WKYS checkout cloned into her folder: private", () => {
    const repo = join(mine, "repos", "WKYS-copy");
    mkdirSync(join(repo, ".git"), { recursive: true });
    writeFileSync(join(repo, ".git", "config"), '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/seq23/WKYS.git\n');
    expect(lane({ path: put(join(repo, "notes.md")) })).toBe("private");
    const other = join(mine, "repos", "kmp");
    mkdirSync(join(other, ".git"), { recursive: true });
    writeFileSync(join(other, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/seq23/keepmyproof.git\n');
    expect(lane({ path: put(join(other, "notes.md")) })).toBe("open");
  });
  it("a path naming her open file but carrying other bytes: private (no laundering)", () => {
    expect(lane({ path: open, content: "TEST client text from elsewhere" })).toBe("private");
  });

  it("through the broker: the lane it proved reaches noelle.mjs; a forged place is private", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const deps = {
      inbox: join(home, "inbox"), count: () => 0, bump: () => {}, source: () => "ordinary", control: async () => ({ state: "run", caps: {} }),
      sourceLane: (o: Record<string, unknown>) => sourceLane(o, { env, home }),
      run: async (_c: string, args: string[], o: Record<string, unknown>) => { calls.push({ args, ...o }); return { code: 0, out: "OK" }; },
    };
    const req = request(["read", "summary", "keepmyproof", "TEST", "notes/page.md"], mine);
    expect(req.argv[4]).toBe(open); // the client names the place absolutely
    await handle(req, deps);
    await handle({ argv: ["draft", "pin-captions", "keepmyproof", "TEST", open], files: { "3": Buffer.from("TEST other bytes").toString("base64") } }, deps);
    await handle({ argv: ["read", "summary", "wkys", "TEST", open], files: { "3": Buffer.from("TEST source").toString("base64") } }, deps);
    expect(calls.map((c) => c.sourceLane)).toEqual(["open", "private", "private"]);
    expect((calls[0]?.args as string[]).slice(-5, -1)).toEqual(["read", "summary", "keepmyproof", "TEST"]);
  });
});
