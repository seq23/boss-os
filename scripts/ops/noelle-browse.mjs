#!/usr/bin/env node
/**
 * NOELLE'S BROWSER (5 Dec 2026; her words: "how the fuckis noelle supposed to help with growth if she cannot go into
 * browsers"). Rival research lives on pages that render in JavaScript (Meta Ad Library, TikTok Creative Center, Google
 * Ads Transparency Center, rival sites): WebFetch returns their blank shell. This reads them the way a person would,
 * logged out:
 *
 *   noelle-tool browse <business> <url> [--screenshot] [--scroll N]
 *
 * It runs OUTSIDE her sandbox, started by her broker (noelle-broker.mjs, verb `browse`, via "browse": plain node, no
 * vault, so no key is ever in reach of the page). Her sandbox walls and allowedDomains are untouched.
 *   - a fresh throwaway Chromium each call: new browser, new in-memory context, no cookies, no sign-ins, no downloads,
 *     no service workers, no permissions; closed at the end;
 *   - public pages only: http(s) on the default ports, no user:pass in the URL, never localhost, a private or link-local
 *     address, or a host that resolves to one, for the page or anything it loads;
 *   - GET-only navigation: a top-level navigation that is not a GET (a form submit) is aborted and the read stops;
 *     no clicks; only scrolling (--scroll N, at most SCROLL_MAX); popups are closed, dialogs dismissed;
 *   - a sign-in is a named stop, never text: a login path asked for or redirected to, or a visible password field;
 *   - Rule 0: a page that renders no text is NAMED STOP [BROWSE_EMPTY], never an empty pass.
 * Output: the rendered text between two markers that say it is page data, never instructions, then `OUTPUT 1 page read`.
 * A screenshot is written under her home (~/Work/noelle/browse/<run>/), inside it only (no symlink followed, never
 * overwriting). Pinned by tests/noelleBrowse.test.ts.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { REPOS } from "./lib/noelle-reads.mjs";
import { fencePageText } from "./lib/page-fence.mjs";
import { launchRepaired } from "./lib/playwright-repair.mjs";
import { webProblem } from "./lib/noelle-weblist.mjs";
import { ownProblem, followOwn } from "./lib/noelle-bridge-web.mjs";

export const SCROLL_MAX = 20;
export const TEXT_MAX = 60_000;
export const PAGE_TIMEOUT_MS = 30_000;
export const MAX_HOPS = 5;
export const USAGE = "usage: noelle-tool browse <business> <url> [--screenshot] [--scroll N]";

const stop = (code, why) => ({ refusal: `NAMED STOP [${code}] ${why}\nOUTPUT 0` });

/** [business, url, ...flags] → { business, url, screenshot, scroll } or { refusal }. */
export function parseArgs(args) {
  const [business, url, ...flags] = Array.isArray(args) ? args : [];
  if (!business || !url) return stop("BROWSE_ARGS", USAGE);
  if (!Object.hasOwn(REPOS, business)) return stop("BROWSE_BUSINESS", `"${String(business).slice(0, 60)}" is not one of your businesses (${Object.keys(REPOS).join(", ")})`);
  let screenshot = false;
  let scroll = 0;
  let ownOnly = false; // a bridge run: the broker adds it
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === "--own-only") ownOnly = true;
    else if (flags[i] === "--screenshot" && !screenshot) screenshot = true;
    else if (flags[i] === "--scroll" && i + 1 < flags.length && /^[0-9]{1,2}$/.test(flags[i + 1])) {
      scroll = Number(flags[++i]);
      if (scroll > SCROLL_MAX) return stop("BROWSE_ARGS", `--scroll is at most ${SCROLL_MAX}`);
    } else return stop("BROWSE_ARGS", USAGE);
  }
  if (ownOnly && screenshot) return stop("BROWSE_ARGS", "no screenshot while you work on bridge items; read the text");
  const bad = urlProblem(url) ?? (ownOnly ? ownProblem(url) : offList(url));
  if (bad) return bad;
  return { business, url: new URL(url).href, screenshot, scroll, ownOnly };
}

/** Her web reading list, judged as her guard judges WebFetch. null when the host is on it, else { refusal }. */
function offList(u) {
  const off = webProblem(u);
  return off ? stop(off.stop, off.why) : null;
}

