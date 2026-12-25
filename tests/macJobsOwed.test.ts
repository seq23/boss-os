/**
 * What the Mac jobs owed and did, run through each job's real code path (rule working-is-live, 25 Dec 2026):
 * the key check, the brain pull, the contacts job, the missed-slot catch-up and the switch report.
 * A source that could not be read says OWED unknown, never nothing owed.
 */
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main as keyCheck } from "../scripts/ops/ai-keys-check.mjs";
import { pull } from "../scripts/brains/pull.mjs";
// @ts-expect-error — plain .mjs ops script, no types
import { quoted, runMorningCommand, slotRun } from "../scripts/ops/missed-slots.mjs";
import { main as switchReport, switchesOwed } from "../scripts/ops/switch-report.mjs";
import keyMap from "../src/shared/boss/maps/ai-keys.json";

const COUNT = /^(OWED|OUTPUT|NOTHING OWED) /;
/** The count lines a job printed, in order. */
const counts = (text: string) => text.split("\n").filter((l) => COUNT.test(l));

/** Everything the job says on stdout while it runs. */
async function said(run: () => unknown): Promise<string> {
  const out: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await run();
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
  return out.join("\n");
}

/** A script run as launchd runs it: its own process, its own log, its exit code. */
const ran = (script: string, args: string[], env: Record<string, string>) =>
  new Promise<{ code: number; out: string; err: string }>((done) => {
    execFile(process.execPath, [script, ...args], { env: { PATH: process.env.PATH ?? "", HOME: mkdtempSync(join(tmpdir(), "home-")), ...env }, timeout: 60_000 }, (e, out, err) =>
      done({ code: e ? Number((e as { code?: number }).code ?? 1) : 0, out, err }));
  });

const servers: Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); });
const boss = async (answer: (url: string) => { status?: number; body: unknown }) => {
  const s = createServer((req, res) => {
    const a = answer(req.url ?? "");
    res.writeHead(a.status ?? 200, { "content-type": "application/json", "set-cookie": "s=1; Path=/" });
    res.end(JSON.stringify(a.body));
  });
  servers.push(s);
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
};

describe("the key check", () => {
  const script = "scripts/ops/ai-keys-check.mjs";
  const names = new Set(keyMap.rows.map((r: { name: string }) => r.name));
  const env = Object.fromEntries([...names].map((n) => [n, "test-value-0000"]));

  it("Boss OS unreachable, or no passcode, is OWED unknown and a named stop", async () => {
    for (const [extra, code] of [[{ BOSS_PASSCODE: "test-passcode" }, 3], [{}, 4]] as const) {
      const r = await ran(script, [], { BOSS_OS_ORIGIN: "http://127.0.0.1:1", ...extra });
      expect(r.code).toBe(code);
      expect(counts(r.out)).toEqual(["OWED unknown keys_checked"]);
    }
  });

  it("on a day that is not a check day nothing is owed, with the reason", async () => {
    const fetchImpl = async (url: string) => Response.json(String(url).endsWith("/ai-keys") ? { data: { checked_at: Date.now() } } : {}, { headers: { "set-cookie": "s=1" } });
    const out = await said(() => keyCheck([], { env: { BOSS_PASSCODE: "test-passcode" }, fetchImpl: fetchImpl as any, readNames: () => names }));
    expect(counts(out)).toEqual(["OWED 0 keys_checked", expect.stringMatching(/^NOTHING OWED because \d{4}-\d\d-\d\d is not a check day/), "OUTPUT 0 keys_checked (not a check day)"]);
  });

  it("a check owes one probe for each key it holds, said before the first probe", async () => {
    const order: string[] = [];
    const out: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { out.push(a.join(" ")); order.push(a.join(" ")); });
    try {
      await keyCheck(["--dry-run"], { env, fetchImpl: (async () => { order.push("probe"); return Response.json({ data: [] }); }) as any, readNames: () => names });
    } finally {
      log.mockRestore();
    }
    const owed = Number(/^OWED (\d+) keys_checked$/m.exec(out.join("\n"))?.[1]);
    const passedOver = out.filter((l) => /^[A-Z0-9_]+: (skipped|missing)/.test(l)).length;
    expect(owed).toBeGreaterThan(0);
    expect(owed).toBe(keyMap.rows.length - passedOver);
    expect(order.findIndex((l) => l.startsWith("OWED"))).toBeLessThan(order.indexOf("probe"));
    expect(out.join("\n")).toMatch(/^OUTPUT \d+ keys_checked \(dry run/m);
  });
});

