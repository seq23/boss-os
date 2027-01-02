/**
 * NOELLE'S BROKER BEHIND ONE SOCKET (29 Nov 2026, the owner's approved plan, step 4; the hostile review's F2 and F9).
 * What she types never runs outside her sandbox: her client sends {argv, files}; the broker passes arguments to node as
 * an argv array, files as their bytes in an inbox only it can touch, and asks Simone's control first (fail closed).
 * Each test is red without its fix (the PR's Mutation proof).
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain .mjs
import { VERBS, MAX_REQUESTS, shapeProblem, handle, plan, parseControl, listen, RECEIPT_VERBS, PNP_STUDIO_ORIGIN, callPnpStudio, cleanEnv } from "../scripts/ops/noelle-broker.mjs";
// @ts-expect-error plain .mjs
import { FILE_ARGS, request, send } from "../scripts/ops/noelle-broker-client.mjs";
// @ts-expect-error plain .mjs
import { HER_REPOS, REPO_BUSINESS } from "../scripts/ops/noelle-guard.mjs";
import { cmdCard } from "../scripts/ops/noelle.mjs";
import { readControl, applyControl, DEFAULT_CONTROL } from "../src/shared/boss/growth/noelleControl.mjs";

type Call = { cmd: string; args: string[]; cwd?: string; fileRoots?: string | null; files?: Record<string, string>; playbook?: string };
/** This wake's issued versions (guard/playbooks.json): approvalprep live, keepmyproof held on the map. */
const AP = "pb:approvalprep:0123456789ab";
const ISSUED = { runId: "r", playbooks: { approvalprep: { version: AP, held: false }, keepmyproof: { version: "pb:keepmyproof:ba9876543210", held: true } } };
const RCPT = ["--playbook", AP];
function deps(control: { state: string; caps?: Record<string, number> } = { state: "run" }, answer = { code: 0, out: "OUTPUT ok" }) {
  const inbox = mkdtempSync(join(tmpdir(), "noelle-inbox-"));
  const calls: Call[] = [];
  const counts = new Map<string, number>();
  return {
    calls, inbox, source: () => "ordinary", repo: "/repo", home: "/home/x", issued: () => ISSUED as unknown, mode: { weekly: false, receipts: true }, // the daily path (switched off 5 Dec 2026) under test
    count: (v?: string) => (v ? (counts.get(v) ?? 0) : [...counts.values()].reduce((a, b) => a + b, 0)),
    bump: (v: string) => { counts.set(v, (counts.get(v) ?? 0) + 1); },
    control: async () => ({ caps: {}, ...control }),
    run: async (cmd: string, args: string[], o: { cwd?: string; fileRoots?: string | null; playbook?: string }) => {
      const files: Record<string, string> = {};
      if (o.fileRoots) for (const a of args) if (a.startsWith(o.fileRoots)) files[a] = readFileSync(a, "utf8");
      calls.push({ cmd, args, cwd: o.cwd, fileRoots: o.fileRoots, files, playbook: o.playbook });
      return answer;
    },
  };
}
const b64 = (t: string) => Buffer.from(t).toString("base64");

