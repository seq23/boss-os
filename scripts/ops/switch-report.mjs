#!/usr/bin/env node
/**
 * WHAT HER MAC CAN SEE, TOLD TO "ON AND OFF" (23 Dec 2026). Hourly, from her Mac, READ ONLY:
 *
 *   - which of the Schedule's Mac jobs are loaded (`launchctl list`), which the paused list holds, and which
 *     would come back after a restart (file still in LaunchAgents and not disabled);
 *   - which timers each Cloudflare Worker on the Schedule really has
 *     (https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/get/).
 *
 * It starts, stops and changes nothing. What it cannot read it does not report, and says so: the page then shows
 * "Not checked", never "off".
 *
 *   npm run vault:run -- node scripts/ops/switch-report.mjs [--dry-run]
 *
 * Exit 0 = everything read and recorded. Exit 1 = NAMED STOP (some or all not read).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import schedule from "../../src/shared/boss/schedule/manifest.json" with { type: "json" };
import { bossApi } from "./lib/duty-kit.mjs";

/** The labels `launchctl list` names (third column). */
export const loadedLabels = (out) => new Set(String(out).split("\n").slice(1).map((l) => l.split("\t")[2]?.trim()).filter(Boolean));

/** The labels `launchctl print-disabled` marks disabled. */
export const disabledLabels = (out) => new Set([...String(out).matchAll(/"([^"]+)"\s*=>\s*(?:disabled|true)/g)].map((m) => m[1]));

/** The one paused list: label, until, why, TAB separated; `#` starts a comment. */
export function pausedList(text) {
  const out = new Map();
  for (const line of String(text).split("\n")) {
    if (line.startsWith("#")) continue;
    const [label, until, why] = line.split("\t");
    if (label?.trim() && until && why) out.set(label.trim(), { until: until.trim(), why: why.trim() });
  }
  return out;
}

/** The Worker's name in a wrangler file (TOML or JSONC): the first `name`, which is the top-level one. */
export const workerName = (source) => String(source).match(/^\s*"?name"?\s*[=:]\s*"([a-z0-9][a-z0-9_-]*)"/m)?.[1] ?? null;

/**
 * The report, from injected reads so a test can fail each one. `{ launchd, cloudflare, error }`: a source that
 * could not be read contributes no job and is named in `error`.
 */
export async function buildReport({ manifest, launchctlList, launchctlDisabled, readPaused, plistExists, readWrangler, cloudflare }) {
  const problems = [];
  const launchd = [];
  try {
    const loaded = loadedLabels(launchctlList());
    // Her Mac always has jobs loaded: an empty list is a read that failed, not a Mac with everything off.
    if (!loaded.size) throw new Error("launchctl listed nothing");
    const disabled = disabledLabels(launchctlDisabled());
    const paused = pausedList(readPaused());
    for (const label of new Set(manifest.rows.flatMap((r) => r.trigger?.launchd ?? []))) {
      const on = loaded.has(label);
      launchd.push({ label, loaded: on, ...(paused.has(label) ? { paused: paused.get(label) } : {}), ...(!on && plistExists(label) && !disabled.has(label) ? { returns: true } : {}) });
    }
  } catch (err) {
    problems.push(`Mac jobs not read: ${err.message}`);
  }

  const timers = new Map(manifest.rows.filter((r) => r.system === "cloudflare").map((r) => [`${r.trigger.repo}/${r.trigger.file}`, r.trigger]));
  const cf = [];
  for (const [id, t] of timers) {
    try {
      const name = workerName(readWrangler(t.repo, t.file));
      if (!name) throw new Error("no Worker name in its file");
      cf.push({ repo: t.repo, file: t.file, crons: await cloudflare(name) });
    } catch (err) {
      problems.push(`${id}: ${err.message}`);
    }
  }
  return { launchd, cloudflare: cf, error: problems.length ? problems.join("; ").slice(0, 200) : null };
}

async function main() {
  const home = homedir();
  const uid = process.getuid();
  const run = (args) => execFileSync("/bin/launchctl", args, { encoding: "utf8", timeout: 30_000 });
  const report = await buildReport({
    manifest: schedule,
    launchctlList: () => run(["list"]),
    launchctlDisabled: () => run(["print-disabled", `gui/${uid}`]),
    // A list that is not there holds nothing; one that cannot be opened is a failed read.
    readPaused: () => (existsSync(join(home, ".config/paused-jobs.tsv")) ? readFileSync(join(home, ".config/paused-jobs.tsv"), "utf8") : ""),
    plistExists: (label) => existsSync(join(home, "Library/LaunchAgents", `${label}.plist`)),
    readWrangler: (repo, file) => readFileSync(join(home, "GitHub", repo, file), "utf8"),
    cloudflare: async (name) => {
      const account = process.env.CLOUDFLARE_ACCOUNT_ID;
      const token = process.env.CLOUDFLARE_API_TOKEN;
      if (!account || !token) throw new Error("no Cloudflare key (run through the vault)");
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/workers/scripts/${encodeURIComponent(name)}/schedules`, {
        headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(30_000),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(j?.result?.schedules)) throw new Error(`Cloudflare answered ${r.status}`);
      return j.result.schedules.map((s) => s.cron);
    },
  });
  const summary = `${report.launchd.filter((j) => j.loaded).length} of ${report.launchd.length} Mac jobs loaded, ${report.cloudflare.length} Workers read`;
  if (process.argv.includes("--dry-run")) console.log(JSON.stringify(report, null, 1));
  else await (await bossApi()).post("/switches/report", report);
  console.log(`OUTPUT ${report.launchd.length + report.cloudflare.length} switch_reads (${summary})`);
  if (report.error) {
    console.error(`NAMED STOP [SWITCH_REPORT_PARTIAL] ${report.error}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`NAMED STOP [SWITCH_REPORT_FAILED] ${err.message}`);
    process.exit(1);
  });
}
