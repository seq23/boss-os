import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain .mjs
import { browse, parseArgs } from "../scripts/ops/noelle-browse.mjs";
// @ts-expect-error plain .mjs
import { hostAllowed, webLists, webProblem } from "../scripts/ops/lib/noelle-weblist.mjs";

/* Noelle's web reading list (26 Dec 2026, the agent-gaps plan s1): she reads a page only when its host is on the list,
 * in her WebFetch, her signed-out browser and anywhere that browser is sent; a refusal names the host.
 * Invented hosts only: rival.example.com is on the list through example.com, unlisted.example.net never is. */
const ROOT = join(__dirname, "..");
const pub = async () => [{ address: "93.184.216.34", family: 4 }];

/** The real PreToolUse hook, as Claude Code runs it: JSON on stdin, exit 2 refuses. */
function hook(tool_name: string, tool_input: unknown) {
  const home = mkdtempSync(join(tmpdir(), "nwl-"));
  return spawnSync(process.execPath, [join(ROOT, "scripts/ops/noelle-guard.mjs")],
    { input: JSON.stringify({ tool_name, tool_input, cwd: home }), encoding: "utf8", env: { ...process.env, HOME: home } });
}

/** A browser whose page is sent to `sent` while loading (through the route handler) and ends on `ends`. */
function chromium(o: { sent?: string; ends?: string }) {
  let handler: (route: any) => Promise<void> = async () => {};
  const aborted: string[] = [];
  const page: any = {
    on() {}, mainFrame: () => "main", url: () => o.ends ?? "https://rival.example.com/",
    async goto() {
      if (o.sent) {
        let stopped = false;
        await handler({
          request: () => ({ url: () => o.sent, isNavigationRequest: () => true, frame: () => "main", method: () => "GET" }),
          async abort() { stopped = true; aborted.push(o.sent!); }, async continue() {},
        });
        if (stopped) throw new Error("net::ERR_FAILED");
      }
      return { status: () => 200 };
    },
    async waitForLoadState() {}, async waitForTimeout() {}, mouse: { async wheel() {} },
    locator: () => ({ count: async () => 0 }),
    async evaluate() { return "Words from the page"; },
    async screenshot() { return Buffer.from("png"); },
  };
  const context: any = { on() {}, async newPage() { return page; }, async route(_: string, h: typeof handler) { handler = h; } };
  return { aborted, chromium: { async launch() { return { async newContext() { return context; }, async close() {} }; } } };
}

describe("her web reading list: the hook on her real tools", () => {
  it("WebFetch of an unlisted page is refused by name; a listed one passes", () => {
    const no = hook("WebFetch", { url: "https://unlisted.example.net/pricing" });
    expect(no.status).toBe(2);
    expect(no.stderr).toMatch(/NAMED STOP \[WEB_DOMAIN\] unlisted\.example\.net is not on your web reading list/);
    expect(hook("WebFetch", { url: "https://rival.example.com/pricing" }).status).toBe(0);
  });

  it("WebSearch is open, but a search pointed at an unlisted domain is refused", () => {
    expect(hook("WebSearch", { query: "planners" }).status).toBe(0);
    expect(hook("WebSearch", { query: "planners", allowed_domains: ["example.com"] }).status).toBe(0);
    const no = hook("WebSearch", { query: "planners", allowed_domains: ["example.com", "unlisted.example.net"] });
    expect(no.status).toBe(2);
    expect(no.stderr).toMatch(/WEB_DOMAIN\] unlisted\.example\.net/);
  });
});

describe("her web reading list: how a host is judged", () => {
  it("a listed domain covers its subdomains, never a lookalike", () => {
    const lists = { web: ["example.com"], own: ["*.pages.example.dev"] };
    for (const h of ["example.com", "www.example.com", "EXAMPLE.com.", "a.pages.example.dev"]) expect(hostAllowed(h, lists), h).toBe(true);
    for (const h of ["notexample.com", "example.com.unlisted.example.net", "pages.example.dev", ""]) expect(hostAllowed(h, lists), h).toBe(false);
  });

  it("the shipped list holds her own sites and the research sources, and is not open to any host", () => {
    const { web, own } = webLists();
    expect(web.length).toBeGreaterThan(20);
    expect(own.length).toBeGreaterThan(5);
    expect(web.filter((d: string) => !d.includes("."))).toEqual([]);
  });

  it("an unreadable or empty list refuses (never a pass), and so does an address that is not one", () => {
    const dir = mkdtempSync(join(tmpdir(), "nwl-"));
    const empty = join(dir, "empty.json");
    writeFileSync(empty, JSON.stringify({ _webDomains: [], sandbox: { network: { allowedDomains: ["example.com"] } } }));
    for (const file of [join(dir, "missing.json"), empty]) {
      expect(webProblem("https://rival.example.com/", { file })).toMatchObject({ stop: "WEB_DOMAIN", why: expect.stringMatching(/could not be read/) });
    }
    expect(webProblem("")).toMatchObject({ stop: "WEB_DOMAIN" });
  });
});

describe("her web reading list: her signed-out browser", () => {
  it("an unlisted page is refused before a browser opens", async () => {
    expect(parseArgs(["a-player-mode", "https://unlisted.example.net/"])).toMatchObject({ refusal: expect.stringMatching(/WEB_DOMAIN\] unlisted\.example\.net/) });
    let launched = false;
    const r = await browse(["a-player-mode", "https://unlisted.example.net/"], { resolve: pub, chromium: { async launch() { launched = true; throw new Error("opened"); } } });
    expect(r.code).toBe(2);
    expect(launched).toBe(false);
  });

  it("a page that sends the browser to an unlisted host is stopped, and nothing is read", async () => {
    const f = chromium({ sent: "https://unlisted.example.net/landing" });
    const r = await browse(["a-player-mode", "https://rival.example.com/"], { resolve: pub, chromium: f.chromium });
    expect(f.aborted).toEqual(["https://unlisted.example.net/landing"]);
    expect(r).toMatchObject({ code: 2, out: expect.stringMatching(/WEB_DOMAIN\] unlisted\.example\.net/) });
    expect(r.out).not.toMatch(/Words from the page/);
  });

  it("a server redirect the route handler never sees is judged on the address the page ended on", async () => {
    const r = await browse(["a-player-mode", "https://rival.example.com/"], { resolve: pub, chromium: chromium({ ends: "https://unlisted.example.net/after" }).chromium });
    expect(r).toMatchObject({ code: 2, out: expect.stringMatching(/WEB_DOMAIN\] unlisted\.example\.net/) });
    expect(r.out).not.toMatch(/Words from the page/);
  });
});
