/**
 * ON AND OFF, AS ONE ANSWER PER JOB (the Schedule page's switchboard, 23 Dec 2026).
 *
 * Her words: "shouldnt there be all jobs in one place?" and "this should not be hard". The page says one of
 * three things about every job, and only from a read taken where the job actually runs:
 *
 *   on        at least one way of starting it was seen open
 *   off       EVERY way of starting it was seen closed
 *   unknown   anything else: not read, read too long ago, or a place this page cannot look ("Not checked")
 *
 * So a job is never called off because a note says so, and a reader that is down never turns into "off".
 * The notes (the Schedule's `paused` sentence, the business map, a duty switched off, the Mac's paused
 * list) are REASONS, stacked beside the state. A job that is on while a note says off reads
 * "On, but you said off" and is listed first. Pure: the Worker hands it the reads.
 */
import socialMap from "../socialMap/manifest.json" with { type: "json" };
import { pausedBy, reasonOf, findEntry } from "../businessMap.mjs";
import { nextRunWords, slotWords } from "../schedule/clock.mjs";
import { HOLDERS, confirmFor, targetsOf } from "./flip.mjs";
import { feedClass, JOBS } from "./cover.mjs";
import { POSTER_CHECKS, POSTERS, stoppedSince } from "./posting.mjs";

/** A read older than this answers "Not checked" (the readers run hourly). */
export const STALE_MS = 2 * 3600_000;
/** Her Mac keeps 07:00 to 10:00 quiet, so what it reports (its jobs, Cloudflare timers) is good for four hours. */
export const MAC_STALE_MS = 4 * 3600_000;
const staleAfter = (key) => (/^(launchd:|cf:|reader:(mac|cloudflare)$)/.test(key) ? MAC_STALE_MS : STALE_MS);

export const GROUPS = Object.freeze([
  { key: "social", label: "Social posts" },
  { key: "search", label: "Search (SEO, AEO, GEO)" },
  { key: "customer-email", label: "Emails to customers" },
  { key: "outreach", label: "Outreach to new people" },
  { key: "research", label: "Research and reports" },
  { key: "always", label: "Always on (checks and safety)" },
]);

const WEST_PEEK = new Set(["west-peek", "west-peek-ventures"]);

const CLASS_OF_ROW = new Map(Object.entries(JOBS).flatMap(([cls, list]) => list.map((id) => [id, cls])));

/**
 * "On" read before a stop of hers says nothing about now (24 Dec 2026: the page could say ON for hours after
 * "stop everything"). It reads "Not checked, last seen on" until the place is read again.
 */
function sinceStop(verdict, cls, ctx) {
  const since = ctx.stops ? stoppedSince(cls, ctx.stops) : null;
  return since !== null && verdict.state === "on" && !(verdict.at >= since) ? { state: "unknown", at: verdict.at, was: "on" } : verdict;
}

/** A read by key: `{ v, at, fresh }`, or null when it was never taken. */
function readOf(ctx, key) {
  const r = ctx.reads.get(key);
  return r ? { v: r.v, at: r.at, fresh: ctx.now - r.at <= staleAfter(key) } : null;
}

const isWorkflow = (file) => /^\.github\/workflows\//.test(file ?? "");

/**
 * One way of starting a job: `{ on: true | false | null, at, why }`. `null` is "not read". A stale read
 * keeps what it saw in `was`, so the page can say "last seen on" without claiming it now.
 */
function gate(read, decide) {
  if (!read) return { on: null };
  const seen = decide(read.v);
  return read.fresh ? { on: seen, at: read.at } : { on: null, was: seen, at: read.at };
}

/** A path is closed when any of its gates is closed, open when all are open, else unknown. */
function path(gates) {
  const closed = gates.find((g) => g.on === false);
  if (closed) return closed;
  const open = gates.find((g) => g.on === null);
  if (open) return open;
  return { on: true, at: Math.min(...gates.map((g) => g.at ?? Infinity)) };
}

const workflowGate = (ctx, repo, file) =>
  gate(readOf(ctx, `gh:${repo}/${file}`), (v) => (v.state === "active" ? true : String(v.state).startsWith("disabled") ? false : null));

