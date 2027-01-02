/**
 * The container's turn ends by name before it starts when it cannot be run safely (1 Jan 2027): no machine token,
 * or no sandbox on the machine Cloudflare gave it. Neither counts as a try at her ask.
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { noelleTurn, simoneTurn } from "../scripts/ops/agent-turn.mjs";
import { SANDBOX_PROBE, main } from "../scripts/ops/container-agent-turn.mjs";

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
        if (cmd === "bwrap") return probe;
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
    expect(seen.ran).toEqual(["bwrap"]);
    expect(seen.log.join("\n")).toContain("NAMED STOP [SANDBOX_UNAVAILABLE]");
    expect(seen.end).toEqual([{ agent: "simone", turn_id: "t1", ok: false, ran: false }]);
  });

  it("probes exactly what the image is proven with", () => {
    const line = readFileSync(at("scripts/ops/agent-image-proof.sh"), "utf8").match(/-c '(bwrap [^']+)'/)![1]!;
    expect([SANDBOX_PROBE[0], ...SANDBOX_PROBE[1]]).toEqual(line.split(" "));
  });
});

describe("fetching and installing get no secret", () => {
  it("gives the sandbox probe, git and npm ci only PATH and HOME, and the turn what it needs", async () => {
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
          // A new lockfile arrives with the code, so the install runs too.
          if (cmd === "git" && args[0] === "reset") writeFileSync(join(app, "package-lock.json"), '{"new":true}');
          if (cmd === process.execPath) writeFileSync(options.env!.AGENT_TURN_RESULT!, "done REPLY_SENT\n");
          return 0;
        },
      },
    );
    expect(given.map((call) => call.cmd)).toEqual(["bwrap", "git", "git", "npm", "turn"]);
    for (const call of given.slice(0, 4)) expect(call.env).toEqual({ PATH: "/usr/bin", HOME: "/home/node" });
    expect(given[4]!.env).toMatchObject(secrets);
  });
});

describe("what the container tells Boss OS at the end", () => {
  it("says the turn ran and answered, and prints its result lines", async () => {
    const seen = await turn();
    expect(seen.exit).toBe(0);
    expect(seen.ran).toEqual(["bwrap", "git", "git", "turn"]);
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
