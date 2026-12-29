/**
 * THE SEARCH WATCH'S ONE HAND ON A SITE (22 Dec 2026): pause its page publishing, ease it, give it
 * back. The cloud job can read public repos but cannot write them, so it asks here.
 *
 *   POST /publishing  { domain, action: hold | ease | release | undo, date }
 *   POST /falls       { action: raise | clear, domain, opened, from, to, technical?, cause?, source? } — one alarm a fall
 *                     source "slip" is the weekly audit's slow fall (searchReadiness/slip-alarm.mjs)
 *   POST /pages       { action: raise | clear, domain, opened, missing: [url], back?: [url] } — one finding a site
 *                     for main pages Google does not list (searchWatch/mainPages.mjs)
 *
 * The repo comes from the site registry, never from the caller. The only file written is that site's own search
 * settings file (search-loop.config.json unless pageMakers.json names another), and only when it names the site. Nothing else can be changed, and no
 * page is removed, hidden or edited.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";
import { ACTIONS, applyHold, CONFIG } from "../../../shared/boss/searchWatch/hold.mjs";
import { siteInfo } from "../../../shared/boss/searchWatch/sites.mjs";
import { FALL_PREFIX, GROWTH_OWNER, HOLDER, TECHNICAL_OWNER, fallKey, fallOwner, fallText, slipKey, slipText, SLIP_QUIET_DAYS, validDay, validDomain, RECOVERED } from "../../../shared/boss/searchWatch/alarm.mjs";
import { offDesk } from "../../../shared/boss/intake/mail.mjs";
import { ALL_LISTED, PAGES_PREFIX, REPORTED_LISTED, pagesText, sellingSites, sitePage, workFor } from "../../../shared/boss/searchWatch/mainPages.mjs";
import { raiseAlarm, clearAlarm } from "../alarms/kendra";
import { MAKERS, makerKey, settingsOf, watchExtras, watchHolder } from "../../../shared/boss/switches/pages.mjs";
import { letsGo } from "../../../shared/boss/searchWatch/effects.mjs";
import { addWant, liftWant, loadWants } from "../switches/flip";

export const searchWatch = new Hono<{ Bindings: Env; Variables: Vars }>();

const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Fetch = typeof fetch;

export async function setPublishing(env: Env, body: { domain: string; action: string; date: string }, fetchImpl: Fetch = fetch): Promise<{ done: boolean; why: string }> {
  const site = siteInfo(body.domain);
  if (!site.act || !site.repo) return { done: false, why: "not a site Boss OS may act on" };
  if (!env.GITHUB_SEQ23_PAT) return { done: false, why: "no GitHub key" };
  const url = `https://api.github.com/repos/seq23/${site.repo}/contents/${settingsOf(body.domain)?.file ?? CONFIG}`;
  const headers = { authorization: `Bearer ${env.GITHUB_SEQ23_PAT}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "boss-os-search-watch" };
  try {
    const got = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15_000) });
    if (got.status === 404) return { done: false, why: "no_switch" };
    if (!got.ok) return { done: false, why: `GitHub refused the read (${got.status})` };
    const file = (await got.json()) as { content?: string; sha?: string };
    if (!file.content || !file.sha) return { done: false, why: "GitHub sent no file" };
    const before = new TextDecoder().decode(Uint8Array.from(atob(file.content.replace(/\s/g, "")), (ch) => ch.charCodeAt(0)));
    const change = applyHold(before, body.domain, body);
    if (!change.done || !change.text) return { done: change.done, why: change.why };
    const bytes = new TextEncoder().encode(change.text);
    const content = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
    const put = await fetchImpl(url, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ message: `search watch: publishing ${change.why} (${body.date})`, content, sha: file.sha }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!put.ok) return { done: false, why: `GitHub refused the change (${put.status})` };
    return { done: true, why: change.why };
  } catch {
    return { done: false, why: "GitHub could not be reached" };
  }
}

/**
 * The site's other page jobs. A settings-file hold reaches only the search engine, so a job that adds pages to
 * THIS site and no other is held too (her Mac switches it off). It follows what the engine's hold ANSWERED: held
 * only when the watch now holds the site, let go only when the watch lets go of it. A job shared with sites that
 * did not fall is never stopped by the watch. Returns what it asked to switch off, in her words.
 */
