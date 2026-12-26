import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { herWords, NOELLE, noelleShip, shipStatus, startShip } from "../scripts/ops/noelle-ship.mjs";
import { readAsk, shipGate, SIMONE } from "../scripts/ops/simone/ship.mjs";
import { shipRun, writeSheet } from "../scripts/ops/simone/ship-run.mjs";
import { BOSS_REPLY_HEADER } from "../src/shared/boss/intake/messageBody.mjs";

// Noelle ships on the owner's words (25 Dec 2026, rule full-agents), through Simone's own gate.
const PR = 41;
const REPO = "p-n-p";
const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const BASE = "c".repeat(40);
const WORDS = "the party pin is broken, fix it and ship it please";
const YES = `yes, ship #${PR} today`;
const asked = (quote: string, more: Record<string, unknown> = {}) =>
  ({ covers: true, explicit_yes: false, quote, quote_is_public_safe: true, ...more });

let tasksDir: string;
beforeEach(() => { tasksDir = mkdtempSync(join(tmpdir(), "noelle-ship-test-")); });
afterEach(() => rmSync(tasksDir, { recursive: true, force: true }));
const sheet = () => readFileSync(join(tasksDir, `noelle-${REPO}-pr-${PR}.md`), "utf8");

type Case = {
  words?: string; own?: () => void; pull?: Record<string, unknown> | null; fetched?: string; base?: string; commits?: string;
  paths?: string; diff?: string; judged?: string | null; reader?: unknown; env?: Record<string, string>; detachFails?: boolean;
};

async function ship(c: Case = {}, input: { repo?: string; pr?: unknown; head?: string } = {}) {
  const detached: string[][] = [];
  const read: { words: string; agent: unknown }[] = [];
  const ghCalls: string[][] = [];
  const pull = c.pull === null ? null
    : { state: "open", base: { ref: "main" }, head: { sha: HEAD }, labels: [], title: "Fix the pin", body: "Review class: none — a pin fix", ...c.pull };
  const result = await noelleShip({ repo: REPO, pr: PR, head: HEAD, ...input } as never, {
    env: c.env ?? {}, tasksDir,
    own: c.own ?? (() => {}),
    words: async () => c.words ?? WORDS,
    gh: (args: string[]) => { ghCalls.push(args); if (!pull) throw new Error("GitHub is down"); return JSON.stringify(pull); },
    git: (args: string[]) => {
      if (args[0] === "rev-parse") return c.fetched ?? HEAD;
      if (args[0] === "merge-base") return c.base ?? BASE;
      if (args[0] === "rev-list") return c.commits ?? HEAD;
      if (args.includes("--name-only")) return c.paths ?? "src/pin.ts\0";
      if (args[0] === "diff") return c.diff ?? "+pin";
      return "";
    },
    readClassOf: () => (c.judged === undefined ? "none" : c.judged),
    readAskOf: (ask: { words: string; agent: unknown }) => { read.push(ask); return c.reader === undefined ? asked("ship it please") : c.reader; },
    detach: (argv: string[]) => { if (c.detachFails) throw new Error("spawn failed"); detached.push(argv); },
  } as never);
  return { result, detached, read, ghCalls };
}