/** A row whose own cron starts it on GitHub: no Worker clock in front of it. */
const onGitHubTimer = (t) => t.clock !== "worker" && Boolean(t.repo && t.crons?.length && isWorkflow(t.file));

/** Is the timer still in the file? Files are read once a day, so an answer is good for two. */
function timerGate(ctx, t) {
  const r = ctx.reads.get(`timed:${t.repo}/${t.file}`);
  if (!r || ctx.now - r.at > 48 * 3600_000 || typeof r.v?.timed !== "boolean") return { on: null };
  return r.v.timed ? { on: true } : { on: false, at: r.at };
}

/** True when the file was read and nothing in it starts it any more. */
const timerGone = (row, ctx) => onGitHubTimer(row.trigger ?? {}) && timerGate(ctx, row.trigger).on === false;

function launchdGate(ctx, label) {
  // The paused list is a reason, never the state: a listed job that is still loaded is on.
  return gate(readOf(ctx, `launchd:${label}`), (v) => (typeof v.loaded === "boolean" ? v.loaded : null));
}

/** Every way this Schedule row can be started, each already judged. */
export function pathsFor(row, ctx) {
  const t = row.trigger ?? {};
  const held = () => ({ on: !ctx.held(row.id), at: ctx.now });
  // "Stop everything" closes the Worker's clock at once (src/worker/index.ts), whatever an older read says.
  const worker = () => (ctx.stops && ctx.stops.everything !== null ? { on: false, at: ctx.now } : gate(readOf(ctx, "worker"), () => true));
  const out = [];
  if (row.system === "west-peek-os" || t.wpos) return [{ on: null }];
  if (row.system === "cloudflare") {
    // On when one of this row's own timers is there, off when the Worker has none, else not known.
    return [gate(readOf(ctx, `cf:${t.repo}/${t.file}`), (v) =>
      !Array.isArray(v.crons) ? null : !v.crons.length ? false : !t.crons?.length || t.crons.some((c) => v.crons.includes(c)) ? true : null)];
  }
  if (t.clock === "worker") {
    const gates = [held(), worker()];
    if (isWorkflow(t.file)) gates.push(workflowGate(ctx, t.repo, t.file));
    out.push(path(gates));
  } else if (t.repo && isWorkflow(t.file)) {
    const workflow = workflowGate(ctx, t.repo, t.file);
    out.push(onGitHubTimer(t) ? path([workflow, timerGate(ctx, t)]) : workflow);
  }
  for (const label of t.launchd ?? []) out.push(launchdGate(ctx, label));
  if (!out.length && t.duty) {
    const duty = ctx.duties.get(t.duty);
    const own = duty ? { on: !duty.suspended, at: ctx.now } : { on: null };
    out.push(path([own, held(), worker()]));
  }
  return out.length ? out : [{ on: null }];
}

/** `{ state: "on"|"off"|"unknown", at, was }` over every path. */
export function judge(paths) {
  const open = paths.find((p) => p.on === true);
  if (open) return { state: "on", at: open.at };
  if (paths.every((p) => p.on === false)) return { state: "off", at: Math.min(...paths.map((p) => p.at)) };
  const stale = paths.filter((p) => p.was !== undefined);
  if (!stale.length) return { state: "unknown" };
  // Last seen: any path seen open then, else closed. Only the old reads are claimed.
  return { state: "unknown", at: Math.min(...stale.map((p) => p.at)), was: stale.some((p) => p.was === true) ? "on" : "off" };
}

