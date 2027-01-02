/**
 * The container's turn ends by name before it starts when it cannot be run safely (1 Jan 2027): no machine token,
 * or no sandbox on the machine Cloudflare gave it. Neither counts as a try at her ask.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { noelleTurn, simoneTurn } from "../scripts/ops/agent-turn.mjs";
import { SANDBOX_PROBE, main, stoppable } from "../scripts/ops/container-agent-turn.mjs";

const at = (path: string) => join(__dirname, "..", path);

/** One container turn with a fake Boss OS and fake commands. */
async function turn({ probe = 0, fetched = 0, code = 0 } = {}) {
  const app = mkdtempSync(join(tmpdir(), "stops-"));
  writeFileSync(join(app, "package-lock.json"), "{}");
  const log: string[] = [];
  const ran: string[] = [];
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  const exit = await main(
    { BOSS_OS_REPO: app, BOSS_OPEN_LOOPS_TOKEN: "fixture-machine", AGENT_NAME: "simone", AGENT_TURN_TOKEN: "t1" },
    {
      log: (line) => log.push(line),
      onSignal: () => {},
      fetchImpl: async (url, init) => {
        posted.push({ path: url.split("/agents-cloud")[1]!, body: JSON.parse(String(init?.body ?? "{}")) });
        return new Response(JSON.stringify({ data: { held: true } }));
      },
      run: async (cmd, args, options) => {
        ran.push(cmd === process.execPath ? "turn" : cmd);
        if (cmd === SANDBOX_PROBE[0]) return probe;
        if (cmd === "git") return fetched;
        writeFileSync(options.env!.AGENT_TURN_RESULT!, "done REPLY_SENT lane=claude_seat\nnot signed in: codex_seat\n");
        return code;
      },
    },
  );
  return { exit, log, ran, end: posted.filter((p) => p.path === "/end").map((p) => p.body) };
}

describe("no sandbox, no turn", () => {
  it("stops by name, runs nothing else and gives the ask back untried", async () => {
    const seen = await turn({ probe: 1 });
    expect(seen.exit).toBe(9);
    expect(seen.ran).toEqual([SANDBOX_PROBE[0]]);
    expect(seen.log.join("\n")).toContain("NAMED STOP [SANDBOX_UNAVAILABLE]");
    expect(seen.end).toEqual([{ agent: "simone", turn_id: "t1", ok: false, ran: false }]);
  });

  it("probes exactly what the image is proven with", () => {
    const line = readFileSync(at("scripts/ops/agent-image-proof.sh"), "utf8").match(/-c '(\/usr\/local\/lib\/agent-jail\/agent-jail\.mjs bwrap [^']+)'/)![1]!;
    expect([SANDBOX_PROBE[0], ...SANDBOX_PROBE[1]]).toEqual(line.split(" "));
  });
});

describe("fetching gets no secret", () => {
  it("gives the sandbox probe and git only PATH and HOME, installs nothing, and gives the turn what it needs", async () => {
    const app = mkdtempSync(join(tmpdir(), "stops-"));
    writeFileSync(join(app, "package-lock.json"), "{}");
    const given: { cmd: string; env: Record<string, string | undefined> }[] = [];
    const secrets = { BOSS_OPEN_LOOPS_TOKEN: "fixture-machine", CLAUDE_CODE_OAUTH_TOKEN: "fixture-claude" };
    await main(
      { BOSS_OS_REPO: app, PATH: "/usr/bin", HOME: "/home/node", AGENT_NAME: "simone", AGENT_TURN_TOKEN: "t1", ...secrets },
      {
        log: () => {},
        onSignal: () => {},
        fetchImpl: async () => new Response(JSON.stringify({ data: { held: true } })),
        run: async (cmd, args, options) => {
          given.push({ cmd: cmd === process.execPath ? "turn" : cmd, env: options.env! });
          if (cmd === process.execPath) writeFileSync(options.env!.AGENT_TURN_RESULT!, "done REPLY_SENT\n");
          return 0;
        },
      },
    );
    expect(given.map((call) => call.cmd)).toEqual([SANDBOX_PROBE[0], "git", "git", "git", "turn"]);
    for (const call of given.slice(0, 4)) expect(call.env).toEqual({ PATH: "/usr/bin", HOME: "/home/node" });
    expect(given[4]!.env).toMatchObject(secrets);
  });
});

