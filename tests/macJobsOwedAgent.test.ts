/**
 * What the agent jobs, the runtime sync, the repo-change tick and Simone's pair owed and did, run through each
 * script as launchd runs it (rule working-is-live, 25 Dec 2026). A question that was not answered is OWED
 * unknown, never nothing owed, and a step that failed is not counted as done.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs ops script, no types
import { leaveCommandCount, runCount, takeCommandCount } from "../scripts/ops/lib/simone-count.mjs";

const COUNT = /^(OWED|OUTPUT|NOTHING OWED) /;
/** The count lines a job printed, in order. */
const counts = (text: string) => text.split("\n").filter((l) => COUNT.test(l));

const temp = (name: string) => mkdtempSync(join(tmpdir(), `${name}-`));
const file = (path: string, text: string, mode = 0o644) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
};
/** A folder of stand-in commands, put first on PATH. */
const fakes = (scripts: Record<string, string>) => {
  const bin = temp("bin");
  for (const [name, body] of Object.entries(scripts)) file(join(bin, name), `#!/bin/bash\n${body}\n`, 0o755);
  return bin;
};
const ran = (command: string, args: string[], env: Record<string, string>) =>
  new Promise<{ code: number; out: string; err: string }>((done) => {
    execFile(command, args, { env, timeout: 60_000 }, (e, out, err) => done({ code: e ? Number((e as { code?: number }).code ?? 1) : 0, out, err }));
  });

const servers: Server[] = [];
const held: ChildProcess[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const p of held.splice(0)) p.kill("SIGKILL");
});
/** Holds a lock the way another run of the same job would. */
const holding = (lock: string) =>
  new Promise<void>((done) => {
    const p = spawn("bash", ["-c", `. "${resolve("scripts/ops/lib/flock.sh")}"; hold_lock "${lock}" && echo held; sleep 30`], { stdio: ["ignore", "pipe", "ignore"] });
    held.push(p);
    p.stdout!.once("data", () => done());
  });

