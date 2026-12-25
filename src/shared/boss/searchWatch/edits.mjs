/**
 * PAGE CHANGES MADE OUTSIDE THE SEARCH ENGINE (owner, 24 Dec 2026: "yes fix everything and finish
 * everythign"; B15a). The daily search watch reads every page of her own sites; when a page's title,
 * heading or words differ from the last read, the change is kept until Google has 14 days of numbers
 * after it, then one line says what it was shown before and after. Engine pages keep their own two
 * week check (search-loop check.mjs) and are left out here. Pure: the reads and the views are handed
 * in. A number that could not be read is said as not read, never counted as zero.
 */
import { addDays, THRESHOLDS } from "./rules.mjs";

export const EDITS = Object.freeze({
  days: 14,          // the window before the change and the window after it
  minViews: 50,      // neither window reaching this: too few to judge
  move: 0.25,        // this much up or down is "more" or "fewer"
  busyDays: 4,       // changed on this many days: say it is waiting for the changes to stop
  together: 3,       // more than this many pages of one site with one outcome make one line
  giveUp: 7,         // days Google's numbers are asked for before the change is let go
});

const PARTS = [["title", "title"], ["heading", "heading"], ["body", "text"]];
const short = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
const day = (d) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const when = (first, last) => (first === last ? `on ${day(first)}` : `between ${day(first)} and ${day(last)}`);
const list = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

export const emptyEdits = () => ({ version: 1, pages: {}, pending: {}, said: null });

/**
 * Folds one day's page reads into the memory. `reads`: [{url, site, status, parts}], status "ok",
 * "gone" (404, 410 or now sends visitors elsewhere), "engine" or "unread" (nothing is learned).
 */
export function noteReads(prev, reads, today) {
  const state = structuredClone(prev ?? emptyEdits());
  const busy = [];
  let changed = 0;
  for (const { url, site, status, parts, address } of reads) {
    if (status === "engine") { delete state.pages[url]; delete state.pending[url]; continue; }
    if (status === "gone") { if (state.pending[url]) state.pending[url].gone = true; continue; }
    if (status !== "ok") continue;
    const before = state.pages[url];
    state.pages[url] = { title: parts.title, heading: parts.heading, body: parts.body, seen: today };
    if (state.pending[url]) { delete state.pending[url].gone; state.pending[url].address = address; }
    if (!before) continue; // a new page is not a change to a page
    const what = PARTS.filter(([k]) => before[k] !== parts[k]).map(([, word]) => word);
    if (!what.length) continue;
    changed += 1;
    const p = state.pending[url];
    // A second change before the first is judged: one result, from before the first to after the last.
    if (!p) { state.pending[url] = { site, address, from: before.seen, first: today, last: today, days: 1, what }; continue; }
    if (p.last !== today) { p.days += 1; if (p.days === EDITS.busyDays) busy.push({ url, site }); }
    p.last = today;
    p.what = PARTS.map(([, w]) => w).filter((w) => p.what.includes(w) || what.includes(w));
  }
  return { state, busy, changed, first: !prev };
}

/** How the 14 days after compare with the 14 before. Never a cause, only the two numbers. */
export function verdict(before, after) {
  if (Math.max(before, after) < EDITS.minViews) return "too few views to judge";
  if (after >= before * (1 + EDITS.move) && after > before) return "more than before";
  if (after <= before * (1 - EDITS.move)) return "fewer than before";
  return "about the same";
}

/**
 * Judges every change whose 14 days after are in. `newest` is the latest day any property has
 * numbers for; `views(site, url, from, to)` -> {ok, count}.
 */
export async function judge(prev, today, { newest, views, deadline = Infinity, now = Date.now }) {
  const state = structuredClone(prev);
  const items = [];
  const settled = addDays(today, -THRESHOLDS.lagDays);
  let late = 0;
  for (const [url, p] of Object.entries(state.pending)) {
    const end = addDays(p.last, EDITS.days);
    if (end > settled || !newest || end > newest) continue;
    const item = { url, site: p.site, first: p.first, last: p.last, what: p.what };
    if (p.gone) { items.push({ ...item, kind: "removed" }); delete state.pending[url]; continue; }
    if (now() > deadline) { late += 1; continue; } // the job must end and save: these are read tomorrow
    const before = await views(p.site, p.address ?? url, addDays(p.from, -EDITS.days), addDays(p.from, -1));
    const after = before.ok ? await views(p.site, p.address ?? url, addDays(p.last, 1), end) : before;
    if (before.ok && after.ok) { items.push({ ...item, kind: "judged", before: before.count, after: after.count }); delete state.pending[url]; continue; }
    if (p.tried !== today) { p.tries = (p.tries ?? 0) + 1; p.tried = today; }
    if (p.tries >= EDITS.giveUp) { items.push({ ...item, kind: "given_up" }); delete state.pending[url]; } else items.push({ ...item, kind: "unread" });
  }
  return { state, items, late };
}