describe("what the container tells Boss OS at the end", () => {
  it("says the turn ran and answered, and prints its result lines", async () => {
    const seen = await turn();
    expect(seen.exit).toBe(0);
    expect(seen.ran).toEqual([SANDBOX_PROBE[0], "git", "git", "git", "turn"]);
    expect(seen.log).toEqual(["done REPLY_SENT lane=claude_seat", "not signed in: codex_seat"]);
    expect(seen.end).toEqual([{ agent: "simone", turn_id: "t1", ok: true, ran: true }]);
  });

  it("says a failed turn was a try, and stale code was not", async () => {
    expect((await turn({ code: 1 })).end).toEqual([{ agent: "simone", turn_id: "t1", ok: false, ran: true }]);
    const stale = await turn({ fetched: 1 });
    expect(stale.ran).not.toContain("turn");
    expect(stale.end).toEqual([{ agent: "simone", turn_id: "t1", ok: false, ran: false }]);
  });
});

describe("started without its token", () => {
  it("prints one line and no stack", () => {
    const run = spawnSync(process.execPath, [at("scripts/ops/container-agent-turn.mjs")], { env: { PATH: process.env.PATH, AGENT_NAME: "simone" }, encoding: "utf8" });
    expect(run.status).toBe(3);
    expect(run.stdout).toBe("NAMED STOP [NO_MACHINE_TOKEN] the container was started without its Boss OS token\n");
    expect(run.stderr).toBe("");
  });
});

const claim = { AGENT_TURN_ID: "fixture-item", AGENT_TURN_LEASE: "1", AGENT_TURN_TOKEN: "t1" };

describe("a turn that is told to stop", () => {
  // The claim is answered only after SIGTERM has landed: without the handler the process is gone and nothing goes back.
  it("lives long enough to give the ask back", async () => {
    const seen: string[] = [];
    let stop = () => {};
    const server = createServer((request, response) => {
      seen.push(request.url!.replace("/api/boss/simone", ""));
      const answer = (data: unknown) => response.end(JSON.stringify({ data }));
      if (request.url!.endsWith("/claimed")) {
        stop();
        setTimeout(() => answer({ call: { id: "fixture-item", lease: 1 } }), 300);
      } else answer({ released: true });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const home = mkdtempSync(join(tmpdir(), "stop-home-"));
      const child = spawn(process.execPath, [at("scripts/ops/agent-turn.mjs")], {
        env: { PATH: process.env.PATH, HOME: home, AGENT_NAME: "simone", BOSS_OPEN_LOOPS_TOKEN: "fixture-machine", BOSS_OS_ORIGIN: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ...claim },
        stdio: "ignore",
      });
      stop = () => child.kill("SIGTERM");
      const signal = await new Promise((done) => child.on("exit", (_code, why) => done(why)));
      expect(signal).toBeNull();
      // The ask goes back first; the turn's own line is still kept after it.
      expect(seen).toEqual(["/claimed", "/release", "/api/boss/agent-lanes/turn"]);
    } finally { server.close(); }
  });
});

describe("the sign-in lanes the container does not have yet", () => {
  const env = { ...claim, CLAUDE_CODE_OAUTH_TOKEN: "fixture-seat", HOME: tmpdir() };
  const empty = async () => ({ call: null });

  it("are named as not signed in there, and nowhere else", async () => {
    const container: { notSignedIn?: string[] } = {};
    await simoneTurn({ ...env, AGENT_PLACE: "container" }, container, { api: empty });
    expect(container.notSignedIn).toEqual(expect.arrayContaining(["codex_seat", "agy_claude", "agy_gemini"]));
    const github: { notSignedIn?: string[] } = {};
    await simoneTurn(env, github, { api: empty });
    expect(github.notSignedIn).toBeUndefined();
  });

  it("tells the model where it is running, not on GitHub", async () => {
    for (const [place, said] of [["container", "in a private Cloudflare container"], [undefined, "on GitHub"]] as const) {
      let prompt = "";
      const api = async (_method: string, path: string) => (path === "/call/claimed" ? { call: { task_id: "c1", title: "Fixture call", body: "Check the numbers." } } : path === "/context" ? {} : { replied: true });
      await noelleTurn({ ...env, AGENT_PLACE: place }, { api, runAsImpl: async (_key: string, options: { prompt: string }) => { prompt = options.prompt; return { code: 0, out: "Fixture answer." }; } });
      expect(prompt).toContain(`This run is ${said}, not her Mac`);
    }
  });
});

/** A real repo as the image holds it, its last commit `days` old, whose origin is `origin`. */
function image(origin: string, days: number) {
  const app = mkdtempSync(join(tmpdir(), "saved-"));
  const when = new Date(Date.now() - days * 24 * 60 * 60_000).toISOString();
  const git = (...args: string[]) => execFileSync("git", ["-C", app, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when }, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(app, "package-lock.json"), "{}");
  git("add", "-A");
  git("commit", "-qm", "image");
  git("remote", "add", "origin", origin);
  return { app, head: git("rev-parse", "--short", "HEAD").trim() };
}

/** An image whose real origin has one newer commit, which rewrites `file`. */
function behind(file: string, days: number) {
  const upstream = image("unused", days).app;
  const app = join(mkdtempSync(join(tmpdir(), "behind-")), "app");
  const when = new Date(Date.now() - days * 24 * 60 * 60_000).toISOString();
  const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when }, encoding: "utf8" }).trim();
  execFileSync("git", ["clone", "-q", upstream, app]);
  writeFileSync(join(upstream, file), '{"scripts":{"prepare":"exit 1"}}');
  git(upstream, "add", "-A");
  git(upstream, "commit", "-qm", "main moved");
  return { app, head: () => git(app, "rev-parse", "HEAD"), own: git(app, "rev-parse", "HEAD"), main: git(upstream, "rev-parse", "HEAD") };
}

