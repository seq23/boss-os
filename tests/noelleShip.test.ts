import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { herWords, NOELLE, noelleLand, noelleShip, shipStatus, startShip } from "../scripts/ops/noelle-ship.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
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

// She lands her own pull request with nobody's words (27 Dec 2026): the judge decides, then land's own gates.
describe("noelle land", () => {
  const READS = "expert: a pin fix (independent model read)";
  const map = (noelle = "live") => ({
    ...BUSINESS_MAP,
    agents: BUSINESS_MAP.agents.map((agent: { name: string }) => (agent.name === "Noelle" ? { ...agent, status: noelle } : agent)),
    businesses: BUSINESS_MAP.businesses.map((business: { key: string }) => (business.key === "porch-and-party" ? { ...business, status: "live" } : business)),
  });
  let guardDir: string;
  beforeEach(() => { guardDir = mkdtempSync(join(tmpdir(), "noelle-guard-test-")); });
  afterEach(() => rmSync(guardDir, { recursive: true, force: true }));
  const receipt = () => join(guardDir, "judged", REPO, String(PR));
  const stale = () => { mkdirSync(join(guardDir, "judged", REPO), { recursive: true }); writeFileSync(receipt(), "an earlier yes"); };

  type Land = {
    env?: Record<string, string>; repo?: string; pr?: unknown; task?: string; noelle?: string; own?: () => void;
    pull?: Record<string, unknown> | null; after?: string | null; judged?: Record<string, unknown> | null;
    started?: { status: number | null; out: string } | null; editFails?: boolean;
  };
  async function land(c: Land = {}) {
    const ghCalls: string[][] = [];
    const judged: unknown[] = [];
    const landed: { args: string[]; receipt: string; mode: number }[] = [];
    const owned: unknown[] = [];
    let reads = 0;
    const pull = c.pull === null ? null
      : { state: "open", base: { ref: "main" }, head: { sha: HEAD }, labels: [], title: "Fix the pin", body: "Review class: none — a pin fix", ...c.pull };
    const result = await noelleLand({ repo: c.repo ?? REPO, pr: c.pr ?? PR, task: c.task ?? "noelle-pin" } as never, {
      env: c.env ?? {}, guardDir, map: map(c.noelle),
      own: (...args: unknown[]) => { owned.push(args.slice(0, 2)); c.own?.(); },
      gh: (args: string[]) => {
        ghCalls.push(args);
        if (args[0] === "pr") { if (c.editFails) throw new Error("no label"); return ""; }
        if (!pull) throw new Error("GitHub is down");
        reads += 1;
        if (reads > 1 && c.after !== undefined) { if (c.after === null) throw new Error("GitHub is down"); return JSON.stringify({ ...pull, head: { sha: c.after } }); }
        return JSON.stringify(pull);
      },
      judge: (input: unknown) => {
        judged.push(input);
        if (c.judged === null) throw new Error("the judge broke");
        return c.judged ?? { ok: true, reads: READS };
      },
      landAfter: (args: string[]) => {
        landed.push({ args, receipt: readFileSync(receipt(), "utf8"), mode: statSync(receipt()).mode & 0o777 });
        if (c.started === null) throw new Error("spawn failed");
        return c.started ?? { status: 0, out: "landing detached" };
      },
    } as never) as { ok: boolean; code?: string; state?: string };
    return { result, ghCalls, judged, landed, owned };
  }

  it("writes the judged receipt for that head and hands land-after the reads, on her own open pull request", async () => {
    const before = Math.floor(Date.now() / 1000);
    const run = await land();
    expect(run.result).toMatchObject({ ok: true, state: "landing", head: HEAD, receipt: `https://github.com/seq23/${REPO}/pull/${PR}` });
    expect(run.owned).toEqual([[REPO, String(PR)]]);
    expect(run.judged).toEqual([{ repo: REPO, number: PR, head: HEAD, title: "Fix the pin", body: "Review class: none — a pin fix", labels: [] }]);
    expect(run.landed).toHaveLength(1);
    expect(run.landed[0]!.args).toEqual([String(PR), "--task", "noelle-pin", "--repo", `seq23/${REPO}`, "--reads", READS]);
    const written = JSON.parse(run.landed[0]!.receipt);
    expect(written).toMatchObject({ repo: `seq23/${REPO}`, pr: PR, head: HEAD });
    expect(written.at).toBeGreaterThanOrEqual(before);
    expect(written.at).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(run.landed[0]!.mode).toBe(0o600);
    expect(existsSync(receipt())).toBe(true);
  });

  const stops: [string, string, Land][] = [
    ["a helper run asks", "HELPER_NEVER_SHIPS", { env: { BOSS_HELPER_RUN: "1" } }],
    ["the repository is not hers", "LAND_SHAPE", { repo: "west-peek-os" }],
    ["the number is not one", "LAND_SHAPE", { pr: "41; true" }],
    ["the task name is not hers", "LAND_SHAPE", { task: "boss-job" }],
    ["she is off", "NOELLE_OFF", { noelle: "off" }],
    ["she did not open it", "LAND_NOT_HER_PR", { own: () => { throw new Error("not hers"); } }],
    ["GitHub cannot be read", "GITHUB_COULD_NOT_CHECK", { pull: null }],
    ["it is closed", "GITHUB_COULD_NOT_CHECK", { pull: { state: "closed" } }],
    ["it is not into main", "GITHUB_COULD_NOT_CHECK", { pull: { base: { ref: "dev" } } }],
    ["its labels are unread", "GITHUB_COULD_NOT_CHECK", { pull: { labels: null } }],
    ["the judge cannot answer", "LAND_CLASS_UNCHECKED", { judged: null }],
    ["the judge asks for a review", "LAND_NEEDS_REVIEW", { judged: { ok: false, code: "LAND_NEEDS_REVIEW", why: "money" } }],
    ["publishing is held", "NOELLE_PUBLISHING_HELD", { judged: { ok: false, code: "NOELLE_PUBLISHING_HELD", why: "held" } }],
    ["the head moves while it is judged", "GITHUB_HEAD_CHANGED", { after: OTHER }],
    ["the head cannot be read again", "GITHUB_HEAD_CHANGED", { after: null }],
  ];
  it.each(stops)("lands nothing when %s (%s), and no earlier receipt survives", async (_, code, c) => {
    stale();
    const run = await land(c);
    expect(run.result).toMatchObject({ ok: false, code });
    expect(run.landed).toEqual([]);
    // A call that is not even shaped like hers touches no file.
    if (!["HELPER_NEVER_SHIPS", "LAND_SHAPE"].includes(code)) expect(existsSync(receipt())).toBe(false);
  });

  it("asks neither GitHub nor the judge while she is off", async () => {
    const run = await land({ noelle: "off" });
    expect([run.owned, run.ghCalls, run.judged]).toEqual([[], [], []]);
  });

  it.each(["LAND_NEEDS_REVIEW", "PROTECTED_PATH"])("labels the pull request for review on %s", async (code) => {
    const run = await land({ judged: { ok: false, code, why: "x" } });
    expect(run.ghCalls).toContainEqual(["pr", "edit", String(PR), `--repo=seq23/${REPO}`, "--add-label=review-required"]);
  });

  it("refuses the same way when the label cannot be added", async () => {
    expect((await land({ judged: { ok: false, code: "PROTECTED_PATH", why: "x" }, editFails: true })).result).toMatchObject({ ok: false, code: "PROTECTED_PATH" });
  });

  it.each([
    ["the judge could not check", { judged: { ok: false, code: "LAND_CLASS_UNCHECKED", why: "x" } }],
    ["the label is already there", { pull: { labels: [{ name: "review-required" }] }, judged: { ok: false, code: "LAND_NEEDS_REVIEW", why: "x" } }],
  ] as [string, Land][])("adds no label when %s", async (_, c) => {
    expect((await land(c)).ghCalls.filter((args) => args[0] === "pr")).toEqual([]);
  });

  it.each([
    ["land asks for a review", { status: 4, out: "NEEDS_REVIEW" }, "LAND_NEEDS_REVIEW"],
    ["land-after refuses", { status: 1, out: "NAMED STOP" }, "LAND_REFUSED"],
    ["land-after never answers", { status: null, out: "" }, "LAND_REFUSED"],
    ["land-after cannot be started", null, "LAND_REFUSED"],
  ] as [string, { status: number | null; out: string } | null, string][])("takes the receipt back when %s", async (_, started, code) => {
    const run = await land({ started });
    expect(run.result).toMatchObject({ ok: false, code });
    expect(run.landed).toHaveLength(1);
    expect(existsSync(receipt())).toBe(false);
  });

  it("starts the real ~/bin/land-after from her home with none of the vault's secrets", async () => {
    const home = mkdtempSync(join(tmpdir(), "noelle-home-test-"));
    const before = process.env.HOME;
    try {
      mkdirSync(join(home, "bin"));
      writeFileSync(join(home, "bin", "land-after"), "#!/bin/sh\nenv > \"$HOME/env.txt\"\nprintf '%s\\n' \"$@\" > \"$HOME/args.txt\"\npwd > \"$HOME/cwd.txt\"\n");
      chmodSync(join(home, "bin", "land-after"), 0o755);
      process.env.HOME = home;
      const result = await noelleLand({ repo: REPO, pr: PR, task: "noelle-pin" } as never, {
        env: { PATH: "/usr/bin:/bin", HOME: home, USER: "u", TMPDIR: "/tmp", GH_TOKEN: "TEST-SECRET" }, guardDir, map: map(),
        own: () => {}, gh: () => JSON.stringify({ state: "open", base: { ref: "main" }, head: { sha: HEAD }, labels: [] }),
        judge: () => ({ ok: true, reads: READS }),
      } as never);
      expect(result).toMatchObject({ ok: true });
      expect(readFileSync(join(home, "args.txt"), "utf8").split("\n").slice(0, 7)).toEqual([String(PR), "--task", "noelle-pin", "--repo", `seq23/${REPO}`, "--reads", READS]);
      expect(readFileSync(join(home, "env.txt"), "utf8")).not.toContain("TEST-SECRET");
      expect(readFileSync(join(home, "cwd.txt"), "utf8").trim().endsWith(home.split("/").pop()!)).toBe(true);
    } finally {
      process.env.HOME = before;
      rmSync(home, { recursive: true, force: true });
    }
  });
});
