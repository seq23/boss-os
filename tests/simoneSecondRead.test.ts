import { afterEach, describe, expect, it, vi } from "vitest";
import { runSimone, type SimoneCall } from "../scripts/ops/simone.mjs";
import { readChecks, secondRead, SECOND_MAX_CHARS } from "../scripts/ops/simone/second-read.mjs";
import { SECOND_CHECKS, TECH_SECOND_CANNOT } from "../src/shared/boss/techDoor.mjs";

/**
 * THE SECOND READ ON HER MAC (26 Dec 2026). HOW IT BREAKS: a head that moved is read as the one asked about, GitHub or
 * the model being down reads as a pass, a change nobody could read whole is passed, the reader is handed a tool, or a
 * second read starts a repair run. Every GitHub answer and every reader here is invented.
 */
const HEAD = "b".repeat(40);
const ask = { repo: "west-peek-os", pr: 7, head_sha: HEAD, component: "export job", observed: "It logs a row.", expected: "It logs a count." };
const DIFF = "diff --git a/src/export.ts b/src/export.ts\n+console.log(rows.length);\n";
const allOk = SECOND_CHECKS.map((_, i) => ({ n: i + 1, ok: true }));
const good = async () => ({ text: JSON.stringify({ checks: allOk }) });

type Over = { heads?: string[]; private?: unknown; files?: number; added?: number; removed?: number; diff?: string; failAt?: number };
function github(over: Over = {}) {
  const calls: string[][] = [];
  let pulls = 0;
  const gh = async (args: string[]) => {
    calls.push(args);
    if (over.failAt === calls.length) throw new Error("offline");
    if (args.includes("Accept: application/vnd.github.diff")) return over.diff ?? DIFF;
    const heads = over.heads ?? [HEAD];
    return JSON.stringify({
      head: { sha: heads[Math.min(pulls++, heads.length - 1)] },
      base: { repo: "private" in over ? { private: over.private } : { private: false } },
      changed_files: over.files ?? 1, additions: over.added ?? 1, deletions: over.removed ?? 0,
    });
  };
  return { gh, calls };
}
/** The walker's own books and log, kept off this machine. */
const walk = { mac: true, log: () => {}, ledger: { gate: async () => ({ allow: true }), call: async () => {}, spend: async () => {} } };
const LANES = ["claude_seat", "claude_api"];
const read = async (over: Over = {}, readers: ((input: unknown) => Promise<unknown>)[] = [good]) => {
  const g = github(over);
  const asked: unknown[] = [];
  const lanes = Object.fromEntries(readers.map((r, i) => [LANES[i], async (_step: unknown, input: unknown) => { asked.push(input); return r(input); }]));
  const out = await secondRead(ask, { gh: g.gh, lanes, walk });
  return { out, asked, calls: g.calls };
};