const one = {
  judged: (i) => (!i.before && !i.after
    ? `${short(i.url)}: ${list(i.what)} changed ${when(i.first, i.last)}. Too few views to judge (Google counted none for this address in the ${EDITS.days} days before or after).`
    : verdict(i.before, i.after) === "too few views to judge"
    ? `${short(i.url)}: ${list(i.what)} changed ${when(i.first, i.last)}. Too few views to judge (Google showed it ${i.before} times in the ${EDITS.days} days before and ${i.after} in the ${EDITS.days} days after).`
    : `${short(i.url)}: ${list(i.what)} changed ${when(i.first, i.last)}. Google showed it ${i.before} times in the ${EDITS.days} days before and ${i.after} in the ${EDITS.days} days after: ${verdict(i.before, i.after)}.`),
  removed: (i) => `${short(i.url)}: changed ${when(i.first, i.last)} and removed since (or it now sends visitors elsewhere), so the change is not judged.`,
  unread: (i) => `${short(i.url)}: changed ${when(i.first, i.last)}. Google's numbers for it could not be read today; they are asked for again tomorrow.`,
  given_up: (i) => `${short(i.url)}: changed ${when(i.first, i.last)}. Google's numbers for it could not be read on ${EDITS.giveUp} days, so the change is not judged.`,
};

function many(site, kind, group) {
  const span = when(group.map((i) => i.first).sort()[0], group.map((i) => i.last).sort().at(-1));
  const head = `${site}: ${group.length} pages changed ${span}`;
  if (kind === "removed") return `${head} and were removed since (or now send visitors elsewhere), so they are not judged.`;
  if (kind === "unread") return `${head}. Google's numbers for them could not be read today; they are asked for again tomorrow.`;
  if (kind === "given_up") return `${head}. Google's numbers for them could not be read on ${EDITS.giveUp} days, so they are not judged.`;
  const before = group.reduce((n, i) => n + i.before, 0), after = group.reduce((n, i) => n + i.after, 0);
  const v = verdict(before, after);
  const numbers = `Google showed them ${before} times in the ${EDITS.days} days before and ${after} in the ${EDITS.days} days after`;
  return v === "too few views to judge" ? `${head}. Too few views to judge (${numbers}, all of them together).` : `${head}. Together ${numbers}: ${v}.`;
}

/** One line a change; a site-wide edit is one line, not hundreds. */
export function editLines(items, busy = []) {
  const groups = new Map();
  for (const i of items) {
    const k = `${i.site}|${i.kind}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const lines = [...groups.values()].flatMap((g) => (g.length > EDITS.together ? [many(g[0].site, g[0].kind, g)] : g.map(one[g[0].kind])));
  const waiting = new Map();
  for (const b of busy) waiting.set(b.site, [...(waiting.get(b.site) ?? []), b.url]);
  for (const [site, urls] of waiting) {
    const many = urls.length > EDITS.together;
    const who = many ? `${site}: ${urls.length} pages have` : `${list(urls.map(short))} ${urls.length > 1 ? "have" : "has"}`;
    lines.push(`${who} changed on ${EDITS.busyDays} different days. The before and after is read ${EDITS.days} days after the changes stop.`);
  }
  return lines;
}

/** Said under any before-and-after numbers: two counts are not a cause. */
export const CAUSE_NOTE = "These are view counts only. The season and Google's own updates move them too, so a rise or fall does not prove the change caused it.";

/**
 * The day's whole step: fold in the reads, judge what is due, return the lines. Lines already said
 * today are said again (a second run rewrites the morning section, so it must not drop them).
 */
export async function runEdits(prev, reads, today, { newest, views, deadline, now }) {
  const noted = noteReads(prev, reads, today);
  const { state, items, late } = await judge(noted.state, today, { newest, views, deadline, now });
  const earlier = state.said?.day === today ? state.said.lines : [];
  // "Could not be read today" is said again, or replaced by the numbers, by this run's own items.
  const kept = earlier.filter((l) => !l.includes("could not be read today") && l !== CAUSE_NOTE);
  const compared = items.some((i) => i.kind === "judged" && verdict(i.before, i.after) !== "too few views to judge");
  const note = compared || earlier.includes(CAUSE_NOTE) ? [CAUSE_NOTE] : [];
  const watching = Object.keys(state.pages).length;
  const start = noted.first && watching ? [`Changes to pages are now watched (${watching} ${watching === 1 ? "page" : "pages"} on your sites). Each change gets a before and after line once Google has ${EDITS.days} days of numbers for it.`] : [];
  const over = late ? [`${late} changed ${late === 1 ? "page was" : "pages were"} due and not reached in time today; Google is asked tomorrow.`] : [];
  const lines = [...new Set([...kept, ...start, ...editLines(items, noted.busy), ...over, ...note])];
  state.said = { day: today, lines };
  return { state, lines, changed: noted.changed, judged: items.filter((i) => i.kind === "judged").length, waiting: Object.keys(state.pending).length };
}
