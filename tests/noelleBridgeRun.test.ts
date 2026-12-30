import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { AddressInfo, Server as NetServer } from "node:net";
import { chromium, type Browser } from "playwright";
// @ts-expect-error plain .mjs
import { BRIDGE_VERBS, VERBS, handle, readSource, serve } from "../scripts/ops/noelle-broker.mjs";
// @ts-expect-error plain .mjs
import { send } from "../scripts/ops/noelle-broker-client.mjs";
// @ts-expect-error plain .mjs
import { browse, parseArgs } from "../scripts/ops/noelle-browse.mjs";
// @ts-expect-error plain .mjs
import { followOwn, ownHosts, ownProblem } from "../scripts/ops/lib/noelle-bridge-web.mjs";

/* A BRIDGE RUN OF NOELLE'S (Agent Bridge design 10): the run that reads what an outside agent wrote. It is held by
 * removing access: a verb green list at the broker, narrowed settings, and her own public sites only. Invented data. */
const ROOT = join(__dirname, "..");

function brokerDeps(source?: () => string) {
  const calls: { cmd: string; args: string[]; lane?: unknown }[] = [];
  let controls = 0;
  return {
    calls, controls: () => controls,
    ...(source ? { source } : {}),
    inbox: mkdtempSync(join(tmpdir(), "noelle-inbox-")), repo: "/repo", home: "/home/x", issued: () => null,
    count: () => 0, bump: () => {},
    control: async () => { controls++; return { state: "run", caps: {} }; },
    run: async (cmd: string, args: string[], o: { sourceLane?: unknown }) => { calls.push({ cmd, args, lane: o.sourceLane }); return { code: 0, out: "OUTPUT ok" }; },
    sourceLane: () => ({ lane: "open" }),
  };
}

describe("the broker's green list for a bridge run", () => {
  it("is these verbs, by name: nothing that opens a PR, pushes, sends, publishes, writes the brain or starts an agent", () => {
    expect([...BRIDGE_VERBS]).toEqual(["brain", "read", "draft", "search-console", "post-results", "browse"]);
    for (const v of BRIDGE_VERBS) expect(Object.hasOwn(VERBS, v), v).toBe(true);
  });

  it("refuses every other verb she has, before anything else is looked at, and with no source at all", async () => {
    const off = Object.keys(VERBS).filter((v) => !BRIDGE_VERBS.includes(v));
    expect(off).toEqual(expect.arrayContaining(["open-pr", "push-branch", "send", "publish", "brain-write", "web", "ship", "helper", "ledger"]));
    for (const source of [() => "agent_bridge", () => "anything", undefined]) {
      const d = brokerDeps(source);
      for (const verb of [...off, "no-such-verb"]) {
        const r = await handle({ argv: [verb] }, d);
        expect(r, verb).toMatchObject({ code: 2 });
        expect(r.out, verb).toContain("[BRIDGE_VERB]");
      }
      expect(d.calls).toEqual([]);
      expect(d.controls()).toBe(0);
    }
  });

  it("a listed verb runs: her model tasks on the private lanes, browse on her own sites only", async () => {
    const d = brokerDeps(() => "agent_bridge");
    const req = { argv: ["read", "summary", "keepmyproof", "TEST", "/x/source.md"], files: { "3": Buffer.from("TEST source").toString("base64") } };
    expect((await handle(req, d)).code).toBe(0);
    expect(d.calls.at(-1)!.lane).toBe("private");
    expect((await handle({ argv: ["browse", "keepmyproof", "https://keepmyproof.com/", "--scroll", "2"] }, d)).code).toBe(0);
    expect(d.calls.at(-1)!.args).toEqual(["scripts/ops/noelle-browse.mjs", "keepmyproof", "https://keepmyproof.com/", "--scroll", "2", "--own-only"]);
  });

  it("her own run is untouched: the same verbs, no added flag, the lane the source earns", async () => {
    const d = brokerDeps(() => "ordinary");
    await handle({ argv: ["read", "summary", "keepmyproof", "TEST", "/x/source.md"], files: { "3": "VEVTVA==" } }, d);
    expect(d.calls.at(-1)!.lane).toBe("open");
    await handle({ argv: ["browse", "keepmyproof", "https://rival.example.com/"] }, d);
    expect(d.calls.at(-1)!.args).toEqual(["scripts/ops/noelle-browse.mjs", "keepmyproof", "https://rival.example.com/"]);
    expect((await handle({ argv: ["brain-write"] }, d)).out).not.toContain("BRIDGE_VERB");
  });
});

