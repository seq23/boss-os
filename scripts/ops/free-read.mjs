#!/usr/bin/env node
/**
 * THE SHARED FREE READER, FROM ANOTHER REPO (27 Nov 2026, follow-up to #584). Jobs that live outside boss-os
 * (seq-bin's post-land check, how-we-know's comment classifier) reach `readWorkerSource` the way they already
 * reach Boss OS: run a script in this checkout through the vault. Nothing is copied into those repos.
 *
 *   npm run --silent vault:run -- node scripts/ops/free-read.mjs --worker <name> --instruction-file <path> \
 *     [--max-output <n>] [--require <literal>] [--kind <id>] < source.txt
 *
 *   --worker            a worker name freeModel.ts knows (its lane order follows the name)
 *   --instruction-file  the job's own instruction (the system role); the source on stdin is the user role and
 *                       is treated as evidence only
 *   --max-output        the most tokens the answer may use (default 2048)
 *   --require           a literal the answer must contain (structure only, never meaning): an answer without
 *                       it is not usable, so the next lane is tried and, with none left, the read is uncertain
 *   --kind              read on THE ONE MODEL ORDER instead of the free lanes alone (src/shared/models/chains.json,
 *                       lib/any-model.mjs readAnyModel): kind 3 walks the free lanes, then Antigravity, her Claude
 *                       seat and last the capped API, so a spent free allowance falls through to the next lane
 *                       instead of ending the read (4 Dec 2026: 10 of seq-bin's 47 unchecked outcomes on 3 Dec
 *                       were FREE_ALLOWANCE_EXHAUSTED). An unknown kind is refused (exit 2), never read on another.
 *   --only-lane         workers_ai_cf2 and nothing else (30 Dec 2026, seq-bin's send checks when her Claude plan and
 *                       her other plan seats cannot answer; her words: "idk id rather try codex or antigravity or
 *                       cloudflare"): one read on the second, free Cloudflare account with names masked
 *                       (maskNames.mjs) and put back in the answer. No other lane, no main account (it can bill
 *                       overage), no paid API. Not with --kind.
 *
 * stdout carries the answer and nothing else. Exit 0 ok · 2 bad arguments or empty source · 3 the read ended
 * without a usable answer, with one NAMED STOP on stderr: FREE_READER_UNAVAILABLE (no lane answered),
 * FREE_ALLOWANCE_EXHAUSTED (both free days spent), FREE_READER_UNCERTAIN (a lane answered, nothing usable) or
 * FREE_READER_REFUSED (the request was malformed). A caller treats every exit but 0 as "unknown", never as a
 * verdict, a pass or "nothing found".
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readWorkerSource } from "../../src/worker/boss/router/freeModel.ts";
import { normalizeKind } from "../../src/shared/models/chains.mjs";
import { readAnyModel } from "./lib/any-model.mjs";
import { MASKED } from "../../src/shared/boss/mail/maskNames.mjs";

/** The one lane --only-lane may name: free, and on the account that cannot bill. */
export const ONLY_LANE = "workers_ai_cf2";

const STOPS = Object.freeze({
  unavailable: "FREE_READER_UNAVAILABLE",
  "allowance-exhausted": "FREE_ALLOWANCE_EXHAUSTED",
  uncertain: "FREE_READER_UNCERTAIN",
  refused: "FREE_READER_REFUSED",
});

/** Parse the flags: { worker, instructionFile, maxOutputTokens, require } or { error }. Pure. */
export function freeReadArgs(argv) {
  const at = (flag) => { const i = argv.indexOf(flag); return i === -1 ? null : argv[i + 1] ?? null; };
  const worker = at("--worker");
  const instructionFile = at("--instruction-file");
  const max = at("--max-output");
  const maxOutputTokens = max === null ? 2048 : Number(max);
  if (!worker || !/^[a-z]+$/.test(worker)) return { error: "--worker <name> is required" };
  if (!instructionFile) return { error: "--instruction-file <path> is required" };
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 16_384) return { error: "--max-output is 1 to 16384" };
  const rawKind = at("--kind");
  const kind = rawKind === null ? null : normalizeKind(rawKind);
  if (rawKind !== null && !kind) return { error: `--kind ${rawKind} is not a kind in chains.json` };
  const onlyLane = argv.includes("--only-lane") ? at("--only-lane") ?? "" : null;
  if (onlyLane !== null && onlyLane !== ONLY_LANE) return { error: `--only-lane takes ${ONLY_LANE} and nothing else` };
  if (onlyLane && kind) return { error: "--only-lane and --kind cannot be used together" };
  return { worker, instructionFile, maxOutputTokens, require: at("--require"), kind, onlyLane };
}

/** One read: { code, out, err }. `read` is injectable for tests; the real one is the shared client. */
export async function freeRead({ worker, instruction, source, maxOutputTokens, require = null, kind = null, onlyLane = null }, { env = process.env, read = readWorkerSource, readChain = readAnyModel } = {}) {
  if (!instruction.trim() || !source.trim()) return { code: 2, out: "", err: "NAMED STOP [FREE_READ_EMPTY] the instruction and the source must both have text" };
  // One lane is the model order's "agents" kind cut down to it, so the masking and the skip rules stay any-model's.
  const chain = onlyLane ? { kind: "agents", onlyLanes: [onlyLane], private: MASKED } : kind ? { kind } : null;
  const result = await (chain ? readChain : read)({
    worker, instruction, source, maxOutputTokens, ...chain,
    ...(require ? { accept: (text) => text.includes(require) } : {}),
  }, env);
  if (result.status === "ok") return { code: 0, out: result.text, err: `free reader: ${result.provider}` };
  return { code: 3, out: "", err: `NAMED STOP [${STOPS[result.status] ?? "FREE_READER_UNAVAILABLE"}] the free reader gave no usable answer (${result.status}); the item stays unread` };
}

async function main() {
  const args = freeReadArgs(process.argv.slice(2));
  if (args.error) { console.error(`NAMED STOP [FREE_READ_ARGS] ${args.error}`); process.exit(2); }
  let instruction;
  try { instruction = readFileSync(args.instructionFile, "utf8"); } catch { console.error("NAMED STOP [FREE_READ_ARGS] the instruction file cannot be read"); process.exit(2); }
  const source = readFileSync(0, "utf8");
  const { code, out, err } = await freeRead({ ...args, instruction, source });
  if (out) process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
  console.error(err);
  process.exit(code);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => { console.error(`NAMED STOP [FREE_READER_UNAVAILABLE] ${String(error?.message ?? error).slice(0, 200)}`); process.exit(3); });
}
