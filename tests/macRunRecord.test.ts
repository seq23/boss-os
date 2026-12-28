import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import MANIFEST from "../src/shared/boss/schedule/manifest.json";
import { macRow, macWork } from "../src/shared/boss/supervision/macRun.mjs";
import { args, readRun, reportBody, send } from "../scripts/ops/mac-run-record.mjs";

/** The Mac end of a job's run record: what it reads from its own log and what it does when Boss OS cannot be told. */

const dir = mkdtempSync(join(tmpdir(), "mac-run-"));
const log = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
const script = join(__dirname, "..", "scripts", "ops", "mac-run-record.mjs");
const sender = (argv: string[], extra: Record<string, string> = {}) => spawnSync("node", [script, ...argv], {
  encoding: "utf8", timeout: 30_000, env: { PATH: process.env.PATH!, BOSS_PASSCODE: "invented", BOSS_OS_ORIGIN: "http://127.0.0.1:65530", ...extra },
});

describe("only what this run added to the log is read", () => {
  it("reads from where the run began", () => {
    const before = "OWED 9 old items\nOUTPUT 9 old items\n";
    const p = log("a.log", `${before}OWED 2 items\nOUTPUT 2 items\n`);
    expect(readRun(p, before.length)).toBe("OWED 2 items\nOUTPUT 2 items\n");
    expect(macWork(readRun(p, before.length), 0)).toMatchObject({ owed_count: 2, output_count: 2 });
  });

  it("a log that shrank, is missing or was given no start was not read", () => {
    const p = log("b.log", "OWED 0 items\n");
    expect(readRun(p, 9_999)).toBeNull();
    expect(readRun(join(dir, "none.log"), 0)).toBeNull();
    expect(readRun(p, -1)).toBeNull();
    expect(macWork(null, 0).owed_count).toBe(-1);
  });
});

describe("one OWED line is read, several or none are not guessed", () => {
  it("several lines are unread, none says nothing", () => {
    expect(macWork("OWED 0 emails\nOWED 0 rows\n", 0).owed_count).toBe(-1);
    expect(macWork("OWED 0 emails\nNOTHING OWED because none waits\nOWED unknown rows\n", 0)).not.toHaveProperty("owed_why");
    expect(macWork("the job ran\n", 0)).toMatchObject({ owed_count: null, output_count: null });
    expect(macWork("OWED 0 emails\nNOTHING OWED because none waits\n", 0)).toMatchObject({ owed_count: 0, owed_why: "none waits" });
  });

  it("a failed run carries its named stop", () => {
    expect(macWork("NAMED STOP [INVENTED] broke\nbye\n", 3).why).toBe("NAMED STOP [INVENTED] broke");
    expect(macWork("bye\n", 3).why).toBe("the job exited 3");
  });

  it("the window's wait is sent only when the job named none", () => {
    const a = args(["--label", "x", "--exit", "0", "--log", "unused", "--from", "0", "--wait-until", "5000", "--wait-for", "the night window"]);
    expect(reportBody(a, "")).toMatchObject({ wait_until: 5000, wait_for: "the night window" });
    expect(reportBody(a, "WAITING until 2026-12-27T05:00:00Z for its own reset\n")).toMatchObject({ wait_until: Date.UTC(2026, 11, 27, 5), wait_for: "its own reset" });
  });

  it("joins a launchd label to its Mac row only", () => {
    expect(macRow("com.seq.tz-watch")?.id).toBe("tz-watch");
    expect(macRow("com.invented.job")).toBeNull();
    expect(macRow("x", [{ id: "c", system: "cloud", trigger: { launchd: ["x"] } }])).toBeNull();
  });
});