describe("the shape, before anything runs", () => {
  it("only her verbs, with their exact argument counts", async () => {
    for (const argv of [["merge", "x"], ["api", "repos/seq23/x"], ["vault:run"], ["secret"], ["push-branch", "x"], ["search-console", "a", "b", "submit-sitemap"],
      ["post-results", "a", "b", "delete"], ["get_serp_results", "gift wrapping"], [], ["brain"]]) {
      const d = deps();
      const r = await handle({ argv, files: {} }, d);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(d.calls).toEqual([]);
    }
    expect(shapeProblem({ argv: ["get_serp_results", "x"] })).toMatch(/^usage: noelle-tool /);
  });
  it("land-after takes only <pr> --task noelle-<job> --repo seq23/<repo>", () => {
    for (const a of [["12", "--task", "noelle-x", "--repo", "seq23/x", "--then"], ["12", "--task", "x", "--repo", "seq23/x"], ["12", "--task", "noelle-x", "--repo", "other/x"],
      ["1; rm -rf ~", "--task", "noelle-x", "--repo", "seq23/x"], ["12", "--owner=yes", "noelle-x", "--repo", "seq23/x"]]) {
      expect(shapeProblem({ argv: ["land-after", ...a] }), a.join(" ")).toMatch(/LAND_SHAPE|BROKER_ARGS/);
    }
    expect(shapeProblem({ argv: ["land-after", "12", "--task", "noelle-x", "--repo", "seq23/peace-be-still"] })).toBe(null);
  });
  it("a NUL, a non-string or an oversized argument is refused", () => {
    expect(shapeProblem({ argv: ["brain", "spry\0x"] })).toMatch(/BROKER_ARGS/);
    expect(shapeProblem({ argv: ["brain", 7] })).toMatch(/BROKER_ARGS/);
    expect(shapeProblem({ argv: ["brain", "x".repeat(20_001)] })).toMatch(/BROKER_ARGS/);
    expect(shapeProblem(null)).toMatch(/BROKER_SHAPE/);
  });
  it("the client reads the same file arguments the broker expects", () => {
    const fromVerbs = Object.fromEntries(Object.entries(VERBS).filter(([, v]: [string, any]) => v.files).map(([k, v]: [string, any]) => [k, v.files]));
    expect(FILE_ARGS).toEqual(fromVerbs);
  });
});

describe("nothing she types runs as a shell (F2)", () => {
  it("$(…), backticks, ; and < arrive as literal argv for node, never through a shell", async () => {
    const d = deps();
    const evil = ['$(security find-generic-password -s gh:github.com -w)', "`id`", "x; rm -rf ~", "< /etc/passwd"];
    await handle({ argv: ["notice", "approvalprep", ...evil.slice(0, 3), ...RCPT], files: {} }, d);
    await handle({ argv: ["brain", evil[3]!], files: {} }, d);
    expect(d.calls).toHaveLength(2);
    const c = d.calls[0]!;
    expect(c.cmd).toBe("npm");
    expect(c.args).toEqual(["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle.mjs", "notice", "approvalprep", ...evil.slice(0, 3)]);
    expect(d.calls[1]!.args.at(-1)).toBe(evil[3]);
    expect(plan("open-pr", ["a", "b", "c", "d"], { repo: "/r" })).toEqual(["npm", ["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-github.mjs", "open-pr", "a", "b", "c", "d"], "/r"]);
  });
});

describe("card verbs (tail_powers)", () => {
  it("card reaches noelle.mjs with her file's bytes", async () => {
    const d = deps();
    await handle({ argv: ["card", "close_card", "/Users/x/Work/noelle/card.json"], files: { "1": b64('{"id":"tsk_1","reason":"TEST"}') } }, d);
    const c = d.calls[0]!;
    expect(c.args.slice(0, -1)).toEqual(["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle.mjs", "card", "close_card"]);
    expect(c.files![c.args.at(-1)!]).toBe('{"id":"tsk_1","reason":"TEST"}');
  });

  it("a refusal or an unreadable answer is a NAMED STOP, never done", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "card-")), "c.json");
    writeFileSync(file, '{"id":"tsk_1","reason":"TEST"}');
    const sent: unknown[] = [];
    const call = (answer: unknown) => async (...a: unknown[]) => { sent.push(a); return answer; };
    const env = { NOELLE_RUN_ID: "noelle-2026-12-25-0900-1" };
    await expect(cmdCard("close_card", file, { call: call({ ok: false, code: "CARD_NOT_FOUND" }), env })).rejects.toThrow(/NAMED STOP \[CARD_NOT_FOUND\].*nothing changed/);
    await expect(cmdCard("close_card", file, { call: call(undefined), env })).rejects.toThrow(/NAMED STOP \[CARD_UNREAD\]/);
    expect(sent[0]).toEqual(["POST", "/card", { run: env.NOELLE_RUN_ID, tool: "close_card", task: { id: "tsk_1", reason: "TEST" } }]);
  });
});

