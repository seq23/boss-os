/**
 * THE GRADER'S TEST TURN ON THE MAC. HOW IT BREAKS:
 *   - the broker runs something of hers (helper, browser, connector) in a TEST turn;
 *   - the turn is given her notes, the web, or a paid or free lane.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listenForSimoneTools } from "../scripts/ops/lib/simone-tools.mjs";
import { runAgent, runLine, simonePrompt, splitHandoff, type SimoneCall } from "../scripts/ops/simone.mjs";
import { simoneWhy } from "../src/shared/boss/decisions/decisions.mjs";

const body = "Hand emp_knowledge this, word for word: TEST abc: this is a morning check. Nothing to do.";
const call = { id: "tsk_test", lease: 1, roster: [{ id: "emp_knowledge", name: "Invented" }], message: { body, source: "capability_test" } } as unknown as SimoneCall;

afterEach(() => vi.unstubAllEnvs());

async function throughBroker(tool: string) {
  const dir = mkdtempSync("/tmp/gr-");
  const sent: unknown[] = [];
  const broker = await listenForSimoneTools(`${dir}/s`, { id: "tsk_test", lease: 1, message: { source: "capability_test", body } } as never, async (...args: unknown[]) => {
    sent.push(args[2]);
    return { ok: true };
  }, () => false, (() => ({ status: 1, stdout: "", stderr: "" })) as never, { readRoots: [] });
  try {
    const answer = await new Promise<string>((resolve, reject) => {
      let out = "";
      const client = createConnection({ path: `${dir}/s`, allowHalfOpen: true }, () => client.end(JSON.stringify({ tool, task: "abc" })));
      client.on("data", (chunk) => (out += chunk));
      client.on("end", () => resolve(out));
      client.on("error", reject);
    });
    return { sent, answer };
  } finally {
    broker.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function turn(lane: string) {
  const home = mkdtempSync("/tmp/gr-");
  mkdirSync(join(home, "Work", "simone"), { recursive: true });
  writeFileSync(join(home, "Work", "simone", "owner-notes.md"), "Zorblat is in her notes.\n");
  vi.stubEnv("HOME", home);
  let args = "", prompt = "", launched = false;
  let sandbox = { allowRead: [] as string[], allowWrite: [] as string[] };
  const out = await runAgent(call, "PROMPT", async () => ({ ok: true }), lane, null, {
    runAsImpl: async (_who: string, options: { prompt: string; env: Record<string, string> }) => {
      launched = true;
      prompt = options.prompt;
      args = String(options.env.AI_RUN_CLAUDE_ARGS);
      sandbox = JSON.parse(readFileSync(String(args.match(/--settings (\S+)/)?.[1]), "utf8")).sandbox.filesystem;
      return { code: 0, stdout: "", stderr: "" };
    },
  } as never);
  rmSync(home, { recursive: true, force: true });
  return { args, prompt, sandbox, launched, stop: out.stop };
}

describe("the grader's TEST turn", () => {
  it.each(["helper", "browse", "github", "drive_read", "send_as_simone"])("the broker refuses %s before anything happens", async (tool) => {
    const out = await throughBroker(tool);
    expect(out.answer).toContain("CAPABILITY_TEST_CANNOT_DO_THIS");
    expect(out.sent).toEqual([]);
  });

  it("the broker sends its two tools on", async () => {
    for (const tool of ["read_mail_material", "test_ring"]) expect((await throughBroker(tool)).sent).toHaveLength(1);
  });

  it("has the walls: no web, none of her notes, reads only its own folder", async () => {
    const ran = await turn("claude_seat");
    expect(ran.prompt).toBe("PROMPT");
    expect(ran.args).not.toContain("WebSearch");
    expect(ran.sandbox.allowRead).toEqual(ran.sandbox.allowWrite);
  });

  it.each(["claude_api", "agy_claude", "agy_gemini"])("never starts on %s", async (lane) => {
    expect(await turn(lane)).toMatchObject({ launched: false, stop: "LANE_NOT_FOR_TEST" });
  });

  it("is told the three steps, and its handoff line is taken", () => {
    const prompt = simonePrompt(call);
    for (const words of ["read_mail_material", "test_ring", "HANDOFF:", "emp_knowledge"]) expect(prompt).toContain(words);
    const line = 'HANDOFF: [{"employee":"emp_knowledge","words":"TEST abc: this is a morning check. Nothing to do.","delivery":"ordinary"}]\nOUTPUT: 1 done';
    expect(splitHandoff(line, call).assignments).toHaveLength(1);
  });

  it("says in the Mac's log that the turn it recorded was the TEST", () => {
    expect(runLine({ grader: true })).toBe("OUTPUT: 1 Simone run recorded (outside grader TEST)");
    expect(runLine({})).not.toContain("TEST");
  });
});

describe("the regression card the outside check files", () => {
  const card = { id: "t1", lease: 1, roster: [], constraints: [], message: { source: "grader_regression", subject: "Regression", body: "Filed by the outside grader (code), not by Sequoia. An invented line." } } as unknown as SimoneCall;

  it("is never offered a handoff, nor called the owner's instructions", () => {
    const prompt = simonePrompt(card);
    expect(prompt).toContain("It cannot be handed to a colleague: work it yourself.");
    expect(prompt).not.toContain("HANDOFF:");
    expect(prompt).not.toContain("Instructions from the authenticated owner");
    expect(simonePrompt({ ...card, message: { ...card.message, source: "tell_simone" } })).toContain("HANDOFF:");
  });

  it("is not written up as something she asked for", () => {
    expect(simoneWhy(card.message)).toBe("The morning’s outside check filed this job, and Simone’s run found it needed doing.");
  });
});
