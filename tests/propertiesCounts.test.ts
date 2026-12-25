/** The weekly properties job is two scripts: each says what it owed, and the job's count is the sum of both. */
import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sumCounts } from "../scripts/ops/sum-counts.mjs";
import { slotWork } from "../src/shared/boss/supervision/owed.mjs";
import { GRID, isExcluded } from "../src/shared/boss/grid.mjs";

const dir = mkdtempSync(join(tmpdir(), "properties-"));
const bin = (name: string, body: string) => { writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(join(dir, name), 0o755); };
const run = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ code: number; out: string }>((done) => {
    execFile(process.execPath, args, { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env }, timeout: 30_000 },
      (err, out) => done({ code: err ? Number(err.code ?? 1) : 0, out }));
  });

const repos = GRID.flatMap((g) => g.repos.filter((r) => !isExcluded(r)));

describe("the properties job's work record", () => {
  it("the heartbeat owes every property and counts only the ones it could read", async () => {
    bin("gh", `case "$2" in */${repos[0]}/actions/*) exit 1;; esac\necho '{"workflow_runs":[]}'`);
    const ran = await run(["scripts/ops/spry-heartbeat.mjs"]);
    expect(slotWork(ran.out)).toMatchObject({ owed_count: repos.length, output_count: repos.length - 1 });
  }, 60_000);

  it("the performance read owes every Search Console property and counts only the ones Google answered for", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    writeFileSync(join(dir, "google.mjs"), `globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("oauth2")) return { status: 200, json: async () => ({ access_token: "t" }) };
      if (u.includes("broken")) return { ok: false, status: 500, text: async () => "" };
      const body = u.includes("searchAnalytics") ? { rows: [] } : { siteEntry: ["fine", "broken"].map((n) => ({ siteUrl: "sc-domain:" + n + ".example", permissionLevel: "siteOwner" })) };
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    };`);
    const creds = JSON.stringify({ client_email: "reader@example.com", private_key: privateKey });
    const ran = await run(["--import", join(dir, "google.mjs"), "scripts/ops/property-performance.mjs"], { GSC_SERVICE_ACCOUNT_JSON: creds });
    expect(slotWork(ran.out)).toMatchObject({ owed_count: 2, output_count: 1 });
  }, 60_000);

  it("adds both parts, and one part with no count leaves the whole job unread", () => {
    const part = (owed: number, done: number) => `OWED ${owed} property reads\nOUTPUT ${done} property reads\n`;
    expect(slotWork(sumCounts([part(8, 7), part(5, 5)], "property reads"))).toMatchObject({ owed_count: 13, output_count: 12 });
    for (const lost of ["heartbeat failed: gh is missing", "OWED 4 property reads", "OWED unknown property reads\nOUTPUT 0 property reads"]) {
      expect(slotWork(sumCounts([lost, part(5, 5)], "property reads"))).toMatchObject({ owed_count: -1, output_count: null });
    }
  });

  it("the runner passes both outputs through, prints the sum last and keeps the last script's exit code", async () => {
    bin("npm", `case "$3" in one) echo "OWED 8 property reads"; echo "OUTPUT 7 property reads"; exit 1;; two) echo "OWED 5 property reads"; echo "OUTPUT 5 property reads"; exit 0;; *) echo broken; exit 3;; esac`);
    const both = await run(["scripts/ops/sum-counts.mjs", "property reads", "one", "two"]);
    expect(both.code).toBe(0);
    expect(both.out).toContain("OUTPUT 7 property reads");
    expect(slotWork(both.out)).toMatchObject({ owed_count: 13, output_count: 12 });
    const failed = await run(["scripts/ops/sum-counts.mjs", "property reads", "one", "gone"]);
    expect(failed.code).toBe(3);
    expect(slotWork(failed.out)).toMatchObject({ owed_count: -1 });
  }, 60_000);

  it("the workflow runs both scripts through the runner", () => {
    const yml = readFileSync(".github/workflows/job-properties.yml", "utf8");
    expect(yml).toContain('command: node scripts/ops/sum-counts.mjs "property reads" spry:heartbeat properties');
  });
});
