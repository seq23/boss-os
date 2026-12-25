#!/usr/bin/env node
/**
 * One clock job, several scripts: add up what they owed and did.
 *
 * The daily check reads the LAST `OWED` and `OUTPUT` line of a job's log, so two scripts run one after the other
 * would have the second's count stand for both. This runs each npm script, passes its output through unchanged and
 * prints the sum last. A part that printed no count makes the whole count unread, never a smaller number.
 * The exit code is the last script's, as with `a; b`.
 *
 *   node scripts/ops/sum-counts.mjs "<metric>" <npm script> [<npm script> ...]
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OWED_UNREAD, owedLines, slotWork } from "../../src/shared/boss/supervision/owed.mjs";

/** The lines for the whole job, from each part's own log. */
export function sumCounts(logs, metric) {
  const parts = logs.map(slotWork);
  const read = (n) => Number.isInteger(n) && n !== OWED_UNREAD && n >= 0;
  if (!parts.length || !parts.every((p) => read(p.owed_count) && read(p.output_count))) return `OWED unknown ${metric}`;
  const total = (key) => parts.reduce((n, p) => n + p[key], 0);
  const why = parts.map((p) => p.owed_why).filter(Boolean).join("; ");
  return `${owedLines(total("owed_count"), metric, why)}\nOUTPUT ${total("output_count")} ${metric}`;
}

function runScript(name) {
  return new Promise((done) => {
    let log = "";
    const child = spawn("npm", ["run", "--silent", name], { stdio: ["inherit", "pipe", "inherit"] });
    child.stdout.on("data", (chunk) => { process.stdout.write(chunk); log += chunk; });
    child.on("error", (err) => { console.error(`${name} did not start: ${err.message}`); done({ code: 1, log }); });
    child.on("close", (code) => done({ code: code ?? 1, log }));
  });
}

async function main([metric, ...names]) {
  if (!metric || !names.length) { console.error('usage: sum-counts.mjs "<metric>" <npm script> [...]'); process.exitCode = 2; return; }
  const logs = [];
  let code = 0;
  for (const name of names) {
    const ran = await runScript(name);
    logs.push(ran.log);
    code = ran.code;
  }
  console.log(`\n${sumCounts(logs, metric)}`);
  process.exitCode = code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
