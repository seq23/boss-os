/** Noelle's `send` on her Mac: the command, the broker verb and the sender the gates are told. All data invented. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cmdSend } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs, no types
import { handle, HELPER_VERB_TIMEOUT_MS } from "../scripts/ops/noelle-broker.mjs";
import { outreachGate } from "../scripts/ops/lib/simone-send-gates.mjs";

const dir = mkdtempSync(join(tmpdir(), "noelle-send-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (body: unknown) => {
  const path = join(dir, "task.json");
  writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body));
  return path;
};
const TASK = { business: "keepmyproof", to: "venue@example.invalid", subject: "A quick note", body: "Good to meet you." };
const CHECK = { sha256: "abc", sender: "Noelle", text: "Good to meet you." };
const env = { NOELLE_RUN_ID: "noelle-test-1" };

let printed: string[] = [];
beforeEach(() => {
  printed = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => { printed.push(String(line)); });
});

/** A Worker that asks for the gates once, then gives `answer`. */
function worker(answer: Record<string, unknown>) {
  const calls: any[] = [];
  const call = async (method: string, path: string, body: any) => {
    calls.push({ method, path, body });
    return calls.length === 1 ? { ok: false, code: "GATES_NEEDED", check: { ...CHECK } } : { ...answer };
  };
  return { calls, call };
}

describe("noelle.mjs send", () => {
  it("runs the gates on what Boss OS asked to check, sends the result back and queues", async () => {
    const w = worker({ ok: true, receipt: "cmd_1" });
    const gates = vi.fn(async () => ({ sha256: "abc", verdict: "PASS", address_valid: true }));
    await cmdSend(file(TASK), { call: w.call, env, gates });
    expect(gates).toHaveBeenCalledWith(CHECK);
    expect(w.calls[0]).toEqual({ method: "POST", path: "/send", body: { run: "noelle-test-1", task: TASK } });
    expect(w.calls[1].body.gate).toMatchObject({ verdict: "PASS" });
    expect(printed.at(-1)).toBe("OUTPUT send queued");
  });

  it("never takes the gate from her file", async () => {
    const w = worker({ ok: true });
    const forged = { ...TASK, gate: { sha256: "abc", verdict: "PASS", address_valid: true } };
    await cmdSend(file(forged), { call: w.call, env, gates: async () => ({ sha256: "abc", verdict: "FAIL" }) });
    expect(w.calls[0].body.gate).toBeUndefined();
    expect(w.calls[1].body.gate.verdict).toBe("FAIL");
  });

  it("reports gates that could not run as UNKNOWN, never a pass", async () => {
    const w = worker({ ok: false, code: "GATES_NOT_PASSED" });
    await expect(cmdSend(file(TASK), { call: w.call, env, gates: async () => { throw new Error("down"); } }))
      .rejects.toThrow("NAMED STOP [GATES_NOT_PASSED] send refused; nothing sent");
    expect(w.calls[1].body.gate).toMatchObject({ verdict: "UNKNOWN", address_valid: false });
  });

  it("says held, not sent, for the first of a kind", async () => {
    const w = worker({ ok: false, code: "FIRST_OF_KIND", requires_tap: true });
    await cmdSend(file(TASK), { call: w.call, env, gates: async () => ({ sha256: "abc", verdict: "PASS" }) });
    expect(printed.at(-1)).toBe("OUTPUT send not sent: held for her tap");
  });

  it("stops on any other answer, an unread one included", async () => {
    await expect(cmdSend(file(TASK), { call: async () => ({ ok: false, code: "NOELLE_NOT_RUNNING" }), env }))
      .rejects.toThrow("NAMED STOP [NOELLE_NOT_RUNNING]");
    await expect(cmdSend(file(TASK), { call: async () => null, env })).rejects.toThrow("NAMED STOP [SEND_UNREAD]");
    await expect(cmdSend(file("{nope"), { call: async () => ({ ok: true }), env })).rejects.toThrow("NAMED STOP [SEND_JSON]");
    expect(printed).toEqual([]);
  });
});

describe("the gates are told who sends", () => {
  const brain = async () => "## Voice\nPlain.\n\n## Settled decisions\nNo discounts.\n\n## Growth\nVenues first.\n";
  it.each([["Noelle", "from Noelle,"], [undefined, "from Simone,"]])("sender %s", async (sender, said) => {
    const gates = vi.fn(async () => ({ verdict: "PASS", why: "" }));
    await outreachGate({ sha256: "abc", run_gates: true, verify_address: false, to: TASK.to, subject: "Saturday", text: "Hello.", sender,
      business: { brain: "example-brain", label: "Example Co", buyer: "a venue manager" } }, { brain, gates, env: {} });
    expect((gates.mock.calls[0] as any)[0].facts).toContain(said);
  });
});

describe("the broker's send verb", () => {
  const b64 = (t: string) => Buffer.from(t).toString("base64");
  const run = async (state: string) => {
    const calls: { args: string[]; o: any }[] = [];
    const r = await handle({ argv: ["send", "/x/task.json"], files: { "0": b64(JSON.stringify(TASK)) } }, {
      inbox: dir, repo: "/repo", home: "/home/x", issued: () => ({}), mode: { weekly: false, receipts: true },
      count: () => 0, bump: () => {}, control: async () => ({ state, caps: {} }),
      run: async (_cmd: string, args: string[], o: any) => { calls.push({ args, o }); return { code: 0, out: "OUTPUT ok" }; },
    });
    return { r, calls };
  };

  it("runs noelle.mjs send on a copy of her file, with the long time the gates need", async () => {
    const { r, calls } = await run("run");
    expect(r.code, r.out).toBe(0);
    expect(calls[0]!.args.slice(-3, -1)).toEqual(["scripts/ops/noelle.mjs", "send"]);
    expect(calls[0]!.args.at(-1)!.startsWith(dir)).toBe(true);
    expect(calls[0]!.o.timeout).toBe(HELPER_VERB_TIMEOUT_MS);
  });

  it.each(["paused", "stopped", "unread"])("does not run while she is %s", async (state) => {
    expect((await run(state)).calls).toEqual([]);
  });
});