describe("the brain pull", () => {
  const brains = [{ slug: "spry", title: "Spry", body_md: "# Spry\n" }, { slug: "team", title: "Team", body_md: "# Team\n" }];
  const fake = (broken?: string) => async (url: string) => {
    if (url.endsWith("/auth/unlock")) return new Response("{}", { headers: { "set-cookie": "s=1; Path=/" } });
    if (url.endsWith("/api/boss/brains")) return Response.json({ data: { brains } });
    const slug = url.split("/").pop();
    if (slug === broken) return new Response("no", { status: 500 });
    return Response.json({ data: brains.find((b) => b.slug === slug) });
  };
  const run = async (fetchImpl: unknown) => {
    const out: string[] = [];
    await pull({ out: mkdtempSync(join(tmpdir(), "brains-")), passcode: "test-passcode", fetchImpl: fetchImpl as any, origin: "https://boss.test", say: (l: string) => void out.push(l) }).catch(() => {});
    return counts(out.join("\n"));
  };

  it("owes one copy of every brain listed and counts the copies written", async () => {
    expect(await run(fake())).toEqual(["OWED 2 brains", "OUTPUT 2 brains"]);
  });
  it("a pull that dies on the second brain has said what it owed and no output", async () => {
    expect(await run(fake("team"))).toEqual(["OWED 2 brains"]);
  });
  it("a list that cannot be read is OWED unknown", async () => {
    expect(await run(async () => { throw new Error("ENOTFOUND"); })).toEqual(["OWED unknown brains"]);
  });
});

describe("the contacts job (contacts:extract, then contacts:sync)", () => {
  const extract = (n: number) => {
    const dir = mkdtempSync(join(tmpdir(), "contacts-"));
    mkdirSync(join(dir, "in"));
    const at = new Date(Date.now() - 86_400_000).toISOString();
    const contacts = Array.from({ length: n }, (_, i) => ({ email: `person${i}@example.com`, name: "Test Person", sent: 3, received: 3, first_at: "2026-01-01T00:00:00Z", last_at: at, last_outbound_at: at, days_since_last: 1, days_since_she_wrote: 1 }));
    writeFileSync(join(dir, "in", "CONTACTS.json"), JSON.stringify({ contacts }));
    return { BOSS_OS_SOURCING_WORKSPACE: join(dir, "in"), BOSS_OS_CONTACTS_DIR: join(dir, "map"), BOSS_PASSCODE: "test-passcode" };
  };
  const sync = (env: Record<string, string>) => ran("scripts/ops/contacts-sync.mjs", ["--commit"], env);

  it("owes every two-way contact and counts what Boss OS took", async () => {
    const origin = await boss((url) => ({ body: url.endsWith("/sync") ? { data: { created: 1, updated: 1 } } : {} }));
    const r = await sync({ ...extract(2), BOSS_OS_ORIGIN: origin });
    expect(r.code).toBe(0);
    expect(counts(r.out)).toEqual(["OWED 2 contacts", "OUTPUT 2 contacts"]);
  });

  it("no contact to sync is nothing owed, with the reason", async () => {
    const origin = await boss((url) => ({ body: url.endsWith("/sync") ? { data: { created: 0, updated: 0 } } : {} }));
    const r = await sync({ ...extract(0), BOSS_OS_ORIGIN: origin });
    expect(counts(r.out)).toEqual(["OWED 0 contacts", "NOTHING OWED because no two-way contact has enough exchanges to sync", "OUTPUT 0 contacts"]);
  });

  it("a refused send has said what it owed and no output", async () => {
    const origin = await boss((url) => (url.endsWith("/sync") ? { status: 500, body: { error: "down" } } : { body: {} }));
    const r = await sync({ ...extract(2), BOSS_OS_ORIGIN: origin });
    expect(r.code).toBe(1);
    expect(counts(r.out)).toEqual(["OWED 2 contacts"]);
  });

  it("no extract file is OWED unknown and exit 1", async () => {
    const env = { ...extract(1), BOSS_OS_SOURCING_WORKSPACE: mkdtempSync(join(tmpdir(), "empty-")) };
    const r = await sync(env);
    expect(r.code).toBe(1);
    expect(counts(r.out)).toEqual(["OWED unknown contacts"]);
    expect(r.err).toContain("NAMED STOP [NO_CONTACTS_FILE]");
  });

  it("a Gmail read that fails is exit 1, so the job never syncs old contacts, and says it could not count", async () => {
    const job = await ran("scripts/ops/gmail-metadata.mjs", ["--account"], {});
    expect(job.code).toBe(1);
    expect(counts(job.out)).toEqual(["OWED unknown contacts"]);
    // The agent chain runs the same script without the flag: no contacts count in its log.
    const chain = await ran("scripts/ops/gmail-metadata.mjs", [], {});
    expect(chain.code).toBe(1);
    expect(counts(chain.out)).toEqual([]);
    expect(JSON.parse(readFileSync("package.json", "utf8")).scripts["contacts:extract"]).toContain("gmail-metadata.mjs --account");
  });
});

