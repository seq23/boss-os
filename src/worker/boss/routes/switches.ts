/**
 * ON AND OFF: the Schedule page's switchboard (23 Dec 2026).
 *
 *   GET  /          every job with its state as last read where it runs (shared/boss/switches/model.mjs)
 *   POST /report    her Mac says which of its jobs are loaded and which Cloudflare timers exist
 *                   (scripts/ops/switch-report.mjs, hourly)
 *
 * Nothing here switches anything. A report is believed only for jobs the Schedule already lists, its time is
 * this Worker's clock (never the sender's), and an empty report is refused: a list nobody read is not "off".
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { badRequest, ok } from "../lib/http";
import schedule from "../../../shared/boss/schedule/manifest.json";
import repos from "../../../shared/boss/maps/repos.json";
import { BUSINESS_MAP } from "../../../shared/boss/businessMap.mjs";
import { heldRowIds } from "../../../shared/boss/schedule/heldDuties.mjs";
import { categoriesFromMap } from "../../../shared/boss/repos/categories.mjs";
import { viewFor, type SwitchRead } from "../../../shared/boss/switches/model.mjs";
import { BUFFER_ACCOUNTS, switchStore } from "../switches/read";

export const switchRoutes = new Hono<{ Bindings: Env; Variables: Vars }>();

const ROWS = (schedule as { rows: any[] }).rows;

export async function switchView(env: Env, now = Date.now()) {
  const reads = new Map<string, SwitchRead>();
  const { results } = await env.DB.prepare(`SELECT key, value, read_at FROM switch_reads`).all<{ key: string; value: string; read_at: number }>();
  for (const r of results ?? []) {
    // A row that cannot be parsed is a row not read: its job shows "Not checked".
    try {
      reads.set(r.key, { v: JSON.parse(r.value), at: r.read_at });
    } catch {
      console.error(`switch_read_unreadable: ${r.key}`);
    }
  }
  const duties = new Map<string, { suspended: boolean }>();
  const dutyRows = await env.DB.prepare(`SELECT id, suspended FROM standing_duties`).all<{ id: string; suspended: number }>();
  for (const d of dutyRows.results ?? []) duties.set(d.id, { suspended: d.suspended === 1 });
  const cats = categoriesFromMap(repos as { rows: { repo: string; category: string }[] });
  if (cats.problem !== undefined) throw new Error(`The Repos map could not be read: ${cats.problem}`);
  // The same hold the Worker's clock honours (cron/dispatch.ts). A `paused` sentence alone stops nothing.
  const held = heldRowIds(schedule, BUSINESS_MAP);
  return viewFor({ manifest: schedule as { rows: any[] }, reads, duties, friends: new Set(cats.friends), map: BUSINESS_MAP, held: (id) => held.has(id), accounts: BUFFER_ACCOUNTS, now });
}

switchRoutes.get("/", async (c) => ok(c, await switchView(c.env)));

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 500) : []);

switchRoutes.post("/report", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  if (!body || typeof body !== "object") throw badRequest("That report could not be read.");
  const labels = new Set(ROWS.flatMap((r) => r.trigger?.launchd ?? []));
  const timers = new Set(ROWS.filter((r) => r.system === "cloudflare").map((r) => `${r.trigger.repo}/${r.trigger.file}`));

  const writes: { key: string; value: unknown }[] = [];
  for (const j of list(body.launchd)) {
    if (!labels.has(j?.label) || typeof j.loaded !== "boolean") continue;
    const paused = j.paused && text(j.paused.why, 200) ? { why: text(j.paused.why, 200), until: text(j.paused.until, 40) || undefined } : undefined;
    writes.push({ key: `launchd:${j.label}`, value: { loaded: j.loaded, paused, returns: j.returns === true || undefined } });
  }
  for (const w of list(body.cloudflare)) {
    const id = `${text(w?.repo, 80)}/${text(w?.file, 200)}`;
    if (!timers.has(id) || !Array.isArray(w.crons)) continue;
    writes.push({ key: `cf:${id}`, value: { crons: w.crons.slice(0, 50).map((x: unknown) => text(x, 60)), missing: w.missing === true || undefined } });
  }
  const error = text(body.error, 200) || null;
  const cloudflareError = text(body.cloudflare_error, 200) || null;
  if (!writes.length && !error && !cloudflareError) throw badRequest("That report named no job on the Schedule.");

  const now = Date.now();
  const s = switchStore(c.env.DB, now);
  if (writes.length) await c.env.DB.batch(writes.map((w) => s.put(w.key, w.value)));
  // Each place answers for itself: a place this report said nothing about keeps its last word.
  if (error || writes.some((w) => w.key.startsWith("launchd:"))) await s.report("mac", error);
  if (cloudflareError || writes.some((w) => w.key.startsWith("cf:"))) await s.report("cloudflare", cloudflareError);
  return ok(c, { written: writes.length });
});
