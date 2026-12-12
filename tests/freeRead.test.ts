/**
 * THE SHARED FREE READER FOR OTHER REPOS (27 Nov 2026). seq-bin's post-land check and How We Know's comment
 * classifier call scripts/ops/free-read.mjs. Every status but "ok" exits 3 with a NAMED STOP and prints no
 * answer, so a caller can only read it as "unknown", never a verdict, a pass or "nothing found".
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freeRead, freeReadArgs } from "../scripts/ops/free-read.mjs";
import { GEMINI_KEY_POOL } from "../src/shared/models/chains.mjs";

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

  it("bad flags are named", () => {
    expect(freeReadArgs(["--instruction-file", "x"]).error).toMatch(/--worker/);
    expect(freeReadArgs(["--worker", "danielle"]).error).toMatch(/--instruction-file/);
    expect(freeReadArgs(["--worker", "danielle", "--instruction-file", "x", "--max-output", "0"]).error).toMatch(/max-output/);
  });

  it("the real CLI with no free credentials ends unsure: exit 3, nothing on stdout", () => {
    const dir = mkdtempSync(join(tmpdir(), "free-read-"));
    writeFileSync(join(dir, "i.txt"), "Say PASS.");
    // Every key a free lane reads is removed (12 Dec 2026: a shell holding OPENROUTER_API_KEY answered and the test failed on her Mac).
    const freeKeys = new Set<string>([...GEMINI_KEY_POOL, "CF2_ACCOUNT_ID", "CF2_WORKERS_AI_TOKEN", "OPENROUTER_API_KEY"]);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !freeKeys.has(k))) as Record<string, string>;
    const r = spawnSync(process.execPath, ["scripts/ops/free-read.mjs", "--worker", "danielle", "--instruction-file", join(dir, "i.txt")], { input: "source", env, encoding: "utf8" });
    expect(r.status).toBe(3);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("NAMED STOP [FREE_READER_UNAVAILABLE]");
  });
});