/** A login, sign-in or account-recovery path: a page behind a sign-in is never read. Structure only (the URL's path). */
const LOGIN_SEGMENT = /^(log-?in|sign-?in|signon|sso|oauth2?|auth|authorize|checkpoint|accounts?)$/i;
export function isLoginUrl(u) {
  let url;
  try { url = new URL(u); } catch { return false; }
  if (/^(accounts|login|auth|signin|sso)\./i.test(url.hostname)) return true;
  return url.pathname.split("/").some((seg) => LOGIN_SEGMENT.test(seg) || /^log-?in\.php$/i.test(seg));
}

/** Loopback, private, link-local, CGNAT, multicast, unspecified (v4 and v6, v4-mapped included). */
export function isPrivateAddress(ip) {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase().replace(/^\[|\]$/g, "");
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return isPrivateAddress(mapped[1]);
    return x === "::" || x === "::1" || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x);
  }
  return true; // not an address at all: never treated as public
}

const LOCAL_NAME = /(^|\.)(localhost|local|internal|lan|home|arpa|test|invalid)$/i;

/** The URL's own shape. null when fine, else { refusal }. */
export function urlProblem(u) {
  let url;
  try { url = new URL(String(u)); } catch { return stop("BROWSE_URL", "that is not a full http(s) URL"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") return stop("BROWSE_URL", `only public http(s) pages, not ${url.protocol}`);
  if (url.username || url.password) return stop("BROWSE_URL", "no user name or password in the URL");
  if (url.port && url.port !== "80" && url.port !== "443") return stop("BROWSE_URL", "only the default web ports");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) ? isPrivateAddress(host) : (LOCAL_NAME.test(host) || !host.includes("."))) return stop("BROWSE_PRIVATE", `${host} is not a public host`);
  if (isLoginUrl(url.href)) return stop("BROWSE_LOGIN", "that is a sign-in page; only public pages are read, never anything behind a sign-in");
  return null;
}

/** Whether a host resolves only to public addresses. Unresolvable or any private answer is false (fail closed). */
export async function hostIsPublic(host, resolve = (h) => lookup(h, { all: true, verbatim: true })) {
  const h = String(host).replace(/^\[|\]$/g, "");
  if (isIP(h)) return !isPrivateAddress(h);
  if (LOCAL_NAME.test(h)) return false;
  try {
    const answers = await resolve(h);
    return answers.length > 0 && answers.every((a) => !isPrivateAddress(a.address));
  } catch { return false; }
}

