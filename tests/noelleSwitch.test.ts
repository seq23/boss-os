/**
 * b7 (her ruling A3): a missing, unreadable or malformed Noelle switch row means stopped, in every runner.
 * The rule itself, the Mac and GitHub readers of it, and the list of everything that can act for her.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyControl, readControl, switchStop } from "../src/shared/boss/growth/noelleControl.mjs";
// @ts-ignore plain ESM script
import { parseControl } from "../scripts/ops/noelle-broker.mjs";
// @ts-ignore plain ESM script
import { readSwitch, run as dailyRun } from "../scripts/ops/noelle-daily.mjs";
// @ts-ignore plain ESM script
import { main as weeklyMain, switchGate } from "../scripts/ops/noelle-weekly.mjs";
// @ts-ignore plain ESM script
import { cmdThreadsPost } from "../scripts/ops/noelle.mjs";

const row = (v: unknown) => JSON.stringify(v);

describe("the switch row: only a whole row that says run is a yes", () => {
  it.each([[null], [undefined], [""]])("no row (%s) is NOELLE_SWITCH_MISSING", (raw) => {
    expect(switchStop(raw)).toBe("NOELLE_SWITCH_MISSING");
    expect(readControl(raw).state).toBe("stopped");
  });

  it.each([
    ["not JSON", "{run"],
    ["a bare word", "run"],
    ["null", "null"],
    ["an array", "[]"],
    ["no state", row({})],
    ["an unknown state", row({ state: "on" })],
    ["a state in capitals", row({ state: "RUN" })],
    ["run with caps that are not an object", row({ state: "run", caps: "none" })],
    ["run with caps as a list", row({ state: "run", caps: [1] })],
    ["run with a cap nobody knows", row({ state: "run", caps: { prsPerDay: 1 } })],
    ["run with a cap that is not a number", row({ state: "run", caps: { prsPerRun: "2" } })],
    ["run with a cap above the broker's own", row({ state: "run", caps: { prsPerRun: 301 } })],
    ["run with a cap below nothing", row({ state: "run", caps: { requestsPerRun: -1 } })],
    ["run with a redirect that is not words", row({ state: "run", redirect: { to: "x" } })],
  ])("%s is NOELLE_SWITCH_MALFORMED and stopped", (_name, raw) => {
    expect(switchStop(raw)).toBe("NOELLE_SWITCH_MALFORMED");
    expect(readControl(raw)).toMatchObject({ state: "stopped", unreadable: true });
  });

  it("a whole row says what it says, at the edges of the caps too", () => {
    expect(switchStop(row({ state: "run" }))).toBe("");
    expect(switchStop(row({ state: "run", redirect: "Porch first.", caps: { prsPerRun: 0, requestsPerRun: 300 }, by: "simone", at: 1 }))).toBe("");
    expect(switchStop(row({ state: "paused" }))).toBe("NOELLE_PAUSED");
    expect(switchStop(row({ state: "stopped" }))).toBe("NOELLE_STOPPED");
  });

  it("a paused row with a broken limit stays paused, and the broken limit is not carried along", () => {
    expect(readControl(row({ state: "paused", caps: { prsPerRun: 999, requestsPerRun: 4 } }))).toMatchObject({ state: "paused", caps: { requestsPerRun: 4 } });
  });

  it("an ordinary change still works on a row that had been broken", () => {
    const r = applyControl("{run", { state: "paused" }, "owner", 5);
    expect(switchStop(JSON.stringify(r.value))).toBe("NOELLE_PAUSED");
  });
});

describe("her Mac reads the named reason off the CONTROL line", () => {
  it("the broker still reads a line that carries a reason, and anything else is not run", () => {
    expect(parseControl("CONTROL stopped caps={} reason=NOELLE_SWITCH_MISSING")).toEqual({ state: "stopped", caps: {} });
    expect(parseControl("CONTROL run caps={}")).toEqual({ state: "run", caps: {} });
    expect(parseControl("CONTROL run caps={} and more")?.state).not.toBe("run");
  });
});

/** The Worker's database as the daily check reads it: Cloudflare's D1 query API. */
const d1 = (rows: { key: string; value: string }[] | "down") => (async (url: string) => {
  if (rows === "down") throw new Error("fetch failed");
  const result = String(url).includes("/query") ? [{ success: true, results: rows }] : [{ name: "boss-os", uuid: "fixture" }];
  return new Response(JSON.stringify({ success: true, result }), { headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;
const env = { CLOUDFLARE_API_TOKEN: "fixture", CLOUDFLARE_D1_TOKEN: "fixture", CLOUDFLARE_ACCOUNT_ID: "fixture" };
const control = (value: unknown) => ({ key: "noelle_control", value: typeof value === "string" ? value : row(value) });
const read = (rows: Parameters<typeof d1>[0]) => readSwitch({ env, fetchImpl: d1(rows) });

describe("her daily check reads the switch before it reads or writes anything", () => {
  it("names each reason from the live rows", async () => {
    expect(await read([control({ state: "run" })])).toBe("");
    expect(await read([])).toBe("NOELLE_SWITCH_MISSING");
    expect(await read([control("{run")])).toBe("NOELLE_SWITCH_MALFORMED");
    expect(await read([control({ state: "paused" })])).toBe("NOELLE_PAUSED");
    expect(await read([control({ state: "run" }), { key: "owner_operating_stop", value: "stopped" }])).toBe("BOSS_STOPPED");
    expect(await read([control({ state: "run" }), { key: "owner_operating_stop", value: "running" }])).toBe("");
    expect(await read("down")).toBe("NOELLE_SWITCH_UNREAD");
  });

  const MAP = { agents: [{ name: "Noelle", status: "live" }], growthFocus: { queueLowBelow: 3 } };
  const never = async () => { throw new Error("must not read"); };
  const write = () => { throw new Error("must not write"); };

  it.each(["NOELLE_SWITCH_MISSING", "NOELLE_PAUSED", "NOELLE_STOPPED", "BOSS_STOPPED"])("%s: skipped by name, nothing read or written", async (why) => {
    const r = await dailyRun({ map: MAP as any, switchRead: async () => why, reads: never, write });
    expect(r.skipped).toContain(`SKIPPED [${why}]`);
  });

  it.each(["NOELLE_SWITCH_UNREAD", "NOELLE_SWITCH_MALFORMED"])("%s fails the run, never a quiet day", async (why) => {
    await expect(dailyRun({ map: MAP as any, switchRead: async () => why, reads: never, write })).rejects.toThrow(why);
  });
});

describe("her weekly run asks the switch before it plans, publishes or sends", () => {
  const api = (answer: unknown) => {
    const asked: string[] = [];
    const call = async (method: string, path: string) => {
      asked.push(`${method} ${path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    };
    return { asked, call };
  };

  it("passes only on a plain run", async () => {
    await expect(switchGate(api({ state: "run", reason: "" }).call)).resolves.toBeUndefined();
    await expect(switchGate(api({ state: "stopped", reason: "NOELLE_SWITCH_MISSING" }).call)).rejects.toThrow(/NOELLE_OFF.*NOELLE_SWITCH_MISSING/);
    await expect(switchGate(api({}).call)).rejects.toThrow("NOELLE_OFF");
    await expect(switchGate(api(undefined).call)).rejects.toThrow("NOELLE_OFF");
    await expect(switchGate(api(new Error("503")).call)).rejects.toThrow("NOELLE_CONTROL_UNREAD");
  });

  it.each(["launch", "run", "week"])("`%s` stops at the switch: the only call made is the switch read", async (cmd) => {
    const m = api({ state: "paused", reason: "NOELLE_PAUSED" });
    await expect(weeklyMain([cmd], { machine: m.call })).rejects.toThrow("NOELLE_OFF");
    expect(m.asked).toEqual(["GET /control"]);
  });
});

describe("the Threads reply reads the switch right before it goes public", () => {
  /** Boss and Threads as one fake: the draft is claimed and the container made, then /control answers. */
  const post = (control: unknown) => {
    const asked: string[] = [];
    const fetchImpl = (async (input: unknown) => {
      const url = new URL(String(input));
      const path = url.hostname === "graph.threads.net" ? `threads${url.pathname}` : url.pathname.replace("/api/boss/growth/noelle", "");
      asked.push(path);
      if (path === "/control") return control === null ? new Response("{}", { status: 503 }) : Response.json({ data: control });
      if (path === "/replies/next") return Response.json({ data: { draft: { id: "rpl_x", account: "approvalprep", draft_text: "An honest answer.", reply_to_id: "99" } } });
      if (url.hostname === "graph.threads.net") return Response.json({ id: "900", permalink: "https://www.threads.net/@a/post/900" });
      return Response.json({ data: {} });
    }) as unknown as typeof fetch;
    const done = cmdThreadsPost(fetchImpl, { BOSS_OPEN_LOOPS_TOKEN: "olt_test", THREADS_TOKEN_AP: "t" } as never);
    return { asked, done };
  };

  it.each([["stopped", { state: "stopped", reason: "NOELLE_STOPPED" }], ["running with a reason", { state: "run", reason: "BOSS_STOPPED" }], ["unreadable", null]])(
    "%s: nothing is published and the draft is handed back", async (_name, control) => {
      const p = post(control);
      await expect(p.done).rejects.toThrow("NAMED STOP [NOELLE_OFF]");
      expect(p.asked).not.toContain("threads/v1.0/me/threads_publish");
      expect(p.asked).toContain("/replies/release");
    });

  it("set to run, the same reply is published and recorded", async () => {
    const p = post({ state: "run", reason: "" });
    await p.done;
    expect(p.asked).toContain("threads/v1.0/me/threads_publish");
    expect(p.asked).toContain("/replies/posted");
  });
});

// ---------------------------------------------------------------- everything that can act for her

const ROOT = join(__dirname, "..");
const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const text = (file: string) => readFileSync(join(ROOT, file), "utf8");
/** A place a public post can be written to: a file that names one is on the list whether or not it says "Noelle". */
const PUBLISH = /api\.buffer\.com|uploads\.buffer\.com|api\.linkedin\.com|api\.pinterest\.com|googleapis\.com\/upload\/youtube|graph\.facebook\.com|open\.tiktokapis|api\.x\.com|api\.twitter\.com|bsky\.social|oauth\.reddit\.com|graph\.threads\.net/;
const SCRIPT_NAMES_HER = /['"`]noelle['"`]|\/noelle\/|noelle[-a-z]*\.(mjs|sh)/;
const WORKER_NAMES_HER = /['"`]noelle['"`]|NOELLE_ID|emp_growth|agent_noelle|emp_noelle|\/noelle\/|sender === .noelle|growth\/noelle"|agents\/noelle[A-Z]|\.\/noelle[A-Z]?[a-zA-Z]*"/;
const found = () => [
  ...walk("scripts").filter((f) => /\.(mjs|sh|ts)$/.test(f) && !f.endsWith(".d.ts") && (/noelle|tiktok/i.test(f.split("/").pop()!) || SCRIPT_NAMES_HER.test(text(f)) || PUBLISH.test(text(f)))),
  ...walk("src/worker").filter((f) => f.endsWith(".ts") && (/noelle|tiktok/i.test(f.split("/").pop()!) || WORKER_NAMES_HER.test(text(f)) || PUBLISH.test(text(f)))),
  ...walk(".github/workflows").filter((f) => /noelle/i.test(text(f))),
].sort();

/** Runs or acts for her: the words in the file that hold it to the switch, one per way out. */
const GATED: Record<string, string | string[]> = {
  ".github/workflows/agent-turn.yml": "agent-turn.mjs",
  ".github/workflows/job-growth-director-daily.yml": "noelle-daily.mjs",
  "scripts/ops/agent-turn.mjs": "/call/claimed",
  "scripts/ops/lib/noelle-bridge-run.sh": "noelle.mjs control",
  "scripts/ops/noelle-broker.mjs": "parseControl(",
  "scripts/ops/noelle-daily.mjs": "await switchRead(",
  "scripts/ops/noelle-linkedin.mjs": 'state !== "run"',
  "scripts/ops/noelle-rehearse.mjs": '"/control"',
  "scripts/ops/noelle-weekly.mjs": "await switchGate(",
  "scripts/ops/noelle.mjs": ["/call/claim", 'gate?.state !== "run"'],
  "scripts/ops/noelle.sh": "noelle.mjs control",
  "scripts/ops/lib/tiktok-browse.mjs": "await switchGate(api",
  "scripts/ops/tiktok-load.mjs": "await askToBrowse(body.ask, { api:",
  "src/worker/boss/agentBridge/core.ts": "noelleRunning(",
  "src/worker/boss/agents/cloud/turns.ts": "noelleRunning(",
  "src/worker/boss/agents/graderDoor.ts": 'state !== "run"',
  "src/worker/boss/agents/heartbeat.ts": "noelleStop(",
  "src/worker/boss/agents/noelleCards.ts": "await noelleStop(",
  "src/worker/boss/agents/noelleData.ts": "await noelleStop(",
  "src/worker/boss/agents/noelleFallback.ts": "= noelleRunning)",
  "src/worker/boss/agents/noellePublish.ts": "await noelleStop(",
  "src/worker/boss/agents/noelleSend.ts": "await noelleStop(",
  "src/worker/boss/agents/waitingSend.ts": "noelleRunning(",
  "src/worker/boss/agents/wake.ts": "noelleRunning(",
  "src/worker/boss/growth/tiktokLoader.ts": ["if (stop) return no(", "turnOff(env, business, now, f)", "!(await noelleStop(env))"],
  "src/worker/boss/growth/noelle.ts": ["!await noelleRunning(env)", "stopped ? [] : escalations("],
  "src/worker/boss/lib/noelleRunning.ts": "switchStop(",
  "src/worker/boss/queue/consumer.ts": "noelleRunning(env)",
  "src/worker/boss/routes/growth.ts": ["noelleRunning(", "await machineAndRunning(c)", "const why = await noelleStop(c.env)"],
  "src/worker/index.ts": "undefined, noelleRunning)",
};

/** Names her, but does not act for her on its own. Each line says why. */
const EXEMPT: [string, string[]][] = [
  ["reached only through her broker, which reads the switch on every request", ["scripts/ops/noelle-github.mjs", "scripts/ops/noelle-ship.mjs", "scripts/ops/noelle-pnp-studio.mjs", "scripts/ops/noelle-browse.mjs", "scripts/ops/noelle-broker-client.mjs", "scripts/ops/noelle-bridge.mjs", "scripts/ops/noelle-web.mjs", "scripts/ops/noelle-judge.mjs"]],
  ["runs only inside a run that already passed the switch", ["scripts/ops/noelle-guard.mjs", "scripts/ops/noelle-reply-check.mjs", "scripts/ops/lib/noelle-bridge-settings.mjs", "scripts/ops/lib/noelle-bridge-web.mjs", "scripts/ops/lib/noelle-free-draft.mjs", "scripts/ops/lib/noelle-jobs.mjs", "scripts/ops/lib/noelle-lane.mjs", "scripts/ops/lib/noelle-lane/agy.mjs", "scripts/ops/lib/noelle-lane/claude.mjs", "scripts/ops/lib/noelle-lane/codex.mjs", "scripts/ops/lib/noelle-memory.mjs", "scripts/ops/lib/noelle-plan.mjs", "scripts/ops/lib/noelle-runfile.mjs", "scripts/ops/lib/noelle-sandbox.sh", "scripts/ops/lib/noelle-session-limit.mjs", "scripts/ops/lib/noelle-tasks.mjs", "scripts/ops/lib/noelle-weblist.mjs", "scripts/ops/lib/helper-guard.mjs", "scripts/ops/lib/agent-land-judge.mjs", "scripts/ops/agent-action-hook.mjs"]],
  ["only reads numbers, channels or pages", ["scripts/ops/noelle-market.mjs", "scripts/ops/lib/noelle-market.mjs", "scripts/ops/lib/noelle-reads.mjs", "scripts/ops/lib/buffer-channels.mjs", "scripts/ops/lib/growth-numbers.mjs", "src/worker/boss/switches/read.ts", "scripts/validate/no-unauthorized-effects.mjs"]],
  ["her own sign-in or a probe of the sandbox, started by hand", ["scripts/ops/noelle-agy-signin.mjs", "scripts/ops/noelle-proof0.sh", "scripts/ops/noelle-proof0-read.mjs"]],
  ["Simone's or a shared job, not Noelle acting; anything it wakes reads the switch itself", ["scripts/ops/simone.mjs", "scripts/ops/simone/github.mjs", "scripts/ops/simone/ship-run.mjs", "scripts/ops/simone-agy-signin.mjs", "scripts/ops/lib/simone-browser.mjs", "scripts/ops/lib/simone-publish.mjs", "scripts/ops/lib/simone-send-gates.mjs", "scripts/ops/agent-wake.mjs", "scripts/ops/container-agent-turn.mjs", "scripts/ops/install-agent-launchd.sh", "scripts/ops/credential-check.mjs", "scripts/ops/lane-recheck.mjs", "scripts/ops/channels-init.mjs", "scripts/ops/weekly-learn.mjs", "scripts/ops/pnp-corporate-outreach.mjs", "scripts/ops/repo-lockdown.mjs", "scripts/ops/agent-eval/cases.mjs", "scripts/ops/agent-eval/eval.mjs", "scripts/validate/claude-runs-locked.mjs", "scripts/validate/keys-stay-on-main.mjs", "scripts/validate/noelle-picture-budget.mjs"]],
  ["mentions her job or her run, and starts nothing of hers", [".github/workflows/ci.yml", ".github/workflows/cloud-job.yml", ".github/workflows/job-weekly-learn.yml"]],
  ["records, counts, lists or routes; the act itself is behind a file on the gated list", ["src/worker/boss/agentBridge/cards.ts", "src/worker/boss/agentBridge/checks.ts", "src/worker/boss/agentBridge/digest.ts", "src/worker/boss/agentBridge/noelleRun.ts", "src/worker/boss/agentBridge/screens.ts", "src/worker/boss/agentBridge/tick.ts", "src/worker/boss/agentBridge/tools.ts", "src/worker/boss/agents/actionLog.ts", "src/worker/boss/agents/agentTurn.ts", "src/worker/boss/agents/cloud/held.ts", "src/worker/boss/agents/cloud/lease.ts", "src/worker/boss/agents/gatedPublish.ts", "src/worker/boss/agents/wakeTimes.ts", "src/worker/boss/alarms/alertCards.ts", "src/worker/boss/duties/materialise.ts", "src/worker/boss/growth/bets.ts", "src/worker/boss/growth/noellePlan.ts", "src/worker/boss/growth/run.ts", "src/worker/boss/intake/inboundMail.ts", "src/worker/boss/lib/operatingStop.ts", "src/worker/boss/router/freeModel.ts", "src/worker/boss/routes/stopState.ts", "src/worker/boss/switches/flip.ts", "src/worker/boss/tasks/admit.ts"]],
  ["no switch read of its own: her reply drafts, reached only through routes/growth.ts and the watch in growth/noelle.ts, which read it before anything is written, checked, booked or handed out; her session's posted and skip buttons stay open", ["src/worker/boss/growth/replies.ts"]],
  ["the raw Buffer client: only the loader imports it, and the loader reads the switch before it uploads or creates", ["src/worker/boss/growth/tiktokBuffer.ts"]],
  ["a repo guard that names the address and calls nothing", ["scripts/validate/no-direct-provider-calls.mjs"]],
];

describe("every runner that can act for Noelle reads her switch", () => {
  const exempt = EXEMPT.flatMap(([, files]) => files);

  it("the search finds the runners it must (a search that sees nothing proves nothing)", () => {
    expect(found()).toEqual(expect.arrayContaining(["scripts/ops/noelle.sh", "scripts/ops/noelle-linkedin.mjs", "src/worker/boss/growth/noelle.ts", ".github/workflows/agent-turn.yml"]));
  });

  it("a file that names her, or a place posts go out, is on one list: gated or exempt with a reason", () => {
    const listed = new Set([...Object.keys(GATED), ...exempt]);
    expect(found().filter((f) => !listed.has(f))).toEqual([]);
  });

  it("neither list holds a file the search no longer finds, or the same file twice", () => {
    const here = new Set(found());
    const all = [...Object.keys(GATED), ...exempt];
    expect(all.filter((f) => !here.has(f))).toEqual([]);
    expect(all.filter((f, i) => all.indexOf(f) !== i)).toEqual([]);
  });

  it.each(Object.entries(GATED))("%s holds itself to the switch", (file, words) => {
    for (const held of [words].flat()) expect(text(file)).toContain(held);
  });

  it("the Buffer client is reached only through the loader that reads the switch", () => {
    const into = walk("src").filter((f) => /\.tsx?$/.test(f) && /\/tiktokBuffer["']/.test(text(f)));
    expect(into).toEqual(["src/worker/boss/growth/tiktokLoader.ts"]);
  });

  it("the reply drafts are reached only through the two files that read the switch for them", () => {
    const into = walk("src").filter((f) => /\.tsx?$/.test(f) && /(growth\/|\.\/)replies["']/.test(text(f)));
    expect(into.sort()).toEqual(["src/worker/boss/growth/noelle.ts", "src/worker/boss/routes/growth.ts"]);
  });

  it("every `noelle:` command in package.json runs a listed file", () => {
    const scripts = JSON.parse(text("package.json")).scripts as Record<string, string>;
    const run = Object.entries(scripts).filter(([k]) => k.startsWith("noelle:")).map(([k, v]) => [k, /scripts\/\S+\.(mjs|sh)/.exec(v)?.[0]] as const);
    expect(run.length).toBeGreaterThan(0);
    expect(run.filter(([, f]) => !f || !(f in GATED || exempt.includes(f)))).toEqual([]);
  });
});