describe("the run's source, on the guard side", () => {
  const guard = (body?: string) => {
    const dir = mkdtempSync(join(tmpdir(), "noelle-guard-"));
    if (body !== undefined) writeFileSync(join(dir, "run.json"), body);
    return dir;
  };

  it("is ordinary only when the record says exactly that; missing, unread or anything else is a bridge run", () => {
    expect(readSource(guard('{"source":"ordinary"}'))).toBe("ordinary");
    for (const body of [undefined, "", "not json", "{}", "null", '{"source":"Ordinary"}', '{"source":""}', '{"source":"agent_bridge"}']) {
      expect(readSource(guard(body)), String(body)).toBe("agent_bridge");
    }
  });

  it("is read once when the broker starts, so a record rewritten later never widens the run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nb-"));
    writeFileSync(join(dir, "run.json"), '{"source":"agent_bridge"}');
    const sock = join(dir, "b.sock");
    const server: NetServer = serve(sock, { NOELLE_GUARD_DIR: dir, NOELLE_BROKER_LOG: join(dir, "broker.log"), HOME: dir });
    await new Promise<void>((done) => server.once("listening", () => done()));
    try {
      writeFileSync(join(dir, "run.json"), '{"source":"ordinary"}');
      expect((await send(sock, { argv: ["ledger"] })).out).toContain("[BRIDGE_VERB]");
    } finally { server.close(); }
  });

  function prepare(extra: string[]) {
    const home = mkdtempSync(join(tmpdir(), "noelle-bridge-"));
    const work = join(home, ".boss-os/noelle/runs/2026-12-30-1000");
    const r = spawnSync("bash", ["-c", `source "${join(ROOT, "scripts/ops/lib/noelle-sandbox.sh")}"; noelle_prepare "$1" "$HOME/Work/noelle" "$2" noelle-test-1 "\${@:3}"`, "x", ROOT, work, ...extra],
      { encoding: "utf8", env: { ...process.env, HOME: home } });
    expect(r.status, r.stderr).toBe(0);
    const record = JSON.parse(readFileSync(join(home, ".boss-os/noelle/guard/run.json"), "utf8"));
    return { home, path: r.stdout, text: readFileSync(r.stdout, "utf8"), record };
  }

  it("noelle_prepare with no source records a bridge run and hands out the narrowed settings", () => {
    const { home, path, text, record } = prepare([]);
    expect(record.source).toBe("agent_bridge");
    expect(path).toBe(join(home, ".boss-os/noelle/bridge-settings.json"));
    expect(existsSync(join(home, ".boss-os/noelle/settings.json"))).toBe(false);
    const s = JSON.parse(text);
    expect(s.sandbox.enabled).toBe(true);
    expect(s.sandbox.network.allowedDomains).toEqual([]);
    expect(s.sandbox.filesystem.allowWrite).toEqual(["~/.boss-os/noelle/runs/2026-12-30-1000"]);
    expect(s.sandbox.filesystem.denyRead).toContain("~/");
    expect(s.sandbox.filesystem.allowRead.filter((p: string) => /Work|Brains|Library/.test(p))).toEqual([]);
    expect(s.permissions.allow).toEqual(["Read(~/.boss-os/noelle/runs/2026-12-30-1000/**)", "Edit(~/.boss-os/noelle/runs/2026-12-30-1000/**)", "Bash"]);
    expect(s.permissions.deny).toEqual(expect.arrayContaining(["Agent", "WebFetch", "WebSearch", "NotebookEdit", "Read(~/Work/noelle/**)", "Edit(~/Work/noelle/**)", "Read(~/Brains/**)"]));
    expect(s.env.NOELLE_HOME).toBe(join(home, ".boss-os/noelle/runs/2026-12-30-1000"));
    const commands = Object.values(s.hooks as Record<string, { hooks: { command: string }[] }[]>).flat().flatMap((g) => g.hooks.map((h) => h.command));
    expect(commands.length).toBeGreaterThan(0);
    for (const c of commands) expect(c).toMatch(/noelle-guard\.mjs|command-guard\.mjs/);
  });

  it("any word but \"ordinary\" is a bridge run too", () => {
    expect(prepare(["Ordinary"]).record.source).toBe("agent_bridge");
  });

  it("her own run gets her settings exactly as the template renders them, byte for byte", () => {
    const { home, path, text, record } = prepare(["ordinary"]);
    expect(record.source).toBe("ordinary");
    expect(path).toBe(join(home, ".boss-os/noelle/settings.json"));
    const template = readFileSync(join(ROOT, "scripts/ops/noelle-permissions.json"), "utf8");
    expect(text).toBe(template.replaceAll("__HOME__", home).replaceAll("__REPO__", ROOT).replaceAll("__RUN__", "2026-12-30-1000"));
  });
});