export async function holdOtherMakers(env: Env, domain: string, action: string, result: { done: boolean; why: string }, now = Date.now()): Promise<string[]> {
  const hold = action === "hold";
  if (hold ? !result.done : !letsGo(action, result)) return [];
  const ids = watchExtras(domain);
  const holder = watchHolder(domain) as `watch:${string}`;
  const before = await loadWants(env.DB);
  for (const id of ids) {
    if (hold) await addWant(env, makerKey(id), holder, now, before);
    else await liftWant(env, makerKey(id), holder, now);
  }
  return hold ? ids.map((id) => MAKERS[id]!.what) : [];
}

searchWatch.post("/publishing", async (c) => {
  const b = (await c.req.json().catch(() => null)) as { domain?: unknown; action?: unknown; date?: unknown } | null;
  if (!b || typeof b.domain !== "string" || typeof b.action !== "string" || !ACTIONS.includes(b.action) || typeof b.date !== "string" || !DATE.test(b.date)) {
    throw badRequest("domain, action and date are required");
  }
  const result = await setPublishing(c.env, { domain: b.domain, action: b.action, date: b.date });
  return ok(c, { ...result, also: await holdOtherMakers(c.env, b.domain, b.action, result) });
});

const ownerName = (seat: string | null) => [TECHNICAL_OWNER, GROWTH_OWNER, HOLDER].find((o) => o.seat === seat)?.name;

export interface FallBody { action?: unknown; domain?: unknown; opened?: unknown; from?: unknown; to?: unknown; technical?: unknown; cause?: unknown; source?: unknown }
export type FallResult = { done: boolean; why: string; owner?: string };

/**
 * One alarm per fall. The caller is not trusted: the domain must be one of her own listed sites (a client's
 * or friend's is told in her email and never raised here), the owner is decided here from the site registry
 * and the business map, never from the caller, and an alarm closed by hand or by recovery is never reopened.
 * The weekly audit's slow fall joins the alarm its site already has, open or just closed; a sharp fall takes
 * over the slow one's open row. Either way the site has one.
 */
export async function fallAlarm(env: Env, b: FallBody, now = Date.now(), noelleOff = Boolean(offDesk("Noelle"))): Promise<FallResult> {
  const domain = b.domain;
  if (!validDomain(domain) || !validDay(b.opened) || (b.action !== "raise" && b.action !== "clear")) throw new Error("bad");
  const site = siteInfo(domain as string);
  if (!site.tell) return { done: false, why: "not a site named here" };
  const slip = b.source === "slip";
  const key = (slip ? slipKey : fallKey)(domain as string, b.opened as string);
  if (b.action === "clear") {
    const cleared = await clearAlarm(env, key, RECOVERED, now);
    return { done: true, why: cleared ? "closed" : "nothing open" };
  }
  const from = Number(b.from);
  const to = b.to == null ? null : Number(b.to); // not known on a retry day: said without it, never as nought
  if (slip && to === null) throw new Error("bad");
  if (!Number.isFinite(from) || from < 0 || (to !== null && (!Number.isFinite(to) || to < 0))) throw new Error("bad");
  const row = await env.DB.prepare(`SELECT status FROM system_alarms WHERE alarm_key = ?`).bind(key).first<{ status: string }>();
  if (row && row.status !== "open") return { done: true, why: "closed" }; // closed by hand or by recovery: never reopened
  if (!row && slip) {
    const other = await env.DB.prepare(`SELECT status, owner FROM system_alarms WHERE alarm_key LIKE ? AND (status = 'open' OR closed_at >= ?) ORDER BY status DESC LIMIT 1`)
      .bind(`${FALL_PREFIX}${domain}:%`, now - SLIP_QUIET_DAYS * 86_400_000).first<{ status: string; owner: string | null }>();
    // The morning line names who has the open alarm the slip joined (owner, 23 Dec 2026: "an alarm with a named owner").
    if (other?.status === "open") return { done: true, why: "already open", ...(ownerName(other.owner) ? { owner: ownerName(other.owner) } : {}) };
    if (other) return { done: true, why: "closed" };
  }
  if (!row && !slip) {
    await env.DB.prepare(`UPDATE system_alarms SET alarm_key = ? WHERE id = (SELECT id FROM system_alarms WHERE alarm_key LIKE ? AND status = 'open' ORDER BY last_at DESC LIMIT 1)`)
      .bind(key, `${FALL_PREFIX}${domain}:slow-%`).run();
  }
  const technical = !slip && b.technical === true && site.act && Boolean(site.repo);
  const owner = fallOwner({ technical, noelleOff });
  const cause = typeof b.cause === "string" ? b.cause : "";
  const said = { domain: domain as string, opened: b.opened as string, from, owner, cause };
  const text = slip ? slipText({ ...said, to: to as number }) : fallText({ ...said, to });
  // repair:false: the site-fall repair card (technical) or the owner (growth) is the work; a second repair would be a second owner.
  const r = await raiseAlarm(env, { key, kind: "output_floor", text, subject_id: domain as string, owner: owner.seat, first_at: Date.parse(`${b.opened}T12:00:00Z`), repair: false }, now);
  await env.DB.prepare(`UPDATE system_alarms SET owner = ? WHERE alarm_key = ? AND status = 'open'`).bind(owner.seat, key).run();
  return { done: true, why: r.action, owner: owner.name };
}

