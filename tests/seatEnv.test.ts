/**
 * THE CLI CHILD RUNS ON HER SEAT — the environment it is handed carries no API key.
 *
 * 21 Sep 2026, 13:00 CT: both of her first repo changes died in 3 s because the runner, running
 * under vault:run, spawned `claude` with the parent's environment — ANTHROPIC_API_KEY included —
 * and the CLI took the key over her login ("Credit balance is too low"). `seatEnv` is what every
 * vault-run CLI spawn now passes; this proves what it strips and what it keeps.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { seatEnv, isSeatOverride, planSeatEnv, seatAuth, seatLine } from "../scripts/ops/lib/seat-env.mjs";

const SEAT_ENV = fileURLToPath(new URL("../scripts/ops/lib/seat-env.mjs", import.meta.url));

describe("seatEnv", () => {
  it("strips every ANTHROPIC_* and CLAUDE_* auth override when the parent carries them", () => {
    const parent = {
      PATH: "/usr/bin:/opt/homebrew/bin", HOME: "/Users/sequoiataylor", BOSS_PASSCODE: "p", BOSS_OS_MAIL_KEY: "m",
      ANTHROPIC_API_KEY: "sk-ant-nope", ANTHROPIC_BASE_URL: "https://proxy", ANTHROPIC_AUTH_TOKEN: "t",
      CLAUDE_CODE_OAUTH_TOKEN: "o", CLAUDE_API_KEY: "k", CLAUDE_BIN: "/opt/homebrew/bin/claude", CLAUDE_CONFIG_DIR: "/x",
    };
    const child = seatEnv(parent);
    expect(child).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(child).not.toHaveProperty("ANTHROPIC_BASE_URL");
    expect(child).not.toHaveProperty("ANTHROPIC_AUTH_TOKEN");
    expect(child).not.toHaveProperty("CLAUDE_CODE_OAUTH_TOKEN");
    expect(child).not.toHaveProperty("CLAUDE_API_KEY");
    expect(Object.keys(child).filter((k) => /^ANTHROPIC_/.test(k))).toEqual([]);
    // The plumbing stays: PATH, HOME, the vault's own values the parent may still need, the CLI path and login dir.
    expect(child.PATH).toBe(parent.PATH);
    expect(child.HOME).toBe(parent.HOME);
    expect(child.BOSS_PASSCODE).toBe("p");
    expect(child.CLAUDE_BIN).toBe(parent.CLAUDE_BIN);
    expect(child.CLAUDE_CONFIG_DIR).toBe("/x");
    // And the parent is untouched — it still makes its own HTTP calls with its own secrets.
    expect(parent.ANTHROPIC_API_KEY).toBe("sk-ant-nope");
  });

  it("names the rule once", () => {
    for (const k of ["ANTHROPIC_API_KEY", "anthropic_base_url", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_SECRET"]) expect(isSeatOverride(k), k).toBe(true);
    for (const k of ["PATH", "CLAUDE_BIN", "CLAUDE_CONFIG_DIR", "BOSS_PASSCODE", "GSC_SERVICE_ACCOUNT_JSON"]) expect(isSeatOverride(k), k).toBe(false);
  });

  it("the real parent of this test process, with a key planted, yields a child without it", () => {
    process.env.ANTHROPIC_API_KEY = "planted";
    try {
      expect(seatEnv(process.env)).not.toHaveProperty("ANTHROPIC_API_KEY");
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });
});

/**
 * HER PLAN TOKEN FIRST, ON THE MAC TOO (her words 9 Dec 2026: "Boss OS on the seq.taylor token, which is already in
 * the vault"). The Mac's login decided the account until that day, and the Mac was signed into West Peek.
 */