describe("the agent jobs", () => {
  const npm = `case "$*" in
  *"agent.mjs peek"*) exit "\${FAKE_PEEK:-4}" ;;
  *"agent.mjs work-once"*) printf '{\\n  "claimed": %s,\\n  "error": %s\\n}\\n' "\${FAKE_CLAIMED:-true}" "\${FAKE_ERROR:-null}"; exit "\${FAKE_RC:-0}" ;;
esac
exit 0`;
  const agent = async (args: string[], extra: Record<string, string> = {}, lockHeld = false) => {
    const home = temp("home");
    const reports = temp("reports");
    for (const name of ["SKY.json", "MARKETS.json"]) file(join(reports, name), "{}");
    file(join(home, "links", "PROPERTIES.json"), "{}");
    if (lockHeld) await holding(join(home, "boss", "agent-claim.flock"));
    return ran("bash", ["scripts/ops/agent-claim.sh", ...args], {
      PATH: `${fakes({ npm })}:${process.env.PATH}`, HOME: home, BOSS_OS_HOME: join(home, "boss"),
      BOSS_OS_REPORT_WORKSPACE: reports, BOSS_OS_LINKS_WORKSPACE: join(home, "links"), ...extra,
    });
  };

  it("the poll: nothing waiting is OWED 0 with the reason", async () => {
    const r = await agent(["--poll"], { FAKE_PEEK: "4" });
    expect(counts(r.out)).toEqual(["OWED 0 waiting runs", "NOTHING OWED because no run was waiting"]);
  });

  it("the poll: a question that was not answered is OWED unknown", async () => {
    const r = await agent(["--poll"], { FAKE_PEEK: "1" });
    expect(counts(r.out)).toEqual(["OWED unknown waiting runs"]);
  });

  it("the poll: a waiting run counts as done only when it was claimed and carries no error", async () => {
    const done = await agent(["--poll"], { FAKE_PEEK: "0" });
    expect(counts(done.out)).toEqual(["OWED 1 waiting runs", "OUTPUT 0 waiting runs", "OUTPUT 1 waiting runs"]);
    const failures: Record<string, string>[] = [{ FAKE_ERROR: '"it broke"' }, { FAKE_CLAIMED: "false" }, { FAKE_RC: "5" }];
    for (const failed of failures) {
      const r = await agent(["--poll"], { FAKE_PEEK: "0", ...failed });
      expect(counts(r.out), JSON.stringify(failed)).toEqual(["OWED 1 waiting runs", "OUTPUT 0 waiting runs"]);
    }
  });

  it("the poll: while another claim runs, nothing is owed and it says why", async () => {
    const r = await agent(["--poll"], {}, true);
    expect(counts(r.out)).toEqual(["OWED 0 waiting runs", "NOTHING OWED because another claim is already running"]);
  });

  it("the fixed job owes seven steps and counts the claim only when it worked", async () => {
    const good = await agent([], { BOSS_AGENT_STEPS_DONE: "5" });
    expect(counts(good.out)).toEqual(["OWED 7 agent steps", "OUTPUT 5 agent steps", "OUTPUT 6 agent steps"]);
    const bad = await agent([], { BOSS_AGENT_STEPS_DONE: "5", FAKE_ERROR: '"it broke"' });
    expect(counts(bad.out)).toEqual(["OWED 7 agent steps", "OUTPUT 5 agent steps"]);
  });

  it("the fixed job beside another claim owes its six chain steps", async () => {
    const r = await agent([], { BOSS_AGENT_STEPS_DONE: "6" }, true);
    expect(counts(r.out)).toEqual(["OWED 6 agent steps", "OUTPUT 6 agent steps"]);
  });

  it("the fixed job that was not told what ran is OWED unknown", async () => {
    const r = await agent([]);
    expect(counts(r.out)).toEqual(["OWED unknown agent steps"]);
  });

  it("the installed chain counts only the steps that exited 0", async () => {
    const line = readFileSync("scripts/ops/install-agent-launchd.sh", "utf8").split("\n").find((l) => l.includes("<string>n=0;"))!;
    const repo = temp("repo");
    file(join(repo, "scripts", "ops", "agent-claim.sh"), '#!/bin/bash\necho "STEPS $BOSS_AGENT_STEPS_DONE"\n', 0o755);
    const chain = line.trim().replace(/^<string>|<\/string>$/g, "").replaceAll("&amp;", "&").replaceAll("\\$", "$").replaceAll("$REPO", repo);
    const step = 'case "$*" in *calendar-sync*|*kdp-resume*) exit 1 ;; esac\nexit 0';
    const r = await ran("bash", ["-c", chain], { PATH: `${fakes({ npm: step, node: step })}:${process.env.PATH}`, HOME: temp("home") });
    expect(r.out.trim()).toBe("STEPS 4");
  });
});

describe("the sky snapshot", () => {
  const sky = async (answer: ((url: string) => { status: number; body: unknown }) | null, passcode = "test-passcode") => {
    let origin = "http://127.0.0.1:1";
    if (answer) {
      const s = createServer((req, res) => {
        const a = answer(req.url ?? "");
        res.writeHead(a.status, { "content-type": "application/json", "set-cookie": "s=1; Path=/" });
        res.end(JSON.stringify(a.body));
      });
      servers.push(s);
      await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
      origin = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    }
    return ran(process.execPath, ["scripts/ops/sky-snapshot.mjs"], {
      PATH: process.env.PATH ?? "", HOME: temp("home"), BOSS_OS_ORIGIN: origin, BOSS_OS_REPORT_WORKSPACE: temp("reports"),
      ...(passcode ? { BOSS_PASSCODE: passcode } : {}),
    });
  };

  it("exits 1 whenever it wrote no sky file, so the step is not counted as done", async () => {
    expect((await sky(null, "")).code, "no passcode").toBe(1);
    expect((await sky(null)).code, "unreachable").toBe(1);
    expect((await sky(() => ({ status: 401, body: {} }))).code, "unlock refused").toBe(1);
    expect((await sky(() => ({ status: 200, body: {} }))).code, "nothing usable").toBe(1);
  });
});

