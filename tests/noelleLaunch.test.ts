// Noelle ready to launch (task 47, her words 11 Dec 2026: "fold noelle overhual into another last task and then i can
// just launch her when im ready"). Invented fixtures only.
import { describe, it, expect, vi, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain JS module
import { launchDayLines, readLine, launchPlanItems, launchCard } from "../src/shared/boss/growth/launchDay.mjs";
// @ts-expect-error plain JS module
import { runLaunch, liveDeps, main } from "../scripts/ops/noelle-weekly.mjs";
import { topicBrainsOf } from "../src/shared/boss/brains/brain.mjs";
// @ts-expect-error plain JS module
import { readPinterest, readYouTube, missingKeys, window28 } from "../scripts/ops/lib/growth-numbers.mjs";
// @ts-expect-error plain JS module
import { run as postRun, choose, mapRow, runGates, checkGates, playbookFrom, littleText, API_VERSION } from "../scripts/ops/noelle-linkedin.mjs";
// @ts-expect-error plain JS module
import { decide } from "../scripts/ops/noelle-reply-check.mjs";
// @ts-expect-error plain JS module
import { rehearse } from "../scripts/ops/noelle-rehearse.mjs";

const SPRY = `# Spry Labs\n\n## Growth\n### Noelle launch day: pull this first (every business)\nIntro line, not an item.\n- Porch & Party: posts in the Facebook buyer groups. Facts: porch-and-party brain, Growth playbook. Old row olp_aaaa1111.\n- Spry Labs apps: TEST accounts for the persona.\n- KDP: the TEST overhaul. Facts: spry brain. Old rows olp_bbbb2222, olp_cccc3333.\n\nThe growth playbooks follow.\n\n### Industry Guides\n- key: industry-guides\n`;

describe("the launch-day list becomes plan items she brings to Sequoia", () => {
  it("reads every line of the section and nothing after the next heading", () => {
    const r = launchDayLines(SPRY);
    expect(r.lines).toHaveLength(3);
    expect(r.lines.join(" ")).not.toMatch(/key: industry-guides|Intro line/);
  });
  it("a missing or empty list is a named stop, never zero items passing quietly", () => {
    expect(launchDayLines("# Spry\n## Growth\n").error).toMatch(/LAUNCH_LIST_MISSING/);
    expect(launchDayLines("### Noelle launch day: pull this first\nnothing here\n### Next\n- x").error).toMatch(/LAUNCH_LIST_EMPTY/);
  });
  it("each line names its business by the map, the longest name first, else Spry Labs", () => {
    expect(readLine("Porch & Party: x. Facts: a brain. Old row olp_x1").business).toBe("porch-and-party");
    expect(readLine("Spry Labs apps: TEST").business).toBe("spry");
    expect(readLine("KDP: TEST").business).toBe("kdp");
    expect(readLine("Every business: TEST").business).toBe("spry");
  });
  it("one order per line for Sequoia, dated launch day, with its facts and old rows", () => {
    const items = launchPlanItems({ lines: launchDayLines(SPRY).lines, day: "2026-12-18", week: "2026-12-21" });
    expect(items).toHaveLength(3);
    expect(items.every((x: any) => x.kind === "order" && x.scheduled_day === "2026-12-18" && x.meta.launch_day && x.meta.for === "Sequoia")).toBe(true);
    expect(new Set(items.map((x: any) => x.id)).size).toBe(3);
    expect(items[2].meta.old_rows).toEqual(["olp_bbbb2222", "olp_cccc3333"]);
    expect(items[0].meta.facts).toMatch(/porch-and-party brain/);
    const card = launchCard({ items, day: "2026-12-18", test: true });
    expect(card.subject).toMatch(/^TEST /);
    expect(card.details.filter((d: any) => typeof d === "string")).toHaveLength(3);
  });
});

describe("runLaunch: once, after she is switched on", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "noelle-launch-"));
  it("a dry run publishes, sends and marks nothing", async () => {
    let posted = 0; const d = dir();
    const r = await runLaunch({ spryMd: SPRY, day: "2026-12-18", dry: true, out: d, markPath: join(d, "mark.json"), post: async () => { posted++; } });
    expect(r.done).toBe(3); expect(posted).toBe(0); expect(existsSync(join(d, "mark.json"))).toBe(false);
    expect(JSON.parse(readFileSync(join(d, "launch-items.json"), "utf8")).items).toHaveLength(3);
  });
  it("live: publishes the items, sends one card, writes the mark; the next run waits", async () => {
    const calls: any[] = []; const d = dir(); const markPath = join(d, "mark.json");
    const deps = { spryMd: SPRY, day: "2026-12-18", dry: false, markPath, post: async (p: string, b: any) => { calls.push([p, b]); return { saved: b.items.length }; }, send: async () => "200 sent" };
    const r = await runLaunch(deps);
    expect(calls).toHaveLength(1); expect(calls[0][0]).toBe("/plan"); expect(calls[0][1].items).toHaveLength(3);
    expect(r.lines.join(" ")).toMatch(/card: 200 sent/);
    expect(existsSync(markPath)).toBe(true);
    const again = await runLaunch(deps);
    expect(again.line).toMatch(/^WAIT/); expect(calls).toHaveLength(1);
  });
  it("a failed publish is a named stop and leaves no mark, so the next run tries again", async () => {
    const d = dir(); const markPath = join(d, "mark.json");
    const r = await runLaunch({ spryMd: SPRY, day: "2026-12-18", dry: false, markPath, post: async () => { throw new Error("POST /plan → 503"); } });
    expect(r.stop).toMatch(/LAUNCH_PLAN_UNSAVED/); expect(existsSync(markPath)).toBe(false);
  });
  it("an unread brain is a named stop", async () => {
    expect((await runLaunch({ spryMd: null, day: "2026-12-18", dry: true })).stop).toMatch(/LAUNCH_BRAIN_UNREAD/);
  });
});

