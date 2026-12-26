import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listenForSimoneTools } from "../scripts/ops/lib/simone-tools.mjs";
import { readLedger, recordReceipt, simoneLand } from "../scripts/ops/simone/land.mjs";
import { namesPr, ownerQuote, readAsk, shipGate } from "../scripts/ops/simone/ship.mjs";
import { shipRun, writeSheet } from "../scripts/ops/simone/ship-run.mjs";

// Simone ships on the owner's words (25 Dec 2026, rule full-agents). Every guard here keeps another person's words,
// or no words, from landing a change.
const PR = 41;
const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const WORDS = "the growth job is red, fix it and ship it please";
const YES = `yes, ship #${PR} today`;
const asked = (quote: string, more: Record<string, unknown> = {}) =>
  ({ covers: true, explicit_yes: false, quote, quote_is_public_safe: true, ...more });
const input = (more: Record<string, unknown> = {}) =>
  ({ words: WORDS, pr: PR, title: "Fix the job", body: "", diff: "", classes: ["none", "none"], ...more });

describe("who may ship what", () => {
  const gate = (answer: unknown, more: Record<string, unknown> = {}) =>
    shipGate(input(more), { readAskOf: async () => answer });

  it("passes her own quoted words for a class-none change she asked for", async () => {
    await expect(gate(asked("fix it and ship it"))).resolves.toEqual({ ok: true, quote: "fix it and ship it" });
  });

  it("refuses when her words cannot be read, or do not ask for this change", async () => {
    await expect(gate(null)).resolves.toMatchObject({ ok: false, code: "SHIP_ASK_UNCHECKED" });
    await expect(shipGate(input(), { readAskOf: async () => { throw new Error("seat down"); } }))
      .resolves.toMatchObject({ ok: false, code: "SHIP_ASK_UNCHECKED" });
    await expect(gate(asked("fix it and ship it", { covers: false }))).resolves.toMatchObject({ code: "SHIP_NOT_ASKED" });
  });

  it("needs her yes naming this pull request for money, private-data, store, launch and review-required", async () => {
    for (const held of ["money", "private-data", "store", "launch", "review-required"]) {
      const classes = ["none", held];
      // An explicit yes that names no pull request, and a named one that is no yes.
      await expect(gate(asked("fix it and ship it", { explicit_yes: true }), { classes }))
        .resolves.toMatchObject({ code: "SHIP_NEEDS_HER_YES" });
      await expect(gate(asked("yes, ship #41"), { classes, words: YES }))
        .resolves.toMatchObject({ code: "SHIP_NEEDS_HER_YES" });
      // A yes to another pull request is not a yes to this one.
      await expect(gate(asked("yes, ship #410", { explicit_yes: true }), { classes, words: "yes, ship #410 today" }))
        .resolves.toMatchObject({ code: "SHIP_NEEDS_HER_YES" });
      await expect(gate(asked("yes, ship #41", { explicit_yes: true }), { classes, words: YES }))
        .resolves.toEqual({ ok: true, quote: "yes, ship #41" });
    }
  });

  it("names a pull request only as #N or PR N", () => {
    expect(namesPr("ship #41", PR)).toBe(true);
    expect(namesPr("land PR 41 please", PR)).toBe(true);
    expect(namesPr("land PR#41", PR)).toBe(true);
    expect(namesPr("ship #410", PR)).toBe(false);
    expect(namesPr("41 things to do", PR)).toBe(false);
  });

  it("publishes only words that are hers, public and free of addresses and secrets", () => {
    expect(ownerQuote(WORDS, asked("ship it right now"))).toBeNull();
    expect(ownerQuote(WORDS, asked("fix it and ship it", { quote_is_public_safe: false }))).toBeNull();
    expect(ownerQuote("write to a@b.co and ship it", asked("write to a@b.co and ship it"))).toBeNull();
    expect(ownerQuote(WORDS, asked("fix it and ship it"), () => true)).toBeNull();
    const long = "ship it ".repeat(60).trim();
    expect(ownerQuote(long, asked(long))).toBeNull();
    // Under three words land refuses the line: the whole message goes instead, labelled when it is that short too.
    expect(ownerQuote(WORDS, asked("ship it"))).toBe(WORDS);
    expect(ownerQuote("ship it", asked("ship it"))).toBe("her whole message: ship it");
    expect(ownerQuote('the "growth" job: ship it', asked('the "growth" job'))).toBe("the 'growth' job");
  });

  it("takes only four well-typed answers from the reader", () => {
    const seat = (result: unknown) => () => ({ status: 0, stdout: JSON.stringify({ type: "result", subtype: "success", result: JSON.stringify(result) }), stderr: "" });
    const ask = { words: WORDS, title: "t", body: "", diff: "" };
    expect(readAsk(ask, seat(asked("ship it")))).toMatchObject({ covers: true });
    expect(readAsk(ask, seat({ ...asked("ship it"), covers: "true" }))).toBeNull();
    expect(readAsk(ask, seat({ covers: true }))).toBeNull();
    expect(readAsk(ask, seat({ ...asked("ship it"), quote: 5 }))).toBeNull();
    expect(readAsk(ask, () => ({ status: 1, stdout: "", stderr: "down" }))).toBeNull();
  });
});

