/**
 * ON AND OFF: the Schedule page's switchboard (23 Dec 2026).
 *
 *   GET  /          every job with its state as last read where it runs (shared/boss/switches/model.mjs)
 *   POST /report    her Mac says which of its jobs are loaded and which Cloudflare timers exist
 *                   (scripts/ops/switch-report.mjs)
 *   POST /:row/off  her tap: hold this job off (a WANT; the real off is switches/flip.ts, shown only once read back)
 *   POST /:row/on   her tap: let go of her own hold; it comes back only if it was on, and only when no stop holds it
 *   GET  /wants     what her Mac should pause and put back (scripts/ops/switch-report.mjs)
 *   POST /pages/:domain/off|on  pause or resume new pages on one of her sites: every job that adds pages there
 *                   (shared/boss/switches/pages.mjs), read back like any other switch
 *
 * A report is believed only for jobs the Schedule already lists, its time is this Worker's clock (never the
 * sender's), and an empty report is refused: a list nobody read is not "off". A tap names a Schedule row and
 * never a holder or a key: the holder is always "owner" and the keys come from the Schedule.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { badRequest, conflict, notFound, ok } from "../lib/http";
import schedule from "../../../shared/boss/schedule/manifest.json";
import repos from "../../../shared/boss/maps/repos.json";
import { BUSINESS_MAP } from "../../../shared/boss/businessMap.mjs";
import { heldRowIds } from "../../../shared/boss/schedule/heldDuties.mjs";
import { categoriesFromMap } from "../../../shared/boss/repos/categories.mjs";
import { viewFor, type SwitchRead } from "../../../shared/boss/switches/model.mjs";
import { asked } from "../switches/stopRead";
import { BUFFER_ACCOUNTS, switchStore } from "../switches/read";
import { holderName, targetsOf } from "../../../shared/boss/switches/flip.mjs";
import { engineOf, makerKey, makersOf, noPauseReason, ownSites, pageHolder, pageRows, settingsOf, settingsReadKey, watchHolder } from "../../../shared/boss/switches/pages.mjs";
import { siteInfo } from "../../../shared/boss/searchWatch/sites.mjs";
import { letsGo } from "../../../shared/boss/searchWatch/effects.mjs";
import { setPublishing } from "./searchWatch";
import { addWant, liftWant, loadWants, macWork, reconcileWants } from "../switches/flip";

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
  const wants = await loadWants(env.DB);
  return { pages: pageRows({ reads, wants, now }), ...viewFor({ manifest: schedule as { rows: any[] }, reads, duties, friends: new Set(cats.friends), map: BUSINESS_MAP, held: (id) => held.has(id), accounts: BUFFER_ACCOUNTS, wants, stops: await asked(env.DB), now }) };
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

/** What her Mac should pause and put back. It acts only on labels the Schedule names (flip.ts). */
switchRoutes.get("/wants", async (c) => ok(c, await macWork(c.env)));

/**
 * A tap. The row must be on the Schedule and hers; the keys are the Schedule's own, never the caller's.
 * `confirm: true` is the second tap that names what stays on (the page shows `flip.confirm` first).
 */
async function tapped(c: any, on: boolean) {
  const row = ROWS.find((r) => r.id === c.req.param("rowId"));
  if (!row) throw notFound("That job is not on the Schedule.");
  const body = await c.req.json().catch(() => null);
  if (!on && body?.confirm !== true) throw badRequest("Off needs the second tap.", "Read what stays on, then confirm.");
  const view = await switchView(c.env);
  const item = view.items.find((i) => i.id === row.id);
  if (!item || item.owner !== "yours") throw conflict("This job is not yours to switch from here.", "West Peek and friends' jobs have their own owners.");
  const { reach, cannot } = targetsOf(row);
  if (!reach.length) throw conflict("Nothing on this page can switch it off.", cannot.join(" "));
  const now = Date.now();
  const before = await loadWants(c.env.DB);
  for (const t of reach) {
    if (on) await liftWant(c.env, t.key, "owner", now);
    else await addWant(c.env, t.key, "owner", now, before);
  }
  await reconcileWants(c.env, now);
  const after = await switchView(c.env, now);
  const flip = after.items.find((i) => i.id === row.id)?.flip;
  const others = [...new Set((await loadWants(c.env.DB)).filter((w) => reach.some((t) => t.key === w.key) && w.holder !== "owner" && w.lifted_at == null).map((w) => holderName(w.holder)))];
  return ok(c, { flip, still_held_by: others, cannot });
}
/**
 * Resume also asks for the search watch's undo, which writes only where the watch's own mark is: a mode a person
 * set is never changed. `watchGone` says whether the watch now holds nothing here; `said` is for her.
 */
async function giveBackEngine(env: Env, domain: string, now: number): Promise<{ watchGone: boolean; said: string | null }> {
  if (!engineOf(domain) || !siteInfo(domain).act) return { watchGone: true, said: null };
  const r = await setPublishing(env, { domain, action: "undo", date: new Date(now).toISOString().slice(0, 10) });
  if (r.done) {
    // The file just changed, or a person changed it: the last read is no longer true, so it reads as not checked.
    const { repo, file } = settingsOf(domain)!;
    await switchStore(env.DB, now).drop(settingsReadKey(repo, file)).run();
  }
  const said = r.why === "changed by hand, left as it is" ? "The search engine's setting was changed by hand, so it was left as it is."
    : letsGo("undo", r) ? null
    : `The search watch's pause on the search engine could not be checked or lifted (${r.why}). Anything the watch switched off stays off.`;
  return { watchGone: letsGo("undo", r), said };
}

/** A tap on a site. The domain must be one of hers and the keys are pageMakers.json's own, never the caller's. */
async function pagesTapped(c: any, on: boolean) {
  const domain: string = c.req.param("domain");
  if (!ownSites().includes(domain)) throw notFound("That is not one of your sites.");
  const keys = makersOf(domain).map(makerKey);
  if (!keys.length) throw conflict("This site cannot be paused from here.", noPauseReason(domain) ?? "Its page jobs are not listed yet.");
  const body = await c.req.json().catch(() => null);
  if (!on && body?.confirm !== true) throw badRequest("Pause needs the second tap.", "Read what pauses, then confirm.");
  const now = Date.now();
  const before = await loadWants(c.env.DB);
  const engine = on ? await giveBackEngine(c.env, domain, now) : { watchGone: false, said: null };
  const lifted = [pageHolder(domain), ...(engine.watchGone ? [watchHolder(domain)] : [])];
  for (const key of keys) {
    if (!on) await addWant(c.env, key, pageHolder(domain) as `pages:${string}`, now, before);
    else for (const h of lifted) await liftWant(c.env, key, h as `pages:${string}`, now);
  }
  await reconcileWants(c.env, now);
  const site = (await switchView(c.env, now)).pages.find((p) => p.domain === domain);
  const mine = [pageHolder(domain), watchHolder(domain)];
  const others = (await loadWants(c.env.DB)).filter((w) => keys.includes(w.key) && w.lifted_at == null && !mine.includes(w.holder));
  return ok(c, { site, still_held_by: [...new Set(others.map((w) => holderName(w.holder)))], engine: engine.said });
}
switchRoutes.post("/pages/:domain/off", (c) => pagesTapped(c, false));
switchRoutes.post("/pages/:domain/on", (c) => pagesTapped(c, true));
switchRoutes.post("/:rowId/off", (c) => tapped(c, false));
switchRoutes.post("/:rowId/on", (c) => tapped(c, true));
