/**
 * THE SEARCH WATCH'S ONE HAND ON A SITE (22 Dec 2026): pause its page publishing, ease it, give it
 * back. The cloud job can read public repos but cannot write them, so it asks here.
 *
 *   POST /publishing  { domain, action: hold | ease | release | undo, date, reason }
 *
 * The repo comes from the site registry, never from the caller. The only file written is that repo's
 * search-loop.config.json, and only when it names the same site. Nothing else can be changed, and no
 * page is removed, hidden or edited.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";
import { ACTIONS, applyHold, CONFIG } from "../../../shared/boss/searchWatch/hold.mjs";
import { siteInfo } from "../../../shared/boss/searchWatch/sites.mjs";

export const searchWatch = new Hono<{ Bindings: Env; Variables: Vars }>();

const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Fetch = typeof fetch;

export async function setPublishing(env: Env, body: { domain: string; action: string; date: string; reason?: string }, fetchImpl: Fetch = fetch): Promise<{ done: boolean; why: string }> {
  const site = siteInfo(body.domain);
  if (!site.act || !site.repo) return { done: false, why: "not a site Boss OS may act on" };
  if (!env.GITHUB_SEQ23_PAT) return { done: false, why: "no GitHub key" };
  const url = `https://api.github.com/repos/seq23/${site.repo}/contents/${CONFIG}`;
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

searchWatch.post("/publishing", async (c) => {
  const b = (await c.req.json().catch(() => null)) as { domain?: unknown; action?: unknown; date?: unknown; reason?: unknown } | null;
  if (!b || typeof b.domain !== "string" || typeof b.action !== "string" || !ACTIONS.includes(b.action) || typeof b.date !== "string" || !DATE.test(b.date)) {
    throw badRequest("domain, action and date are required");
  }
  return ok(c, await setPublishing(c.env, { domain: b.domain, action: b.action, date: b.date, reason: typeof b.reason === "string" ? b.reason.slice(0, 200) : "its Google views fell" }));
});