/** Every recorded reason this job should be off, stacked. */
export function reasonsFor(row, ctx) {
  const out = [];
  const t = row.trigger ?? {};
  if (row.paused) out.push({ from: "The job's own note", why: row.paused });
  const mapped = pausedBy("rows", row.id, ctx.map) ?? pausedBy("workflows", row.id, ctx.map);
  if (mapped) out.push({ from: "Your business map", why: `${mapped.label} is ${mapped.status} ${reasonOf(findEntry(mapped.key, ctx.map))}` });
  if (t.duty && ctx.duties.get(t.duty)?.suspended) out.push({ from: "Boss OS", why: "Its duty is switched off." });
  for (const label of t.launchd ?? []) {
    const p = ctx.reads.get(`launchd:${label}`)?.v?.paused;
    if (p) out.push({ from: "The Mac's paused list", why: p.why, until: p.until });
    if (ctx.reads.get(`launchd:${label}`)?.v?.returns) out.push({ from: "This Mac", why: "Not running now, but a restart of the Mac would start it again." });
  }
  if (t.repo && isWorkflow(t.file)) {
    const s = ctx.reads.get(`gh:${t.repo}/${t.file}`)?.v?.state;
    if (s === "disabled_manually") out.push({ from: "GitHub", why: "Switched off on GitHub." });
    else if (s === "disabled_inactivity") out.push({ from: "GitHub", why: "GitHub switched it off after 60 quiet days." });
  }
  if (row.system === "cloudflare" && ctx.reads.get(`cf:${t.repo}/${t.file}`)?.v?.missing) out.push({ from: "Cloudflare", why: "Its Worker is not on Cloudflare." });
  if (timerGone(row, ctx)) out.push({ from: "GitHub", why: "Its timer was taken out of its file." });
  return out;
}

/** True when a note (not a GitHub switch, which is the state itself) says this job should be off. */
const saidOff = (reasons) => reasons.some((r) => r.from !== "GitHub" && r.from !== "Cloudflare" && r.from !== "This Mac");

export function ownerOf(row, ctx) {
  if (row.system === "west-peek-os" || WEST_PEEK.has(row.business)) return "west-peek";
  if (ctx.friends.has(row.trigger?.repo)) return "friends";
  return "yours";
}

function whenWords(row, ctx) {
  const next = nextRunWords(row.slots, ctx.now);
  return next ? `Next: ${next}` : row.slots.map(slotWords).filter(Boolean).slice(0, 2).join(", ");
}

/** One reachable switch, read back: true = seen off, false = seen on, null = not seen (never "off"). */
function targetOff(ctx, target) {
  if (target.kind === "duty") {
    const d = ctx.duties.get(target.id);
    return d ? d.suspended === true : null;
  }
  if (target.kind === "workflow") {
    const [repo, file] = target.id.split("/");
    const r = ctx.reads.get(`gh:${repo}/.github/workflows/${file}`);
    if (!r || ctx.now - r.at > STALE_MS || typeof r.v.state !== "string") return null;
    return r.v.state === "active" ? false : r.v.state.startsWith("disabled") ? true : null;
  }
  const g = launchdGate(ctx, target.id);
  return g.on === null ? null : g.on === false;
}

/**
 * What the Off button can do for this row. `turning_off`: someone asked and a switch is not yet READ BACK as
 * off (a read that failed or went stale keeps it here, never "off"). `partly`: a part has no switch here.
 */
function flipOf(row, ctx) {
  const t = targetsOf(row);
  const mine = ctx.wants.filter((w) => t.reach.some((r) => r.key === w.key));
  const holders = [...new Set(mine.filter((w) => w.lifted_at == null).map((w) => w.holder))];
  const allOff = t.reach.length > 0 && t.reach.every((r) => targetOff(ctx, r) === true);
  return {
    reach: t.reach.map((r) => ({ key: r.key, kind: r.kind, off: targetOff(ctx, r) })),
    cannot: t.cannot,
    holders: holders.map((h) => HOLDERS[h] ?? h),
    turning_off: holders.length > 0 && !allOff,
    turning_on: holders.length === 0 && mine.length > 0 && t.reach.some((r) => targetOff(ctx, r) !== false),
    partly: t.reach.length > 0 && t.cannot.length > 0,
    confirm: confirmFor(row.name, t),
  };
}

function jobItem(row, ctx) {
  const verdict = sinceStop(judge(pathsFor(row, ctx)), CLASS_OF_ROW.get(row.id) ?? "marketing", ctx);
  const reasons = reasonsFor(row, ctx);
  return {
    id: row.id,
    name: row.name,
    what: row.what,
    group: row.kind,
    ...(row.posts === false ? { posts: false } : {}),
    business: row.brand || findEntry(row.business, ctx.map)?.label || row.business,
    owner: ownerOf(row, ctx),
    ...verdict,
    reasons,
    said_off: saidOff(reasons),
    flip: flipOf(row, ctx),
    // No next run is promised for a job whose timer is gone, unless something else still starts it.
    when: verdict.state !== "on" && timerGone(row, ctx) ? "" : whenWords(row, ctx),
  };
}