searchWatch.post("/falls", async (c) => {
  const b = (await c.req.json().catch(() => null)) as FallBody | null;
  if (!b) throw badRequest("action, domain and opened are required");
  try {
    return ok(c, await fallAlarm(c.env, b));
  } catch (err) {
    if (err instanceof Error && err.message === "bad") throw badRequest("action (raise|clear), domain, opened (YYYY-MM-DD), from and to are required");
    throw err;
  }
});

export interface PagesBody { action?: unknown; domain?: unknown; opened?: unknown; missing?: unknown; back?: unknown; young?: unknown }

/** Addresses of this site's own pages, or a refusal: nothing a caller sends becomes words about another site. */
function ownPages(list: unknown, domain: string): string[] {
  if (!Array.isArray(list) || list.length > 100) throw new Error("bad");
  return list.map((u) => {
    const page = typeof u === "string" ? sitePage(u, domain) : null;
    if (!page) throw new Error("bad");
    return page;
  });
}

/**
 * One open finding a site for main pages Google does not list (28 Dec 2026). The site must be one that sells;
 * who owns it and what the finding says are decided here. Each week's run rewrites the open row; one closed by
 * hand stays closed; it closes itself when the run says no reported page is still unlisted.
 */
export async function pagesAlarm(env: Env, b: PagesBody, now = Date.now(), noelleOff = Boolean(offDesk("Noelle"))): Promise<FallResult> {
  if (typeof b.domain !== "string" || !validDay(b.opened) || (b.action !== "raise" && b.action !== "clear")) throw new Error("bad");
  const domain = b.domain;
  const work = workFor(domain);
  if (!sellingSites().includes(domain) || !work.file) return { done: false, why: "not a site named here" };
  const key = `${PAGES_PREFIX}${domain}:${b.opened as string}`;
  if (b.action === "clear") {
    const cleared = await clearAlarm(env, key, Number(b.young) > 0 ? REPORTED_LISTED : ALL_LISTED, now);
    return { done: true, why: cleared ? "closed" : "nothing open" };
  }
  const missing = ownPages(b.missing, domain);
  const back = ownPages(b.back ?? [], domain);
  if (!missing.length) throw new Error("bad");
  const row = await env.DB.prepare(`SELECT status FROM system_alarms WHERE alarm_key = ?`).bind(key).first<{ status: string }>();
  if (row && row.status !== "open") return { done: true, why: "closed" };
  const owner = fallOwner({ technical: work.card, noelleOff });
  const text = pagesText({ domain, missing, back, card: work.card, noelleOff });
  // repair:false: the job's repair card is the work, as for a technical fall.
  const r = await raiseAlarm(env, { key, kind: "output_floor", text, subject_id: domain, owner: owner.seat, first_at: Date.parse(`${b.opened as string}T12:00:00Z`), repair: false }, now);
  await env.DB.prepare(`UPDATE system_alarms SET owner = ? WHERE alarm_key = ? AND status = 'open'`).bind(owner.seat, key).run();
  return { done: true, why: r.action, owner: owner.name };
}

searchWatch.post("/pages", async (c) => {
  const b = (await c.req.json().catch(() => null)) as PagesBody | null;
  if (!b) throw badRequest("action, domain and opened are required");
  try {
    return ok(c, await pagesAlarm(c.env, b));
  } catch (err) {
    if (err instanceof Error && err.message === "bad") throw badRequest("action (raise|clear), domain, opened (YYYY-MM-DD) and this site's missing page addresses are required");
    throw err;
  }
});