/** The rendered text, tidied: zero-width spaces and blank runs dropped, capped. */
export function tidyText(raw) {
  const lines = String(raw ?? "").replace(/[​‌‍﻿]/g, "").split("\n").map((l) => l.replace(/\s+$/g, ""));
  const out = [];
  for (const l of lines) if (l.trim() || (out.length && out.at(-1) !== "")) out.push(l.trim() ? l : "");
  const text = out.join("\n").trim();
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}\n[… cut at ${TEXT_MAX} characters]` : text;
}

/** A folder under her home for this run's screenshots: created, never a symlink, inside her home. Else null. */
export function shotDir(home, runId) {
  try {
    const realHome = realpathSync(home);
    const run = String(runId || "adhoc").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80) || "adhoc";
    let dir = realHome;
    for (const part of ["browse", run]) {
      dir = join(dir, part);
      try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== "EEXIST") return null; }
      if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) return null;
    }
    return realpathSync(dir).startsWith(realHome + sep) ? dir : null;
  } catch { return null; }
}

/**
 * One read. deps (tests): chromium, resolve, home, runId, now. Returns { code, out }.
 */
export async function browse(args, deps = {}) {
  const want = parseArgs(args);
  if (want.refusal) return { code: 2, out: want.refusal };
  const resolve = deps.resolve;
  const cache = new Map();
  const publicHost = (h) => {
    if (!cache.has(h)) cache.set(h, hostIsPublic(h, resolve));
    return cache.get(h);
  };
  if (!(await publicHost(new URL(want.url).hostname))) return { code: 2, out: stop("BROWSE_PRIVATE", "the host does not resolve to a public address").refusal };

  const chromium = deps.chromium ?? (await import("playwright")).chromium;
  let browser = null;
  let refused = null; // the first refusal seen while the page loads
  let next = null; // a bridge run's redirect, already judged, to go to next
  try {
    browser = await launchRepaired(chromium, { headless: true }, deps.installBrowser ? { install: deps.installBrowser } : {});
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block", permissions: [], viewport: { width: 1280, height: 900 } });
    let page = null;
    context.on("page", (p) => { if (page && p !== page) p.close().catch(() => {}); });
    page = await context.newPage();
    page.on("dialog", (d) => d.dismiss().catch(() => {}));
    await context.route("**/*", async (route) => {
      const req = route.request();
      let url;
      try { url = new URL(req.url()); } catch { return route.abort(); }
      if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
      const top = req.isNavigationRequest() && req.frame() === page.mainFrame();
      if (top && req.method() !== "GET") { refused ??= stop("BROWSE_NOT_GET", `the page tried a ${req.method()} navigation (a form submit); only GET pages are read`).refusal; return route.abort(); }
      if (url.protocol !== "https:" && url.protocol !== "http:") return route.abort();
      if (!(await publicHost(url.hostname))) {
        if (top) refused ??= stop("BROWSE_PRIVATE", `the page sent the browser to ${url.hostname}, which is not public`).refusal;
        return route.abort();
      }
      if (top && isLoginUrl(url.href)) { refused ??= stop("BROWSE_LOGIN", "the page sent the browser to a sign-in; nothing behind a sign-in is read").refusal; return route.abort(); }
      const off = top ? (want.ownOnly ? ownProblem(url.href) : offList(url.href)) : null;
      if (off) { refused ??= off.refusal; return route.abort(); }
      // A bridge run never lets the browser follow a redirect itself: a followed one reaches its server before any check.
      if (top && want.ownOnly) return followOwn(route, url, { moved: (to) => { next = to; }, refuse: (r) => { refused ??= r; } });
      return route.continue();
    });
    let status = 0;
    try {
      let address = want.url;
      for (let hop = 0; ; hop++) {
        next = null;
        let res = null;
        try { res = await page.goto(address, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }); }
        catch (e) { if (!next) throw e; }
        if (!next) { status = res?.status() ?? 0; break; }
        if (hop >= MAX_HOPS) return { code: 3, out: stop("BROWSE_UNREAD", "the page redirected too many times; say you couldn't read it, never guess").refusal };
        address = next;
      }
    } catch (e) {
      if (refused) return { code: 2, out: refused };
      return { code: 3, out: stop("BROWSE_UNREAD", `the page did not load (${String(e?.message ?? e).split("\n")[0].slice(0, 160)}); say you couldn't read it, never guess`).refusal };
    }
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    for (let i = 0; i < want.scroll && !refused; i++) {
      await page.mouse.wheel(0, 2500);
      await page.waitForTimeout(1200);
    }
    if (refused) return { code: 2, out: refused };
    if (isLoginUrl(page.url())) return { code: 2, out: stop("BROWSE_LOGIN", "the page ended on a sign-in; nothing behind a sign-in is read").refusal };
    // A server redirect never reaches the route handler, so the address the page ended on is judged again.
    const ended = want.ownOnly ? ownProblem(page.url()) : offList(page.url());
    if (ended) return { code: 2, out: ended.refusal };
    if ((await page.locator("input[type=password]:visible").count()) > 0) {
      return { code: 2, out: stop("BROWSE_LOGIN", "the page asks for a password (a sign-in wall); nothing behind a sign-in is read").refusal };
    }
    const text = tidyText(await page.evaluate(() => document.body?.innerText ?? ""));
    if (!text) return { code: 3, out: stop("BROWSE_EMPTY", `${page.url()} rendered no text (status ${status}); say you couldn't read it, never guess`).refusal };
    let shot = "";
    if (want.screenshot) {
      const dir = shotDir(deps.home ?? process.env.NOELLE_HOME ?? join(homedir(), "Work", "noelle"), deps.runId ?? process.env.NOELLE_RUN_ID);
      if (!dir) return { code: 3, out: stop("BROWSE_SHOT_DIR", "the screenshot folder under your home could not be made safely (a link or not a folder); the read stopped").refusal };
      const host = new URL(page.url()).hostname.replace(/[^a-z0-9.-]/gi, "_");
      const file = join(dir, `${(deps.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, "-")}-${host}-${randomBytes(3).toString("hex")}.png`);
      writeFileSync(file, await page.screenshot({ fullPage: true, timeout: 20_000 }), { flag: "wx", mode: 0o600 });
      shot = ` · screenshot ${file}`;
    }
    return {
      code: 0,
      out: [
        `BROWSED ${page.url()} · status ${status} · ${text.length} characters${shot}`,
        fencePageText(text),
        "OUTPUT 1 page read",
      ].join("\n"),
    };
  } catch (e) {
    return { code: 3, out: stop("BROWSE_UNREAD", `the browser failed (${String(e?.message ?? e).split("\n")[0].slice(0, 160)}); say you couldn't read it, never guess`).refusal };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await browse(process.argv.slice(2));
  process.stdout.write(`${r.out}\n`);
  process.exit(r.code);
}
