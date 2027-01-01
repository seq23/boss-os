#!/usr/bin/env node
/**
 * RETRY A FAILED REPO CHANGE ONCE THE FIX IS ON THE MAC (31 Dec 2026).
 * `npm run repo-change:retry -- <change id>` — the scheduled lane runs from ~/.boss-os/runtime, which syncs every 10
 * minutes, so a retry sent before that copy carries the fix would fail the same way. This waits (up to 15 minutes)
 * until the runtime contains the main checkout's HEAD, then posts the existing retry door
 * (POST /api/boss/repo-changes/:id/retry) and reads the change back. That door is her own: it lifts a hold, so this
 * command retries the ONE change named and no other. Other repairs the same stop failed are listed, never retried.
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

/** Does the checkout at `dir` contain commit `head`? Anything git cannot answer is a no. */
export function checkoutContains(dir, head) {
  return spawnSync("git", ["merge-base", "--is-ancestor", head, "HEAD"], { cwd: dir, encoding: "utf8" }).status === 0;
}

/** Wait until `carries()` says the runtime copy holds the fix. Returns true, or false at the deadline. */
export async function waitForRuntime({ carries, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), waitMs = WAIT_MS, pollMs = POLL_MS }) {
  const deadline = now() + waitMs;
  for (;;) {
    if (carries()) return true;
    if (now() + pollMs > deadline) return false;
    await sleep(pollMs);
  }
}

export async function retryChange({ api, id, log = console.log }) {
  let tag = null;
  try {
    const before = await api.get(`/repo-changes/${id}`);
    if (!before?.phase) { log(`NAMED STOP [RETRY_UNREAD] ${id}: its state could not be read, not retried`); return 1; }
    if (before.phase !== "failed") { log(`${id}: already ${before.phase}, not retried`); return 0; }
    tag = stopTag(before.failure);
    await api.post(`/repo-changes/${id}/retry`, { reason: "the fault behind its stop is fixed", via: "command" }); // says a command sent it, not her tap
    const after = await api.get(`/repo-changes/${id}`);
    if (!after?.phase || after.phase === "failed") { log(`NAMED STOP [RETRY_NOT_TAKEN] ${id} ${after?.phase ? "still reads failed" : "could not be read back"}`); return 1; }
    log(`${id}: retried, now ${after.phase}`);
  } catch (e) { log(`NAMED STOP [RETRY_REFUSED] ${id}: ${e.message}`); return 1; }
  try {
    const list = await api.get("/repo-changes");
    if (!Array.isArray(list?.items)) throw new Error("no list came back");
    const others = sameStopSiblings(list.items, id, tag);
    if (others.length) log(`Also stopped by ${tag} (among the newest 30), NOT retried: ${others.join(", ")}`);
  } catch (e) { log(`Could not check for other changes the same stop failed: ${e.message}`); }
  return 0;
}

async function main() {
  const [id, ...rest] = process.argv.slice(2);
  if (!id || id.startsWith("--") || rest.length) { console.error("usage: repo-change:retry -- <change id> (one change; no options)"); return 2; }
  const git = (cwd) => spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).stdout?.trim() ?? "";
  const head = git(path.join(homedir(), "GitHub", "boss-os"));
  if (!head) { console.error("NAMED STOP [HEAD_NOT_READ] could not read the main checkout's HEAD"); return 1; }
  const ok = await waitForRuntime({ carries: () => checkoutContains(path.join(homedir(), ".boss-os", "runtime"), head) });
  if (!ok) { console.error(`NAMED STOP [RUNTIME_NOT_UPDATED] ~/.boss-os/runtime does not carry ${head.slice(0, 8)} after 15 minutes; nothing retried`); return 1; }
  return retryChange({ api: await bossApi(), id });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
}