describe("her Pinterest and YouTube numbers by API, never a sign-in, never a made-up 0", () => {
  const PIN = { PINTEREST_APP_ID: "a", PINTEREST_APP_SECRET: "b", PINTEREST_REFRESH_TOKEN: "c" };
  const YT = { GOOGLE_OAUTH_CLIENT_ID: "a", GOOGLE_OAUTH_CLIENT_SECRET: "b", YOUTUBE_ANALYTICS_REFRESH_TOKEN: "c" };
  const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const fetchOf = (token: any, data: any) => async (url: string) => (/oauth|token/.test(url) ? token : data);
  it("no key is 'not connected' naming the key, never 0", async () => {
    const r = await readPinterest({ env: {}, fetchImpl: async () => { throw new Error("must not call"); }, today: "2026-12-11" });
    expect(r.status).toBe("not_connected"); expect(r.missing).toContain("PINTEREST_REFRESH_TOKEN"); expect(r.line).toMatch(/not 0/);
    expect(missingKeys("youtube", { GOOGLE_OAUTH_CLIENT_ID: "x", GOOGLE_OAUTH_CLIENT_SECRET: "y" })).toEqual(["YOUTUBE_ANALYTICS_REFRESH_TOKEN"]);
  });
  it("a refused token or a failed read is 'unread' with the reason", async () => {
    expect((await readPinterest({ env: PIN, fetchImpl: fetchOf(reply(401, { message: "bad refresh" }), null), today: "2026-12-11" })).status).toBe("unread");
    expect((await readYouTube({ env: YT, fetchImpl: async () => { throw new Error("offline"); }, today: "2026-12-11" })).why).toMatch(/offline/);
    expect((await readPinterest({ env: PIN, fetchImpl: fetchOf(reply(200, { access_token: "t" }), reply(200, { all: {} })), today: "2026-12-11" })).status).toBe("unread");
    expect((await readPinterest({ env: PIN, fetchImpl: fetchOf(reply(200, { access_token: "t" }), reply(200, { all: { summary_metrics: {} } })), today: "2026-12-11" })).status).toBe("unread");
  });
  it("a real answer is the 28 days' numbers", async () => {
    const p = await readPinterest({ env: PIN, fetchImpl: fetchOf(reply(200, { access_token: "t" }), reply(200, { all: { summary_metrics: { IMPRESSION: 1200, SAVE: 40, PIN_CLICK: 30, OUTBOUND_CLICK: 9 } } })), today: "2026-12-11" });
    expect(p).toMatchObject({ status: "ok", impressions: 1200, outboundClicks: 9 });
    const y = await readYouTube({ env: YT, fetchImpl: fetchOf(reply(200, { access_token: "t" }), reply(200, { columnHeaders: [{ name: "views" }, { name: "estimatedMinutesWatched" }, { name: "subscribersGained" }], rows: [[500, 900, 7]] })), today: "2026-12-11" });
    expect(y).toMatchObject({ status: "ok", views: 500, subscribersGained: 7 });
    expect(window28("2026-03-09")).toEqual({ start: "2026-02-09", end: "2026-03-08" });
  });
});