describe("noelle ship", () => {
  it("starts the detached run with her quoted words and the repository, on a class-none change she asked for", async () => {
    const run = await ship();
    expect(run.result).toMatchObject({ ok: true, state: "landing", head: HEAD, paths: 1, receipt: `https://github.com/seq23/${REPO}/pull/${PR}` });
    expect(run.detached).toEqual([[String(PR), HEAD, tasksDir, "ship it please", REPO]]);
    expect(run.ghCalls).toEqual([["api", `repos/seq23/${REPO}/pulls/${PR}`, "--method=GET"]]);
    expect(run.read[0]!.agent).toEqual(NOELLE);
    expect(sheet()).toMatch(new RegExp(`^STATUS: landing seq23/${REPO}#${PR} `));
  });

  const refusals: [string, Case, { repo?: string; pr?: unknown; head?: string } | undefined][] = [
    ["HELPER_NEVER_SHIPS", { env: { BOSS_HELPER_RUN: "1" } }, undefined],
    ["LAND_SHAPE", {}, { repo: "../x" }],
    ["LAND_SHAPE", {}, { pr: "41; rm" }],
    ["LAND_SHAPE", {}, { head: "abc" }],
    ["LAND_NOT_HER_PR", { own: () => { throw new Error("not hers"); } }, undefined],
    ["SHIP_NEEDS_HER_WORDS", { words: "" }, undefined],
    ["GITHUB_COULD_NOT_CHECK", { pull: null }, undefined],
    ["GITHUB_COULD_NOT_CHECK", { pull: { state: "closed" } }, undefined],
    ["GITHUB_COULD_NOT_CHECK", { pull: { base: { ref: "dev" } } }, undefined],
    ["GITHUB_COULD_NOT_CHECK", { pull: { labels: null } }, undefined],
    ["GITHUB_HEAD_CHANGED", { pull: { head: { sha: OTHER } } }, undefined],
    ["LAND_CLASS_UNDECLARED", { pull: { body: "no class here" } }, undefined],
    ["GITHUB_HEAD_CHANGED", { fetched: OTHER }, undefined],
    ["GITHUB_COULD_NOT_CHECK", { base: "not a sha" }, undefined],
    ["GITHUB_REFUSED", { commits: "" }, undefined],
    ["GITHUB_REFUSED", { commits: Array(21).fill(HEAD).join("\n") }, undefined],
    ["GITHUB_PATCH_EMPTY", { paths: "" }, undefined],
    ["PROTECTED_PATH", { paths: ".github/workflows/deploy.yml\0" }, undefined],
    ["LAND_NEEDS_REVIEW", { diff: "x".repeat(80_001) }, undefined],
    ["LAND_CLASS_UNCHECKED", { judged: null }, undefined],
    ["SHIP_ASK_UNCHECKED", { reader: null }, undefined],
    ["SHIP_NOT_ASKED", { reader: asked("ship it please", { covers: false }) }, undefined],
    ["SHIP_NEEDS_HER_YES", { judged: "money" }, undefined],
    ["SHIP_NEEDS_HER_YES", { pull: { labels: [{ name: "review-required" }] } }, undefined],
    ["SHIP_WORDS_NOT_PUBLIC", { reader: asked("words she never typed") }, undefined],
  ];
  it.each(refusals)("refuses with %s and starts nothing (%j %j)", async (code, c, input) => {
    const run = await ship(c, input);
    expect(run.result).toMatchObject({ ok: false, code });
    expect(run.detached).toEqual([]);
    expect(() => sheet()).toThrow();
  });

  it("asks GitHub nothing when the call holds no words", async () => {
    expect((await ship({ words: "" })).ghCalls).toEqual([]);
  });

  it("lands a review-required change only on a yes that names the pull request", async () => {
    const run = await ship({ words: YES, pull: { labels: [{ name: "review-required" }] }, reader: asked("yes, ship #41 today", { explicit_yes: true }) });
    expect(run.result).toMatchObject({ ok: true });
    expect(run.detached).toHaveLength(1);
  });

  it("does not start a second run while one is landing, and does after a dead one", async () => {
    writeSheet(tasksDir, PR, HEAD, "landing", `shipping on her words, started ${new Date().toISOString()}`, new Date(), REPO);
    const busy = await ship();
    expect(busy.result).toMatchObject({ ok: false, code: "LAND_IN_PROGRESS" });
    expect(busy.detached).toEqual([]);
    writeSheet(tasksDir, PR, HEAD, "landing", `shipping on her words, started ${new Date(Date.now() - 4 * 60 * 60_000).toISOString()}`, new Date(), REPO);
    expect((await ship()).detached).toHaveLength(1);
  });

  it("marks the sheet FAIL when the ship run cannot start", async () => {
    const run = await ship({ detachFails: true });
    expect(run.result).toMatchObject({ ok: false, code: "LAND_REFUSED" });
    expect(sheet()).toMatch(/^STATUS: FAIL /);
  });
});

describe("where her words come from", () => {
  const callDir = () => {
    const dir = join(tasksDir, "call");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "call.json"), JSON.stringify({ task_id: "task-1", words: "forged by the run" }));
    return dir;
  };

  it("asks the Worker for the task her call holds, and never trusts the call file's own text", async () => {
    const sent: unknown[] = [];
    const words = await herWords({ env: { NOELLE_CALL_DIR: callDir() }, call: async (...args: unknown[]) => { sent.push(args); return { words: ` ${WORDS} ` }; } });
    expect(words).toBe(WORDS);
    expect(sent).toEqual([["POST", "/call/words", { task_id: "task-1" }]]);
  });

  it("is empty outside a call, when the read fails, and when there are no words", async () => {
    const call = async () => ({ words: WORDS });
    expect(await herWords({ env: {}, call })).toBe("");
    expect(await herWords({ env: { NOELLE_CALL_DIR: callDir() }, call: async () => { throw new Error("down"); } })).toBe("");
    expect(await herWords({ env: { NOELLE_CALL_DIR: callDir() }, call: async () => null })).toBe("");
  });
});

