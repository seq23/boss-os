/**
 * DID IT STOP? GET /api/boss/stop-state (23 Dec 2026). For each stop she has asked for, every channel it
 * covers as read back since she asked (shared/boss/switches/stopState.mjs). Null means she has not asked.
 * Reads only: nothing here switches anything.
 */
import { Hono } from "hono";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { stopConfirm } from "../../../shared/boss/switches/flip.mjs";
import { stopState } from "../../../shared/boss/switches/stopState.mjs";
import type { Env, Vars } from "../env";
import { operatingStopped } from "../lib/operatingStop";
import { ok } from "../lib/http";
import { asked } from "../switches/stopRead";
import { switchView } from "./switches";

export const stopStateRoutes = new Hono<{ Bindings: Env; Variables: Vars }>();

export async function stopStateView(env: Env, now = Date.now()) {
  const want = await asked(env.DB);
  const view = await switchView(env, now);
  const { results } = await env.DB.prepare(`SELECT key, value, read_at FROM switch_reads`).all<{ key: string; value: string; read_at: number }>();
  const reads = new Map<string, { v: any; at: number }>();
  for (const r of results ?? []) {
    try {
      reads.set(r.key, { v: JSON.parse(r.value), at: r.read_at });
    } catch {
      console.error(`switch_read_unreadable: ${r.key}`);
    }
  }
  const stopped = await operatingStopped(env.DB);
  const judge = (command: "noelle" | "everything", askedAt: number | null) =>
    askedAt === null ? null : stopState({ command, askedAt, keepsSearch: want.keepsSearch, view, reads, manifest: schedule as { rows: any[] }, operatingStopped: stopped, now });
  return { now, keeps_search: want.keepsSearch, noelle: judge("noelle", want.noelle), everything: judge("everything", want.everything) };
}

stopStateRoutes.get("/", async (c) => ok(c, await stopStateView(c.env)));

/** The words before a stop: what stays on FIRST, then what is switched off (shared/boss/switches/flip.mjs). */
stopStateRoutes.get("/confirm", async (c) => {
  const { keepsSearch } = await asked(c.env.DB);
  const manifest = schedule as { rows: any[] };
  return ok(c, {
    keeps_search: keepsSearch,
    everything: stopConfirm({ command: "everything", keepsSearch, manifest }),
    noelle: stopConfirm({ command: "noelle", keepsSearch, manifest }),
  });
});
