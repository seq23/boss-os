/**
 * THE SHARED FREE READER FOR OTHER REPOS (27 Nov 2026). seq-bin's post-land check and How We Know's comment
 * classifier call scripts/ops/free-read.mjs. Every status but "ok" exits 3 with a NAMED STOP and prints no
 * answer, so a caller can only read it as "unknown", never a verdict, a pass or "nothing found".
 */
import { describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freeRead, freeReadArgs } from "../scripts/ops/free-read.mjs";
import { PRODUCTION_LANES, readAnyModel } from "../scripts/ops/lib/any-model.mjs";

const job = { worker: "danielle", instruction: "Answer with a verdict line.", source: "the output", maxOutputTokens: 64 };

describe("freeRead", () => {
  it("ok prints the answer and exits 0", async () => {
    const r = await freeRead(job, { read: async () => ({ status: "ok", provider: "workers-ai", text: "Outcome check (live): PASS — 3 rows" }) as any });
    expect(r).toMatchObject({ code: 0, out: "Outcome check (live): PASS — 3 rows" });
  });

  for (const [status, stop] of [["unavailable", "FREE_READER_UNAVAILABLE"], ["allowance-exhausted", "FREE_ALLOWANCE_EXHAUSTED"], ["uncertain", "FREE_READER_UNCERTAIN"], ["refused", "FREE_READER_REFUSED"]]) {
    it(`${status} exits 3 with NAMED STOP [${stop}] and no answer`, async () => {
      const r = await freeRead(job, { read: async () => ({ status, provider: "gemini" }) as any });
      expect(r.code).toBe(3);
      expect(r.out).toBe("");
      expect(r.err).toContain(`NAMED STOP [${stop}]`);
    });
  }

  it("--require is passed as an accept check, so an answer without the literal is not usable", async () => {
    let accept: ((t: string) => boolean) | undefined;
    await freeRead({ ...job, require: "Outcome check (live):" }, { read: async (input: any) => { accept = input.accept; return { status: "uncertain" } as any; } });
    expect(accept?.("PASS")).toBe(false);
    expect(accept?.("Outcome check (live): PASS — x")).toBe(true);
  });

  it("an empty source is refused before any read", async () => {
    let reads = 0;
    const r = await freeRead({ ...job, source: "  " }, { read: async () => { reads += 1; return { status: "ok" } as any; } });
    expect(r.code).toBe(2);
    expect(reads).toBe(0);
  });

  it("--kind reads on the model-plan chain (a spent free allowance falls through), and the free lanes alone are not asked", async () => {
    let chainInput: any; let freeReads = 0;
    const r = await freeRead({ ...job, kind: "3", require: "Outcome check (live):" }, {
      read: async () => { freeReads += 1; return { status: "allowance-exhausted" } as any; },
      readChain: async (input: any) => { chainInput = input; return { status: "ok", provider: "claude_seat", text: "Outcome check (live): PASS — 3 rows" } as any; },
    });
    expect(r).toMatchObject({ code: 0, out: "Outcome check (live): PASS — 3 rows" });
    expect(freeReads).toBe(0);
    expect(chainInput.kind).toBe("3");
    expect(chainInput.accept("PASS")).toBe(false);
  });

  it("--kind with every lane of the chain spent still ends unsure: exit 3, the named stop, no answer", async () => {
    const r = await freeRead({ ...job, kind: "3" }, { readChain: async () => ({ status: "allowance-exhausted", provider: "none" }) as any });
    expect(r).toMatchObject({ code: 3, out: "" });
    expect(r.err).toContain("NAMED STOP [FREE_ALLOWANCE_EXHAUSTED]");
  });

  it("--kind is parsed by chains.json: 3 and its name are kind 3; an unknown kind is refused, never read on another", () => {
    const base = ["--worker", "danielle", "--instruction-file", "x"];
    expect((freeReadArgs([...base, "--kind", "3"]) as any).kind).toBe("3");
    expect((freeReadArgs([...base, "--kind", "reading"]) as any).kind).toBe("3");
    expect((freeReadArgs(base) as any).kind).toBe(null);
    expect(freeReadArgs([...base, "--kind", "9"]).error).toMatch(/--kind 9 is not a kind/);
  });

  it("--only-lane takes the free second account and nothing else: no paid API, no main account, not with --kind", () => {
    const base = ["--worker", "simone", "--instruction-file", "x"];
    expect((freeReadArgs([...base, "--only-lane", "workers_ai_cf2"]) as any).onlyLane).toBe("workers_ai_cf2");
    expect((freeReadArgs(base) as any).onlyLane).toBe(null);
    for (const lane of ["claude_api", "workers_ai_main", "claude_seat", "codex_seat", ""]) {
      expect(freeReadArgs([...base, "--only-lane", lane]).error).toMatch(/--only-lane takes workers_ai_cf2/);
    }
    expect(freeReadArgs([...base, "--only-lane"]).error).toMatch(/--only-lane takes workers_ai_cf2/);
    expect(freeReadArgs([...base, "--only-lane", "workers_ai_cf2", "--kind", "agents"]).error).toMatch(/cannot be used together/);
  });

  const gate = { worker: "simone", instruction: "Judge the post. Quote it.", source: "Hi, Marisol Quintero here: our Saturday setup arrives by 9.", maxOutputTokens: 600, onlyLane: "workers_ai_cf2" };
  /** The real lane walk, with every lane of the order stood in so a walk past cf2 would be seen. */
  const walk = (run: (lane: string, input: any) => any) => {
    const asked: string[] = [];
    const lanes = Object.fromEntries(["claude_seat", "codex_seat", "agy_claude", "agy_gemini", "gemini_free", "workers_ai_main", "workers_ai_cf2", "claude_api"]
      .map((lane) => [lane, async (_step: unknown, input: any) => { asked.push(lane); return run(lane, input); }]));
    const readChain = (input: any, env: any) => readAnyModel(input, env, undefined, { lanes, log: () => {}, mac: true, ledger: { call: async () => {} } } as any);
    return { asked, readChain };
  };

  it("--only-lane reads on that lane alone, hands it masked names and gives the names back in the answer", async () => {
    let seen = "";
    const { asked, readChain } = walk((_lane, input) => { seen = input.source; return { text: `{"verdict":"pass","quote":"${input.source}"}` }; });
    const r = await freeRead(gate, { env: {}, readChain });
    expect(asked).toEqual(["workers_ai_cf2"]);
    expect(seen).not.toContain("Quintero");
    expect(seen).toContain("Saturday setup arrives by 9");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Marisol Quintero here");
  });

  it("--only-lane with that lane down ends unsure and never moves to another lane or the paid API", async () => {
    const { asked, readChain } = walk(() => ({ why: "HTTP 500" }));
    const r = await freeRead(gate, { env: {}, readChain });
    expect(asked).toEqual(["workers_ai_cf2"]);
    expect(r).toMatchObject({ code: 3, out: "" });
    expect(r.err).toContain("NAMED STOP [FREE_READER_UNAVAILABLE]");
  });

  // The lane runner itself, not a stand-in: the walk's own `onlyLanes` setting reached the free lane's strict input check
  // and every real read ended "refused" (seen on the first real run, 30 Dec 2026).
  it("--only-lane reaches the real Cloudflare lane: one call to the second account, its answer printed", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ success: true, result: { response: "a sound verdict" } }));
    vi.stubGlobal("fetch", fetch);
    try {
      const secondAccount = "2".repeat(32);
      const readChain = (input: any, env: any) => readAnyModel(input, env, undefined, { lanes: PRODUCTION_LANES, log: () => {}, mac: true, ledger: { call: async () => {} } } as any);
      const r = await freeRead(gate, { env: { CF2_ACCOUNT_ID: secondAccount, CF2_WORKERS_AI_TOKEN: "t" }, readChain });
      expect(r).toMatchObject({ code: 0, out: "a sound verdict" });
      expect(fetch.mock.calls.map(([u]) => String(u).includes(secondAccount))).toEqual([true]);
      expect(String(fetch.mock.calls[0]?.[1]?.body)).not.toContain("Quintero");
    } finally { vi.unstubAllGlobals(); }
  });

  it("bad flags are named", () => {
    expect(freeReadArgs(["--instruction-file", "x"]).error).toMatch(/--worker/);
    expect(freeReadArgs(["--worker", "danielle"]).error).toMatch(/--instruction-file/);
    expect(freeReadArgs(["--worker", "danielle", "--instruction-file", "x", "--max-output", "0"]).error).toMatch(/max-output/);
  });

  it("the real CLI with no free credentials ends unsure: exit 3, nothing on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "free-read-"));
    writeFileSync(join(dir, "i.txt"), "Say PASS.");
    // No credential at all and off the Mac (BOSS_RUNNER=container): a strip list of key names went stale when the Gemini
    // key pool grew, and on her Mac the seat lanes answer, so a run here spent a real turn and exited 0.
    const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", BOSS_RUNNER: "container" };
    const r = spawnSync(process.execPath, ["scripts/ops/free-read.mjs", "--worker", "danielle", "--instruction-file", join(dir, "i.txt")], { input: "source", env, encoding: "utf8" });
    expect(r.status).toBe(3);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("NAMED STOP [FREE_READER_UNAVAILABLE]");
  });
});
