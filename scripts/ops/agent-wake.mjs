#!/usr/bin/env node
// HER MAC'S ONE-MINUTE CHECK (launchd com.seq.boss-agent-wake, 1 Jan 2027: agents "always be able to respond").
// No model. It tells the Worker which agent jobs are loaded and running, and starts the ones the Worker names
// (src/worker/boss/agents/wake.ts). The claim stays the lock: a started job claims like any other run.
// Floor 0: a check. A failed check is a NAMED STOP and exit 1, never "nothing waiting".
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { bossMachine } from "./noelle.mjs";

export const JOBS = Object.freeze({ simone: "com.seq.boss-simone-commands", noelle: "com.seq.boss-noelle" });

const launchctl = (args) => spawnSync("/bin/launchctl", args, { encoding: "utf8", timeout: 20_000 });

/** Loaded is launchctl's exit code. Running is read from its text, and a miss only costs a no-op kickstart. */
export function jobState(label, uid, run = launchctl) {
  const r = run(["print", `gui/${uid}/${label}`]);
  return r.status === 0 ? { loaded: true, running: /^\s*state = running$/m.test(r.stdout ?? "") } : { loaded: false, running: false };
}

export async function wakeOnce({ boss, run = launchctl, uid = process.getuid() }) {
  const report = Object.fromEntries(Object.entries(JOBS).map(([agent, label]) => [agent, jobState(label, uid, run)]));
  const answer = await boss("POST", "/wake-check", report);
  if (!Array.isArray(answer?.wake)) throw new Error("NAMED STOP [WAKE_CHECK_UNREADABLE] the Worker named nobody and did not say so");
  // Never -k: a running turn is left alone.
  const failed = answer.wake.filter((agent) => !JOBS[agent] || run(["kickstart", `gui/${uid}/${JOBS[agent]}`]).status !== 0);
  if (failed.length) throw new Error(`NAMED STOP [WAKE_KICKSTART_FAILED] ${failed.join(", ")}`);
  return answer.wake.length;
}

/** The installer's gate: does the LIVE Worker answer this door? An empty report stamps nothing and starts nothing. */
export async function probeDoor(boss) {
  const answer = await boss("POST", "/wake-check", {});
  if (!Array.isArray(answer?.wake)) throw new Error("NAMED STOP [WAKE_CHECK_UNREADABLE] the Worker does not answer the wake check");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const boss = bossMachine(fetch, process.env, "/simone");
    if (process.argv.includes("--probe")) { await probeDoor(boss); console.log("DOOR ANSWERS"); }
    else {
      const woke = await wakeOnce({ boss });
      console.log(owedLines(woke, "wakes", "nothing was waiting for either agent"));
      console.log(`OUTPUT ${woke} wakes ${new Date().toISOString()}`);
    }
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error(why.startsWith("NAMED STOP") ? why : `NAMED STOP [WAKE_CHECK_FAILED] ${why}`);
    process.exit(1);
  }
}