describe("browse in a bridge run: her own public sites, never a link an agent supplied", () => {
  const own = "https://keepmyproof.com/";

  it("her own live sites only, bare or www; client, friend, brokerage and West Peek sites are not hers to read here", () => {
    const hosts = ownHosts();
    expect(hosts.has("keepmyproof.com") && hosts.has("www.aplayermode.com") && hosts.has("porchandparty901.com")).toBe(true);
    for (const no of ["spryexecutiveos.com", "spryvc.com", "joinwestpeek.com", "westpeek.live", "topbarz.com", "rival.example.com"]) expect(hosts.has(no), no).toBe(false);
  });

  it("refuses everything that is not a plain https address on those sites", () => {
    expect(ownProblem(own)).toBeNull();
    for (const bad of [
      "https://rival.example.com/", "http://keepmyproof.com/", "https://keepmyproof.com.rival.example.com/", "https://sub.keepmyproof.com/",
      "https://keepmyproof.com/?x=1", "https://keepmyproof.com/?", "https://keepmyproof.com/#a", "https://user@keepmyproof.com/", "https://keepmyproof.com:8443/", "not an address", null,
    ]) expect(ownProblem(bad)?.refusal, String(bad)).toContain("[BRIDGE_BROWSE]");
  });

  it("a map that cannot be read refuses", () => {
    expect(ownProblem(own, { file: join(tmpdir(), "no-such-sites.json") })?.refusal).toContain("could not be read");
  });

  it("parseArgs holds --own-only to it, and takes no screenshot (the run could not open one)", () => {
    expect(parseArgs(["keepmyproof", own, "--own-only"])).toMatchObject({ ownOnly: true });
    expect(parseArgs(["keepmyproof", "https://rival.example.com/", "--own-only"]).refusal).toContain("[BRIDGE_BROWSE]");
    expect(parseArgs(["keepmyproof", own, "--screenshot", "--own-only"]).refusal).toContain("no screenshot");
  });

  /** A browser whose first load runs `navigate` through the route handler browse() installs. */
  function fakeChromium({ redirect, finalUrl = own }: { redirect?: string; finalUrl?: string }) {
    let handler: (route: unknown) => Promise<unknown> = async () => {};
    const gone: string[] = [];
    let followed = 0;
    const page = {
      on() {}, mainFrame: () => "main", url: () => finalUrl,
      async goto(address: string) {
        gone.push(address);
        let aborted = false;
        await handler({
          request: () => ({ url: () => address, method: () => "GET", isNavigationRequest: () => true, frame: () => "main" }),
          async fetch() { followed++; return { status: () => (redirect && gone.length === 1 ? 302 : 200), headers: () => ({ location: redirect }) }; },
          async fulfill() {}, async abort() { aborted = true; }, async continue() {},
        });
        if (aborted) throw new Error("net::ERR_FAILED");
        return { status: () => 200 };
      },
      async waitForLoadState() {}, async waitForTimeout() {}, mouse: { async wheel() {} },
      locator: () => ({ count: async () => 0 }), async evaluate() { return "TEST page text"; },
    };
    const context = { on() {}, async newPage() { return page; }, async route(_: string, h: typeof handler) { handler = h; } };
    return { chromium: { async launch() { return { async newContext() { return context; }, async close() {} }; } }, gone, followed: () => followed };
  }
  const read = (fake: ReturnType<typeof fakeChromium>, url = own) =>
    browse(["keepmyproof", url, "--own-only"], { chromium: fake.chromium, resolve: async () => [{ address: "93.184.216.34", family: 4 }] });

  it("a redirect off her sites is refused and never gone to; one on her sites is followed", async () => {
    const off = fakeChromium({ redirect: "https://rival.example.com/take" });
    const r = await read(off);
    expect(r.code).toBe(2);
    expect(r.out).toContain("[BRIDGE_BROWSE]");
    expect(off.gone).toEqual([own]);

    const on = fakeChromium({ redirect: "/pricing", finalUrl: "https://keepmyproof.com/pricing" });
    expect((await read(on)).code).toBe(0);
    expect(on.gone).toEqual([own, "https://keepmyproof.com/pricing"]);
    expect(on.followed()).toBe(2); // every top load is fetched with redirects off
  });

  it("the address the page ends on is judged by the same rule", async () => {
    const r = await read(fakeChromium({ finalUrl: "https://keepmyproof.com/?moved=1" }));
    expect(r.code).toBe(2);
    expect(r.out).toContain("[BRIDGE_BROWSE]");
  });

  /* The real thing in a real browser: two local servers stand in for her site and a stranger's. */
  describe("followOwn in Chromium", () => {
    const hits = { own: [] as string[], other: [] as string[] };
    let browser: Browser;
    let mine: Server, other: Server;
    let a = "", b = "";
    const origin = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    beforeAll(async () => {
      other = createServer((q, s) => { hits.other.push(q.url!); s.end("stranger"); });
      mine = createServer((q, s) => {
        hits.own.push(q.url!);
        if (q.url === "/go") { s.writeHead(302, { location: `${b}/secret` }); s.end(); return; }
        if (q.url === "/hop") { s.writeHead(302, { location: "/page" }); s.end(); return; }
        s.writeHead(200, { "content-type": "text/html" }); s.end("<p>TEST page</p>");
      });
      for (const s of [other, mine]) await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
      a = origin(mine); b = origin(other);
      browser = await chromium.launch();
    });
    afterAll(async () => { await browser?.close(); mine?.close(); other?.close(); });

    async function load(path: string) {
      const seen: { moved?: string; refused?: string } = {};
      const context = await browser.newContext();
      const page = await context.newPage();
      await context.route("**/*", (route) => followOwn(route, new URL(route.request().url()), {
        moved: (to: string) => { seen.moved = to; }, refuse: (r: string) => { seen.refused = r; },
        judge: (target: string) => (target.startsWith(`${a}/`) ? null : { refusal: "OFF" }),
      }));
      const text = await page.goto(`${a}${path}`).then(() => page.innerText("body"), () => null);
      await context.close();
      return { ...seen, text };
    }

    it("never contacts the server a redirect points off to", async () => {
      expect(await load("/go")).toEqual({ refused: "OFF", text: null });
      expect(hits.other).toEqual([]);
    });

    it("hands a redirect on her own site back to be gone to, and loads a plain page", async () => {
      expect(await load("/hop")).toEqual({ moved: `${a}/page`, text: null });
      expect(await load("/page")).toEqual({ text: "TEST page" });
    });
  });
});

