/**
 * The parts of an agent turn's container that need a real process or a real file (plan step 3).
 * HOW IT BREAKS: a stopped turn leaves a process working after its lease is freed; the image runs as
 * root, carries a secret or takes "latest"; the runner loses the class, the size or the 60-minute room.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";
import { describe, expect, it, vi } from "vitest";
import { stoppable } from "../scripts/ops/container-agent-turn.mjs";
import { runAgent } from "../scripts/ops/simone.mjs";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe("stopping a turn's work", () => {
  it("ends every process it started, one that ignores SIGTERM included", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "turn-stop-")), "pid");
    const stop = new AbortController();
    const done = stoppable("sh", ["-c", `trap '' TERM; sleep 30 & echo $! > ${file}; wait`], {}, stop.signal, 200);
    await vi.waitFor(() => expect(existsSync(file) && readFileSync(file, "utf8").trim()).toBeTruthy());
    const grandchild = Number(readFileSync(file, "utf8"));
    expect(alive(grandchild)).toBe(true);
    stop.abort("SIGTERM");
    await done;
    await vi.waitFor(() => expect(alive(grandchild)).toBe(false));
  }, 10_000);

  it("starts nothing once the turn is already stopping", async () => {
    const stop = new AbortController();
    stop.abort("SIGTERM");
    expect(await stoppable("sh", ["-c", "exit 0"], {}, stop.signal)).toBe(143);
  });
});

describe("the agent turn image and its room on the runner", () => {
  const dockerfile = readFileSync("workers/jobs-runner/Dockerfile.agent", "utf8");

  it("runs without root, holds no secret and takes no moving version", () => {
    expect(dockerfile).toMatch(/^USER node$/m);
    expect(dockerfile.indexOf("USER node")).toBeLessThan(dockerfile.indexOf("ENTRYPOINT"));
    expect(dockerfile).not.toMatch(/TOKEN|SECRET|API_KEY|@latest/);
    const pinned = /ref: ([0-9a-f]{40})/.exec(readFileSync(".github/workflows/agent-turn.yml", "utf8"))![1]!;
    expect(dockerfile).toContain(pinned);
    expect(readFileSync("scripts/ops/runner.pin", "utf8")).toMatch(/^codex=\d+\.\d+\.\d+$/m);
  });

  it("takes Antigravity only at the pinned version and checksum, checked before it is unpacked", () => {
    const pin = readFileSync("scripts/ops/runner.pin", "utf8");
    const version = /^antigravity=(\d+\.\d+\.\d+)$/m.exec(pin)![1]!;
    expect(/^antigravity-url=(\S+)$/m.exec(pin)![1]).toContain(`/antigravity-cli/${version}-`);
    expect(pin).toMatch(/^antigravity-sha512=[0-9a-f]{128}$/m);
    const checked = dockerfile.indexOf("sha512sum -c");
    expect(checked).toBeGreaterThan(0);
    expect(checked).toBeLessThan(dockerfile.indexOf("tar -xzf /tmp/agy.tar.gz"));
    expect(dockerfile).toContain("install -o root -g root -m 755 /tmp/agy/antigravity /usr/local/bin/agy");
    expect(dockerfile).not.toContain("antigravity.google/cli/install.sh");
  });

  // The runner's keys and the agent CLI are one user, so the CLI gets a room of its own (scripts/ops/jail-proof.mjs proves
  // it in the built image; this holds the image to building it).
  it("puts each agent CLI's name on the path in front of the jail, with the real program beside it", () => {
    const line = dockerfile.split("\n").find((l) => l.includes("for tool in"))!;
    expect(line).toContain("for tool in claude codex agy;");
    expect(dockerfile).toContain("COPY workers/jobs-runner/jail /usr/local/lib/agent-jail");
    expect(dockerfile).toContain("exec /usr/local/lib/agent-jail/agent-jail.mjs /usr/local/lib/agent-jail/real/%s");
    // The jail leaves ~/.boss-os writable for the agents' action log: root's and sticky, so the link to the code stays.
    expect(dockerfile).toContain("chown -h root:root /home/node/.boss-os/runtime && chown root:node /home/node/.boss-os && chmod 1775 /home/node/.boss-os");
    expect(dockerfile.indexOf("for tool in claude codex agy;")).toBeGreaterThan(dockerfile.indexOf("/tmp/agy/antigravity /usr/local/bin/agy"));
    expect(dockerfile.indexOf("for tool in claude codex agy;")).toBeLessThan(dockerfile.indexOf("USER node"));
    expect(readFileSync(".github/workflows/agent-image.yml", "utf8")).toContain("workers/jobs-runner/jail/**");
    expect(readFileSync("scripts/ops/agent-image-proof.sh", "utf8")).toContain("node scripts/ops/jail-proof.mjs");
  });

  // The proof runs only inside the built image, so a mistake that stops it parsing shows nowhere else before then.
  it("has a jail proof Node can parse", () => {
    execFileSync(process.execPath, ["--check", "scripts/ops/jail-proof.mjs"], { stdio: "pipe" });
  });

  it("refuses every Claude session in the image /proc, and proves the jail with the line the TEST turn runs", () => {
    const managed = JSON.parse(readFileSync("workers/jobs-runner/jail/managed-settings.json", "utf8"));
    expect(managed.permissions.deny).toContain("Read(//proc/**)");
    // A helper can write the memory folder, and memory loads whatever --setting-sources says.
    expect(dockerfile).toMatch(/^ENV .*CLAUDE_CODE_DISABLE_AUTO_MEMORY=1/m);
    expect(dockerfile).toContain("COPY workers/jobs-runner/jail/managed-settings.json /etc/claude-code/managed-settings.json");
    const check = /^const CHECK = String\.raw`(.+)`;$/m.exec(readFileSync("scripts/ops/jail-proof.mjs", "utf8"))![1];
    expect(readFileSync("docs/boss/CLOUD_BACKUP_TEST_TURNS.md", "utf8")).toContain(check);
    expect(readFileSync("docs/boss/FEATURE_RULES.md", "utf8")).toContain("13. The agent cannot read the runner's keys");
  });

  it("is one standard-1 container per agent, and an update waits out a turn", () => {
    const toml = parse(readFileSync("workers/jobs-runner/wrangler.toml", "utf8")) as any;
    const agent = toml.containers.find((c: any) => c.class_name === "AgentRunner");
    expect(agent).toMatchObject({ instance_type: "standard-1", max_instances: 2, image: "./Dockerfile.agent" });
    expect(agent.rollout_active_grace_period).toBeGreaterThan(60 * 60);
    expect(toml.durable_objects.bindings).toContainEqual({ name: "AGENT", class_name: "AgentRunner" });
    expect(toml.migrations.flatMap((m: any) => m.new_sqlite_classes)).toContain("AgentRunner");
  });
});

describe("what a jailed program can write", () => {
  it("never includes a checkout the runner runs npm in, or the runner's own folder", () => {
    const kept = /^for folder in (.+); do$/m.exec(readFileSync("workers/jobs-runner/jail/inside.sh", "utf8"))![1]!.split(" ");
    expect(kept).toContain("/tmp");
    expect(kept.filter((folder) => /GitHub|agent-private/.test(folder))).toEqual([]);
  });
  it("covers each CLI's sign-in folder for every other program", () => {
    const inside = readFileSync("workers/jobs-runner/jail/inside.sh", "utf8");
    expect(/^for signin in (.+); do$/m.exec(inside)?.[1]).toBe("codex:.codex agy:.gemini");
    expect(inside).toContain('[ "$program" = "${signin%%:*}" ] || mount -t tmpfs -o ro,');
  });
});

describe("her tools socket in the image", () => {
  async function herRun(image: boolean) {
    const home = mkdtempSync("/tmp/tt-"); // short: the run's unix socket lives under it
    if (image) mkdirSync(join(home, ".agent-private"));
    vi.stubEnv("HOME", home);
    let seen = { turn: "", settings: "", socketThere: false, written: [] as string[], cooldown: "" };
    const message = { body: "hello", source: "boss_page" };
    await runAgent({ id: "tsk", lease: 1, roster: [], message } as never, "PROMPT", async () => ({ ok: true }), "claude_seat", null, {
      runAsImpl: async (_who: string, options: { out: string; env: Record<string, string> }) => {
        const turn = options.env.AGENT_TOOLS_TURN ?? "";
        const settings = String(/--settings (\S+)/.exec(options.env.AI_RUN_CLAUDE_ARGS!)![1]);
        const server = JSON.parse(readFileSync(String(/--mcp-config (\S+)/.exec(options.env.AI_RUN_CLAUDE_ARGS!)![1]), "utf8"));
        const socket = join(home, ".agent-private", turn, "tools.sock");
        const rules = String(/--append-system-prompt-file (\S+)/.exec(options.env.AI_RUN_CLAUDE_ARGS!)![1]);
        seen = { turn, settings, socketThere: Boolean(turn) && existsSync(socket) && JSON.stringify(server).includes(socket), written: [options.out, rules], cooldown: options.env.AI_RUN_COOLDOWN_DIR ?? "" };
        return { code: 0, stdout: "", stderr: "" };
      },
    } as never);
    const left = image ? readdirSync(join(home, ".agent-private")) : [];
    rmSync(home, { recursive: true, force: true });
    vi.unstubAllEnvs();
    return { ...seen, home, left };
  }

  it("is in the turn's own folder, named only to her own run, and gone afterwards", async () => {
    const cloud = await herRun(true);
    expect(cloud.turn).toMatch(/^[0-9a-f-]{36}$/);
    expect(cloud.socketThere).toBe(true);
    expect(cloud.settings).toBe(join(cloud.home, ".agent-private", cloud.turn, "settings.json"));
    // Her session log (ai-run appends to it again on failover) and her rules (the system prompt): the same folder.
    expect(cloud.written).toEqual(["session.jsonl", "persona.md"].map((name) => join(cloud.home, ".agent-private", cloud.turn, name)));
    expect(cloud.left).toEqual([]);
    expect(cloud.cooldown).toBe(join(cloud.home, ".agent-private", "lane-cooldown"));
    expect(process.env.AGENT_TOOLS_TURN).toBeUndefined();
  });

  it("stays where it was on her Mac, which has no such folder", async () => {
    const mac = await herRun(false);
    expect(mac.turn).toBe("");
    expect(mac.settings).toContain(join(mac.home, ".boss-os", "simone"));
    expect(mac.written[0]).toMatch(/\.boss-os\/simone\/[0-9a-f-]{36}\.jsonl$/);
  });
});
