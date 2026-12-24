/**
 * WHAT THE WATCH DOES ABOUT WHAT IT SAW, and the one line she reads. Every outside hand is passed in,
 * so a test drives each one. It does only safe, reversible things: pause a site's new pages, ease and
 * give them back, open a repair card, hand Google a sitemap again. No page is removed, hidden or
 * edited. A thing that failed is said as failed and tried again while the fall is open; a pause that
 * was undone by hand is never put back.
 */
import { daysBetween } from "./rules.mjs";
import { emptyState } from "./run.mjs";
import { EASE_DAYS } from "./hold.mjs";
import { siteInfo } from "./sites.mjs";
import { MAKERS, makersOf } from "../switches/pages.mjs";

export const STALE_SITEMAP_DAYS = 30;
export const MANUAL = "Look at Search Console > Security & Manual Actions > Manual actions.";
export const PENALTY = "To check for a Google penalty: Search Console > Security & Manual Actions > Manual actions.";
export const YOURS = "Removing or merging pages is yours to decide; none were touched.";
const FALLS = new Set(["alarm", "raised", "standing", "still_down"]);
/** Refusals a retry cannot change. */
const FINAL = new Set(["not a site Boss OS may act on", "no_switch", "already switched off by hand"]);
/**
 * Whether this answer to ease, release or undo ends the watch's hold on a site. One definition, so the site's
 * other page jobs are let go exactly when the watch lets go of the site.
 */