describe("the alias LinkedIn poster: real gates, her switch, never twice", () => {
  const good = { id: "TEST-1", business: "we-keep-you-spry", channel: "linkedin", kind: "post", text: "TEST post: an owner who misses five calls a week loses real money; count it." };
  const typed = { panel: "pass", quality: "pass", buyer: "pass", legal: "pass" };
  const map = JSON.parse(readFileSync(new URL("../src/shared/boss/business-map.json", import.meta.url), "utf8"));
  const md = "## Voice\nplain\n## Settled decisions\ndecided\n## Growth\ntwo a week";
  const created = (urn = "urn:li:share:1") => ({ status: 201, ok: true, headers: { get: () => urn }, json: async () => ({}) });
  const me = { ok: true, status: 200, json: async () => ({ sub: "abc" }) };
  const PASS = { verdict: "PASS", why: "ok", gates: [] };
  const base = (over: any = {}) => ({ bank: { posts: [good] }, ledger: { posted: [] }, control: async () => "run", map, brain: async () => md, gates: () => PASS, check: () => null, live: true, env: { LINKEDIN_AUTHORITY_ACCESS_TOKEN: "t" }, fetchImpl: async () => { throw new Error("must not post"); }, ...over }) as any;
  /** A stand-in for ~/bin/pov-gates.mjs with its real exit codes and files; `body` runs with { cmd, post, recordFile }. */
  const fakeGates = (body: string) => {
    const f = join(mkdtempSync(join(tmpdir(), "gates-")), "gates.mjs");
    writeFileSync(f, `import { readFileSync, writeFileSync } from "node:fs"; const a = process.argv; const at = (k) => a[a.indexOf(k) + 1]; const cmd = a[2]; const post = JSON.parse(readFileSync(at("--file"), "utf8")); const recordFile = cmd === "send-gates" ? at("--out") : at("--record");\n${body}`);
    return f;
  };
  const REAL_SHAPE = 'if (cmd === "send-gates") { writeFileSync(recordFile, JSON.stringify({ verdict: "PASS", why: "ok", hash: post.text, gates: [] })); console.log("SEND GATES: PASS"); } else { const ok = JSON.parse(readFileSync(recordFile, "utf8")).hash === post.text; console.log(ok ? "SEND GATES: PASS — this exact post" : "SEND GATES: HELD — the text, photo or place changed after the gates passed"); process.exit(ok ? 0 : 1); }';

  it("a verdict typed in the bank counts for nothing: the gates run on the exact text and their hold stands", async () => {
    const seen: any[] = []; let saved: any = null;
    const r = await postRun(base({ bank: { posts: [{ ...good, gates: typed }] }, gates: (p: any) => { seen.push(p); return { verdict: "HELD", why: "legal: an unprovable claim", gates: [] }; }, saveLedger: (l: any) => { saved = l; } }));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ text: good.text, business: "We Keep You Spry", expert_card: "growth" });
    expect(seen[0].playbook).toContain("two a week");
    expect(seen[0].buyer).toMatch(/owner or ops lead/);
    expect(r.out).toMatch(/posted 0, held 1/); expect(r.lines.join()).toMatch(/unprovable claim/);
    const gates = () => { seen.push("read"); return PASS; };
    const cached = await postRun(base({ ledger: saved, gates, live: false }));
    expect(cached.lines.join()).toMatch(/unprovable claim/);
    expect(seen).toHaveLength(1);
    const edited = await postRun(base({ bank: { posts: [{ ...good, text: `${good.text} Edited.` }] }, ledger: saved, gates, live: false }));
    expect(edited.out).toMatch(/dry run/);
    expect(seen).toHaveLength(2);
  });
  it("rechecks a cached hold when the live playbook or buyer changes", async () => {
    let ledger: any;
    let reads = 0;
    const gates = () => {
      reads += 1;
      return { verdict: "HELD", why: "the current rules hold this post" };
    };
    const first = await postRun(base({ gates, saveLedger: (value: any) => { ledger = value; } }));
    expect(first.out).toBe("OUTPUT: posted 0, held 1, waiting 0");
    expect((await postRun(base({ ledger, gates }))).out).toBe(first.out);
    expect(reads).toBe(1);

    await postRun(base({ ledger, gates, brain: async () => md.replace("two a week", "one a week") }));
    expect(reads).toBe(2);

    const changedMap = structuredClone(map);
    const row = mapRow(changedMap, good.business);
    row.offers[0].buyer = "a different buyer";
    await postRun(base({ ledger, gates, map: changedMap }));
    expect(reads).toBe(3);

    row.status = "paused";
    const paused = await postRun(base({ ledger, gates, map: changedMap }));
    expect(paused.lines.join()).toContain("is paused on the business map");
    expect(reads).toBe(3);
  });
  it("gates that error, say nothing or cannot read the live brain hold the post and end in a named stop, not remembered", async () => {
    for (const over of [{ gates: () => null }, { gates: () => { throw new Error("down"); } }, { gates: () => ({ verdict: "UNKNOWN", why: "no answer" }) }, { brain: async () => null }, { brain: async () => { throw new Error("down"); } }, { brain: async () => "## Voice\nonly" }]) {
      let saved: any = null;
      const r = await postRun(base({ ...over, saveLedger: (l: any) => { saved = l; } }));
      expect(r.stop).toMatch(/SEND_GATES_UNKNOWN/); expect(saved).toBeNull();
    }
  });
  it("the gate command: no record, a missing tool, and a pass with a bad exit are unknown; only a real pass passes", () => {
    const post = { text: good.text };
    expect(runGates(post, fakeGates("process.exit(0)")).verdict).toBe("UNKNOWN");
    expect(runGates(post, "/nonexistent/gates.mjs").verdict).toBe("UNKNOWN");
    expect(runGates(post, fakeGates('writeFileSync(recordFile, JSON.stringify({ verdict: "PASS" })); process.exit(75)')).verdict).toBe("UNKNOWN");
    const real = fakeGates(REAL_SHAPE); const rec = runGates(post, real);
    expect(rec.verdict).toBe("PASS");
    expect(checkGates(post, rec, real)).toBeNull();
    expect(checkGates({ text: "edited" }, rec, real)).toMatch(/changed after/);
    expect(checkGates(post, rec, "/nonexistent/gates.mjs")).not.toBeNull();
    expect(checkGates(post, rec, fakeGates("process.exit(0)"))).not.toBeNull();
  });
  it("words edited in the bank while the gates were reading are held, and so is a withdrawn post", async () => {
    const real = fakeGates(REAL_SHAPE);
    const deps = { gates: (p: any) => runGates(p, real), check: (p: any, rec: any) => checkGates(p, rec, real) };
    const r = await postRun(base({ ...deps, reload: () => ({ posts: [{ ...good, text: `${good.text} Guaranteed.` }] }) }));
    expect(r.out).toMatch(/posted 0, held 1/); expect(r.lines.join()).toMatch(/changed after the gates passed/);
    expect((await postRun(base({ ...deps, reload: () => ({ posts: [] }) }))).out).toMatch(/posted 0, held 1/);
  });
  it("a business that is not live on the map, or names no buyer, is held without a read", async () => {
    const gates = () => { throw new Error("must not read"); };
    for (const business of ["nope", "time-2-read", "spry"]) expect((await postRun(base({ bank: { posts: [{ ...good, business }] }, gates }))).out).toMatch(/posted 0, held 1/);
  });
  it("private parts of the brain never reach the gates", () => {
    expect(playbookFrom("## Voice\na\n## Settled decisions\nb <!-- confidential -->SECRET<!-- /confidential --> c\n## Growth\nd")).not.toMatch(/SECRET/);
  });
  it("a held post does not block the next one, and one post goes out a run", async () => {
    const second = { ...good, id: "TEST-2", text: `${good.text} Second.` }, third = { ...good, id: "TEST-3", text: `${good.text} Third.` };
    const r = await postRun(base({ bank: { posts: [good, second, third] }, live: false, gates: (p: any) => (p.text === good.text ? { verdict: "HELD", why: "buyer: confusing" } : PASS) }));
    expect(r.lines.join()).toMatch(/would post TEST-2/); expect(r.out).toBe("OUTPUT: posted 0 (dry run), held 1, waiting 2");
  });
  it("her switch off or unread refuses before any gate runs, and turning it off mid-run stops the post", async () => {
    const gates = () => { throw new Error("must not read"); };
    for (const control of [async () => "stopped", async () => { throw new Error("down"); }]) expect((await postRun(base({ control, gates }))).stop).toMatch(/NOELLE_OFF/);
    let n = 0;
    expect((await postRun(base({ control: async () => (n++ ? "stopped" : "run") }))).stop).toMatch(/NOELLE_OFF/);
  });
  it("an empty bank is a named stop", async () => {
    expect((await postRun(base({ bank: { posts: [] } }))).stop).toMatch(/LINKEDIN_BANK_EMPTY/);
  });
  it("live: posts as the member once, ledgers it, and the next run skips it", async () => {
    let saved: any = null; const sent: any[] = [];
    const fetchImpl = async (url: string, init: any) => { sent.push([url, init]); return url.includes("userinfo") ? me : created(); };
    const r = await postRun(base({ fetchImpl, saveLedger: (l: any) => { saved = l; } }));
    expect(r.out).toMatch(/posted 1/);
    expect(JSON.parse(sent[1][1].body).author).toBe("urn:li:person:abc");
    // The version it names is a supported one: 202510 was retired on 15 Oct 2026, 202511 on 16 Nov 2026.
    expect(sent[1][1].headers["linkedin-version"]).toBe(API_VERSION);
    expect(Number(API_VERSION)).toBeGreaterThanOrEqual(202611);
    expect(saved.posted[0]).toMatchObject({ id: "TEST-1", urn: "urn:li:share:1" });
    expect(choose({ posts: [good] }, saved)).toEqual({ ready: [], held: [] });
  });
  it("a refused key or post is a named stop and nothing is ledgered", async () => {
    let saved = false; const saveLedger = () => { saved = true; };
    expect((await postRun(base({ fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }), saveLedger }))).stop).toMatch(/LINKEDIN_KEY_REFUSED/);
    expect((await postRun(base({ fetchImpl: async (u: string) => (u.includes("userinfo") ? me : { status: 422, headers: { get: () => null } }), saveLedger }))).stop).toMatch(/LINKEDIN_POST_REFUSED/);
    expect(saved).toBe(false);
  });
  it("LinkedIn's reserved characters are escaped", () => { expect(littleText("a (b) #c")).toBe("a \\(b\\) \\#c"); });
});