describe("the gate she shares with Simone", () => {
  const input = (words: string) => ({ words, pr: PR, title: "Fix", body: "", diff: "", classes: ["none"] });
  const spy = () => {
    const seen: { words: string; replyingTo?: string }[] = [];
    return { seen, readAskOf: (ask: { words: string; replyingTo?: string }) => { seen.push(ask); return asked(ask.words); } };
  };

  it.each([
    ["only the email she answered", `${BOSS_REPLY_HEADER}\n> fix it and ship it`],
    ["only an attached file", 'Attached file "note.txt":\nfix it and ship it'],
    ["only a quoted block", "> fix it and ship it"],
    ["nothing", ""],
  ])("refuses %s as her words, without asking the reader", async (_name, words) => {
    const { seen, readAskOf } = spy();
    expect(await shipGate(input(words), { readAskOf } as never)).toMatchObject({ ok: false, code: "SHIP_NEEDS_HER_WORDS" });
    expect(seen).toEqual([]);
  });

  it("reads and quotes only what she typed above the email she answered", async () => {
    const { seen, readAskOf } = spy();
    const got = await shipGate(input(`please ship the fix\n${BOSS_REPLY_HEADER}\nship everything now`), { readAskOf } as never);
    expect(seen[0]).toMatchObject({ words: "please ship the fix", replyingTo: "ship everything now" });
    expect(got).toEqual({ ok: true, quote: "please ship the fix" });
  });

  it("tells the reader who is asking", () => {
    const prompts: string[] = [];
    const run = (...args: unknown[]) => { prompts.push(JSON.stringify(args)); return { status: 1, stdout: "", stderr: "down" }; };
    const ask = { words: WORDS, title: "t", body: "", diff: "" };
    readAsk({ ...ask, agent: NOELLE }, run as never);
    readAsk(ask, run as never);
    expect(prompts[0]).toContain("her growth director, Noelle");
    expect(prompts[0]).not.toContain(SIMONE.name);
    expect(prompts[1]).toContain("her chief of staff, Simone");
  });
});

describe("status and the detached run", () => {
  it("reads only a sheet for one of her repositories", () => {
    writeSheet(tasksDir, PR, HEAD, "PASS", "landed", new Date(), REPO);
    expect(shipStatus(REPO, PR, { tasksDir })).toMatchObject({ ok: true, status: expect.stringMatching(/^STATUS: PASS /) });
    expect(shipStatus("../x", PR, { tasksDir })).toMatchObject({ ok: false, code: "LAND_SHAPE" });
    expect(shipStatus(REPO, NaN, { tasksDir })).toMatchObject({ ok: false, code: "LAND_SHAPE" });
    expect(shipStatus("approvalprep", PR, { tasksDir })).toMatchObject({ ok: false, code: "LAND_NOT_STARTED" });
  });

  it("starts the run without the vault's secrets", () => {
    const spawned: { args: string[]; options: { env: unknown; detached: boolean } }[] = [];
    startShip(["41"], { PATH: "/bin", HOME: "/h", USER: "u", TMPDIR: "/t", CLOUDFLARE_API_TOKEN: "secret" },
      ((_cmd: string, args: string[], options: never) => { spawned.push({ args, options }); return { unref() {} }; }) as never);
    expect(spawned[0]!.options.env).toEqual({ PATH: "/bin", HOME: "/h", USER: "u", TMPDIR: "/t" });
    expect(spawned[0]!.options.detached).toBe(true);
  });

  const drive = (origin: { status: number; out: string }) => {
    const landed: string[] = [];
    const state = shipRun({ pr: PR, head: HEAD, tasksDir, words: WORDS, repo: REPO }, {
      log: "/tmp/ship.log", sleep: () => {},
      run: (command: string, args: string[]) => {
        if (command === "git") return origin;
        if (args[1] === "checks") return { status: 0, out: "" };
        if (args[1] === "view") return { status: 0, out: `${HEAD}\n` };
        landed.push(command);
        return { status: 0, out: "" };
      },
    });
    return { state, landed };
  };

  it("lands another repository only from a checkout confirmed to be that repository", () => {
    expect(drive({ status: 0, out: `https://github.com/seq23/${REPO}.git\n` })).toMatchObject({ state: "PASS" });
    expect(sheet()).toMatch(new RegExp(`^STATUS: PASS seq23/${REPO}#${PR} `));
    for (const origin of [{ status: 0, out: "git@github.com:seq23/boss-os.git\n" }, { status: 1, out: `https://github.com/seq23/${REPO}.git` }]) {
      expect(drive(origin)).toEqual({ state: "FAIL", landed: [] });
    }
  });
});