describe("the missed-slot catch-up", () => {
  const now = Date.parse("2026-12-24T20:00:00Z"); // 14:00 Central
  const job = (label: string, lastRunMs: number) => ({ label, slots: [{ Hour: 9, Minute: 0 }], lastRunMs });
  const jobs = () => [job("com.seq.missed", now - 2 * 86_400_000), job("com.seq.ran", now - 60_000)];

  it("owes each slot that passed unrun and counts the starts", async () => {
    const out = await said(() => slotRun({ now, jobs, kick: () => {}, morning: () => "not due" }));
    expect(counts(out)).toEqual(["OWED 1 missed slots started", "OUTPUT 1 missed slots started"]);
  });
  it("a start that fails leaves the output short, and nothing missed says why nothing was owed", async () => {
    const out = await said(() => slotRun({ now, jobs, kick: () => { throw new Error("launchctl said no"); }, morning: () => "not due" }));
    expect(counts(out)).toEqual(["OWED 1 missed slots started", "OUTPUT 0 missed slots started"]);
    const quiet = await said(() => slotRun({ now, jobs: () => [], kick: () => {}, morning: () => "not due" }));
    expect(counts(quiet)).toEqual(["OWED 0 missed slots started", "NOTHING OWED because no job missed its slot today", "OUTPUT 0 missed slots started"]);
  });
  it("says what it owes before the morning run, so a run killed there reads as short", async () => {
    const out = await said(() => expect(() => slotRun({ now, jobs, kick: () => {}, morning: () => { throw new Error("killed"); } })).toThrow("killed"));
    expect(counts(out)).toEqual(["OWED 1 missed slots started"]);
  });
  it("the morning run's own counts are quoted, never read as this job's", () => {
    expect(counts(quoted("OWED 5 notices\nhello\nOUTPUT 5 notices"))).toEqual([]);
    const bin = mkdtempSync(join(tmpdir(), "bin-"));
    writeFileSync(join(bin, "npm"), "#!/bin/sh\necho 'OUTPUT 9 sections'\n");
    chmodSync(join(bin, "npm"), 0o755);
    const path = process.env.PATH;
    const out: string[] = [];
    const write = vi.spyOn(process.stdout, "write").mockImplementation((s) => { out.push(String(s)); return true; });
    try {
      process.env.PATH = `${bin}:${path}`;
      expect(runMorningCommand()).toBe(0);
    } finally {
      process.env.PATH = path;
      write.mockRestore();
    }
    expect(out.join("")).toContain("morning-catchup: OUTPUT 9 sections");
    expect(counts(out.join(""))).toEqual([]);
  });
});

describe("the switch report", () => {
  const two = (id: string, trigger: object) => ({ id, name: id, trigger });
  const manifest = { rows: [two("a", { launchd: ["com.seq.a"] }), two("b", { launchd: ["com.seq.b"] }), { id: "c", system: "cloudflare", trigger: { repo: "site", file: "wrangler.toml" } }] };
  const reads = {
    manifest,
    launchctlList: () => "PID\tStatus\tLabel\n1\t0\tcom.seq.a\n",
    launchctlDisabled: () => "",
    readPaused: () => "",
    plistExists: () => true,
    readWrangler: () => ({ name: "site" }),
    workers: async () => ["site"],
    cloudflare: async () => ["0 * * * *"],
  };
  const report = async (r: object) => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => { throw new Error("exit"); }) as never);
    try {
      // A dry run keeps stdout for the report, so its owed line is on stderr.
      const owed: string[] = [];
      const out = await said(() => {
        vi.mocked(console.error).mockImplementation((...a: unknown[]) => void owed.push(a.join(" ")));
        return switchReport({ argv: ["node", "x", "--dry-run"], reads: r as any }).catch((e: Error) => { if (e.message !== "exit") throw e; });
      });
      return [...owed, ...out.split("\n")].filter((l) => COUNT.test(l));
    } finally {
      exit.mockRestore();
    }
  };

  it("owes one read for each job and Worker file, and counts the reads", async () => {
    expect(switchesOwed(manifest)).toBe(3);
    const lines = await report(reads);
    expect(lines[0]).toBe("OWED 3 switch_reads");
    expect(lines[1]).toMatch(/^OUTPUT 3 switch_reads/);
  });
  it("a report Boss OS never took says what it owed in the job log, and no output", async () => {
    vi.stubEnv("BOSS_PASSCODE", "");
    try {
      const out = await said(() => expect(switchReport({ argv: ["node", "x"], reads: reads as any })).rejects.toThrow("NO_PASSCODE"));
      expect(counts(out)).toEqual(["OWED 3 switch_reads"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("a refused Cloudflare key leaves the output short of what was owed", async () => {
    const lines = await report({ ...reads, cloudflare: async () => { throw new Error("Cloudflare answered 403"); } });
    expect(lines[0]).toBe("OWED 3 switch_reads");
    expect(lines[1]).toMatch(/^OUTPUT 2 switch_reads/);
  });
});