describe("the same gates on her runs", () => {
  it("her settings load the command guard, the brief gate, her guard and the reply check (Stop)", () => {
    const s = JSON.parse(readFileSync(join(__dirname, "..", "scripts", "ops", "noelle-permissions.json"), "utf8"));
    expect(JSON.stringify(s.hooks.PreToolUse)).toMatch(/command-guard\.mjs[^]*brief-gate\.mjs[^]*noelle-guard\.mjs/);
    expect(JSON.stringify(s.hooks.Stop)).toMatch(/noelle-reply-check\.mjs/);
  });
  it("the reply check blocks a live claim, passes her OUTPUT line, and fails closed", async () => {
    const mod = { liveClaimProblems: async (t: string) => ({ hard: /is live/.test(t) ? ["LIVE_CLAIM: x"] : [], soft: [] }) };
    expect((await decide("KeepMyProof Plus is live.\nOUTPUT: 1 done", { mod })).block).toMatch(/LIVE_CLAIM/);
    expect((await decide("OUTPUT: 2 done - 2 posts banked", { mod })).pass).toBe(true);
    expect((await decide("x", { mod: {} })).block).toMatch(/fail closed/);
    expect((await decide("x", { mod: { liveClaimProblems: async () => { throw new Error("proof list down"); } } })).block).toMatch(/fail closed/);
  });
});