/** Why each Buffer account could not be checked, in her words. An account that answered is left out. */
function uncheckedAccounts(ctx) {
  const out = new Map();
  for (const a of ctx.accounts) {
    const r = ctx.reads.get(`bufacct:${a.env}`);
    if (!r) out.set(a.env, "this account has not been read yet");
    else if (r.v?.why === "no_key") out.set(a.env, "this page has no key for this account");
    else if (r.v?.why !== "ok") out.set(a.env, "Buffer did not answer for this account");
    else if (ctx.now - r.at > STALE_MS) out.set(a.env, "this account has not been read lately");
  }
  return out;
}

/** Buffer queues and pin feeds: they post on their own, whatever the job that filled them is doing. */
function feedItems(ctx) {
  const out = [];
  const unchecked = uncheckedAccounts(ctx);
  for (const a of ctx.accounts) {
    if (!unchecked.has(a.env)) continue;
    out.push({
      id: `bufacct:${a.env}`, name: `Buffer account: ${a.label}`, what: `Could not check: ${unchecked.get(a.env)}.`, group: "social",
      business: findEntry(a.business, ctx.map)?.label || a.business, owner: a.owner, state: "unknown", reasons: [], said_off: false, when: "",
    });
  }
  for (const [key, r] of ctx.reads) {
    const v = r.v ?? {};
    // A queue is only as good as its account's last read: a lost key never leaves yesterday's OFF standing.
    const fresh = ctx.now - r.at <= STALE_MS && !(key.startsWith("buffer:") && unchecked.has(v.from));
    let seen = null;
    let name = null;
    let detail = null;
    const why = [];
    if (key.startsWith("buffer:") && typeof v.scheduled === "number") {
      seen = v.scheduled > 0 && !v.paused ? "on" : "off";
      name = `${v.service} queue: ${v.name}`;
      detail = `${v.scheduled} ${v.scheduled === 1 ? "post" : "posts"} waiting to go out${v.drafts ? `, ${v.drafts} held as drafts` : ""}${v.paused ? ". The queue is paused in Buffer" : ""}`;
    } else if (key.startsWith("pin:")) {
      // A feed that obeys the stop switch says so itself. Without that, it can only be seen to be feeding: a
      // quiet feed is not proof that Pinterest stopped reading it.
      const newest = v.last ? `Newest pin: ${v.last}` : "No dated pin found.";
      seen = v.switch === "held" ? "off" : v.switch === "unreadable" ? null : v.recent === true ? "on" : null;
      name = `Pin feed: ${v.name}`;
      detail = v.switch === "held" ? `Releasing nothing: your stop holds it. ${newest}`
        : v.switch === "unreadable" ? `It could not read the stop switch, so it says it is holding. ${newest}` : newest;
      if (!v.switch && ctx.stops && stoppedSince(feedClass(v.business), ctx.stops) !== null) {
        why.push({ from: "Your stop", why: "This feed does not obey the stop switch yet." });
      }
    } else continue;
    if (v.listed_paused) why.push({ from: "The Social Map", why: "This account is listed there as paused." });
    out.push(feedItem(ctx, {
      id: key, name, what: detail, business: queueBusiness(v), owner: v.owner, cls: feedClass(v.business),
      seen, fresh, at: r.at, reasons: why, saidOff: v.listed_paused === true,
    }));
  }
  for (const p of POSTER_CHECKS) {
    const id = `poster:${p.name}`;
    const r = ctx.reads.get(id);
    const said = r?.v?.switch;
    out.push(feedItem(ctx, {
      id, name: p.label, business: p.business, cls: POSTERS[p.name], at: r?.at, fresh: Boolean(r) && ctx.now - r.at <= STALE_MS,
      seen: said === "held" ? "off" : said === "on" ? "on" : null,
      what: said === "held" ? "Holding: your stop reaches it." : said === "on" ? "Open: it posts when it has something to post."
        : said === "unreadable" ? "It could not read the stop switch, so it says it is holding."
          : "It has not answered, so this page cannot say what it is doing.",
    }));
  }
  return out;
}