describe("reading the pull request", () => {
  it("hands one reader the whole diff and every check, and returns its answers bound to the commit", async () => {
    const { out, asked, calls } = await read();
    expect(out).toEqual({ read: allOk, head_sha: HEAD });
    expect(asked).toHaveLength(1);
    const input = asked[0] as { instruction: string; source: string };
    for (const check of SECOND_CHECKS) expect(input.instruction).toContain(check);
    expect(JSON.parse(input.source).diff).toBe(DIFF);
    expect(calls.every((c) => c[0] === "api" && c[1] === "repos/seq23/west-peek-os/pulls/7" && c.includes("--method=GET"))).toBe(true);
  });

  it("a head that is not the commit asked about, before or after the read, gives no verdict", async () => {
    const before = await read({ heads: ["c".repeat(40)] });
    expect(before.out).toEqual({ code: "SECOND_HEAD_MOVED" });
    expect(before.asked).toHaveLength(0);
    const during = await read({ heads: [HEAD, "c".repeat(40)] });
    expect(during.asked).toHaveLength(1);
    expect(during.out).toEqual({ code: "SECOND_HEAD_MOVED" });
  });

  it("GitHub failing at any of its three reads, or an empty diff, is a wait and never a verdict", async () => {
    for (const over of [{ failAt: 1 }, { failAt: 2 }, { failAt: 3 }, { diff: "  \n" }] as Over[]) {
      expect((await read(over)).out, JSON.stringify(over)).toEqual({ code: "SECOND_GITHUB_UNAVAILABLE" });
    }
  });

  it("does not open a repository that is private or does not say", async () => {
    for (const value of [true, undefined]) {
      const { out, calls, asked } = await read({ private: value });
      expect(out, String(value)).toEqual({ code: "SECOND_NOT_PUBLIC" });
      expect(calls).toHaveLength(1);
      expect(asked).toHaveLength(0);
    }
  });

  it("a change too large or with a file nobody can read is never read in part", async () => {
    const over: Over[] = [
      { files: 101 }, { added: 2_000, removed: 1_001 },
      { diff: "x".repeat(SECOND_MAX_CHARS + 1) },
      { diff: `${DIFF}Binary files a/logo.png and b/logo.png differ\n` },
      { diff: `${DIFF}GIT binary patch\n` },
    ];
    for (const one of over) {
      const got = await read(one);
      expect(got.out, JSON.stringify(one).slice(0, 60)).toEqual({ code: "SECOND_TOO_LARGE" });
      expect(got.asked).toHaveLength(0);
    }
    expect((await read({ files: 100, added: 3_000, diff: "x".repeat(SECOND_MAX_CHARS) })).out).toHaveProperty("read");
  });
});

describe("the reader", () => {
  it("no model answering is a wait; the API is asked only when her Claude seat gives nothing", async () => {
    const down = async () => ({ why: "no plan room" });
    const crash = async () => { throw new Error("spawn failed"); };
    expect((await read({}, [down, crash])).out).toEqual({ code: "SECOND_NO_MODEL" });
    expect((await read({}, [down, down])).out).toEqual({ code: "SECOND_NO_MODEL" });
    expect((await read({}, [])).out).toEqual({ code: "SECOND_NO_MODEL" });
    const next = await read({}, [down, good]);
    expect(next.out).toHaveProperty("read");
    expect(next.asked).toHaveLength(2);
    expect((await read({}, [good, good])).asked).toHaveLength(1);
  });

  it("an answer that skips, repeats or blurs a check is unreadable, not a pass", async () => {
    const answers = [
      "The change looks fine. PASS.",
      "{}",
      JSON.stringify({ checks: allOk.slice(1) }),
      JSON.stringify({ checks: [...allOk.slice(0, 5), { n: 1, ok: true }] }),
      JSON.stringify({ checks: [...allOk.slice(0, 5), { n: 7, ok: true }] }),
      JSON.stringify({ checks: [...allOk.slice(0, 5), { n: 6, ok: "yes" }] }),
    ];
    for (const text of answers) {
      expect((await read({}, [async () => ({ text })])).out, text.slice(0, 80)).toEqual({ code: "SECOND_ANSWER_UNREADABLE" });
    }
    expect(readChecks("```json\n" + JSON.stringify({ checks: allOk }) + "\n```")).toEqual(allOk);
    // A reader that says it cannot be sure has answered: that is not "no model".
    expect((await read({}, [async () => ({ unsure: true })])).out).toEqual({ code: "SECOND_ANSWER_UNREADABLE" });
  });

  it("gives neither reader a tool, and walks them in the chain's order", async () => {
    const seat: { extraArgs?: string[]; model?: string }[] = [];
    vi.resetModules();
    vi.doMock("../scripts/ops/lib/any-model.mjs", async (orig) => ({
      ...(await orig<Record<string, unknown>>()),
      claudeSeat: (_prompt: string, options: { extraArgs?: string[]; model?: string }) => { seat.push(options); return { why: "down" }; },
    }));
    const fresh = await import("../scripts/ops/simone/second-read.mjs");
    const { PRODUCTION_LANES } = await import("../scripts/ops/lib/any-model.mjs");
    expect(Object.keys(fresh.secondLanes)).toEqual(LANES);
    // The API lane is the walker's own, which sends a system prompt and one message and nothing else.
    expect(fresh.secondLanes.claude_api).toBe(PRODUCTION_LANES.claude_api);
    let api = 0;
    const out = await fresh.secondRead(ask, {
      gh: github().gh, walk,
      lanes: { claude_seat: fresh.secondLanes.claude_seat!, claude_api: async () => { api += 1; expect(seat).toHaveLength(1); return { why: "down" }; } },
    });
    expect(out).toEqual({ code: "SECOND_NO_MODEL" });
    expect(api).toBe(1);
    const args = seat[0]!.extraArgs!;
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
  });
  afterEach(() => { vi.doUnmock("../scripts/ops/lib/any-model.mjs"); vi.resetModules(); });
});