/** One container turn whose git is the real one; only the sandbox probe and the turn itself are stand-ins. */
async function realGit(app: string, { fetchLimit = 30_000, resetFails = false, extra = {} } = {}) {
  const log: string[] = [];
  const saved: (string | undefined)[] = [];
  const cmds: string[] = [];
  const ends: Record<string, unknown>[] = [];
  const exit = await main(
    { BOSS_OS_REPO: app, PATH: process.env.PATH, HOME: mkdtempSync(join(tmpdir(), "home-")), BOSS_OPEN_LOOPS_TOKEN: "fixture-machine", AGENT_NAME: "simone", AGENT_TURN_TOKEN: "t1", ...extra },
    {
      fetchLimit,
      log: (line) => log.push(line),
      onSignal: () => {},
      fetchImpl: async (url, init) => {
        if (url.endsWith("/end")) ends.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ data: { held: true } }));
      },
      run: async (cmd, args, options, signal) => {
        cmds.push(cmd);
        if (cmd === "git") return resetFails ? (args[0] === "reset" ? 1 : 0) : stoppable(cmd, args, options, signal, 200);
        if (cmd === process.execPath) {
          saved.push(options.env!.AGENT_CODE_SAVED);
          writeFileSync(options.env!.AGENT_TURN_RESULT!, "done REPLY_SENT\n");
        }
        return 0;
      },
    },
  );
  return { exit, log: log.join("\n"), saved, cmds, ran: ends[0]?.ran };
}

describe("main needing other packages than the image carries", () => {
  it("installs nothing, leaves the tree on the image's own commit and runs that", async () => {
    const repo = behind("package-lock.json", 1);
    const seen = await realGit(repo.app);
    expect(seen.exit).toBe(0);
    expect(repo.head()).toBe(repo.own);
    expect(seen.cmds).not.toContain("npm");
    // Not a GitHub outage: her answer must not say it was.
    expect(seen.saved).toEqual([""]);
    expect(seen.log).toContain("NAMED EVENT [IMAGE_CODE_RUN]");
  }, 30_000);

  it("runs nothing when the image's own commit is older than 14 days", async () => {
    const repo = behind("package-lock.json", 15);
    const seen = await realGit(repo.app);
    expect(seen.exit).toBe(9);
    expect(seen.saved).toEqual([]);
    expect(repo.head()).toBe(repo.own);
    expect(seen.log).toContain("NAMED STOP [CODE_NOT_REFRESHED]");
  }, 30_000);

  it("brings main as it is when the packages are the same", async () => {
    const repo = behind("package.json", 1);
    const seen = await realGit(repo.app);
    expect(seen.exit).toBe(0);
    expect(repo.head()).toBe(repo.main);
    expect(seen.cmds).not.toContain("npm");
  }, 30_000);
});