describe("planSeatEnv", () => {
  const parent = { PATH: "/bin", HOME: "/Users/x", ANTHROPIC_API_KEY: "sk-ant-nope", ANTHROPIC_BASE_URL: "https://proxy", ANTHROPIC_AUTH_TOKEN: "t", ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "plan" };

  it("on the Mac with the token, the child gets the token as CLAUDE_CODE_OAUTH_TOKEN and no ANTHROPIC_* at all", () => {
    const child = planSeatEnv(parent, { mac: true })!;
    expect(child.CLAUDE_CODE_OAUTH_TOKEN).toBe("plan");
    expect(Object.keys(child).filter((k) => /^ANTHROPIC_/.test(k))).toEqual([]);
    expect(seatAuth(parent, { mac: true })).toBe("plan token");
    expect(seatLine(parent, { mac: true })).toBe("seat: plan token");
  });

  it("an already-set CLAUDE_CODE_OAUTH_TOKEN counts too, and off the Mac it is the same token", () => {
    expect(planSeatEnv({ CLAUDE_CODE_OAUTH_TOKEN: "o", PATH: "/bin" }, { mac: true })).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: "o", PATH: "/bin" });
    expect(planSeatEnv(parent, { mac: false })!.CLAUDE_CODE_OAUTH_TOKEN).toBe("plan");
  });

  it("on the Mac with no token, the Mac login: no auth name at all, and the API key still never passes", () => {
    const { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: _t, ...noToken } = parent;
    expect(planSeatEnv({ ...noToken, ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "  " }, { mac: true })).toEqual({ PATH: "/bin", HOME: "/Users/x" });
    expect(seatAuth(noToken, { mac: true })).toBe("Mac login");
  });

  it("off the Mac with no token there is no seat (null), never the API key", () => {
    const { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: _t, ...noToken } = parent;
    expect(planSeatEnv(noToken, { mac: false })).toBeNull();
    expect(seatAuth(noToken, { mac: false })).toBeNull();
  });

  it("the shell scripts' runner hands the child the token and passes its exit code through", () => {
    const r = spawnSync(process.execPath, [SEAT_ENV, "run", "--", process.execPath, "-e",
      "process.stdout.write(String(process.env.CLAUDE_CODE_OAUTH_TOKEN) + ',' + Object.keys(process.env).filter((k) => /^ANTHROPIC_/.test(k)).length); process.exit(4)"],
      { encoding: "utf8", env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: "sk-ant-nope", ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "plan" } });
    expect(r.status).toBe(4);
    expect(r.stdout).toBe("plan,0");
    expect(r.stderr).toContain("seat: plan token");
  });

  it("the runner with no seat at all stops by name and never starts the command", () => {
    const r = spawnSync(process.execPath, [SEAT_ENV, "run", "--", process.execPath, "-e", "process.stdout.write('ran')"],
      { encoding: "utf8", env: { PATH: process.env.PATH, CI: "1", ANTHROPIC_API_KEY: "sk-ant-nope" } });
    expect(r.status).toBe(3);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("NO_SEAT");
  });
});

describe("the seat runner passes a stop on", () => {
  it("SIGTERM to the runner reaches the command it started (the mail tail's watchdog kills the runner)", async () => {
    const { spawn } = await import("node:child_process");
    const runner = spawn(process.execPath, [SEAT_ENV, "run", "--", process.execPath, "-e",
      "process.on('SIGTERM', () => { process.stdout.write('got-term'); process.exit(0); }); process.stdout.write('ready'); setInterval(() => {}, 1000)"],
      { env: { PATH: process.env.PATH, ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "plan" } });
    let out = "";
    await new Promise<void>((resolve) => runner.stdout.on("data", (d) => { out += d; if (out.includes("ready")) resolve(); }));
    runner.kill("SIGTERM");
    const code = await new Promise((resolve) => runner.on("exit", (c) => resolve(c)));
    expect(out).toContain("got-term");
    expect(code).toBe(0);
  });
});

/**
 * WHICH ACCOUNT THE SEAT RUNS ON, IN THE DAILY CREDENTIAL REGISTER (12 Dec 2026, the live repair of #798).
 * The outcome of #798 could only be seen if a mail-tail agent happened to run; probeSeat answers it daily by
 * using the plan token once, and never says `live` without the sentinel.
 */