describe("the runner", () => {
  const call = (repo: string): SimoneCall => ({
    id: "tsk_read", lease: 1, roster: [],
    message: { body: "Tech report.", source: "tech_request", tech: { ...ask, repo, kind: "second_read" } },
  } as unknown as SimoneCall);
  const run = async (readSecond: (a: unknown) => Promise<unknown>, repo = "seq-bin", finished = true) => {
    const sent: [string, unknown][] = [];
    let models = 0, lands = 0;
    const result = await runSimone({
      api: async (_method: string, path: string, body?: unknown) => {
        sent.push([path, body]);
        if (path === "/claim") return { call: call(repo) };
        return path === "/tech-done" ? { finished } : { released: true };
      },
      lanes: [{ lane: "claude_seat", run: async () => { models++; return { log: "", successful: true, receipts: [], stop: null }; } }],
      landTech: async () => { lands++; return null; },
      readSecond,
    });
    return { result, sent: sent.slice(1), models, lands };
  };

  it("sends the answers and the commit, starting no repair run and landing nothing, even where she may not change", async () => {
    for (const repo of ["seq-bin", "boss-os", "west-peek-os"]) {
      const { result, sent, models, lands } = await run(async () => ({ read: allOk, head_sha: HEAD }), repo);
      expect(result, repo).toMatchObject({ state: "done" });
      expect(sent).toEqual([["/tech-done", { id: "tsk_read", lease: 1, read: allOk, head_sha: HEAD }]]);
      expect([models, lands]).toEqual([0, 0]);
    }
  });

  it("releases with the code: done for a read that can never be given, again for one that may work later", async () => {
    for (const code of [...Object.keys(TECH_SECOND_CANNOT), "SECOND_GITHUB_UNAVAILABLE", "SECOND_NO_MODEL", "SECOND_ANSWER_UNREADABLE"]) {
      const { result, sent, models } = await run(async () => ({ code }));
      expect(result, code).toMatchObject({ state: code in TECH_SECOND_CANNOT ? "done" : "retry", code });
      expect(sent).toEqual([["/release", { id: "tsk_read", lease: 1, code }]]);
      expect(models).toBe(0);
    }
  });

  it("a read the Worker did not record, or one that threw, is released and never reported done", async () => {
    const lost = await run(async () => ({ read: allOk, head_sha: HEAD }), "boss-os", false);
    expect(lost.result).toMatchObject({ state: "retry", code: "RESULT_NOT_RECORDED" });
    expect(lost.sent.at(-1)).toEqual(["/release", { id: "tsk_read", lease: 1, code: "RESULT_NOT_RECORDED" }]);
    const threw = await run(async () => { throw new Error("boom"); });
    expect(threw.result).not.toMatchObject({ state: "done" });
    expect(threw.sent.map(([path]) => path)).toEqual(["/release"]);
  });
});