describe("her run record never reads 0 on a healthy day (#625's Outcome FAIL)", () => {
  const sh = readFileSync(join(__dirname, "..", "scripts", "ops", "noelle.sh"), "utf8");
  it("every finished run appends one line to runs.log, never a link the next run repoints", () => {
    expect(sh).toMatch(/>> "\$LOG_DIR\/runs\.log"/);
  });
  it("the turn-on proof counts a finished daily turn and a finished browser call, nothing else (the checks on #1225 and #1220)", () => {
    const ops = readFileSync(join(__dirname, "..", "docs", "boss", "OPERATIONS.md"), "utf8");
    const steps = ops.split("### Turning Noelle on")[1]!.split("\n## ")[0]!;
    const documented = (log: string) => new RegExp(steps.match(new RegExp(`grep -c -E '([^']+)' ~/Library/Logs/noelle/${log}`))![1]!);
    // The very line noelle.sh writes, run in bash.
    const printf = sh.split("\n").find((l) => l.startsWith("printf") && l.includes("runs.log"))!;
    const dir = mkdtempSync(join(tmpdir(), "runs-"));
    const line = (kind: string, call: string, rc: number) => {
      const log = join(dir, "run.log");
      writeFileSync(log, "OUTPUT: 1 done\n");
      rmSync(join(dir, "runs.log"), { force: true });
      execFileSync("bash", ["-c", printf], { env: { PATH: process.env.PATH, DAY: "2027-01-04", SLOT: "10:17", CALL: call, KIND: kind, TRY: "1", FRC: String(rc), RUN_LOG: log, LOG_DIR: dir } });
      return readFileSync(join(dir, "runs.log"), "utf8").trimEnd();
    };
    const daily = documented("runs.log");
    expect(daily.test(line("daily", "", 0))).toBe(true);
    for (const other of [line("week", "", 0), line("daily", "1", 0), line("daily", "", 2)]) expect(daily.test(other)).toBe(false);
    // The broker's line: time, run id, verb, argument count, exit code.
    const web = documented("broker.log");
    expect(readFileSync(join(__dirname, "..", "scripts", "ops", "noelle-broker.mjs"), "utf8")).toContain("argc=${Array.isArray(req?.argv) ? req.argv.length - 1 : \"?\"} code=${res.code}");
    expect(web.test("2027-01-04T16:00:00.000Z noelle-x-1 web argc=2 code=0")).toBe(true);
    for (const other of ["2027-01-04T16:00:00.000Z noelle-x-1 web argc=2 code=2", "2027-01-04T16:00:00.000Z noelle-x-1 browse argc=2 code=0"]) expect(web.test(other)).toBe(false);
  });
  it("her launch-day read runs only when her switch reads run, once", () => {
    expect(sh).toMatch(/"CONTROL run"\*\) \(cd "\$REPO" && npm run --silent vault:run -- node scripts\/ops\/noelle-weekly\.mjs launch\)/);
    expect(sh).toMatch(/\[ ! -f "\$LAUNCH_MARK" \]/);
  });
});

