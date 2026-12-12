#!/usr/bin/env node
/**
 * THE MAC READS OPEN LOOPS ROWS WAITING AT THE DOOR (her ruling 11 Dec 2026: "claude api credit should be a last resort
 * when everything is out nothing should run on it").
 *
 * The Worker reads a new Open Loops row on the free lanes only. When they give no usable answer, or the row is private
 * (brokerage, west-peek-ventures, wkys), the row is saved as `pending_read`: stored, counted nowhere. This pass, on the
 * Mac's five-minute poll (agent-claim.sh --poll), reads each waiting row against LOOP_SCOPE on the Mac's lanes and posts
 * the verdict (POST /api/boss/open-loops/:id/scope): a loop opens; a rule or small task is closed with the refusal.
 *   · A plain row: kind 3 (free lanes, Antigravity, her Claude seat), the capped API last.
 *   · A private row: PRIVATE_TEXT_READ (Claude seat, Antigravity Claude, Codex), the capped API last; never a free lane.
 *   · No lane answered: the row stays waiting for the next tick, never let in unread.
 *
 *   cd ~/GitHub/boss-os && npm run -s vault:run -- node scripts/ops/open-loops-pending.mjs
 *
 * RULE 0: OUTPUT <n> read · IDLE 0 waiting (exit 0) · NAMED STOP [NO_PASSCODE] 4 · [BOSS_UNREACHABLE] 3 ·
 *         [NOTHING_READ] 5 (rows waited, no lane read any of them).
 */
import { pathToFileURL } from "node:url";
import { SCOPE_INSTRUCTION, SCOPE_JSON, isPrivateLoop, parseScope, scopeSource } from "../../src/shared/boss/openLoops/scope.mjs";

const ORIGIN = process.env.BOSS_ORIGIN ?? "https://boss.sequoiataylor.com";

/** The read one waiting row gets: its lanes and its check. Pure. */
export function readInput(row, privateRead) {
  const base = {
    worker: "danielle", kind: 3, instruction: SCOPE_INSTRUCTION, source: scopeSource(row), maxOutputTokens: 300,
    json: SCOPE_JSON, accept: (t) => parseScope(t) !== null,
  };
  return isPrivateLoop(row) ? { ...base, ...privateRead } : base;
}

/**
 * One pass. `deps.read` is any-model's readAnyModel, `deps.api` the Boss API ({ list, verdict }); tests hand in both.
 * Returns { read, waiting, failed: [{ id, why }] }.
 */
export async function readPending({ read, api, privateRead }) {
  const rows = await api.list();
  const out = { read: 0, waiting: rows.length, failed: [] };
  for (const row of rows) {
    const r = await read(readInput(row, privateRead));
    const v = r?.status === "ok" ? parseScope(r.text) : null;
    if (!v) { out.failed.push({ id: row.id, why: r?.why ?? r?.status ?? "no answer" }); continue; }
    await api.verdict(row.id, { ...v, reader: r.provider ?? "mac" });
    out.read += 1;
  }
  return out;
}

async function bossApi() {
  const u = await fetch(`${ORIGIN}/api/boss/auth/unlock`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!u.ok) throw new Error(`unlock ${u.status}`);
  const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
  const call = async (path, init = {}) => {
    const r = await fetch(`${ORIGIN}/api/boss/open-loops${path}`, { ...init, headers: { cookie, "content-type": "application/json" }, signal: AbortSignal.timeout(15_000) });
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(body?.error ?? body).slice(0, 160)}`);
    return body?.data ?? body;
  };
  return {
    list: async () => (await call("/pending-reads")).pending ?? [],
    verdict: (id, v) => call(`/${encodeURIComponent(id)}/scope`, { method: "POST", body: JSON.stringify(v) }),
  };
}

async function main() {
  process.env.AI_RUN_CALLER ??= "open-loops-pending";
  if (!process.env.BOSS_PASSCODE) { console.log("NAMED STOP [NO_PASSCODE] run through npm run -s vault:run"); return 4; }
  let api;
  try { api = await bossApi(); await api.list(); } catch (e) { console.log(`NAMED STOP [BOSS_UNREACHABLE] ${String(e?.message ?? e).slice(0, 200)}`); return 3; }
  const rows = await api.list();
  if (!rows.length) { console.log("IDLE 0 waiting"); return 0; }
  const { readAnyModel, PRIVATE_TEXT_READ } = await import("./lib/any-model.mjs");
  const r = await readPending({ read: (input) => readAnyModel(input, process.env), api: { ...api, list: async () => rows }, privateRead: PRIVATE_TEXT_READ });
  for (const f of r.failed) console.log(`UNREAD ${f.id}: ${String(f.why).slice(0, 200)}`);
  if (!r.read) { console.log(`NAMED STOP [NOTHING_READ] ${r.waiting} waiting, no lane read any; they wait for the next tick`); return 5; }
  console.log(`OUTPUT ${r.read} read of ${r.waiting} waiting`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