describe("her calendar and adding to live data (f71t6a)", () => {
  it("once a run has read the calendar, every later source is private", async () => {
    const d = deps(); const lanes: (string | undefined)[] = []; const run = d.run;
    d.run = async (cmd, args, o: any) => { if (o.sourceLane) lanes.push(o.sourceLane); return run(cmd, args, o); };
    (d as any).sourceLane = () => ({ lane: "open" });
    const read = () => handle({ argv: ["read", "summary", "keepmyproof", "TEST", "/x/source.md"], files: { "3": b64("TEST source") } }, d);
    await read();
    await handle({ argv: ["data", "calendar_agenda", "/x/a.json"], files: { "1": b64('{"from":"2026-12-28T00:00:00-06:00","to":"2026-12-29T00:00:00-06:00"}') } }, d);
    await read();
    expect(d.calls[1]!.args).toContain("calendar_agenda");
    expect(lanes).toEqual(["open", "private"]);
  });
});

describe("files travel as bytes, never as her paths (F9)", () => {
  it("open-pr's body reaches the verb as the broker's own copy in its inbox, and the copy is gone after", async () => {
    const d = deps();
    await handle({ argv: ["open-pr", "search-loop", "noelle/x", "TEST", "/Users/x/Work/noelle/body.md", ...RCPT], files: { "3": b64("TEST body\n") } }, d);
    const c = d.calls[0]!;
    const path = c.args[c.args.length - 1]!;
    expect(path.startsWith(d.inbox)).toBe(true);
    expect(c.fileRoots && path.startsWith(c.fileRoots)).toBe(true);
    expect(c.files![path]).toBe("TEST body\n");
    expect(c.args).not.toContain("/Users/x/Work/noelle/body.md");
    expect(existsSync(path)).toBe(false);
  });
  it("a missing or oversized file is refused before anything runs", async () => {
    const d = deps();
    expect((await handle({ argv: ["backlinks", "approvalprep", "x.json", ...RCPT], files: {} }, d)).out).toMatch(/BROKER_FILE/);
    expect((await handle({ argv: ["backlinks", "approvalprep", "x.json", ...RCPT], files: { "1": b64("x".repeat(200_001)) } }, d)).out).toMatch(/BROKER_FILE/);
    expect(d.calls).toEqual([]);
  });
  it("the client reads her file once, itself; a link she swaps in later reaches nothing outside", () => {
    const home = mkdtempSync(join(tmpdir(), "noelle-client-"));
    writeFileSync(join(home, "body.md"), "mine\n");
    const req = request(["open-pr", "search-loop", "noelle/x", "t", "body.md"], home);
    expect(Buffer.from(req.files["3"], "base64").toString()).toBe("mine\n");
    // what the broker gets is those bytes: replacing the file with a link afterwards changes nothing it reads
    symlinkSync("/etc/hosts", join(home, "later.md"));
    expect(req.argv[4]).toBe("body.md");
  });
});