describe("the dry rehearsal", () => {
  const base = { spryMd: SPRY, out: mkdtempSync(join(tmpdir(), "reh-")), numbers: async () => ({ pinterest: { status: "not_connected", line: "p" }, youtube: { status: "not_connected", line: "y" } }), bank: { posts: [] }, selfTests: () => [{ name: "g", ok: true }] };
  it("passes all five steps with her off", async () => {
    const r = await rehearse({ ...base, mapStatus: "off", control: async () => "stopped" });
    expect(r.passed).toBe(5);
  });
  it("is refused while she is on", async () => {
    expect((await rehearse({ ...base, mapStatus: "off", control: async () => "run" })).stop).toMatch(/REHEARSAL_WHILE_ON/);
    expect((await rehearse({ ...base, mapStatus: "live", control: async () => "stopped" })).stop).toMatch(/REHEARSAL_WHILE_ON/);
  });
  it("a numbers read that invents a value fails its step", async () => {
    const r = await rehearse({ ...base, mapStatus: "off", control: async () => "stopped", numbers: async () => ({ pinterest: { status: "ok", line: "p" }, youtube: { status: "not_connected", line: "y" } }) });
    expect(r.passed).toBe(4);
  });
});

describe("a switch-off that lands during the weekly or launch run sends no email", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); process.exitCode = 0; });

  /** No mail leaves: the network is a stub, and the only thing it does is count. */
  const world = () => {
    const home = mkdtempSync(join(tmpdir(), "noelle-off-"));
    const brains = join(home, "Brains");
    mkdirSync(brains);
    for (const slug of ["spry", ...(topicBrainsOf("spry") ?? [])]) writeFileSync(join(brains, `${slug}.md`), SPRY);
    vi.stubEnv("HOME", home);
    vi.stubEnv("NOELLE_BRAINS_DIR", brains);
    vi.stubEnv("BOSS_PASSCODE", "");
    vi.stubEnv("BOSS_OS_MAIL_KEY", "test-key-not-real");
    vi.stubEnv("OWNER_EMAIL", "owner@example.com");
    const mail = vi.fn(async () => new Response(JSON.stringify({ id: "test" }), { status: 200 }));
    vi.stubGlobal("fetch", mail);
    return mail;
  };
  /** Her switch answers `run` for the first `runs` reads, and stopped from then on. */
  const ledger = (runs: number) => {
    let reads = 0;
    return async (_method: string, route: string) => {
      if (route === "/control") return ++reads <= runs ? { state: "run", reason: "" } : { state: "stopped", reason: "NOELLE_STOPPED" };
      if (route === "/context") return { playbooks: {}, results: [], bets: [] };
      return { saved: 3 };
    };
  };
  const card = () => launchCard({ items: launchPlanItems({ lines: launchDayLines(SPRY).lines, day: "2027-01-04", week: "2027-01-04" }), day: "2027-01-04", test: false });
  const held = { label: "Dream Wedding", week: "2027-01-04", items: [{ what: "TEST order", kind: "order" }], address: "partner@example.com" };

  it("the weekly card and the partner email each read the switch again right before sending", async () => {
    const mail = world();
    const off = await liveDeps(["--date", "2027-01-04"], "dream-wedding", ledger(0));
    await expect(off.send(card())).rejects.toThrow("NOELLE_OFF");
    await expect(off.sendScooter(held)).rejects.toThrow("NOELLE_OFF");
    expect(mail).not.toHaveBeenCalled();
    const on = await liveDeps(["--date", "2027-01-04"], "dream-wedding", ledger(2));
    await on.send(card());
    expect(mail).toHaveBeenCalled();
    const before = mail.mock.calls.length;
    await on.sendScooter(held);
    expect(mail.mock.calls.length).toBeGreaterThan(before);
  });

  it("the launch run, switched off after it started, publishes its items and emails nothing", async () => {
    const mail = world();
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(main(["launch", "--date", "2027-01-04"], { machine: ledger(1) })).rejects.toThrow("NOELLE_OFF");
    expect(mail).not.toHaveBeenCalled();
    await main(["launch", "--date", "2027-01-04"], { machine: ledger(9) });
    expect(mail).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