describe("the runtime sync", () => {
  const sync = (extra: Record<string, string>) => {
    const home = temp("home");
    return ran("bash", ["scripts/ops/runtime-sync.sh"], {
      PATH: process.env.PATH ?? "", HOME: home, BOSS_OS_RUNTIME: join(home, "runtime"), BOSS_OS_WORKING: join(home, "nowhere"),
      BOSS_OS_RUNTIME_NO_NPM: "1", BOSS_OS_RUNTIME_NO_LAUNCHCTL: "1", BOSS_OS_LAUNCH_AGENTS: join(home, "agents"),
      BOSS_OS_RUNTIME_SALVAGE: join(home, "salvage"), ...extra,
    });
  };

  it("an update it could not make is owed and not done", async () => {
    const r = await sync({});
    expect(r.code).toBe(4);
    expect(counts(r.out)).toEqual(["OWED 1 checkout updates", "OUTPUT 0 checkout updates"]);
  });

  it("an update it made is done", async () => {
    const origin = temp("origin");
    const git = (...args: string[]) => execFileSync("git", ["-C", origin, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "pipe" });
    git("init", "-q", "-b", "main");
    file(join(origin, "README"), "x\n");
    git("add", "-A");
    git("commit", "-q", "-m", "one");
    const r = await sync({ BOSS_OS_RUNTIME_ORIGIN: origin });
    expect(r.code).toBe(0);
    expect(counts(r.out)).toEqual(["OWED 1 checkout updates", "OUTPUT 0 checkout updates", "OUTPUT 1 checkout updates"]);
  });
});

describe("the repo-change tick", () => {
  const tick = async (extra: Record<string, string> = {}, lockHeld = false) => {
    const home = temp("home");
    const repo = temp("repo");
    file(join(repo, "scripts", "ops", "repo-change-prompt.md"), "x\n");
    file(join(home, "bin", "land"), "#!/bin/bash\n", 0o755);
    if (lockHeld) await holding(join(home, "Library", "Logs", "repo-change", ".lock.flock"));
    const bin = fakes({ claude: "exit 0", gh: "exit 0", security: "exit 0", timeout: 'shift; exec "$@"', caffeinate: 'shift; exec "$@"', npm: 'echo "$FAKE_LANE"' });
    return ran("bash", ["scripts/ops/repo-change.sh"], { PATH: `${bin}:${process.env.PATH}`, HOME: home, BOSS_OS_REPO: repo, ...extra });
  };

  it("carries the lane's count out to the launch log", async () => {
    const r = await tick({ FAKE_LANE: "REPO_CHANGE_COUNT 3 1" });
    expect(counts(r.out)).toEqual(["OWED 3 repo changes", "OUTPUT 1 repo changes"]);
  });

  it("an empty queue is OWED 0 with the reason", async () => {
    const r = await tick({ FAKE_LANE: "REPO_CHANGE_COUNT 0 0" });
    expect(counts(r.out)).toEqual(["OWED 0 repo changes", "NOTHING OWED because no repo change was waiting for this Mac", "OUTPUT 0 repo changes"]);
  });

  it("a lane that never counted, and a tick that could not start, are OWED unknown", async () => {
    expect(counts((await tick({ FAKE_LANE: "the lane stopped early" })).out)).toEqual(["OWED unknown repo changes"]);
    const noRepo = await tick({ BOSS_OS_REPO: "/nowhere/at/all" });
    expect(noRepo.code).toBe(8);
    expect(counts(noRepo.out)).toEqual(["OWED unknown repo changes"]);
  });

  it("while another tick works the queue, nothing is owed and it says why", async () => {
    const r = await tick({}, true);
    expect(counts(r.out)).toEqual(["OWED 0 repo changes", "NOTHING OWED because another tick is already working the queue"]);
  });
});

describe("the repo-change queue counts its own work", () => {
  /** The queue script itself, against a stand-in Boss OS. */
  const queue = async (claimable: { id: string; phase: string }[]) => {
    const s = createServer((req, res) => {
      const url = req.url ?? "";
      const refused = url.endsWith("/claim");
      res.writeHead(refused ? 409 : 200, { "content-type": "application/json", "set-cookie": "s=1; Path=/" });
      res.end(JSON.stringify(refused ? { error: "taken" } : { data: url.includes("/claimable") ? { claimable, waiting: [] } : {} }));
    });
    servers.push(s);
    await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
    return ran(process.execPath, ["scripts/ops/repo-change.mjs"], {
      PATH: `${fakes({ gh: "exit 1" })}:${process.env.PATH}`, HOME: temp("home"), BOSS_PASSCODE: "test-passcode",
      BOSS_OS_DEVICE_ID: "test-device", BOSS_OS_ORIGIN: `http://127.0.0.1:${(s.address() as { port: number }).port}`,
    });
  };
  const counted = (out: string) => out.split("\n").filter((l) => l.startsWith("REPO_CHANGE_COUNT"));

  it("an empty queue counts 0 owed", async () => {
    const r = await queue([]);
    expect(counted(r.out), r.err).toEqual(["REPO_CHANGE_COUNT 0 0"]);
  });

  it("a waiting change that was not claimed is owed and not done", async () => {
    const r = await queue([{ id: "rc1", phase: "building" }]);
    expect(counted(r.out).at(-1), r.err).toBe("REPO_CHANGE_COUNT 1 0");
  });
});

