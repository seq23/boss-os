/**
 * The check on her Mac for one of Simone's business emails (scripts/ops/lib/simone-send-gates.mjs) and the broker
 * that runs it. Every name and address is invented; no model, no NeverBounce and no network is touched.
 */
import { writeFileSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { neverBounceSaysValid, outreachGate, planRoom, runSendGates } from "../scripts/ops/lib/simone-send-gates.mjs";
import { runSendChecks } from "../scripts/ops/simone-commands.mjs";
import { listenForSimoneTools } from "../scripts/ops/lib/simone-tools.mjs";

/** A stand-in for ~/bin/pov-gates.mjs: writes `record` to --out (or nothing) and exits `code`. */
function fakeSpawn(record: unknown, code: number, seen: { args?: string[]; post?: string } = {}) {
  return ((_node: string, args: string[]) => {
    const child = new EventEmitter();
    seen.args = args;
    seen.post = readFileSync(args[args.indexOf("--file") + 1]!, "utf8");
    if (record !== null) writeFileSync(args[args.indexOf("--out") + 1]!, JSON.stringify(record));
    queueMicrotask(() => child.emit("close", code));
    return child;
  }) as never;
}

describe("runSendGates", () => {
  it("is PASS only with the gates' record and a clean exit", async () => {
    const seen: { args?: string[]; post?: string } = {};
    expect(await runSendGates({ text: "hello" }, { spawnImpl: fakeSpawn({ verdict: "PASS", why: "" }, 0, seen) })).toEqual({ verdict: "PASS", why: "" });
    expect(seen.args).toContain("send-gates");
    expect(JSON.parse(seen.post!)).toEqual({ text: "hello" });
    expect((await runSendGates({}, { spawnImpl: fakeSpawn({ verdict: "PASS" }, 1) })).verdict).toBe("UNKNOWN");
  });

  it("keeps a FAIL, and calls no record or no verdict UNKNOWN", async () => {
    expect(await runSendGates({}, { spawnImpl: fakeSpawn({ verdict: "FAIL", why: "a claim" }, 1) })).toEqual({ verdict: "FAIL", why: "a claim" });
    expect((await runSendGates({}, { spawnImpl: fakeSpawn(null, 0) })).verdict).toBe("UNKNOWN");
    expect((await runSendGates({}, { spawnImpl: fakeSpawn({ why: "x" }, 0) })).verdict).toBe("UNKNOWN");
  });

  it("is UNKNOWN when the gates cannot start", async () => {
    const broken = (() => {
      const child = new EventEmitter();
      queueMicrotask(() => child.emit("error", new Error("ENOENT")));
      return child;
    }) as never;
    expect((await runSendGates({}, { spawnImpl: broken })).verdict).toBe("UNKNOWN");
  });
});

describe("neverBounceSaysValid", () => {
  it("is valid only when NeverBounce says valid, and never without a key", async () => {
    const says = (result: string) => async () => ({ verdicts: [{ email: "pat@venue.example", result }] });
    expect((await neverBounceSaysValid("Pat@venue.example", { env: {}, check: says("valid") })).valid).toBe(true);
    expect((await neverBounceSaysValid("pat@venue.example", { env: {}, check: says("catchall") })).valid).toBe(false);
    expect((await neverBounceSaysValid("pat@venue.example", { env: {}, check: async () => ({ verdicts: [] }) })).valid).toBe(false);
    const none = await neverBounceSaysValid("pat@venue.example", { env: {} });
    expect(none.valid).toBe(false);
    expect(none.why).toContain("no NeverBounce key");
  });
});

const BRAIN = "## Voice\nPlain and warm.\n\n## Settled decisions\nNo discounts.\n\n## Growth\nVenues first.\n";
const check = (over: Record<string, unknown> = {}) => ({
  sha256: "abc", run_gates: true, verify_address: true, to: "pat@venue.example", subject: "Saturday", text: "Hello Pat.",
  business: { brain: "example-brain", label: "Example Co", buyer: "a venue manager" }, ...over,
});

describe("outreachGate", () => {
  const pass = vi.fn(async () => ({ verdict: "PASS", why: "" }));
  const valid = vi.fn(async () => ({ valid: true, why: "" }));

  it("runs the gates on the exact subject and words, then the address check", async () => {
    pass.mockClear(); valid.mockClear();
    expect(await outreachGate(check(), { brain: async () => BRAIN, gates: pass, verify: valid, env: {} }))
      .toEqual({ sha256: "abc", verdict: "PASS", address_valid: true, why: "" });
    expect((pass.mock.calls[0] as any)[0]).toMatchObject({ channel: "email", business: "Example Co", text: "SUBJECT: Saturday\n\nHello Pat." });
    expect(valid).toHaveBeenCalledWith("pat@venue.example", { env: {} });
  });

  it("spends no address check on words that did not pass", async () => {
    valid.mockClear();
    for (const verdict of ["FAIL", "UNKNOWN"]) {
      expect(await outreachGate(check(), { brain: async () => BRAIN, gates: async () => ({ verdict, why: "no" }), verify: valid, env: {} }))
        .toEqual({ sha256: "abc", verdict, address_valid: false, why: "no" });
    }
    expect(valid).not.toHaveBeenCalled();
  });

  it("is UNKNOWN, with the gates never run, when the brain cannot be read or has no playbook", async () => {
    pass.mockClear();
    for (const md of [null, "## Voice\nonly this\n"]) {
      expect((await outreachGate(check(), { brain: async () => md, gates: pass, verify: valid, env: {} })).verdict).toBe("UNKNOWN");
    }
    expect((await outreachGate(check(), { brain: async () => { throw new Error("no"); }, gates: pass, verify: valid, env: {} })).verdict).toBe("UNKNOWN");
    expect(pass).not.toHaveBeenCalled();
  });

  it("asks only for what the Worker asked for", async () => {
    pass.mockClear(); valid.mockClear();
    expect(await outreachGate(check({ run_gates: false }), { gates: pass, verify: valid, env: {} }))
      .toEqual({ sha256: "abc", verdict: "NOT_RUN", address_valid: true, why: "" });
    expect(pass).not.toHaveBeenCalled();
    valid.mockClear();
    expect(await outreachGate(check({ verify_address: false }), { brain: async () => BRAIN, gates: pass, verify: valid, env: {} }))
      .toEqual({ sha256: "abc", verdict: "PASS", address_valid: false, why: "" });
    expect(valid).not.toHaveBeenCalled();
  });
});

/** One tool call through the real socket the model's sandbox uses, against a Worker stand-in. */
async function throughBroker(gate: (c: unknown) => Promise<unknown>) {
  const dir = await mkdtemp(join(tmpdir(), "sg-"));
  const sent: any[] = [];
  const api = async (_method: string, _path: string, body: any) => {
    sent.push(body);
    return body.gate
      ? { ok: true, code: "SENT", check: { text: "Hello Pat." } }
      : { ok: false, code: "GATES_NEEDED", check: check() };
  };
  const socket = join(dir, "t.sock");
  const broker = await listenForSimoneTools(socket, { id: "c1", lease: 1, message: { context: "send it" } }, api as never, () => false,
    undefined, { outreachGate: gate, browseLog: null, researchLog: null, readRoots: [] });
  try {
    const answer = await new Promise<any>((resolve, reject) => {
      const client = connect(socket);
      let out = "";
      client.setEncoding("utf8");
      client.on("data", (chunk) => { out += chunk; });
      client.on("end", () => resolve(JSON.parse(out)));
      client.on("error", reject);
      client.end(JSON.stringify({ tool: "send_outreach", task: "{}", gate: { verdict: "PASS", address_valid: true } }));
    });
    return { sent, answer };
  } finally {
    await broker.close();
    await rm(dir, { recursive: true, force: true });
  }
}

describe("the tool broker", () => {
  it("runs the check itself and hands the answer back; the model's own gate is never sent", async () => {
    const gate = vi.fn(async () => ({ sha256: "abc", verdict: "PASS", address_valid: true, why: "" }));
    const { sent, answer } = await throughBroker(gate);
    expect(gate).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
    expect(sent[0].gate).toBeUndefined();
    expect(sent[1].gate).toEqual({ sha256: "abc", verdict: "PASS", address_valid: true, why: "" });
    expect(answer).toEqual({ ok: true, code: "SENT" });
  });

  it("sends UNKNOWN back when the check throws", async () => {
    const { sent, answer } = await throughBroker(async () => { throw new Error("boom"); });
    expect(sent[1].gate).toMatchObject({ sha256: "abc", verdict: "UNKNOWN", address_valid: false });
    expect(answer.check).toBeUndefined();
  });
});

describe("an email that waits is checked only when a plan has room", () => {
  const now = 1_800_000_000_000;
  const spent = `${now / 1000 + 600}\tspent`;

  it("reads the notes from the folder the runner names for ai-run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lanes-"));
    try {
      writeFileSync(join(dir, "claude"), spent);
      writeFileSync(join(dir, "codex"), spent);
      vi.stubEnv("AI_RUN_COOLDOWN_DIR", dir);
      expect(await planRoom({ now })).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("says no room only while every lane's note says spent", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lanes-"));
    try {
      expect(await planRoom({ dir, now })).toBe(true);
      writeFileSync(join(dir, "claude"), spent);
      expect(await planRoom({ dir, now })).toBe(true);
      writeFileSync(join(dir, "codex"), spent);
      expect(await planRoom({ dir, now })).toBe(false);
      expect(await planRoom({ dir, now: now + 601_000 })).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("sends the verdict back, reads a check that threw as UNKNOWN, and logs no word of the email", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const posted: Array<[string, any]> = [];
    const api = { post: async (path: string, body: unknown) => { posted.push([path, body]); return { outcome: "WAITING_FOR_A_PLAN" }; } };
    const check = { sha256: "abc", to: "venue@example.invalid", subject: "A quiet subject", body: "Quiet words." };
    try {
      expect(await runSendChecks([{ id: "c1", check }], api, { gate: async () => { throw new Error(check.body); } })).toBe(1);
      expect(posted).toEqual([["/commands/c1/checked", { gate: { sha256: "abc", verdict: "UNKNOWN", address_valid: false, why: "the check could not be run" } }]]);
      expect(log.mock.calls).toEqual([["SEND_CHECK c1: WAITING_FOR_A_PLAN"]]);
    } finally {
      log.mockRestore();
    }
  });
});
