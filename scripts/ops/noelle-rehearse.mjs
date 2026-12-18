#!/usr/bin/env node
/**
 * NOELLE'S DRY LAUNCH REHEARSAL, WITH HER STILL OFF (task 47 (i)). Run on the Mac through the vault:
 *   cd ~/GitHub/boss-os && npm run -s vault:run -- node scripts/ops/noelle-rehearse.mjs [--out <dir>]
 * It walks her launch day end to end WITHOUT switching her on, posting, sending or calling a model:
 *   1 off      the business map says Noelle is off and her live switch (noelle_control) does not read run; a rehearsal
 *              while she is on is refused (NAMED STOP [REHEARSAL_WHILE_ON]);
 *   2 launch   her launch-day read on the LIVE spry brain (noelle-weekly.mjs runLaunch, dry): every list line becomes a
 *              plan item for Sequoia and the card she would get is written to --out; nothing published or marked;
 *   3 numbers  her Pinterest and YouTube reads by API: "not connected" (the key named) or real numbers, never 0;
 *   4 linkedin the alias-profile poster on the real bank, then on one TEST post with every gate passed: it must be
 *              refused because her switch is off (nothing posts while she is off), and in a dry run with the switch
 *              forced to run it only says what it would post;
 *   5 gates    her guard, her reply check (LIVE_CLAIM hard) and the brief gate and command guard her settings load.
 * Rule 0: the last line is `OUTPUT: <n> of 5 steps passed` (exit 0 only when all 5 pass) or a NAMED STOP (exit 3).
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readWithTopics } from "../../src/shared/boss/brains/brain.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());

/** One rehearsal. deps (injected in tests): { mapStatus, control, spryMd, numbers, bank, out, selfTests }. */
export async function rehearse(deps) {
  const lines = [], passed = [];
  const step = (name, ok, line) => { lines.push(`${ok ? "PASS" : "FAIL"} ${name}: ${line}`); if (ok) passed.push(name); };
  // 1 off
  const ctl = await deps.control().catch((e) => `unread (${String(e?.message ?? e).slice(0, 80)})`);
  if (deps.mapStatus === "live" || ctl === "run") return { lines, stop: `NAMED STOP [REHEARSAL_WHILE_ON] the map says ${deps.mapStatus} and her switch reads ${ctl}: a dry rehearsal runs only while she is off` };
  step("off", deps.mapStatus === "off" && ctl !== "run", `business map: Noelle ${deps.mapStatus}; her switch reads ${ctl}`);
  // 2 launch
  const { runLaunch } = await import("./noelle-weekly.mjs");
  const lr = await runLaunch({ spryMd: deps.spryMd, source: deps.sprySource, day: today, dry: true, out: deps.out });
  step("launch", !lr.stop && lr.done > 0, lr.stop ?? `${(lr.lines ?? [])[0]}; card "${lr.card?.subject}"; nothing published, sent or marked`);
  // 3 numbers
  const n = await deps.numbers();
  const honest = (r) => ["ok", "not_connected", "unread"].includes(r?.status) && (r.status !== "ok" || Object.values(r).some((v) => typeof v === "number"));
  step("numbers", honest(n.pinterest) && honest(n.youtube), `${n.pinterest.line} | ${n.youtube.line}`);
  // 4 linkedin
  const { run: postRun } = await import("./noelle-linkedin.mjs");
  const real = await postRun({ bank: deps.bank, ledger: { posted: [] }, control: deps.control });
  const testBank = { posts: [{ id: "TEST-rehearsal-1", business: "we-keep-you-spry", channel: "linkedin", kind: "post", text: "TEST rehearsal post: never sent. An owner who misses five calls a week loses real money; here is how to count it." }] };
  const noNet = () => { throw new Error("no network in a rehearsal"); };
  // The four gates are stood in for here (no model is asked in a rehearsal): a pass must reach "would post", silence must hold.
  const test = { bank: testBank, ledger: { posted: [] }, fetchImpl: noNet, map: { businesses: [{ key: "we-keep-you-spry", label: "TEST business", brain: "test", status: "live", offers: [{ name: "TEST", buyer: "a TEST owner" }] }] }, brain: async () => "## Voice\nTEST\n## Settled decisions\nTEST\n## Growth\nTEST", check: () => null };
  const off = await postRun({ ...test, control: deps.control, gates: noNet, live: true });
  const dry = await postRun({ ...test, control: async () => "run", gates: () => ({ verdict: "PASS", gates: [] }) });
  const silent = await postRun({ ...test, control: async () => "run", gates: () => null, live: true });
  const offOk = /NOELLE_OFF/.test(off.stop ?? ""), dryOk = /dry run/.test(dry.out ?? ""), silentOk = /SEND_GATES_UNKNOWN/.test(silent.stop ?? "");
  step("linkedin", offOk && dryOk && silentOk && Boolean(real.stop ?? real.out), `real bank: ${real.stop ?? real.out} | TEST post while off: ${off.stop ?? off.out} | switch forced on, stand-in gates pass, dry: ${dry.out ?? dry.stop} | stand-in gates silent: ${silent.stop ?? silent.out}`);
  // 5 gates
  const g = deps.selfTests();
  step("gates", g.every((x) => x.ok), g.map((x) => `${x.name} ${x.ok ? "ok" : `FAILED (${x.why})`}`).join("; "));
  return { lines, passed: passed.length };
}