describe("the ship verb", () => {
  const TRAILER = "Co-Authored-By: Simone <simone@sequoiataylor.com>";
  const BRANCH = "simone/0123456789abcdef01234567";
  let box: string;
  let root: string;
  let remote: string;
  let ledgerFile: string;
  let tasksDir: string;
  let head: string;
  const git = (params: string[], cwd = root) =>
    execFileSync("git", params, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  const commit = (file: string, text: string, message: string) => {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
    git(["add", "-A"]);
    git(["-c", "user.name=Simone", "-c", "user.email=simone@users.noreply.github.com", "commit", "-q", "-m", message]);
    return git(["rev-parse", "HEAD"]);
  };
  const publish = () => git(["-c", "core.hooksPath=/dev/null", "push", "-q", "-f", remote, `HEAD:refs/heads/${BRANCH}`]);

  beforeEach(() => {
    box = mkdtempSync(join(tmpdir(), "simone-ship-fixture-"));
    root = join(box, "work");
    remote = join(box, "remote.git");
    ledgerFile = join(box, "state", "prs.json");
    tasksDir = join(box, "tasks");
    mkdirSync(tasksDir, { recursive: true });
    mkdirSync(root);
    git(["init", "-q", "--bare", remote]);
    git(["init", "-q", "-b", "main"]);
    commit("docs/hello.md", "before\n", "Seed");
    git(["push", "-q", remote, "main"]);
    git(["checkout", "-q", "-b", "work"]);
    head = commit("docs/hello.md", "after\n", `Fix\n\n${TRAILER}\n`);
    publish();
    recordReceipt({ repo: "boss-os", number: PR, branch: BRANCH }, ledgerFile);
  });
  afterEach(() => rmSync(box, { recursive: true, force: true }));

  function harness({ reviewClass = "none", labels = [] as { name: string }[], words = WORDS as string | null,
    source = "tell_simone", answer = asked("fix it and ship it") as unknown, headAfterReady = null as string | null,
    detachFails = false, at = head } = {}) {
    const calls = { exec: [] as string[], detach: [] as string[][] };
    let readied = false;
    const scratch = mkdtempSync(join(box, "scratch-"));
    const deps = {
      repoUrl: remote, ledgerFile, tasksDir,
      git: async (params: string[]) => git(params, scratch),
      gh: async (params: string[]) => {
        if (params[1] === "ready") { readied = true; return ""; }
        return JSON.stringify({
          state: "open", draft: true, title: "Fix the fixture", labels,
          body: reviewClass ? `Fix.\n\nReview class: ${reviewClass} — because\n` : "Fix.\n",
          base: { ref: "main" },
          head: { ref: BRANCH, sha: readied && headAfterReady ? headAfterReady : at, repo: { full_name: "seq23/boss-os" } },
        });
      },
      exec: async (command: string) => { calls.exec.push(command); return { code: 0, out: "" }; },
      readClassOf: async () => "none",
      ...(words === null ? {} : { owner: { words, source } }),
      readAskOf: async () => answer,
      detach: (argv: string[]) => { if (detachFails) throw new Error("no process"); calls.detach.push(argv); },
    };
    return { calls, deps };
  }
  const ship = () => ({ repo: "boss-os", action: "ship", pr: PR, head });
  const landing = () => readLedger(ledgerFile)[`boss-os#${PR}`].landing;

  it("starts the ship run on her words and reads its sheet back", async () => {
    const run = harness();
    await expect(simoneLand(ship(), run.deps)).resolves.toMatchObject({ ok: true, state: "landing", head });
    expect(run.calls.detach).toEqual([[String(PR), head, tasksDir, "fix it and ship it"]]);
    // Never `land --check` or land-after: ship-run lands it, once the checks are green.
    expect(run.calls.exec).toEqual([]);
    expect(landing().head).toBe(head);
    await expect(simoneLand({ repo: "boss-os", action: "ship_status", pr: PR }, run.deps))
      .resolves.toMatchObject({ ok: true, status: expect.stringContaining("landing") });
  });

  it("refuses without her own words, and never takes them as an argument", async () => {
    for (const more of [{ words: null }, { words: "  " }, { source: "simone_daily" }, { source: "voice" }]) {
      const run = harness(more);
      await expect(simoneLand(ship(), run.deps)).resolves.toMatchObject({ code: "SHIP_NEEDS_HER_WORDS" });
      expect(run.calls.detach).toEqual([]);
    }
    const run = harness({ words: null });
    await expect(simoneLand({ ...ship(), words: WORDS } as any, run.deps))
      .resolves.toMatchObject({ code: "GITHUB_LAND_REQUEST_REQUIRED" });
    expect(run.calls.detach).toEqual([]);
    expect(landing()).toBeUndefined();
  });

  it("holds a declared or labelled review class for her yes, and ships it on that yes", async () => {
    for (const more of [{ reviewClass: "money" }, { labels: [{ name: "review-required" }] }]) {
      const run = harness(more);
      await expect(simoneLand(ship(), run.deps)).resolves.toMatchObject({ code: "SHIP_NEEDS_HER_YES" });
      expect(run.calls.detach).toEqual([]);
    }
    const run = harness({ reviewClass: "money", words: YES, answer: asked("yes, ship #41", { explicit_yes: true }) });
    await expect(simoneLand(ship(), run.deps)).resolves.toMatchObject({ ok: true });
    expect(run.calls.detach[0]![3]).toBe("yes, ship #41");
  });

  it("still refuses an undeclared class, a moved head and a second start", async () => {
    await expect(simoneLand(ship(), harness({ reviewClass: "" }).deps)).resolves.toMatchObject({ code: "LAND_CLASS_UNDECLARED" });
    await expect(simoneLand(ship(), harness({ at: OTHER }).deps)).resolves.toMatchObject({ code: "GITHUB_HEAD_CHANGED" });
    const moved = harness({ headAfterReady: OTHER });
    await expect(simoneLand(ship(), moved.deps)).resolves.toMatchObject({ code: "GITHUB_HEAD_CHANGED" });
    expect(moved.calls.detach).toEqual([]);
    const first = harness();
    await simoneLand(ship(), first.deps);
    const second = harness();
    await expect(simoneLand(ship(), second.deps)).resolves.toMatchObject({ code: "LAND_IN_PROGRESS" });
    expect(second.calls.detach).toEqual([]);
    // A run that ended FAIL may be started again.
    writeSheet(tasksDir, PR, head, "FAIL", "the checks are not green");
    await expect(simoneLand(ship(), harness().deps)).resolves.toMatchObject({ ok: true });
  });

  it("releases the branch when the run cannot be started", async () => {
    await expect(simoneLand(ship(), harness({ detachFails: true }).deps)).resolves.toMatchObject({ code: "LAND_REFUSED" });
    expect(landing()).toBeUndefined();
  });
});

describe("the detached ship run", () => {
  let tasksDir: string;
  beforeEach(() => { tasksDir = mkdtempSync(join(tmpdir(), "simone-ship-run-")); });
  afterEach(() => rmSync(tasksDir, { recursive: true, force: true }));
  const sheet = () => readFileSync(join(tasksDir, `simone-pr-${PR}.md`), "utf8");

  function drive({ checks = [{ status: 0, out: "" }], view = { status: 0, out: `${HEAD}\n` }, land = 0 } = {}) {
    const ran: string[][] = [];
    const slept: number[] = [];
    let check = 0;
    const state = shipRun({ pr: PR, head: HEAD, tasksDir, words: "fix it and ship it" }, {
      log: "/tmp/ship.log", sleep: (ms) => { slept.push(ms); },
      run: (command, args) => {
        ran.push([command, ...args]);
        if (args[1] === "checks") return checks[Math.min(check++, checks.length - 1)]!;
        if (args[1] === "view") return view;
        return { status: land, out: "" };
      },
    });
    const landed = ran.filter((r) => r[0] === join(homedir(), "bin", "land"));
    return { state, landed, slept };
  }

  it("lands with her words after green checks on the checked head", () => {
    const run = drive();
    expect(run.state).toBe("PASS");
    expect(run.landed).toEqual([[join(homedir(), "bin", "land"), String(PR), "--owner=fix it and ship it"]]);
    expect(sheet()).toMatch(/^STATUS: PASS seq23\/boss-os#41 aaaaaaaaaaaa /);
  });

  it("never lands on red checks or a head it cannot confirm", () => {
    for (const more of [{ checks: [{ status: 1, out: "test  fail" }] }, { view: { status: 0, out: `${OTHER}\n` } },
      { view: { status: 1, out: HEAD } }]) {
      const run = drive(more);
      expect(run.state).toBe("FAIL");
      expect(run.landed).toEqual([]);
      expect(sheet()).toMatch(/^STATUS: FAIL /);
    }
  });

  it("ends FAIL, never PASS, when land waits for the Mac or refuses", () => {
    for (const land of [69, 1]) {
      expect(drive({ land }).state).toBe("FAIL");
      expect(sheet()).toMatch(/^STATUS: FAIL /);
    }
  });

  it("waits for checks that are not registered yet", () => {
    const run = drive({ checks: [{ status: 1, out: "no checks reported on the branch" }, { status: 0, out: "" }] });
    expect(run.state).toBe("PASS");
    expect(run.slept).toEqual([30_000]);
  });
});

describe("the broker hands `ship` the owner's own message", () => {
  const said = async (message: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "ship-sock-"));
    const socket = join(dir, "tool.sock");
    const broker = await listenForSimoneTools(socket, { id: "run-ship", lease: 1, message }, async () => ({ ok: true }),
      () => false, undefined, { github: { ledgerFile: join(dir, "ledger.json"), tasksDir: dir } });
    try {
      const task = JSON.stringify({ repo: "boss-os", action: "ship", pr: PR, head: HEAD });
      return await new Promise<{ code?: string }>((resolve, reject) => {
        const client = connect(socket);
        let out = "";
        client.setEncoding("utf8");
        client.on("data", (chunk) => { out += chunk; });
        client.on("end", () => resolve(JSON.parse(out)));
        client.on("error", reject);
        client.end(JSON.stringify({ tool: "github", task }));
      });
    } finally { await broker.close(); rmSync(dir, { recursive: true, force: true }); }
  };

  it("passes her message on, and nobody else's", async () => {
    // Past the words check, the empty ledger is what stops it: her words reached `ship`.
    expect((await said({ body: WORDS, source: "tell_simone" })).code).toBe("LAND_NOT_HER_PR");
    expect((await said({ body: WORDS, source: "mail_outsider" })).code).toBe("SHIP_NEEDS_HER_WORDS");
    expect((await said({ body: "", source: "tell_simone" })).code).toBe("SHIP_NEEDS_HER_WORDS");
  });
});
