/**
 * The main-page check inside the real watch script (FEATURE_RULES: Search watch), with only the network
 * replaced (tests/fixtures/searchWatch/fake-net.mjs): what it prints, files and keeps, and its named stops.
 */
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { sellingSites } from "../src/shared/boss/searchWatch/mainPages.mjs";

const KEY = JSON.stringify({
  client_email: "watch@invented.example",
  private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }),
});
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function watch({ args = [] as string[], mode = "ok", key = KEY, seed = null as object | null } = {}) {
  const home = mkdtempSync(join(tmpdir(), "watch-"));
  made.push(home);
  if (seed) {
    mkdirSync(join(home, "state"));
    writeFileSync(join(home, "state", "pages.json"), JSON.stringify(seed));
  }
  const net = pathToFileURL(join(process.cwd(), "tests/fixtures/searchWatch/fake-net.mjs")).href;
  const log = join(home, "net.log");
  // Only these: no real key, passcode or origin can reach the run or the children it starts.
  const env = {
    PATH: process.env.PATH ?? "", HOME: home, NODE_OPTIONS: `--import ${net}`, FAKE_NET: mode, FAKE_NET_LOG: log,
    GSC_SERVICE_ACCOUNT_JSON: key, BOSS_OS_ORIGIN: "https://boss.invalid", BOSS_PASSCODE: "invented",
  };
  const r = spawnSync(process.execPath, ["scripts/ops/search-watch.mjs", "--state", join(home, "state"), ...args], { env, encoding: "utf8", timeout: 120_000 });
  return {
    status: r.status,
    out: `${r.stdout}${r.stderr}`,
    net: existsSync(log) ? readFileSync(log, "utf8") : "",
    pages: existsSync(join(home, "state", "pages.json")) ? JSON.parse(readFileSync(join(home, "state", "pages.json"), "utf8")) : null,
  };
}

describe("the watch's main-page check", () => {
  it("shows each page and what it would file on a dry run, writing nothing", () => {
    const r = watch();
    expect(r.out).toContain("SITE keepmyproof.com: 1 listed, 1 missing, 0 under 21 days, 0 not checked");
    expect(r.out).toContain("MISSING      https://keepmyproof.com/pricing (URL is unknown to Google; live since 2025-01-01 or earlier)");
    expect(r.out).toContain("WOULD FILE Google does not list 1 main page on keepmyproof.com: /pricing.");
    expect(r.out).toContain("WOULD OPEN CARD Google does not list main pages on keepmyproof.com");
    expect(r.out).toContain("WOULD SAY Google does not list some main pages on keepmyproof.com (1).");
    expect(r.out).toContain("2 of 2 pages answered by Google");
    expect(r.out).not.toContain("NAMED STOP");
    expect(r.out.trim().split("\n").at(-1)).toMatch(/^OUTPUT \d+ properties judged/);
    expect(r.net).not.toContain("boss ");
    expect(r.pages).toBeNull();
    expect(r.status).toBe(0);
  });

  it("files the finding, opens the repair card and keeps the week on a real run, logging no page", () => {
    const r = watch({ args: ["--act"] });
    expect(r.net).toContain("boss /api/boss/search-watch/pages raise");
    expect(r.net).toContain("boss /api/boss/tasks");
    expect(r.pages.sites["keepmyproof.com"].missing).toEqual([{ url: "https://keepmyproof.com/pricing", words: "URL is unknown to Google" }]);
    expect(r.out).not.toContain("/pricing");
    expect(r.status).toBe(0);
  });

  it("ends in a named stop when Google answers about no page, filing nothing", () => {
    const r = watch({ args: ["--act"], mode: "inspect-down" });
    expect(r.out).toContain("NAMED STOP [PAGES_NOT_READ] Google answered about none of 2 pages");
    expect(r.net).toContain("inspect ");
    expect(r.net).not.toContain("search-watch/pages");
    expect(r.net).not.toContain("boss /api/boss/tasks");
    expect(r.status).toBe(2);
  });

  it("ends in a named stop when sites were due and Google was asked about no page", () => {
    const r = watch({ args: ["--act"], mode: "home-down" });
    expect(r.out).toMatch(/NAMED STOP \[PAGES_NOT_READ\] \d+ sites were due and Google was asked about no page/);
    expect(r.net).not.toContain("inspect ");
    expect(r.net).not.toContain("search-watch/pages");
    expect(r.status).toBe(2);
  });

  it("stays green and says it once when one site cannot be read after the others were checked this week", () => {
    const checked = { week: "2026-12-28", checked: "2026-12-28", listed: [], missing: [], seen: {}, opened: null, told: [], carded: [] };
    const sites = Object.fromEntries(sellingSites().filter((d) => d !== "keepmyproof.com").map((d) => [d, checked]));
    const seed = { version: 1, sites, outageSince: null, line: null };
    const tue = watch({ args: ["--act", "--today", "2026-12-29"], mode: "home-down", seed });
    expect(tue.out).not.toContain("NAMED STOP");
    expect(tue.status).toBe(0);
    expect(tue.pages.line.text).toBe("Main pages could not be checked today on keepmyproof.com (the home page answered 500). Each is tried again daily.");
    const wed = watch({ args: ["--act", "--today", "2026-12-30"], mode: "home-down", seed: tue.pages });
    expect(wed.status).toBe(0);
    expect(wed.pages.line).toBeNull();
  });

  it("ends in a named stop with no Google key, asking and filing nothing", () => {
    const r = watch({ args: ["--act"], key: "" });
    expect(r.out).toContain("NAMED STOP [GSC_NOT_READ]");
    expect(r.net).toBe("");
    expect(r.pages).toBeNull();
    expect(r.status).toBe(2);
  });
});
