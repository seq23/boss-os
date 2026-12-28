#!/usr/bin/env node
/**
 * ONE SENDER for every Mac job's run record. `mac-window` calls it after a launchd run:
 *   node scripts/ops/mac-run-record.mjs --label <launchd label> --exit <code> --log <path> --from <byte> [--wait-until <ms> --wait-for <words>]
 * It reads only what the run added to the log. It exits non-zero with a named reason unless Boss OS kept the record
 * (or the label is one that reports some other way); the caller never lets that change the job's own result.
 * A record that was not sent leaves the job reading "did not report", never "owed nothing".
 */
import { spawnSync } from "node:child_process";
import { closeSync, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { macRow, macWork } from "../../src/shared/boss/supervision/macRun.mjs";

const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
const SELF = fileURLToPath(import.meta.url);
/** The most of one run's log that is read; a longer one is unread rather than half read. */
const MOST = 4_000_000;

/** The bytes the run added, or null: a log that shrank, grew past MOST or cannot be opened was not read. */
export function readRun(path, from) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    if (!Number.isInteger(from) || from < 0 || size < from || size - from > MOST) return null;
    const buf = Buffer.alloc(size - from);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, from + got);
      if (!n) return null;
      got += n;
    }
    return buf.toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function args(argv) {
  const at = (name) => { const i = argv.indexOf(`--${name}`); return i < 0 ? null : argv[i + 1] ?? null; };
  const num = (name) => (/^\d{1,15}$/.test(at(name) ?? "") ? Number(at(name)) : null);
  return { label: at("label"), exit: num("exit"), log: at("log"), from: num("from"), waitUntil: num("wait-until"), waitFor: at("wait-for") };
}

export function reportBody(a, text = readRun(a.log, a.from)) {
  const work = macWork(text, a.exit);
  const stopped = a.waitUntil !== null && !work.wait_until;
  return { label: a.label, exit_code: a.exit, ...work, ...(stopped && { wait_until: a.waitUntil, wait_for: a.waitFor }) };
}

export async function send(body, { fetcher = fetch, env = process.env } = {}) {
  const limit = () => AbortSignal.timeout(15_000);
  const unlock = await fetcher(`${ORIGIN}/api/boss/auth/unlock`, {
    method: "POST", signal: limit(), headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode: env.BOSS_PASSCODE, jobKey: env.BOSS_JOB_KEY }),
  });
  if (!unlock.ok) throw new Error(`Boss OS refused the passcode (${unlock.status})`);
  const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];
  const res = await fetcher(`${ORIGIN}/api/boss/duties/mac-run`, {
    method: "POST", signal: limit(), headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Boss OS answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  // A 2xx can still say the record was not kept, and an unreadable reply proves nothing.
  const said = await res.json().catch(() => null);
  if (said?.data?.recorded !== true) throw new Error(`Boss OS did not say it kept the record (${res.status})`);
}

async function main(argv) {
  const a = args(argv);
  if (!a.label || a.exit === null || !a.log || a.from === null) {
    console.error("NAMED STOP [RUN_RECORD_ARGS] a label, an exit code, a log and where the run began in it are all needed.");
    return 2;
  }
  const row = macRow(a.label);
  // Every decline prints one line: the job's log is where a person looks for why Boss OS has no record of it.
  if (!row) {
    console.log(`RUN_RECORD_NOT_SENT ${a.label}: no Mac job in the Schedule has this label.`);
    return 0;
  }
  // A duty's job reports on its duty's run, unless its row says "run_record": "mac": its script writes none, so
  // this send is the duty's run (the same test as the Worker's recordMacRun).
  if (row.trigger?.duty && row.run_record !== "mac") {
    console.log(`RUN_RECORD_NOT_SENT ${a.label}: ${row.id} reports on its duty's run.`);
    return 0;
  }
  if (process.env.MAC_RUN_DRY) { // show what would be sent; no key read, nothing sent
    console.log(`DRY ${JSON.stringify(reportBody(a))}`);
    return 0;
  }
  if (!process.env.BOSS_PASSCODE) {
    if (process.env.MAC_RUN_SENDING) {
      console.error("NAMED STOP [NO_PASSCODE] the vault gave no passcode; this run is not recorded.");
      return 4;
    }
    // Only a job that will be sent pays for the vault.
    const r = spawnSync("npm", ["run", "--silent", "vault:run", "--", "node", SELF, ...argv], {
      cwd: join(dirname(SELF), "..", ".."), stdio: "inherit", timeout: 45_000, env: { ...process.env, MAC_RUN_SENDING: "1" },
    });
    if (r.status === null) console.error("NAMED STOP [RUN_NOT_RECORDED] the sender did not finish; this run is not recorded.");
    return r.status ?? 6;
  }
  try {
    await send(reportBody(a));
    console.log(`RUN_RECORD_KEPT ${a.label}`); // the line a person greps the job's log for
    return 0;
  } catch (err) {
    console.error(`NAMED STOP [RUN_NOT_RECORDED] ${err instanceof Error ? err.message : err}. The job's own result stands.`);
    return 6;
  }
}

const invokedDirectly = (() => {
  try { return realpathSync(process.argv[1]) === realpathSync(SELF); } catch { return false; }
})();
if (invokedDirectly) process.exit(await main(process.argv.slice(2)));