function selfTests() {
  const run = (name, file, args) => {
    if (!existsSync(file)) return { name, ok: false, why: `${file} missing` };
    const r = spawnSync(process.execPath, [file, ...args], { encoding: "utf8", timeout: 60_000 });
    return { name, ok: r.status === 0, why: `exit ${r.status}: ${String(r.stdout || r.stderr).trim().split("\n").pop()?.slice(0, 120)}` };
  };
  const settings = JSON.parse(readFileSync(join(HERE, "noelle-permissions.json"), "utf8"));
  const hooks = JSON.stringify(settings.hooks ?? {});
  const wired = ["command-guard.mjs", "brief-gate.mjs", "noelle-guard.mjs", "noelle-reply-check.mjs"].filter((h) => !hooks.includes(h));
  return [
    run("her guard", join(HERE, "noelle-guard.mjs"), ["--self-test"]),
    run("her reply check", join(HERE, "noelle-reply-check.mjs"), ["--self-test"]),
    run("command guard", join(homedir(), "bin", "command-guard.mjs"), ["--self-test"]),
    { name: "brief gate", ok: existsSync(join(homedir(), "bin", "brief-gate.mjs")), why: "~/bin/brief-gate.mjs missing" },
    { name: "her settings load all four hooks", ok: !wired.length, why: `not wired: ${wired.join(", ")}` },
  ];
}

async function main() {
  const a = process.argv.slice(2);
  const out = a.includes("--out") ? a[a.indexOf("--out") + 1] : join(homedir(), "Library", "Logs", "noelle", "rehearsal", today);
  mkdirSync(out, { recursive: true });
  const map = JSON.parse(readFileSync(join(REPO, "src", "shared", "boss", "business-map.json"), "utf8"));
  const { liveBrainMd } = await import("./noelle-weekly.mjs");
  let spryMd = await liveBrainMd("spry"), sprySource = "the spry brain (live, Boss OS)";
  if (!spryMd) { try { spryMd = readWithTopics("spry", (x) => readFileSync(join(homedir(), "Brains", `${x}.md`), "utf8")); sprySource = "the spry brain (~/Brains copy: Boss OS could not be read)"; } catch { spryMd = null; } }
  const { bossMachine } = await import("./noelle.mjs");
  const { readGrowthNumbers } = await import("./lib/growth-numbers.mjs");
  const r = await rehearse({
    mapStatus: (map.agents ?? []).find((x) => x.name === "Noelle")?.status ?? "unread",
    control: async () => (await bossMachine()("GET", "/control"))?.state ?? "unread",
    spryMd, sprySource, out,
    numbers: () => readGrowthNumbers({ env: process.env, fetchImpl: fetch, today }),
    bank: JSON.parse(readFileSync(join(HERE, "noelle", "post-bank.json"), "utf8")),
    selfTests,
  });
  for (const l of r.lines) console.log(l);
  const last = r.stop ?? `OUTPUT: ${r.passed} of 5 steps passed (dry: nothing published, posted, sent, marked or switched on; files in ${out})`;
  writeFileSync(join(out, "rehearsal.txt"), [...r.lines, last].join("\n") + "\n");
  console.log(last);
  process.exitCode = r.stop || r.passed !== 5 ? 3 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.log(`NAMED STOP [REHEARSAL_FAILED] ${String(e?.message ?? e).slice(0, 200)}`); process.exitCode = 3; });