describe("probeSeat: the seat's account is checked daily", async () => {
  const { probeSeat, SEAT_SENTINEL } = await import("../scripts/ops/credential-check.mjs");
  const TOKEN = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123456789";
  const stream = (result: string) => `${JSON.stringify({ type: "result", result })}\n`;
  const fake = (r: Record<string, unknown>) => {
    const calls: Array<{ env: Record<string, string> }> = [];
    const run = (_cmd: string, _args: string[], opts: { env: Record<string, string> }) => { calls.push({ env: opts.env }); return r; };
    return { run, calls };
  };
  const clean = (d: string) => {
    expect(d).not.toContain("@");
    expect(d).not.toContain(TOKEN);
    expect(d).not.toContain(TOKEN.slice(10, 18));
  };

  it("a plan token whose seat answers the sentinel is live, and the child ran on that token", () => {
    const { run, calls } = fake({ status: 0, stdout: stream(SEAT_SENTINEL), stderr: "" });
    const p = probeSeat({ env: { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: TOKEN, ANTHROPIC_API_KEY: "sk-nope" }, mac: true, run });
    expect(p.id).toBe("cred_claude_seat");
    expect(p.state).toBe("live");
    expect(calls[0]?.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(calls[0]?.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    clean(p.detail);
  });

  it("no plan token on the Mac is dead, says the sign-in would decide, and spends no turn", () => {
    const { run, calls } = fake({ status: 0, stdout: stream(SEAT_SENTINEL) });
    const p = probeSeat({ env: {}, mac: true, run });
    expect(p.state).toBe("dead");
    expect(p.detail).toMatch(/signed into/i);
    expect(calls).toHaveLength(0);
  });

  it("off the Mac with no token is unknown, never live", () => {
    expect(probeSeat({ env: {}, mac: false, run: fake({ status: 0, stdout: stream(SEAT_SENTINEL) }).run }).state).toBe("unknown");
  });

  it("a seat at its plan limit is dead and carries the CLI's own reason", () => {
    const words = "You've hit your weekly limit · resets Dec 12, 6am (America/Chicago)";
    const p = probeSeat({ env: { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, mac: true, run: fake({ status: 1, stdout: stream(words), stderr: "" }).run });
    expect(p.state).toBe("dead");
    expect(p.detail).toMatch(/weekly limit/);
    clean(p.detail);
  });

  it("a refusal that echoes the token or an address never carries either", () => {
    const words = `Invalid bearer token ${TOKEN} for someone@example.com`;
    const p = probeSeat({ env: { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, mac: true, run: fake({ status: 1, stdout: "", stderr: words }).run });
    expect(p.state).toBe("dead");
    clean(p.detail);
  });

  it("a seat that answers nothing, or times out, is unknown", () => {
    const env = { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: TOKEN };
    expect(probeSeat({ env, mac: true, run: fake({ status: 0, stdout: stream("hello"), stderr: "" }).run }).state).toBe("unknown");
    expect(probeSeat({ env, mac: true, run: fake({ status: null, error: Object.assign(new Error("t"), { code: "ETIMEDOUT" }), stdout: "", stderr: "" }).run }).state).toBe("unknown");
  });

  it("the daily run's probe list includes it", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(fileURLToPath(new URL("../scripts/ops/credential-check.mjs", import.meta.url)), "utf8");
    expect(src).toMatch(/const probes = \[[^\n]*probeSeat\(\)/);
    const mig = readFileSync(fileURLToPath(new URL("../migrations/0409_boss_the_seat_login_is_checked_daily.sql", import.meta.url)), "utf8");
    expect(mig).toContain("'cred_claude_seat'");
  });
});

/*
 * The Gmail connector probe tries once more when the run did not finish (no sentinel, or a timeout):
 * 19 of 85 daily runs came back unknown that way (12 Dec 2026). Answers are never retried.
 */
describe("probeConnector: one more try when the run did not finish", async () => {
  const { probeConnector } = await import("../scripts/ops/credential-check.mjs");
  const line = (word: string) => JSON.stringify({ type: "result", result: `CRED-GMAIL: ${word}` });
  const runs = (...outs: Array<{ stdout?: string; error?: { code: string } }>) => {
    let n = 0;
    const run = () => outs[Math.min(n++, outs.length - 1)]!;
    return { run, count: () => n };
  };
  const pause = () => {};

  it("no sentinel, then live: live on the second try", () => {
    const r = runs({ stdout: "" }, { stdout: line("live") });
    const v = probeConnector({ run: r.run, pause });
    expect(v.state).toBe("live");
    expect(v.detail).toMatch(/second try/);
    expect(r.count()).toBe(2);
  });

  it("a timeout, then dead: dead on the second try", () => {
    const r = runs({ error: { code: "ETIMEDOUT" } }, { stdout: line("dead") });
    expect(probeConnector({ run: r.run, pause }).state).toBe("dead");
    expect(r.count()).toBe(2);
  });

  it("live or dead on the first run is never retried", () => {
    for (const word of ["live", "dead"]) {
      const r = runs({ stdout: line(word) });
      expect(probeConnector({ run: r.run, pause }).state).toBe(word);
      expect(r.count()).toBe(1);
    }
  });

  it("a missing CLI is an answer, not retried; two unfinished runs stay unknown and say so", () => {
    const missing = runs({ error: { code: "ENOENT" } });
    expect(probeConnector({ run: missing.run, pause }).state).toBe("unknown");
    expect(missing.count()).toBe(1);
    const twice = runs({ stdout: "" }, { stdout: "" });
    const v = probeConnector({ run: twice.run, pause });
    expect(v.state).toBe("unknown");
    expect(v.detail).toMatch(/Tried 2 times/);
    expect(twice.count()).toBe(2);
  });
});