describe("Simone's control comes first, and fails closed (F6)", () => {
  it.each(["paused", "stopped", "unread"])("%s: nothing runs", async (state) => {
    const d = deps({ state });
    const r = await handle({ argv: ["push-branch", "search-loop", "noelle/x"], files: {} }, d);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(state === "unread" ? /NOELLE_CONTROL_UNREAD/ : /NOELLE_PAUSED/);
    expect(d.calls).toEqual([]);
  });
  it("reads CONTROL lines strictly: anything else is unread", () => {
    expect(parseControl("CONTROL run caps={}")).toEqual({ state: "run", caps: {} });
    expect(parseControl("x\nCONTROL paused caps={\"prsPerRun\":1}\n")).toEqual({ state: "paused", caps: { prsPerRun: 1 } });
    for (const o of ["", "CONTROL go", "NAMED STOP [BOSS_REFUSED]", "CONTROL run caps={bad", "control run"]) expect(parseControl(o).state, o).toBe("unread");
  });
  it("her caps only lower the broker's: requests and PRs", async () => {
    const d = deps({ state: "run", caps: { requestsPerRun: 2, prsPerRun: 1 } });
    const pr = { argv: ["open-pr", "search-loop", "noelle/x", "t", "b.md", ...RCPT], files: { "3": b64("b") } };
    expect((await handle(pr, d)).code).toBe(0);
    expect((await handle(pr, d)).out).toMatch(/PR_CAP/);
    expect((await handle({ argv: ["brain", "spry"], files: {} }, d)).code).toBe(0);
    expect((await handle({ argv: ["brain", "spry"], files: {} }, d)).out).toMatch(/BROKER_CAP/);
    const big = deps();
    for (let i = 0; i < MAX_REQUESTS; i++) await handle({ argv: ["brain", "spry"], files: {} }, big);
    expect((await handle({ argv: ["brain", "spry"], files: {} }, big)).out).toMatch(/BROKER_CAP/);
  });
  it("only Sequoia turns her on: Simone is refused from stopped, paused, unreadable or no switch, and a note alone never does it", () => {
    const at = (state: string) => JSON.stringify({ state, redirect: "", caps: {} });
    for (const current of [at("stopped"), at("paused"), "not json", null]) {
      expect(applyControl(current, { state: "run" }, "simone").error, String(current)).toBe("ONLY_SEQUOIA_TURNS_HER_ON");
      expect(applyControl(current, { state: "run" }, "owner").value?.state).toBe("run");
    }
    expect(applyControl(null, { redirect: "focus on P&P" }, "simone").value?.state).toBe("stopped");
    expect(applyControl(at("stopped"), { redirect: "a note" }, "simone").value?.state).toBe("stopped");
    expect(applyControl(at("run"), { caps: { prsPerRun: 1 } }, "simone").value?.state).toBe("run");
  });

  it("applyControl: only run, paused, stopped; caps only within the broker's own; nothing else accepted", () => {
    expect(readControl(null)).toEqual({ ...DEFAULT_CONTROL });
    expect(readControl("").state, "no switch is off").toBe("stopped");
    expect(readControl("not json").state).toBe("stopped");
    expect(readControl('{"state":"open"}').state).toBe("stopped");
    expect(applyControl(null, { state: "paused", redirect: "  focus on P&P  " }, "simone", 5).value).toEqual({ state: "paused", redirect: "focus on P&P", caps: {}, by: "simone", at: 5 });
    for (const bad of [{ state: "unlimited" }, { caps: { prsPerRun: 301 } }, { caps: { requestsPerRun: 301 } }, { caps: { hosts: 1 } }, { walls: "open" }, { redirect: "x".repeat(4001) }, null, []]) {
      expect(applyControl(null, bad, "simone").error, JSON.stringify(bad)).toBeTruthy();
    }
  });
});

describe("land-after", () => {
  const LAND = ["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-ship.mjs", "land", "peace-be-still", "12", "noelle-pbs"];
  const ask = ["land-after", "12", "--task", "noelle-pbs", "--repo", "seq23/peace-be-still"];
  it("runs only the judge verb, which starts ~/bin/land-after itself", async () => {
    const d = deps();
    await handle({ argv: ask, files: {} }, d);
    expect(d.calls.map((c) => [c.cmd, c.args])).toEqual([["npm", LAND]]);
  });
  it("a refusal is what she reads, and nothing else runs", async () => {
    const d = deps({ state: "run" }, { code: 2, out: "NAMED STOP [LAND_NOT_HER_PR]" });
    const r = await handle({ argv: ask, files: {} }, d);
    expect(r.out).toMatch(/LAND_NOT_HER_PR/);
    expect(d.calls).toHaveLength(1);
  });
});

describe("over a real socket, client to broker", () => {
  let server: any = null;
  afterEach(() => { server?.close(); server = null; });
  it("one request, one answer; a broker that is down is BROKER_DOWN, never success", async () => {
    const dir = mkdtempSync("/tmp/nb-"); // short: a socket path has a 104-byte limit
    const sock = join(dir, "s.sock");
    const d = deps({ state: "run" }, { code: 0, out: "OUTPUT brain spry read" });
    server = listen(sock, { ...d, exitOnSignal: false });
    await new Promise((r) => server.on("listening", r));
    expect(await send(sock, request(["brain", "spry"]))).toEqual({ code: 0, out: "OUTPUT brain spry read" });
    expect(d.calls[0]!.args.slice(-2)).toEqual(["brain", "spry"]);
    server.close(); server = null;
    const down = await send(join(dir, "none.sock"), request(["brain", "spry"]));
    expect(down.code).toBe(3);
    expect(down.out).toMatch(/NAMED STOP \[BROKER_DOWN\]/);
    mkdirSync(join(dir, "x"));
  });
});

