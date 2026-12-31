#!/usr/bin/env node
/**
 * RETRY A FAILED REPO CHANGE ONCE THE FIX IS ON THE MAC (31 Dec 2026).
 * `npm run repo-change:retry -- <change id> [--same-stop]` — the scheduled lane runs from ~/.boss-os/runtime, which
 * syncs every 10 minutes, so a retry sent before that copy carries the fix would fail the same way. This waits (up
 * to 15 minutes) until the runtime holds the main checkout's HEAD, then posts the existing retry door
 * (POST /api/boss/repo-changes/:id/retry) and reads each change back. `--same-stop` also retries other repairs
 * Boss OS opened whose recorded stop has the same tag and whose task is still failed.
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bossApi } from "./lib/duty-kit.mjs";

export const WAIT_MS = 15 * 60_000;
const POLL_MS = 30_000;

export const stopTag = (failure) => /NAMED STOP \[([A-Z0-9_]+)\]/.exec(String(failure ?? ""))?.[1] ?? null;

/** Other changes the same stop failed (pure): Boss OS's own repairs, still failed, task still failed. */
export function sameStopSiblings(items, id, tag) {
  if (!tag) return [];
  return items.filter((r) => r.id !== id && r.phase === "failed" && r.origin === "repair" && r.task_status === "failed" && stopTag(r.failure) === tag).map((r) => r.id);
}

/** Wait until the runtime copy carries `head`. Returns true, or false at the deadline. */
export async function waitForRuntime({ head, readRuntime, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), waitMs = WAIT_MS, pollMs = POLL_MS }) {
  const deadline = now() + waitMs;
  for (;;) {
    if (readRuntime() === head) return true;
    if (now() + pollMs > deadline) return false;
    await sleep(pollMs);
  }
}

export async function retryChanges({ api, id, sameStop, log = console.log }) {
  const list = await api.get("/repo-changes");
  const items = list?.items ?? [];
  const target = items.find((r) => r.id === id) ?? (await api.get(`/repo-changes/${id}`));
  const ids = [id, ...(sameStop ? sameStopSiblings(items, id, stopTag(target?.failure)) : [])];
  let bad = 0;
  for (const one of ids) {
    try {
      const before = await api.get(`/repo-changes/${one}`);
      if (before.phase !== "failed") { log(`${one}: already ${before.phase}, not retried`); continue; }
      await api.post(`/repo-changes/${one}/retry`, { reason: "the fault behind its stop is fixed" });
      const after = await api.get(`/repo-changes/${one}`);
      if (after.phase === "failed") { bad += 1; log(`NAMED STOP [RETRY_NOT_TAKEN] ${one} still reads failed`); } else log(`${one}: retried, now ${after.phase}`);
    } catch (e) { bad += 1; log(`NAMED STOP [RETRY_REFUSED] ${one}: ${e.message}`); }
  }
  return bad === 0 ? 0 : 1;
}

async function main() {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) { console.error("usage: repo-change:retry -- <change id> [--same-stop]"); return 2; }
  const git = (cwd) => spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).stdout.trim();
  const main = path.join(homedir(), "GitHub", "boss-os");
  const head = git(main);
  if (!head) { console.error("NAMED STOP [HEAD_NOT_READ] could not read the main checkout's HEAD"); return 1; }
  const ok = await waitForRuntime({ head, readRuntime: () => git(path.join(homedir(), ".boss-os", "runtime")) });
  if (!ok) { console.error(`NAMED STOP [RUNTIME_NOT_UPDATED] ~/.boss-os/runtime does not carry ${head.slice(0, 8)} after 15 minutes; nothing retried`); return 1; }
  return retryChanges({ api: await bossApi(), id, sameStop: args.includes("--same-stop") });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
}