export function letsGo(action, r) {
  if (action === "hold") return false;
  if (r.done) return r.why !== "slow" && r.why !== "already slow";
  return FINAL.has(r.why) || r.why === "not paused by Boss OS";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const views = (n) => (n > 0 && n < 1 ? "under 1" : Math.round(n ?? 0).toLocaleString("en-US"));
export const shortDay = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** The words for a fall whose plain "from X to Y" would mislead (shape.mjs). Null: say it plain. */
export function shapeWords(shape, to) {
  if (!shape) return null;
  if (shape.kind === "edge") return `already falling when our records start (${shortDay(shape.since)}), ${views(to)} Google views a day now`;
  const day = shortDay(shape.start);
  if (shape.kind === "rise") return `${views(to)} Google views a day since ${day}; it was about ${views(shape.usual)} a day before a short rise`;
  const after = to < 1 ? `then stopped on ${day}` : `then from ${day} about ${views(to)} a day`;
  const days = `${shape.days} day${shape.days === 1 ? "" : "s"}`;
  return shape.kind === "new" ? `new site, Google showed it for ${days}, ${after}` : `only ${days} with Google views before this, ${after}`;
}

/** The engine's settings file holds only the engine: a site with another page job never reads "New pages are paused". */
const pagesOf = (site) => (makersOf(site).length > 1 ? "The search engine's new pages" : "New pages");

/** The other page jobs: what is being switched off (the Worker's answer), and what is still left running. */
function otherWords(site, r) {
  const also = r.also ?? [];
  const running = makersOf(site).filter((id) => !MAKERS[id].engine && !also.includes(MAKERS[id].what)).map((id) => MAKERS[id].what);
  return (also.length ? ` Also being switched off: ${also.join(", ")}.` : "")
    + (running.length ? ` Still running: ${running.join(", ")}. Pause the site on Jobs, On and off.` : "");
}

export function pauseWords(r, site) {
  return `${engineWords(r, site)}${r.why === "not a site Boss OS may act on" ? "" : otherWords(site, r)}`;
}

function engineWords(r, site) {
  if (r.done && (r.why === "paused" || r.why === "already paused")) return `${pagesOf(site)} are paused.`;
  if (r.why === "already switched off by hand") return `${pagesOf(site)} were already switched off.`;
  if (r.why === "no_switch") return "It has no page switch Boss OS can use in its settings, so the search engine was not paused.";
  if (r.why === "not a site Boss OS may act on") return "Its pages are handled elsewhere, so nothing was changed.";
  return `New pages could not be paused (${r.why}); trying again tomorrow.`;
}

/** The same outcome in a few words, for the first run's backlog. */
export function pauseShort(r, site) {
  const more = r.why === "not a site Boss OS may act on" ? "" : otherWords(site, r);
  return `${engineShort(r)}${more}`;
}

function engineShort(r) {
  if (r.done && (r.why === "paused" || r.why === "already paused")) return "Page engine paused.";
  if (r.why === "already switched off by hand") return "Page engine was already off.";
  if (r.why === "no_switch") return "No page switch, nothing paused.";
  if (r.why === "not a site Boss OS may act on") return "Handled elsewhere, nothing changed.";
  return `Pause failed (${r.why}), trying tomorrow.`;
}

/** A cause is only ever one dated before the fall (cause.mjs). Anything else is what is there today. */
const notKnown = (cause) => `Cause not known yet.${cause.seen ? ` Seen today: ${cause.seen}.` : ""}`;

export function cardFor(site, repo, e, cause) {
  const finding = cause.short ? `The daily check found ${cause.words}.${cause.seen ? ` Also seen today: ${cause.seen}.` : ""}` : `The daily check saw today: ${cause.seen}. That may not be why the views fell.`;
  return {
    title: `Fix what broke Google views on ${site}`,
    prompt: `seq23/${repo} — ${site} lost its Google views (fall seen ${e.opened}). ${finding} Confirm it on the live site and fix the fault in this repo. Do not remove, hide or rewrite pages: that is the owner's call.`,
  };
}

const staleSitemap = (found, today) => {
  if (!found.sitemap?.ok || !Array.isArray(found.submitted)) return false;
  const entry = found.submitted.find((s) => s.path === found.sitemap.url);
  if (!entry) return true;
  const read = String(entry.lastDownloaded ?? entry.lastSubmitted ?? "").slice(0, 10);
  return !read || daysBetween(read, today) > STALE_SITEMAP_DAYS;
};

/**
 * `run` is what `advance` returned and `prior` what it was given. `deps`:
 * `{ check(site, opened), publish(site, action), card({title, prompt}), resubmit(site, url), alarm(body), save(state), info }`.
 * `alarm` is optional: given, every fall she has been told of has ONE alarm with an owner (see below).
 * `save` gets the memory with what was DONE but not the new day, so a run that dies later says it all
 * again tomorrow without doing any of it twice.
 */
export async function respond(run, prior, today, { check, publish, card, resubmit, alarm, save, info = siteInfo }) {
  const state = run.state;
  for (const key of ["holds", "pending", "cards", "owed", "causes", "alarms"]) state[key] ??= {};
  const lines = [];
  const did = { paused: 0, eased: 0, released: 0, cards: 0, sitemaps: 0, alarms: 0, failed: 0 };
  const keep = () => save({ ...(prior ?? emptyState()), holds: state.holds, pending: state.pending, cards: state.cards, owed: state.owed, alarms: state.alarms });
  const fall = (site) => state.sites[site]?.item ?? null;

  const ask = async (site, action) => {
    let r;
    try { r = await publish(site, action); } catch { r = { done: false, why: "Boss OS could not be asked" }; }
    const held = state.holds[site];
    if (letsGo(action, r)) {
      delete state.holds[site]; // given back, or a person changed it: it is theirs now
      if (r.why === "publishing back") did.released++;
    } else if (r.done) {
      if (action === "hold") {
        state.holds[site] = { since: held?.since ?? today };
        delete state.pending[site];
        if (r.why === "paused") did.paused++;
      } else {
        state.holds[site] = { ...held, eased: held?.eased ?? today };
        did.eased++;
      }
    } else if (action === "hold" && (FINAL.has(r.why) || r.why === "not paused by Boss OS")) {
      delete state.pending[site];
    } else {
      did.failed++;
      if (action === "hold") state.pending[site] = true;
    }
    await keep();
    return r;
  };

  const open = async (site, opened, text) => {
    try {
      await card(text);
      state.cards[site] = opened;
      delete state.owed[site];
      did.cards++;
    } catch {
      state.owed[site] = { opened, ...text };
      did.failed++;
    }
    await keep();
    return state.cards[site] === opened;
  };

  // One line a site, however many steps its fall took since the last run. The first run reports every
  // fall already standing, all at once, so its lines are short: the site, how far down, why in a few
  // words, what was done. What is true of several is said once under them.
  const under = new Set();
  const falls = new Map();
  for (const e of run.events) {
    if (!FALLS.has(e.type)) continue;
    const was = falls.get(e.site);
    falls.set(e.site, { ...e, say: Boolean(e.say || was?.say), pause: Boolean(e.pause || was?.pause) });
  }

  for (const [site, e] of falls) {
    const who = info(site);
    const client = who.kind === "client";
    let found;
    try { found = await check(site, e.opened); } catch {
      found = { cause: { kind: "unknown", words: "not known yet", short: null, seen: null, unchecked: ["the cause check"] } };
    }
    const { cause } = found;
    state.causes[site] = { opened: e.opened, kind: cause.kind, words: cause.words, seen: cause.seen, unchecked: cause.unchecked };

    const done = [];
    const short = [];
    const note = (words, few) => { done.push(words); if (few) short.push(few); };
    let changed = false; // something new was done, so she hears it even when the fall itself is old news
    if (client) note("It is a friend's or client's site, so nothing was changed on it; pausing its new pages is your call.", "Friend's or client's site, nothing changed.");
    else if (e.pause) {
      let r = { done: false, why: "not a site Boss OS may act on" };
      if (who.act) {
        r = await ask(site, "hold");
        changed = r.done && r.why === "paused";
      }
      note(pauseWords(r, site), pauseShort(r, site));
    } else if (state.holds[site] && !state.holds[site].eased) note(`${pagesOf(site)} are paused.`, "Page engine paused.");
    else note("Nothing was paused.", "Nothing paused.");

    if (cause.kind === "technical" && who.tell && who.act && who.repo && state.cards[site] !== e.opened) {
      if (await open(site, e.opened, cardFor(site, who.repo, e, cause))) note("A repair card is open.", "Repair card open.");
      else note("A repair card could not be opened; trying again tomorrow.", "Repair card failed, trying tomorrow.");
    }
    if (who.act && staleSitemap(found, today)) {
      let ok = false;
      try { ok = (await resubmit(site, found.sitemap.url)).ok; } catch { /* said below */ }
      if (ok) did.sitemaps++; else did.failed++;
      if (ok) note("Its sitemap was handed to Google again.", "Sitemap resent.");
      else note("Its sitemap could not be handed to Google again.", "Sitemap resend failed.");
    }

    // Removing or merging pages is never automatic: it is said as hers.
    if (cause.kind === "new_pages" || cause.kind === "google") note(YOURS);

    if (!(who.tell || client) || !(e.say || changed)) continue;
    if (run.firstRun) {
      const why = cause.short ? `${cause.short[0].toUpperCase()}${cause.short.slice(1)}.` : notKnown(cause);
      const fell = shapeWords(e.shape, e.to) ?? `down from ${views(e.from)} Google views a day to ${views(e.to)} (fall seen ${shortDay(e.opened)})`;
      lines.push(`${site}: ${fell}. ${why} ${short.join(" ")}`);
      if (done.includes(YOURS)) under.add(YOURS);
      under.add(PENALTY);
      continue;
    }
    const shaped = shapeWords(e.shape, e.to);
    const seenOn = `(fall seen ${shortDay(e.opened)})`;
    const what = e.type === "still_down"
      ? `still down a week on, ${shaped ?? `from ${views(e.from)} views a day to ${views(e.to)} ${seenOn}`}`
      : shaped ?? `Google views fell from ${views(e.from)} a day to ${views(e.to)} ${seenOn}`;
    const missed = cause.unchecked?.length ? ` Couldn't check: ${cause.unchecked.join(", ")}.` : "";
    lines.push(`${site}: ${what}. ${cause.short ? `Likely cause: ${cause.words}.${cause.seen ? ` Seen today: ${cause.seen}.` : ""}` : notKnown(cause)} ${done.join(" ")}${missed} ${MANUAL}`);
  }

  lines.push(...[YOURS, PENALTY].filter((line) => under.has(line)));

  // What failed on an earlier day, while that fall is still open.
  for (const site of Object.keys(state.pending)) {
    if (falls.has(site)) continue;
    if (fall(site)?.level !== "red") { delete state.pending[site]; await keep(); continue; }
    const r = await ask(site, "hold");
    if (r.done && r.why === "paused" && info(site).tell) lines.push(`${site}: ${makersOf(site).length > 1 ? "the search engine's new pages" : "new pages"} are now paused.${otherWords(site, r)}`);
  }
  for (const [site, owed] of Object.entries(state.owed)) {
    if (falls.has(site)) continue;
    if (fall(site)?.opened !== owed.opened) { delete state.owed[site]; await keep(); continue; }
    if (await open(site, owed.opened, { title: owed.title, prompt: owed.prompt })) if (info(site).tell) lines.push(`${site}: the repair card is now open.`);
  }

  // ONE ALARM A FALL (owner, 23 Dec 2026). Read from the memory, not from today's event, so a fall that was
  // standing before this existed, or whose post failed, is raised on the next run and never twice: the
  // memory holds the day each raised alarm's fall was opened. Her own sites only; a client's fall is told in
  // her email and never raised. The owner and the words are decided on the Worker, not here.
  if (alarm) {
    for (const [site, { item: it }] of Object.entries(state.sites)) {
      if (!it || !info(site).tell || state.alarms[site]?.opened === it.opened) continue;
      if (!it.told) continue; // a quiet (recorded-only) fall is not alarmed; it is alarmed once she is told
      const c = state.causes[site]?.opened === it.opened ? state.causes[site] : null;
      let r;
      try {
        r = await alarm({ action: "raise", domain: site, opened: it.opened, from: it.from, to: falls.get(site)?.to ?? null, technical: c?.kind === "technical", cause: c && c.kind !== "unknown" ? c.words : "" });
      } catch { r = { done: false }; }
      if (r?.done) { state.alarms[site] = { opened: it.opened }; did.alarms++; } else did.failed++;
      await keep();
    }
  }

  // Recovery is read from the memory, not from today's event, so a failed step is tried again.
  const easing = new Map();
  for (const [site, held] of Object.entries(state.holds)) {
    if (!state.sites[site] || run.notRead.includes(site)) continue;
    if (!held.eased && !fall(site)) easing.set(site, await ask(site, "ease"));
    else if (held.eased && daysBetween(held.eased, today) >= EASE_DAYS && fall(site)?.level !== "red") await ask(site, "release");
  }

  // A fall that ended closes its alarm. A site that was not read keeps its alarm: a failed read is not a recovery.
  if (alarm) {
    for (const [site, a] of Object.entries(state.alarms)) {
      if (!state.sites[site] || run.notRead.includes(site) || fall(site)?.opened === a.opened) continue;
      let r;
      try { r = await alarm({ action: "clear", domain: site, opened: a.opened }); } catch { r = { done: false }; }
      if (r?.done) delete state.alarms[site]; else did.failed++;
      await keep();
    }
  }

  for (const e of run.events) {
    // A client's fall was said by name, so its recovery is too.
    const named = e.site && (info(e.site).tell || info(e.site).kind === "client");
    if (e.type === "recovered" && e.say && named) {
      const r = easing.get(e.site);
      const pages = !r ? "" : r.done && r.why.endsWith("slow") ? ` New pages start again slowly, and go back to normal after ${EASE_DAYS} days.`
        : r.done || r.why === "not paused by Boss OS" ? "" : ` New pages stay paused for now (${r.why}); trying again tomorrow.`;
      const had = e.shape ? "" : ` (it had fallen from ${views(e.from)})`;
      lines.push(`${e.site}: Google views are back, ${views(e.to)} a day${had}.${pages}`);
    } else if (e.type === "outage") {
      lines.push(`${e.red} of ${e.of} sites dropped together: more likely Google or a shared problem than any one site. No single site was blamed or paused for it.`);
    } else if (e.type === "surge" && info(e.site).tell) {
      lines.push(`${e.site}: rising very fast, from ${Math.round(e.from)} to ${Math.round(e.to)} Google views a day in four weeks, with ${e.listed} pages listed. Worth a look at what is being published.`);
    }
  }

  // Every run, by name and whoever's they are: a site that was not looked at is never a quiet day.
  const missing = run.missing ?? [];
  const refused = run.notRead.filter((s) => !missing.includes(s));
  if (refused.length) lines.push(`Not read today: ${refused.join(", ")}. That is not zero: a fall there would not be seen.`);
  if (missing.length) lines.push(`Not on Google's list, so not watched: ${missing.join(", ")}.`);

  const earlier = prior?.morning?.day === today ? prior.morning.lines : [];
  state.morning = { day: today, lines: [...new Set([...earlier, ...lines])] };
  return { state, lines: state.morning.lines, did };
}