describe("version receipts: every outward act carries the playbook version issued at this wake (Noelle phase 3, step 4)", () => {
  const bet = (o: Record<string, unknown>) => ({ "0": b64(JSON.stringify(o)) });
  it("an act with this wake's live version runs, with the receipt stripped and handed on as NOELLE_PLAYBOOK", async () => {
    const d = deps();
    const r = await handle({ argv: ["ledger", "approvalprep", "pinterest", "post", "pin-1", ...RCPT], files: {} }, d);
    expect(r.code).toBe(0);
    expect(d.calls[0]!.args.slice(-5)).toEqual(["ledger", "approvalprep", "pinterest", "post", "pin-1"]);
    expect(d.calls[0]!.playbook).toBe(AP);
    expect((await handle({ argv: ["bet", "b.json", ...RCPT], files: bet({ action: "open", business: "approvalprep", playbook: AP }) }, d)).code).toBe(0);
    expect((await handle({ argv: ["threads-post", ...RCPT], files: {} }, d)).code).toBe(0);
    expect(d.calls).toHaveLength(3);
  });
  it("refuses, and runs nothing, on a missing, malformed, unissued, held, other-business or unread receipt", async () => {
    const d = deps();
    const cases: [string[], Record<string, string>, RegExp][] = [
      [["notice", "approvalprep", "w", "x", "https://a.b"], {}, /PLAYBOOK_RECEIPT.*--playbook/],
      [["notice", "approvalprep", "w", "x", "https://a.b", "--playbook", "pb:approvalprep:XYZ"], {}, /PLAYBOOK_RECEIPT.*pb:<business>/],
      [["notice", "approvalprep", "w", "x", "https://a.b", "--playbook", "pb:approvalprep:000000000000"], {}, /PLAYBOOK_RECEIPT.*not issued/],
      [["notice", "dream-wedding", "w", "x", "https://a.b", "--playbook", "pb:dream-wedding:0123456789ab"], {}, /PLAYBOOK_RECEIPT.*not issued/],
      [["notice", "keepmyproof", "w", "x", "https://a.b", "--playbook", "pb:keepmyproof:ba9876543210"], {}, /PLAYBOOK_HELD/],
      [["notice", "dream-wedding", "w", "x", "https://a.b", ...RCPT], {}, /PLAYBOOK_RECEIPT.*approvalprep's/],
      [["backlinks", "dream-wedding", "x.json", ...RCPT], { "1": b64("[]") }, /PLAYBOOK_RECEIPT.*approvalprep's/],
      [["bet", "b.json", ...RCPT], bet({ action: "open", business: "dream-wedding", playbook: AP }), /PLAYBOOK_RECEIPT.*bet opens/],
      [["bet", "b.json", ...RCPT], bet({ action: "judge", id: "x", playbook: "pb:approvalprep:000000000000" }), /PLAYBOOK_RECEIPT.*same version/],
      [["open-pr", "search-loop", "noelle/x", "t", "b.md"], { "3": b64("b") }, /PLAYBOOK_RECEIPT/],
      // the #707 review's note: an open-pr is tied to the receipt's business (REPO_BUSINESS), never any repo of hers
      [["open-pr", "keepmyproof", "noelle/x", "t", "b.md", ...RCPT], { "3": b64("b") }, /PLAYBOOK_RECEIPT.*approvalprep's, but keepmyproof is keepmyproof's repo/],
      [["open-pr", "hicks-consulting-canonical", "noelle/x", "t", "b.md", ...RCPT], { "3": b64("b") }, /PLAYBOOK_RECEIPT.*hicks's repo/],
      [["open-pr", "boss-os", "noelle/x", "t", "b.md", ...RCPT], { "3": b64("b") }, /PLAYBOOK_RECEIPT.*no business's repo/],
    ];
    for (const [argv, files, want] of cases) expect((await handle({ argv, files }, d)).out, argv.join(" ")).toMatch(want);
    const unread = { ...deps(), issued: () => null };
    expect((await handle({ argv: ["notice", "approvalprep", "w", "x", "https://a.b", ...RCPT], files: {} }, unread)).out).toMatch(/PLAYBOOK_RECEIPT.*fail closed/);
    expect(d.calls).toHaveLength(0);
    expect(unread.calls).toHaveLength(0);
  });
  it("open-pr runs on the receipt's own repo, and on the shared Search Loop engine for any live business", async () => {
    const d = deps();
    expect((await handle({ argv: ["open-pr", "approvalprep", "noelle/x", "t", "b.md", ...RCPT], files: { "3": b64("b") } }, d)).code).toBe(0);
    expect((await handle({ argv: ["open-pr", "search-loop", "noelle/x", "t", "b.md", ...RCPT], files: { "3": b64("b") } }, d)).code).toBe(0);
    expect(d.calls.map((c) => c.args[c.args.indexOf("open-pr") + 1])).toEqual(["approvalprep", "search-loop"]);
  });
  it("every repo she may open a PR on has its business named", () => {
    expect(Object.keys(REPO_BUSINESS).sort()).toEqual([...HER_REPOS].sort());
  });
  it("reads that act on nothing outward need no receipt", async () => {
    const d = deps();
    expect((await handle({ argv: ["brain", "spry"], files: {} }, d)).code).toBe(0);
    expect(d.calls[0]!.playbook).toBeUndefined();
    expect(RECEIPT_VERBS).toEqual(["notice", "ledger", "bet", "backlinks", "open-pr", "threads-post"]);
  });
});

describe("pnp-studio broker verb (8 Dec 2026: full P&P Studio ownership)", () => {
  const VALID_TOKEN = "pnp_live_token_abcdefghijklmnopqrstuvwxyz123456";

  it("routes valid GET/POST/PATCH/DELETE /api/... calls through vault:run to noelle-pnp-studio.mjs", async () => {
    const d = deps();
    expect((await handle({ argv: ["pnp-studio", "GET", "/api/packs"], files: {} }, d)).code).toBe(0);
    expect((await handle({ argv: ["pnp-studio", "POST", "/api/packs/make", '{"title":"Spring Porch"}'], files: {} }, d)).code).toBe(0);
    expect((await handle({ argv: ["pnp-studio", "PATCH", "/api/posts/12", '{"caption":"Fresh porch"}'], files: {} }, d)).code).toBe(0);
    expect((await handle({ argv: ["pnp-studio", "DELETE", "/api/posts/12"], files: {} }, d)).code).toBe(0);
    expect(d.calls).toHaveLength(4);
    expect(d.calls[0]!.cmd).toBe("npm");
    expect(d.calls[0]!.args).toEqual(["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-pnp-studio.mjs", "GET", "/api/packs"]);
    expect(d.calls[1]!.args).toEqual(["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-pnp-studio.mjs", "POST", "/api/packs/make", '{"title":"Spring Porch"}']);
  });

  it("refuses /api/auth/*, path traversal, foreign hosts, non-/api paths, bad methods, and bad JSON before anything runs", async () => {
    const d = deps();
    const badCalls = [
      ["pnp-studio", "GET", "/api/auth"],
      ["pnp-studio", "POST", "/api/auth/login", '{"user":"a"}'],
      ["pnp-studio", "GET", "/api/AUTH/session"],
      ["pnp-studio", "GET", "/api/../admin"],
      ["pnp-studio", "GET", "/api/packs/../../secret"],
      ["pnp-studio", "GET", "/api/%2e%2e/secret"],
      ["pnp-studio", "GET", "/api/%2E%2E/auth/token"],
      ["pnp-studio", "GET", "https://sheila.spryexecutiveos.com/api/packs"],
      ["pnp-studio", "GET", "https://mercedes.spryexecutiveos.com/api/packs"],
      ["pnp-studio", "GET", "//hadiyahstudio.seq-taylor.workers.dev/api/packs"],
      ["pnp-studio", "GET", "/admin/packs"],
      ["pnp-studio", "PUT", "/api/packs/1", "{}"],
      ["pnp-studio", "GET", "/api/packs", '{"body":"nope"}'],
      ["pnp-studio", "POST", "/api/packs", "{not-json"],
    ];
    for (const argv of badCalls) {
      const r = await handle({ argv, files: {} }, d);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.out, argv.join(" ")).toMatch(/PNP_STUDIO_REFUSED/);
    }
    expect(d.calls).toEqual([]);
  });

  it("attaches Authorization: Bearer ONLY to pnpstudio.spryexecutiveos.com, fails closed on missing/short token, and never leaks the token", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ ok: true, echo: VALID_TOKEN }), { status: 200 });
    };

    // Missing or short token fails closed without calling fetch
    for (const badEnv of [{}, { NOELLE_STUDIO_TOKEN: "" }, { NOELLE_STUDIO_TOKEN: "short-token-31-chars-1234567890" }]) {
      const r = await callPnpStudio({ method: "GET", path: "/api/packs" }, { env: badEnv, fetchImpl: fakeFetch });
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/PNP_STUDIO_NO_TOKEN/);
    }
    expect(seen).toHaveLength(0);

    // Valid token sends Authorization: Bearer to hardcoded pnpstudio.spryexecutiveos.com and redacts any token in output
    const ok = await callPnpStudio(
      { method: "POST", path: "/api/packs", body: '{"title":"Spring Porch"}' },
      { env: { NOELLE_STUDIO_TOKEN: VALID_TOKEN }, fetchImpl: fakeFetch },
    );
    expect(ok.code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(`${PNP_STUDIO_ORIGIN}/api/packs`);
    expect(new URL(seen[0]!.url).hostname).toBe("pnpstudio.spryexecutiveos.com");
    expect((seen[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${VALID_TOKEN}`);
    expect(seen[0]!.init.method).toBe("POST");
    expect(ok.out).not.toContain(VALID_TOKEN);
    expect(ok.out).toContain("[REDACTED]");
    expect(ok.out).toMatch(/OUTPUT 1 pnp-studio POST \/api\/packs \(200\)/);
  });
});

describe("ship and ship-status", () => {
  const sha = "a".repeat(40);
  it("run noelle-ship.mjs under the vault with exactly her arguments", async () => {
    const d = deps();
    await handle({ argv: ["ship", "p-n-p", "41", sha], files: {} }, d);
    await handle({ argv: ["ship-status", "p-n-p", "41"], files: {} }, d);
    const node = ["run", "--silent", "vault:run", "--", "node", "scripts/ops/noelle-ship.mjs"];
    expect(d.calls.map((c) => [c.cmd, c.args])).toEqual([["npm", [...node, "ship", "p-n-p", "41", sha]], ["npm", [...node, "status", "p-n-p", "41"]]]);
  });
  it("a wrong argument count runs nothing", async () => {
    for (const argv of [["ship", "p-n-p", "41"], ["ship", "p-n-p", "41", sha, "ship #41"], ["ship-status", "p-n-p"]]) {
      const d = deps();
      expect((await handle({ argv, files: {} }, d)).code, argv.join(" ")).toBe(2);
      expect(d.calls).toEqual([]);
    }
  });
  it("is refused while she is paused", async () => {
    const d = deps({ state: "pause" });
    expect((await handle({ argv: ["ship", "p-n-p", "41", sha], files: {} }, d)).code).not.toBe(0);
    expect(d.calls).toEqual([]);
  });
  it("the call she is answering reaches the child, and no secret does", () => {
    expect(cleanEnv({ NOELLE_CALL_DIR: "/runs/r1", BOSS_MACHINE_TOKEN: "TEST-SECRET" })).toMatchObject({ NOELLE_CALL_DIR: "/runs/r1" });
    expect(cleanEnv({ NOELLE_CALL_DIR: "/runs/r1", BOSS_MACHINE_TOKEN: "TEST-SECRET" })).not.toHaveProperty("BOSS_MACHINE_TOKEN");
    expect(cleanEnv({})).not.toHaveProperty("NOELLE_CALL_DIR");
  });
});