/** One Buffer account (Spry brands) posts for several brands: the Social Map says whose each channel is. */
function queueBusiness(v) {
  if (v.business !== "spry") return v.business;
  const plain = (s) => String(s ?? "").replace(/^@/, "").toLowerCase();
  const row = socialMap.rows.find((r) => r.platform.toLowerCase() === v.service && plain(r.handle) === plain(v.name));
  return row?.business ?? v.business;
}

/** The business map's name for a business, else the Social Map's (it has personas and brands the map does not). */
const businessLabel = (business, map) =>
  findEntry(business, map)?.label || socialMap.businesses.find((b) => b.key === business)?.label || business || "Not filed yet";

function feedItem(ctx, { id, name, what, business, owner, cls, seen, fresh, at, reasons = [], saidOff: off = false }) {
  const verdict = sinceStop(
    { state: fresh && seen ? seen : "unknown", ...(at === undefined ? {} : { at }), ...(!fresh && seen ? { was: seen } : {}) }, cls, ctx);
  return {
    id, name, what, group: "social", business: businessLabel(business, ctx.map), owner: owner ?? "yours",
    ...verdict, reasons, said_off: off, when: "",
  };
}

const tally = (items) => ({
  on: items.filter((i) => i.state === "on").length,
  off: items.filter((i) => i.state === "off").length,
  unknown: items.filter((i) => i.state === "unknown").length,
  total: items.length,
});

/** The places read, and whether each one answered recently. */
const PLACES = Object.freeze([
  { key: "reader:github", label: "GitHub" },
  { key: "reader:buffer", label: "Buffer" },
  { key: "reader:pins", label: "Pin feeds" },
  { key: "reader:mac", label: "Your Mac" },
  { key: "reader:cloudflare", label: "Cloudflare timers" },
]);

/**
 * The whole page. `manifest` is the Schedule list, `reads` a Map of key -> { v, at }, `duties` a Map of
 * duty id -> { suspended }, `friends` a Set of friends' repo names, `map` the business map,
 * `accounts` the Buffer accounts the reader knows, `stops` what she has asked stopped and when (stopRead.ts).
 */
export function viewFor({ manifest, reads, duties, friends, map, held, accounts = [], wants = [], stops = null, now }) {
  const ctx = { reads, duties, friends, map, held, accounts, wants, stops, now };
  const all = [...manifest.rows.map((r) => jobItem(r, ctx)), ...feedItems(ctx)];
  const yours = all.filter((i) => i.owner === "yours");
  const unlisted = [];
  for (const [key, r] of reads) {
    if (!key.startsWith("unlisted:") || now - r.at > 24 * 3600_000) continue;
    unlisted.push({ id: key, name: r.v.name, repo: r.v.repo, state: now - r.at <= STALE_MS ? (r.v.state === "active" ? "on" : "off") : "unknown", friends: friends.has(r.v.repo) });
  }
  const places = PLACES.map((p) => {
    const r = reads.get(p.key);
    const good = r?.v?.ok === true && now - r.at <= staleAfter(p.key);
    return { label: p.label, ok: good, at: r?.v?.ok_at ?? null, error: good ? null : (r?.v?.error ?? "not read yet") };
  });
  return {
    now,
    places,
    totals: tally(yours),
    buffer: { listed: accounts.length, checked: accounts.length - uncheckedAccounts(ctx).size },
    said_off: yours.filter((i) => i.state === "on" && i.said_off).map((i) => i.id),
    groups: GROUPS.map((g) => ({ ...g, ...tally(yours.filter((i) => i.group === g.key)) })),
    items: all,
    unlisted: unlisted.sort((a, b) => a.name.localeCompare(b.name)),
    // Only a whole read can say "this many": a repo not read, or a file not opened, leaves the count open.
    unlisted_complete: places.find((p) => p.label === "GitHub").ok && reads.get("pending:github")?.v?.n === 0,
  };
}