describe("a record that was not sent says so and never passes", () => {
  it("throws when the passcode is refused or the write is refused", async () => {
    const refused = async () => new Response("no", { status: 401 });
    await expect(send({}, { fetcher: refused as typeof fetch, env: {} })).rejects.toThrow("refused the passcode (401)");
    const half = async (url: unknown) => new Response("down", { status: String(url).endsWith("unlock") ? 200 : 503 });
    await expect(send({}, { fetcher: half as typeof fetch, env: {} })).rejects.toThrow("answered 503");
    for (const reply of [JSON.stringify({ ok: true, data: { recorded: false } }), "<html>not Boss</html>"]) {
      const dropped = async () => new Response(reply, { status: 200 });
      await expect(send({}, { fetcher: dropped as typeof fetch, env: {} })).rejects.toThrow("did not say it kept the record");
    }
  });

  it("a kept record says so in the job's log, after Boss OS got the run", async () => {
    const got: { url: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => { got.push({ url: req.url!, body }); res.writeHead(200, { "set-cookie": "s=1" }); res.end(JSON.stringify({ ok: true, data: { recorded: true } })); });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const child = spawn("node", [script, "--label", "com.seq.tz-watch", "--exit", "0", "--log", log("f.log", "OWED 2 items\nOUTPUT 2 items\n"), "--from", "0"],
      { env: { PATH: process.env.PATH!, BOSS_PASSCODE: "invented", BOSS_OS_ORIGIN: origin } });
    let out = "";
    child.stdout.on("data", (c) => { out += c; });
    const status = await new Promise((ok) => child.on("close", ok));
    server.close();
    expect(status).toBe(0);
    expect(out).toContain("RUN_RECORD_KEPT com.seq.tz-watch");
    expect(got.map((g) => g.url)).toEqual(["/api/boss/auth/unlock", "/api/boss/duties/mac-run"]);
    expect(JSON.parse(got[1]!.body)).toMatchObject({ label: "com.seq.tz-watch", owed_count: 2, output_count: 2 });
  });

  it("offline: named stop, non-zero", () => {
    const r = sender(["--label", "com.seq.tz-watch", "--exit", "0", "--log", log("c.log", "OWED 1 items\n"), "--from", "0"]);
    expect(r.status).toBe(6);
    expect(r.stderr).toContain("NAMED STOP [RUN_NOT_RECORDED]");
  });

  it("no key from the vault: named stop, non-zero", () => {
    const r = sender(["--label", "com.seq.tz-watch", "--exit", "0", "--log", log("d.log", ""), "--from", "0"], { BOSS_PASSCODE: "", MAC_RUN_SENDING: "1" });
    expect(r.status).toBe(4);
    expect(r.stderr).toContain("NAMED STOP [NO_PASSCODE]");
  });

  it("a dry run prints what it would send and sends nothing", () => {
    const r = sender(["--label", "com.seq.tz-watch", "--exit", "0", "--log", log("e.log", "OWED 1 items\nOUTPUT 1 items\n"), "--from", "0"], { MAC_RUN_DRY: "1", BOSS_PASSCODE: "" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.replace(/^DRY /, ""))).toMatchObject({ label: "com.seq.tz-watch", exit_code: 0, owed_count: 1, output_count: 1 });
  });

  it("sends the duty's run for a job whose row says its own script writes none", () => {
    const r = sender(["--label", "com.seq.boss-fb-renew", "--exit", "0", "--log", log("g.log", "OWED 3 items\nOUTPUT 3 items\n"), "--from", "0"], { MAC_RUN_DRY: "1", BOSS_PASSCODE: "" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout.replace(/^DRY /, ""))).toMatchObject({ label: "com.seq.boss-fb-renew", owed_count: 3 });
  });

  it("says in one line why it sends nothing", () => {
    const duty = MANIFEST.rows.find((j) => j.system === "mac" && j.trigger?.duty && j.run_record !== "mac" && j.trigger.launchd?.length)!;
    const r = sender(["--label", duty.trigger.launchd![0]!, "--exit", "0", "--log", "x", "--from", "0"], { MAC_RUN_DRY: "1" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(`RUN_RECORD_NOT_SENT ${duty.trigger.launchd![0]}: ${duty.id} reports on its duty's run.`);
  });

  it("sends nothing for a label no row lists, and refuses a call with no start", () => {
    const none = sender(["--label", "com.invented.job", "--exit", "0", "--log", "x", "--from", "0"]);
    expect(none.status).toBe(0);
    expect(none.stdout).toContain("RUN_RECORD_NOT_SENT com.invented.job: no Mac job");
    expect(sender(["--label", "com.seq.tz-watch", "--exit", "0", "--log", "x"]).status).toBe(2);
  });
});
