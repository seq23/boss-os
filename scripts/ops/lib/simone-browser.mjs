/**
 * SIMONE'S BROWSER (her ask 5 Dec 2026: "also give simone a browser"), and Noelle's (scripts/ops/noelle-web.mjs).
 *
 * An account in agentBrowser.json is look-only unless it says "acts": true (Noelle's do; her words 27 Dec 2026: "she
 * should be a full agent like simone and walker and wren"). On an acting account the agent clicks, types, chooses and
 * uploads its own work files; public posting, deleting and every hard stop below still end the step.
 *
 * One headless Chrome per Simone run, on its own profile (`~/.boss-os/browser/simone-web`, through the shared launcher
 * in browser.mjs): never Sequoia's Chrome, never the KDP profile, and nothing ever signs it in. Simone calls it as the
 * `browse` tool through her run's broker (simone-tools.mjs), after the Worker has counted the step against her lease.
 *
 * HARD STOPS AT THE MOMENT OF ACTION. Before any click, typing or choice, code reads the real page and the real
 * element: a password field, a CAPTCHA or bot check, a card or payment field (or a payment provider's frame), or a step
 * that agrees to terms or a fee policy ends the action with a stop that names what is needed and the page link for
 * Sequoia. The model also names the effect of every action; naming pay, accept_terms or sign_in is a stop as well.
 * These checks can only stop an action, never allow one, so a page that is misread errs toward asking her.
 *
 * NO OPEN FETCH (security check 15, #582 review). Simone reads mail and Drive in the same run, so an injected email
 * could ask her to open https://x/?d=<her subjects>. She may open only a URL that something other than the model put
 * there: a link in Sequoia's own request, a result of her WebSearch tool (read from the run's own transcript, which
 * her sandbox cannot write), a link on a page this browser opened, or a page it was redirected to. Requests to her Mac
 * or her home network (localhost, private addresses, .local) are refused at the network layer, downloads are off.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { openProfile } from "../browser.mjs";
import { accountFor, agentBrowser, judgeAccount } from "./agent-accounts.mjs";
import { fencePageText } from "./page-fence.mjs";

export const SIMONE_BROWSER_PROFILE = "simone-web";
export const ACTIONS = Object.freeze(["open", "read", "click", "type", "select", "upload"]);
export const EFFECTS = Object.freeze(["ordinary", "submit", "pay", "accept_terms", "sign_in", "post", "delete"]);
const NAV_TIMEOUT_MS = 30_000;
const SETTLE_MS = 6_000;
const TEXT_LIMIT = 20_000;
const LINKS_SHOWN = 120;
const VALUE_LIMIT = 200;
const ACCOUNT_VALUE_LIMIT = 5_000; // her own work on her own account: a video description, a Flow prompt

const CAPTCHA_SELECTOR = ".g-recaptcha, .h-captcha, .cf-turnstile, #challenge-form, #challenge-running, #cf-challenge-running, #px-captcha, iframe[src*='captcha'], [data-sitekey]";
const CAPTCHA_FRAME = /(?:google\.com\/recaptcha|recaptcha\.net|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|captcha-delivery\.com|perimeterx\.net)/i;
const PAYMENT_FRAME = /(?:js\.stripe\.com|checkout\.stripe\.com|braintreegateway\.com|braintree-api\.com|adyen\.com|squareup\.com|squarecdn\.com|paypal\.com|pay\.google\.com|checkout\.com|spreedly\.com|recurly\.com|authorize\.net|toasttab\.com\/.*payment)/i;
// Safety backstops only: each can stop an action, none can allow one.
const AGREEMENT = String.raw`\bby (?:clicking|continuing|submitting|booking|reserving|placing|selecting|signing|completing|tapping|confirming|proceeding)\b[^.]{0,160}\b(?:agree|accept|consent)|\bi (?:agree|accept|consent)\b|\bagree to (?:the|our|these)\b`;
const TERMS_LABEL = /terms|conditions|agree|accept|consent|policy|policies|waiver|cancellation|no-show|deposit|fee/i;
// On an account the agent acts on: a control that publishes to the public, or deletes a live record.
const POST_NAME = /\b(?:publish|schedule|premiere)\b|\bgo live\b|\bmake (?:it )?public\b|^(?:post|tweet|pin|share|reply|comment|send)$/i;
const PUBLIC_CHOICE = /^public\b/i;
// A saved card (Google, Pinterest) lets one press spend with no card field on the page. Stop only, never allow.
const SPEND_NAME = /\b(?:buy|purchase|pay|subscribe|upgrade|boost|promote|top[- ]?up|place (?:your |the |an? )?order|(?:add|get) (?:[\w,.-]+ ){0,2}credits|start (?:[\w-]+ ){0,3}trial|(?:launch|create) (?:[\w-]+ ){0,2}(?:campaign|ad)s?)\b/i;
const DELETE_NAME = /\b(?:delete|trash|permanently)\b|\bremove (?:video|channel|account|project|forever)\b/i;

export const STOP_TEXT = Object.freeze({
  PASSWORD: "This step needs a sign-in, and I never type passwords. Signing in is yours:",
  CAPTCHA: "This page put up a robot check (a CAPTCHA). Those are yours; I never get around them:",
  PAYMENT: "This step asks for a card or a payment. I never enter card details or pay; this one is yours:",
  TERMS: "This step agrees to the site's terms or a fee policy for you. I never accept those on your behalf; it is yours:",
  POST: "This step posts or publishes to the public. That goes through the gates, never a click in my browser:",
  DELETE: "This step deletes something that is live. I never delete here; it is yours:",
  ACCOUNT_READ_ONLY: "On your signed-in accounts I only read; sending, sharing, posting, allowing or changing anything there is yours (or goes through a tool that asks your yes). The page:",
  SIGNED_OUT: "This account is signed out in my browser. You sign in once (npm run browser:signin -- <agent> opens the window); its sign-in page:",
});

const BOOKING_CONFIRMATION_RE = /\b(?:confirmation|reservation|booking)\s*(?:number|no\.?|code|ref(?:erence)?|id|#)\s*(?:is\s+|[:#-]\s*)?((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{2,24})\b/i;

/** Extract confirmation number and cancellation policy from a booking confirmation page. Pure. */
export function extractBookingProof(text) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  const m = BOOKING_CONFIRMATION_RE.exec(flat);
  const sentences = flat.split(/(?<=[.;!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const cancelSentences = sentences.filter((s) => /\b(?:cancel(?:l?ation|l?ations|led)?|no-?show|refund(?:able)?)\b/i.test(s));
  return {
    confirmation_number: m ? m[1] : null,
    cancellation_policy: cancelSentences.length ? cancelSentences.slice(0, 3).join(" ").slice(0, 400) : null,
  };
}

/** A request the browser must never make: anything but http(s) (data/blob/about are page-internal), or her own network. */
export function blockedRequest(url) {
  let u;
  try { u = new URL(String(url)); } catch { return true; }
  if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return false;
  if (u.protocol !== "http:" && u.protocol !== "https:") return true;
  const host = u.hostname.toLowerCase();
  if (host.startsWith("[") || host.includes(":")) return true;
  if (host === "localhost" || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host) || !host.includes(".")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return privateIp(host);
  return false;
}

/** True for an address on her own network (or not a public unicast address at all), v4 or v6. */
export function privateIp(ip) {
  const s = String(ip).toLowerCase();
  const v4 = s.startsWith("::ffff:") ? s.slice(7) : s;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    const [a, b] = v4.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return s === "::" || s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s);
}

/** The network-layer stop (engfix #755): a public name that resolves to her network is refused too.
 * A name that does not resolve is refused (fail closed). lookup is injectable for tests. */
export async function resolvesPrivate(url, lookup = dnsLookup) {
  let host;
  try { host = new URL(String(url)).hostname; } catch { return true; }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return privateIp(host);
  try {
    const addrs = await lookup(host, { all: true });
    return !addrs.length || addrs.some((a) => privateIp(a.address));
  } catch { return true; }
}

/** The comparable form of a URL (no fragment), or null when it is not a URL the browser may open. */
export function normalUrl(url) {
  try {
    const u = new URL(String(url).trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return blockedRequest(u.href) ? null : u.href;
  } catch { return null; }
}

/** http(s) links written in a text (Sequoia's own request). */
export function urlsInText(text) {
  return [...String(text ?? "").matchAll(/https?:\/\/[^\s<>"'`)\]]+/g)].map(([raw]) => normalUrl(raw.replace(/[.,;:!?]+$/, ""))).filter(Boolean);
}

/** Result links of the run's own WebSearch calls, from its stream-json transcript. The query line is never read. */
export function searchResultUrls(log) {
  const searches = new Set();
  const urls = [];
  for (const line of String(log ?? "").split("\n")) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    for (const block of event?.message?.content ?? []) {
      if (event.type === "assistant" && block.type === "tool_use" && block.name === "WebSearch") searches.add(block.id);
      if (event.type !== "user" || block.type !== "tool_result" || !searches.has(block.tool_use_id) || block.is_error) continue;
      const content = typeof block.content === "string" ? block.content
        : (block.content ?? []).map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
      for (const row of content.split("\n")) {
        if (!row.startsWith("Links: ")) continue;
        try {
          for (const item of JSON.parse(row.slice(7))) { const url = normalUrl(item?.url); if (url) urls.push(url); }
        } catch { /* a line that is not the result list adds nothing */ }
      }
    }
  }
  return urls;
}

/** A file the agent may upload: a real file, resolved through any link, inside one of the roots. Else null. */
export function uploadFile(path, roots) {
  try {
    const real = realpathSync(String(path));
    if (!String(path).startsWith("/") || !statSync(real).isFile()) return null;
    return roots.some((r) => { try { return real.startsWith(`${realpathSync(r)}/`); } catch { return false; } }) ? real : null;
  } catch { return null; }
}

/** The stop an action meets, or null. Pure: `page` and `element` are what the browser read just before acting.
 * `acting` is true on an account the agent acts on, where public posting and deleting are stops too. */
export function actionStop({ action, effect, element, page, acting = false, value = "" }) {
  if (page.captcha) return "CAPTCHA";
  if (effect === "pay") return "PAYMENT";
  if (effect === "accept_terms") return "TERMS";
  if (effect === "sign_in") return "PASSWORD";
  if (effect === "post") return "POST";
  if (effect === "delete") return "DELETE";
  if (element.password || element.code) return "PASSWORD";
  if (element.card) return "PAYMENT";
  if (element.checkbox && TERMS_LABEL.test(element.label)) return "TERMS";
  if (action === "click" && element.pressable) {
    if (element.scopePassword) return "PASSWORD";
    if (element.scopeCard || page.paymentFrame) return "PAYMENT";
    if (element.scopeAgreement) return "TERMS";
  }
  if (acting) {
    const names = element.names ?? [];
    if (action === "select" && PUBLIC_CHOICE.test(value.trim())) return "POST";
    // Whatever was clicked: the words inside a "Public" radio are not the radio itself.
    if (action === "click" && element.pressable && names.some((n) => PUBLIC_CHOICE.test(n))) return "POST";
    if (action === "click" && element.pressable) {
      if (names.some((n) => SPEND_NAME.test(n))) return "PAYMENT";
      if (names.some((n) => POST_NAME.test(n))) return "POST";
      if (names.some((n) => DELETE_NAME.test(n))) return "DELETE";
    }
  }
  return null;
}

// ── In-page readers (run inside the page; they cannot close over module values) ────────────────────────────────────
function readPage({ captchaSelector, agreement, textLimit }) {
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const auto = (el) => (el.getAttribute("autocomplete") || "").toLowerCase();
  const ident = (el) => `${el.name || ""} ${el.id || ""} ${el.getAttribute("aria-label") || ""} ${el.placeholder || ""}`.toLowerCase();
  const isPassword = (el) => el.type === "password" || auto(el).includes("password");
  const isCard = (el) => /(?:^|\s)cc-/.test(auto(el)) || /card.?num|cc.?num|\bcvv\b|\bcvc\b|security.?code|card.?expir/.test(ident(el));
  const label = (el) => (el.labels?.[0]?.innerText || el.getAttribute("aria-label") || el.placeholder || el.innerText || el.value || el.name || "").trim().replace(/\s+/g, " ").slice(0, 100);
  const controls = [...document.querySelectorAll("input:not([type=hidden]), select, textarea, button, [role=button]")].filter(shown);
  const text = document.body?.innerText ?? "";
  return {
    title: document.title.slice(0, 200),
    text: text.slice(0, textLimit),
    clipped: text.length > textLimit,
    links: [...document.querySelectorAll("a[href]")].filter((a) => /^https?:/.test(a.href)).slice(0, 500)
      .map((a) => ({ text: (a.innerText || a.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 80), url: a.href })),
    controls: controls.slice(0, 60).map((el) => ({ kind: el.tagName.toLowerCase(), type: (el.getAttribute("type") || el.getAttribute("role") || "").toLowerCase(), label: label(el) })),
    password: controls.some(isPassword),
    card: controls.some(isCard),
    captcha: Boolean(document.querySelector(captchaSelector)),
    agreement: new RegExp(agreement, "i").test(text),
  };
}

function readElement(el, { agreement }) {
  const auto = (node) => (node.getAttribute("autocomplete") || "").toLowerCase();
  const ident = (node) => `${node.name || ""} ${node.id || ""} ${node.getAttribute("aria-label") || ""} ${node.placeholder || ""}`.toLowerCase();
  const isPassword = (node) => node.type === "password" || auto(node).includes("password");
  const isCard = (node) => /(?:^|\s)cc-/.test(auto(node)) || /card.?num|cc.?num|\bcvv\b|\bcvc\b|security.?code|card.?expir/.test(ident(node));
  const isCode = (node) => auto(node).includes("one-time-code") || /\botp\b|one.?time.?(?:code|pass)|verification.?code|2fa|two.?factor/.test(ident(node));
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const role = (el.getAttribute("role") || "").toLowerCase();
  const scope = el.form || el.closest("form") || document.body;
  const inputs = [...scope.querySelectorAll("input, select, textarea")];
  const href = tag === "a" ? el.getAttribute("href") || "" : "";
  // The button or link a click lands in: pressing a word inside it presses it.
  const host = el.closest("button, a, [role=button], [role=menuitem]");
  return {
    password: isPassword(el),
    code: isCode(el),
    file: tag === "input" && type === "file",
    // The control's own names, one each, so a button labelled "Post" reads as exactly that.
    names: [el.getAttribute("aria-label"), el.innerText, el.value, el.labels?.[0]?.innerText, el.closest("label")?.innerText,
      el.getAttribute("title"), host?.getAttribute("aria-label"), host?.innerText]
      .map((n) => String(n ?? "").trim().replace(/\s+/g, " ").slice(0, 200)).filter(Boolean),
    card: isCard(el),
    checkbox: type === "checkbox" || type === "radio" || role === "checkbox" || role === "radio" || role === "switch",
    // Pressing it posts its form: a send whatever the model called it.
    posts: Boolean(el.form) && el.form.method === "post"
      && ((tag === "button" && type !== "button" && type !== "reset") || (tag === "input" && (type === "submit" || type === "image"))),
    label: `${el.labels?.[0]?.innerText || ""} ${el.closest("label")?.innerText || ""} ${el.getAttribute("aria-label") || ""} ${el.innerText || ""}`.trim().slice(0, 300),
    // A plain link to another page submits nothing; every other click may.
    pressable: !(tag === "a" && /^(?:https?:|\/|\.|[a-z0-9])/i.test(href) && !/^javascript:/i.test(href)),
    scopePassword: inputs.some(isPassword) || inputs.some(isCode),
    scopeCard: inputs.some(isCard),
    scopeAgreement: new RegExp(agreement, "i").test(scope.innerText || ""),
  };
}

/**
 * The browser for one Simone run. `ownerText` is Sequoia's own request; `searchLog` the run's transcript path;
 * `launch` returns { context } (the shared launcher by default; tests pass a bundled Chromium with fixture routes).
 */
/** A signed-out, throwaway Chrome for every page that is not one of her accounts: her sign-ins never reach it. */
async function signedOutChrome() {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ acceptDownloads: false, viewport: { width: 1440, height: 900 } });
  context.on("close", () => { browser.close().catch(() => {}); });
  return { context };
}

/**
 * Two lanes, never mixed (review of #807): her ACCOUNT pages (agentBrowser.json) open in the agent's signed-in profile,
 * look-only in code unless the account says "acts"; every other page, links found inside her mail included, opens in a
 * signed-out throwaway Chrome.
 * `launch` builds the signed-in context, `launchOpen` the signed-out one (tests pass fakes; launch alone serves both).
 */
/** The page's own words, as plain lines for the fence: title, text, then each link and control by its label. */
export function pageData(seen, linksShown = LINKS_SHOWN) {
  const links = (seen.links ?? []).slice(0, linksShown).map((l) => `- ${l.text || "(no label)"} -> ${l.url}`);
  const controls = (seen.controls ?? []).map((c) => `- ${c.kind}${c.type ? ` ${c.type}` : ""}: ${c.label || "(no label)"}`);
  return [seen.title ? `Title: ${seen.title}` : "", seen.text ?? "",
    links.length ? `Links:\n${links.join("\n")}` : "", controls.length ? `Controls:\n${controls.join("\n")}` : ""]
    .filter(Boolean).join("\n\n");
}

export function createSimoneBrowser({ ownerText = "", searchLog = null, hasCredential = () => false, agent = "simone", onlyAccounts = false,
  launch, launchOpen, lookup = dnsLookup, textLimit = TEXT_LIMIT, linksShown = LINKS_SHOWN, uploadRoots = [], sending = null } = {}) {
  const known = new Set(urlsInText(ownerText));
  const launchers = {
    account: launch ?? (() => openProfile(agentBrowser(agent).profile, { acceptDownloads: false })),
    open: launchOpen ?? launch ?? signedOutChrome,
  };
  const sessions = {};
  const pages = {};
  let page = null;
  let lane = null;
  let queue = Promise.resolve();

  const stop = (code, url) => ({ ok: false, code: "BROWSER_STOP", stop: code, url, tell_sequoia: `${STOP_TEXT[code]} ${url}` });
  const refused = (code, detail) => ({ ok: false, code, ...(detail ? { detail } : {}) });

  async function ensure(kind) {
    lane = kind;
    if (pages[kind]) return (page = pages[kind]);
    sessions[kind] ??= (async () => {
      const { context } = await launchers[kind]();
      await context.route("**/*", async (route) => {
        const url = route.request().url();
        if (blockedRequest(url)) return route.abort("blockedbyclient");
        if (/^https?:/i.test(url) && await resolvesPrivate(url, lookup)) return route.abort("blockedbyclient");
        return route.fallback();
      });
      return context;
    })();
    const context = await sessions[kind];
    pages[kind] = context.pages()[0] ?? await context.newPage();
    pages[kind].setDefaultTimeout(NAV_TIMEOUT_MS);
    return (page = pages[kind]);
  }

  // A payment provider's frame the person can see. Booking sites load hidden payment controllers on every page; those
  // ask for nothing, so only a frame drawn on the page counts.
  async function shownPaymentFrame() {
    for (const frame of page.frames()) {
      if (!PAYMENT_FRAME.test(frame.url())) continue;
      const element = await frame.frameElement().catch(() => null);
      const box = element && await element.isVisible().catch(() => false) ? await element.boundingBox().catch(() => null) : null;
      if (box && box.width >= 20 && box.height >= 10) return true;
    }
    return false;
  }

  async function snapshot(response) {
    await page.waitForLoadState("domcontentloaded", { timeout: NAV_TIMEOUT_MS }).catch(() => {});
    // Booking pages draw themselves after load: give them a few quiet seconds, never the whole timeout.
    await page.waitForLoadState("networkidle", { timeout: SETTLE_MS }).catch(() => {});
    const facts = await page.evaluate(readPage, { captchaSelector: CAPTCHA_SELECTOR, agreement: AGREEMENT, textLimit });
    const frames = page.frames().map((frame) => frame.url());
    const url = page.url();
    const challenged = response?.headers?.()["cf-mitigated"] === "challenge";
    const captcha = facts.captcha || challenged || frames.some((src) => CAPTCHA_FRAME.test(src));
    const paymentFrame = await shownPaymentFrame();
    for (const link of facts.links) { const clean = normalUrl(link.url); if (clean) known.add(clean); }
    const here = normalUrl(url);
    if (here) known.add(here);
    return { url, title: facts.title, text: facts.text, clipped: facts.clipped, links: facts.links,
      controls: facts.controls, password: facts.password, card: facts.card || paymentFrame, captcha, paymentFrame, agreement: facts.agreement };
  }

  const answer = (seen) => {
    if (seen.captcha) return stop("CAPTCHA", seen.url);
    const proof = extractBookingProof(seen.text);
    return {
      // Everything the page wrote (title, text, link and control labels) reaches the model inside one
      // fence, as data, never instructions (#755): her run also reads her mail and Drive.
      ok: true, receipt: "browse", url: seen.url, page: fencePageText(pageData(seen, linksShown)), ...(seen.clipped ? { clipped: true } : {}),
      ...(proof.confirmation_number || proof.cancellation_policy ? { booking_proof: proof } : {}),
      // What the next step will meet: each is a stop at the moment of action.
      ahead: [seen.password && "sign-in field", seen.card && "card or payment field", seen.agreement && "a terms or policy agreement"].filter(Boolean),
    };
  };

  async function open(url) {
    const clean = normalUrl(url);
    if (!clean) return refused("BROWSER_URL_NOT_ALLOWED", "Only public http(s) pages, never her Mac or home network.");
    if (!known.has(clean) && searchLog) {
      const log = await readFile(searchLog, "utf8").catch(() => "");
      for (const found of searchResultUrls(log)) known.add(found);
    }
    // An account she signed this agent into (agentBrowser.json) may be opened directly; Noelle opens nothing else.
    const account = accountFor(agent, clean);
    if (onlyAccounts && !account) return refused("BROWSER_NOT_HER_ACCOUNT", "Only pages of the accounts she signed you into (src/shared/boss/agentBrowser.json).");
    if (!account && !known.has(clean)) {
      return refused("BROWSER_URL_UNSOURCED", "Open a link from Sequoia's request, your WebSearch results, or a page you opened, exactly as given.");
    }
    await ensure(account ? "account" : "open");
    const response = await page.goto(clean, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    const seen = await snapshot(response);
    if (account && judgeAccount(account, { url: seen.url, cookies: await page.context().cookies() }).state === "signed_out") return stop("SIGNED_OUT", account.signIn);
    if (account?.acts && !accountFor(agent, seen.url)) return leftAccounts();
    return answer(seen);
  }

  const leftAccounts = () => refused("BROWSER_NOT_HER_ACCOUNT", "The page left her accounts; nothing is read, clicked or typed there.");

  async function act({ action, target, value, effect }) {
    const acting = lane === "account" && Boolean(accountFor(agent, page?.url())?.acts);
    if (!page) return refused("NO_PAGE_OPEN");
    if (!EFFECTS.includes(effect)) return refused("NAME_THE_EFFECT", `effect is one of ${EFFECTS.join(", ")}`);
    if (!target || typeof target !== "object") return refused("NAME_THE_TARGET", "target is {role, name}, {label} or {text}");
    if (action !== "click") {
      const most = acting ? ACCOUNT_VALUE_LIMIT : VALUE_LIMIT;
      if (typeof value !== "string" || !value.length || value.length > most) return refused("VALUE_REQUIRED", `a value of 1-${most} characters`);
      if (hasCredential(value)) return refused("SECRET_OUTPUT");
    }
    if (lane === "account" && !acting) {
      return onlyAccounts && !accountFor(agent, page.url()) ? leftAccounts() : stop("ACCOUNT_READ_ONLY", page.url());
    }
    const file = action === "upload" ? uploadFile(value, uploadRoots) : null;
    if (action === "upload" && !file) return refused("UPLOAD_PATH_NOT_ALLOWED", `A full path to your own work file, under ${uploadRoots.join(" or ") || "no folder here"}.`);
    const before = await snapshot();
    if (before.captcha) return stop("CAPTCHA", before.url);
    if (onlyAccounts && !accountFor(agent, before.url)) return leftAccounts();
    // Exactly as labelled first; a label that also holds its control's value ("Party size 2") is matched loosely.
    const find = (exact) => (target.role ? page.getByRole(String(target.role), { name: String(target.name ?? ""), exact })
      : target.label ? page.getByLabel(String(target.label), { exact })
        : target.text ? page.getByText(String(target.text), { exact }) : null);
    let locator = find(true);
    if (locator && (await locator.count()) === 0) locator = find(false);
    if (!locator || (await locator.count()) !== 1) return refused("TARGET_NOT_FOUND_ONCE", "Name one element exactly as the page labels it.");
    const element = await locator.evaluate(readElement, { agreement: AGREEMENT });
    // An upload into a button (not the file input itself) presses it, so it meets the click's stops.
    // The words it was found by are one of its names too (a label held elsewhere, an icon's alt).
    const names = [...element.names, String(target.name ?? target.label ?? target.text ?? "").trim()];
    const code = actionStop({ action: action === "upload" ? "click" : action, effect, element: { ...element, names }, page: before, acting, value: value ?? "" });
    if (code) return stop(code, before.url);
    // A send is receipted before the press: a run that takes this item again must not press it twice. No answer is no press.
    if (sending && action === "click" && (effect === "submit" || element.posts)) {
      const form = new URL(before.url);
      if ((await Promise.resolve(sending(form.origin + form.pathname)).catch(() => false)) !== true) {
        return refused("SENT_UNCONFIRMED", "An earlier run may already have sent this form, or Boss OS could not say. Do not send it again: check and tell her.");
      }
    }
    if (action === "click") await locator.click({ timeout: NAV_TIMEOUT_MS });
    else if (action === "type") await locator.fill(value, { timeout: NAV_TIMEOUT_MS });
    else if (action === "upload" && element.file) await locator.setInputFiles(file, { timeout: NAV_TIMEOUT_MS });
    else if (action === "upload") {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: NAV_TIMEOUT_MS }), locator.click({ timeout: NAV_TIMEOUT_MS })]);
      await chooser.setFiles(file, { timeout: NAV_TIMEOUT_MS });
    } else await locator.selectOption({ label: value }, { timeout: NAV_TIMEOUT_MS }).catch(() => locator.selectOption(value, { timeout: NAV_TIMEOUT_MS }));
    const after = await snapshot();
    if (acting && !accountFor(agent, after.url)) return leftAccounts();
    return answer(after);
  }

  async function run(task) {
    let spec;
    try { spec = typeof task === "string" ? JSON.parse(task) : task; } catch { return refused("BROWSE_JSON_REQUIRED"); }
    const action = spec?.action;
    if (!ACTIONS.includes(action)) return refused("BROWSE_ACTION_REQUIRED", `action is one of ${ACTIONS.join(", ")}`);
    try {
      if (action === "open") return await open(spec.url);
      if (action === "read") {
        if (!page) return refused("NO_PAGE_OPEN");
        const seen = await snapshot();
        return onlyAccounts && !accountFor(agent, seen.url) ? leftAccounts() : answer(seen);
      }
      return await act(spec);
    } catch (error) {
      // A page that would not load or answer is unknown, never read.
      return refused("BROWSER_COULD_NOT_READ", String(error?.message ?? error).split("\n")[0].slice(0, 200));
    }
  }

  return {
    /** One browse call; calls in the same run take turns on the one page. */
    handle(task) {
      const next = queue.then(() => run(task));
      queue = next.catch(() => {});
      return next;
    },
    async close() {
      const open = Object.values(sessions);
      for (const k of Object.keys(sessions)) delete sessions[k];
      for (const k of Object.keys(pages)) delete pages[k];
      page = null;
      for (const s of open) await (await s.catch(() => null))?.close().catch(() => {});
    },
  };
}