describe("a turn with GitHub unreachable", () => {
  const DEAD = "http://127.0.0.1:1/boss-os.git";

  it("runs the image's own recent commit when the fetch fails, and names that commit", async () => {
    const { app, head } = image(DEAD, 13);
    const seen = await realGit(app);
    expect(seen.exit).toBe(0);
    expect(seen.ran).toBe(true);
    expect(seen.saved).toEqual([expect.stringMatching(new RegExp(`^${head} of \\d{4}-\\d\\d-\\d\\d$`))]);
    expect(seen.log).toContain(`NAMED EVENT [SAVED_CODE_RUN] GitHub could not be reached; running the image's own commit ${head} of `);
  }, 30_000);

  it("runs the saved commit when the TEST turn is told not to fetch, though origin would answer", async () => {
    const { app: origin } = image(DEAD, 1);
    const fetched = await realGit(image(origin, 1).app);
    expect(fetched.log).not.toContain("SAVED_CODE_RUN");
    const { app, head } = image(origin, 1);
    const seen = await realGit(app, { extra: { AGENT_TEST_NO_FETCH: "1" } });
    expect(seen.log).toContain("NAMED EVENT [TEST_FETCH_BLOCKED]");
    expect(seen.saved).toEqual([expect.stringContaining(head)]);
  }, 30_000);

  it("gives a fetch that never answers a time limit, then runs the saved commit", async () => {
    let asked = 0;
    const silent = createServer(() => { asked += 1; });
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    try {
      const { app, head } = image(`http://127.0.0.1:${(silent.address() as AddressInfo).port}/boss-os.git`, 1);
      const seen = await realGit(app, { fetchLimit: 1_000 });
      expect(asked).toBeGreaterThan(0);
      expect(seen.exit).toBe(0);
      expect(seen.saved).toEqual([expect.stringContaining(head)]);
    } finally {
      silent.closeAllConnections();
      silent.close();
    }
  }, 30_000);

  it("does not run saved code older than 14 days", async () => {
    const seen = await realGit(image(DEAD, 15).app);
    expect(seen.exit).toBe(9);
    expect(seen.saved).toEqual([]);
    expect(seen.ran).toBe(false);
    expect(seen.log).toContain("NAMED STOP [CODE_NOT_REFRESHED]");
  }, 30_000);

  it("never runs a tree main only half reached", async () => {
    const seen = await realGit(image(DEAD, 1).app, { resetFails: true });
    expect(seen.exit).toBe(9);
    expect(seen.saved).toEqual([]);
  });

  it("says in her answer what could not be done without GitHub", async () => {
    const env = { AGENT_TURN_ID: "tsk_fixture", AGENT_TURN_LEASE: "1", AGENT_TURN_TOKEN: "t", BOSS_OPEN_LOOPS_TOKEN: "fixture-machine", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-invented-0123456789", AGENT_CODE_SAVED: "abc1234 of 2026-12-31" };
    const posted: Record<string, any>[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/reply")) posted.push(JSON.parse(String(init?.body)));
      const data = String(url).endsWith("/claimed") ? { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" } } } : { replied: true };
      return new Response(JSON.stringify({ data }));
    });
    try {
      const lanes = [{ lane: "claude_seat", run: async () => ({ log: JSON.stringify({ type: "result", result: "Here is the draft.\nOUTPUT: 1 done" }), successful: true, receipts: ["x"] }) }];
      await simoneTurn(env, {}, { lanes } as never);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(posted).toHaveLength(1);
    expect(posted[0]!.text).toContain("Here is the draft.");
    expect(posted[0]!.text).toContain("This run could not reach GitHub, so it used the backup's saved code, commit abc1234 of 2026-12-31. Nothing was pushed or landed");
  });
});
