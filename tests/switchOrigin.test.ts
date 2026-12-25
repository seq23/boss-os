import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import schedule from "../src/shared/boss/schedule/manifest.json";

/**
 * THE SWITCH REPORT READS TODAY'S WRANGLER FILES, NOT A CHECKOUT'S (25 Dec 2026). A checkout under ~/GitHub
 * that was behind, or on its own branch, made the report wrong and then failed it.
 */
const SCRIPT = resolve("scripts/ops/switch-report.mjs");
const dir = mkdtempSync(join(tmpdir(), "switch-origin-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const git = (at: string, ...args: string[]) =>
  execFileSync("git", ["-C", at, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { stdio: "pipe" });

describe("the switch report's Wrangler reads", () => {
  it("passes its own self-test", () => {
    const r = spawnSync(process.execPath, [SCRIPT, "--self-test"], { encoding: "utf8" });
    expect(r.stderr).not.toContain("NAMED STOP");
    expect(r.stdout).toContain("self-test: 8 of 8 passed");
    expect(r.status).toBe(0);
  }, 60_000);

  // The whole job, dry: a HOME whose one checkout is stale, and a Cloudflare that only knows the Worker GitHub names.
  it("reports the Worker origin names, and stops by name on a repo it cannot fetch", () => {
    const rows = schedule.rows.filter((r) => r.system === "cloudflare") as unknown as { trigger: { repo: string; file: string } }[];
    const { repo, file } = rows.find((r) => r.trigger.file.endsWith(".jsonc"))!.trigger;
    const other = rows.find((r) => r.trigger.repo !== repo)!.trigger;
    const origin = join(dir, "origin");
    const checkout = join(dir, "GitHub", repo);
    const commit = (name: string) => {
      mkdirSync(dirname(join(origin, file)), { recursive: true });
      writeFileSync(join(origin, file), JSON.stringify({ name }));
      git(origin, "add", file);
      git(origin, "commit", "-qm", name);
    };
    mkdirSync(origin);
    git(origin, "init", "-q");
    commit("name-in-the-checkout");
    git(dir, "clone", "-q", origin, checkout);
    commit("name-on-origin");
    const cloudflare = join(dir, "cloudflare.mjs");
    writeFileSync(
      cloudflare,
      `globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => ({ result: String(url).endsWith("/scripts") ? [{ id: "name-on-origin" }] : { schedules: [{ cron: "1 2 * * *" }] } }) });`,
    );
    const r = spawnSync(process.execPath, ["--import", cloudflare, SCRIPT, "--dry-run"], {
      encoding: "utf8",
      env: { ...process.env, HOME: dir, CLOUDFLARE_ACCOUNT_ID: "test", CLOUDFLARE_API_TOKEN: "test" },
    });
    const report = JSON.parse(r.stdout.slice(0, r.stdout.indexOf("\nOUTPUT ")));
    expect(report.cloudflare).toEqual([{ repo, file, crons: ["1 2 * * *"] }]);
    expect(r.stdout).toContain("1 Worker files read from origin, 0 not deployed");
    expect(report.cloudflare_error).toContain(`${other.repo}/${other.file}: origin not fetched`);
    expect(r.stderr).toContain("NAMED STOP [SWITCH_REPORT_PARTIAL]");
    expect(r.status).toBe(1);
  }, 60_000);
});