describe("Simone's two scripts", () => {
  const withCount = (run: () => void) => {
    const before = process.env.BOSS_SIMONE_COUNT;
    process.env.BOSS_SIMONE_COUNT = join(temp("count"), "count");
    try {
      run();
    } finally {
      if (before === undefined) delete process.env.BOSS_SIMONE_COUNT;
      else process.env.BOSS_SIMONE_COUNT = before;
    }
  };

  /** The two scripts the plist runs, in order, against a stand-in Boss OS. One HOME, as on the Mac. */
  const pair = async (work: Record<string, unknown>, wake: { status: number; body: unknown }) => {
    const s = createServer((req, res) => {
      const url = req.url ?? "";
      const a = url.endsWith("/simone/wake") ? wake : { status: 200, body: { data: url.endsWith("/commands/tick") ? work : {} } };
      res.writeHead(a.status, { "content-type": "application/json", "set-cookie": "s=1; Path=/" });
      res.end(JSON.stringify(a.body));
    });
    servers.push(s);
    await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
    const env = {
      PATH: `${fakes({ gh: "exit 1" })}:${process.env.PATH}`, HOME: temp("home"), BOSS_PASSCODE: "test-passcode",
      BOSS_OPEN_LOOPS_TOKEN: "test-token-0000", BOSS_OS_ORIGIN: `http://127.0.0.1:${(s.address() as { port: number }).port}`,
    };
    const first = await ran(process.execPath, ["scripts/ops/simone-commands.mjs"], env);
    const second = await ran(process.execPath, ["scripts/ops/simone.mjs"], env);
    return { first, second, lines: counts(`${first.out}\n${second.out}`).filter((l) => !/memory copy|reply cards|action log/.test(l)) };
  };
  const stopped = { status: 200, body: { data: { stopped: true } } };

  it("one OWED line between them: nothing waiting for either is OWED 0 with the reason", async () => {
    const r = await pair({}, stopped);
    expect(r.lines, r.first.err + r.second.err).toEqual(["OWED 0 Simone tasks", "NOTHING OWED because no command or Simone message was waiting", "OUTPUT 0 Simone tasks"]);
  });

  it("a bounce check that could not be read is owed and not done", async () => {
    const r = await pair({ bounce_checks: [{ id: "c1", mailbox: "someone@example.com", address: "other@example.com", since: "2026-12-01" }] }, stopped);
    expect(r.lines, r.first.err + r.second.err).toEqual(["OWED 1 Simone tasks", "OUTPUT 0 Simone tasks"]);
  });

  it("a second script that could not finish is OWED unknown", async () => {
    const r = await pair({}, { status: 500, body: { error: "down" } });
    expect(r.second.code).toBe(1);
    expect(r.lines, r.first.err + r.second.err).toEqual(["OWED unknown Simone tasks"]);
  });

  it("a count is handed over once, and an unread pass is never an earlier one's number", () => withCount(() => {
    leaveCommandCount({ owed: 3, done: 2 });
    expect(takeCommandCount()).toEqual({ owed: 3, done: 2 });
    expect(takeCommandCount()).toBeNull();
    leaveCommandCount({ owed: 3, done: 2 });
    leaveCommandCount(null);
    expect(takeCommandCount()).toBeNull();
  }));

  it("her run owes one unless she was idle, and only a finished one is done", () => {
    expect(runCount("idle")).toEqual({ owed: 0, done: 0 });
    expect(runCount("done")).toEqual({ owed: 1, done: 1 });
    expect(runCount("retry")).toEqual({ owed: 1, done: 0 });
  });
});
