#!/usr/bin/env node
/**
 * NOELLE'S DAILY CHECK, IN THE CLOUD (her charter, "Your calendar and your tools"; the owner's yes to the 16 Dec 2026
 * plan, step 1). Her Sunday run plans the week; this check keeps the week honest every day:
 *
 *   1. Queues: every posting channel she owns, with how many posts are scheduled ahead. A queue under the business
 *      map's `growthFocus.queueLowBelow` is named, and so is a channel that could not be read ("not read: <why>").
 *   2. Yesterday's results: the posts that did not publish (P&P Studio's missed list) and her newest run's line.
 *   3. Wrong facts: every open AI-answer wrong fact (ai_wrong_facts with no fixed week), one line per site.
 *   4. Next posts banked: the LinkedIn post bank (scripts/ops/noelle/post-bank.json), posts waiting to go.
 *
 * It runs in the cloud (GitHub job `.github/workflows/job-growth-director-daily.yml`, Schedule row `growth-director-daily`,
 * fired by the Worker clock at 05:35 Central), never on the Mac:
 * Noelle is off today, so the Mac rule ("whatever runs on the Mac today stays on the Mac") does not cover her, and her
 * Sunday run's Mac job is untouched. While the business map holds her off, the check does nothing and says so
 * (`SKIPPED [NOELLE_OFF]`, exit 0), exactly as a paused duty does. It reads only, sends no email and spends nothing:
 * the result is the `growth_daily` section of Simone's morning email (left out when Noelle is not live).
 *
 * RULE 0: prints `OUTPUT <n> checks read (<m> not read)`. Nothing read at all is NAMED STOP [NOELLE_DAILY_NOTHING_READ].
 *
 *   node scripts/ops/noelle-daily.mjs [--dry]
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BUSINESS_MAP, statusOf } from "../../src/shared/boss/businessMap.mjs";

export const SECTION = "growth_daily";
const BANK = new URL("./noelle/post-bank.json", import.meta.url);
const MAX_LINES = 8;

export class Stop extends Error { constructor(code, s, exit = 2) { super(`NAMED STOP [${code}] ${s}`); this.exit = exit; } }

/** The day before a YYYY-MM-DD day. Pure. */
export function yesterdayOf(day) {
  const t = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(t) ? new Date(t - 86_400_000).toISOString().slice(0, 10) : null;
}

/** Is Noelle switched on in the one business map? Pure. */
export const noelleLive = (map = BUSINESS_MAP) => statusOf("Noelle", map) === "live";

/** The banked LinkedIn posts still waiting: `{ count }` or `{ error }`. Pure apart from the reader. */
export function bankedPosts(read = () => readFileSync(BANK, "utf8")) {
  try {
    const j = JSON.parse(read());
    if (!Array.isArray(j?.posts)) return { error: "the post bank has no posts list" };
    return { count: j.posts.filter((p) => !p?.posted_at && !p?.posted).length };
  } catch (e) {
    return { error: `the post bank could not be read (${String(e?.message ?? e).slice(0, 80)})` };
  }
}

/**
 * The check's lines from what was read. `context` is `{ runs, aiWrongFacts }` from Boss OS's database (or null with `contextError`),
 * `calendar` is noelle-reads.mjs readCalendar's answer (or null with `calendarError`). Pure.
 * Returns `{ lines, read, unread }`: every part is either read or "not read: <why>", never a quiet zero.
 */
export function dailyLines({ context = null, contextError = null, calendar = null, calendarError = null, bank, lowBelow = 3, today }) {
  const lines = [];
  let read = 0, unread = 0;
  // 1. Queues.
  if (calendar) {
    read++;
    const low = Object.entries(calendar.queues ?? {}).filter(([, n]) => Number(n) < lowBelow).sort(([a], [b]) => a.localeCompare(b));
    const notRead = Object.keys(calendar.unread ?? {}).length;
    const total = Object.keys(calendar.queues ?? {}).length;
    lines.push(low.length
      ? `Queues: ${low.length} of ${total} under ${lowBelow} posts ahead: ${low.slice(0, 6).map(([k, n]) => `${k} (${n})`).join(", ")}${low.length > 6 ? ", and more" : ""}${notRead ? `; ${notRead} not read` : ""}.`
      : `Queues: all ${total} read have ${lowBelow} or more posts ahead${notRead ? `; ${notRead} not read` : ""}.`);
  } else { unread++; lines.push(`Queues: not read: ${calendarError ?? "no queue answered"}.`); }
  // 2. Yesterday's results.
  const yday = yesterdayOf(today);
  if (calendar || context) {
    read++;
    const missed = (calendar?.missed ?? []).filter((m) => !yday || !m.day || m.day <= today);
    const lastRun = (context?.runs ?? [])[0];
    const bits = [];
    bits.push(missed.length ? `${missed.length} post${missed.length === 1 ? "" : "s"} did not publish` : "every scheduled post published");
    if (lastRun) bits.push(`last run ${lastRun.day} ${lastRun.state}`);
    lines.push(`Yesterday (${yday ?? "unknown"}): ${bits.join("; ")}.`);
  } else { unread++; lines.push(`Yesterday's results: not read: ${contextError ?? "Boss OS did not answer"}.`); }
  // 3. Wrong facts.
  if (context && Array.isArray(context.aiWrongFacts)) {
    read++;
    const bySite = new Map();
    for (const w of context.aiWrongFacts) bySite.set(w.site, (bySite.get(w.site) ?? 0) + 1);
    lines.push(bySite.size
      ? `Wrong facts in AI answers to fix: ${[...bySite.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([s, n]) => `${s} ${n}`).join(", ")}.`
      : "Wrong facts in AI answers: none open.");
  } else { unread++; lines.push(`Wrong facts: not read: ${contextError ?? "the context carried no wrong facts"}.`); }
  // 4. Next posts banked.
  if (bank && !bank.error) {
    read++;
    lines.push(bank.count ? `Next posts banked: ${bank.count} LinkedIn post${bank.count === 1 ? "" : "s"} waiting.` : "Next posts banked: the LinkedIn bank is empty; bank the next posts today.");
  } else { unread++; lines.push(`Next posts banked: not read: ${bank?.error ?? "no bank"}.`); }
  return { lines: lines.slice(0, MAX_LINES), read, unread };
}

/**
 * Read everything the check needs, never throwing for one source. Boss OS's own records (her newest run, the open
 * wrong facts) come straight from the production database `boss-os` with the cloud runner's Cloudflare token, the
 * same read the Scorecard makes, so the job needs no machine token of its own.
 */
export async function readAll({ env = process.env, now = Date.now(), fetchImpl = fetch } = {}) {
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const { d1Query, macContext } = await import("./lib/scorecard-readers.mjs");
  const mctx = { ...macContext({ env, now }), fetch: fetchImpl };
  let context = null, contextError = null;
  try {
    const runs = await d1Query(mctx, "boss-os", "SELECT day, kind, state FROM noelle_runs ORDER BY day DESC, created_at DESC LIMIT 1");
    const aiWrongFacts = await d1Query(mctx, "boss-os", "SELECT site FROM ai_wrong_facts WHERE fixed_week IS NULL");
    context = { runs, aiWrongFacts };
  } catch (e) { contextError = String(e?.message ?? e).slice(0, 160); }
  let calendar = null, calendarError = null;
  try {
    const { readCalendar } = await import("./lib/noelle-reads.mjs");
    calendar = await readCalendar({ env, fetchImpl, gh: mctx.gh, now, today, d1: (sql) => d1Query(mctx, "creator-studios-sample1-db", sql) });
  } catch (e) { calendarError = String(e?.message ?? e).slice(0, 160); }
  return { context, contextError, calendar, calendarError, bank: bankedPosts(), today };
}

export async function run({ env = process.env, now = Date.now(), fetchImpl = fetch, dry = false, map = BUSINESS_MAP, reads = readAll, write } = {}) {
  if (!noelleLive(map)) return { skipped: `SKIPPED [NOELLE_OFF] Noelle is ${statusOf("Noelle", map)} on the business map; her daily check starts the day she is switched on` };
  const got = await reads({ env, now, fetchImpl });
  const lowBelow = Number.isInteger(map?.growthFocus?.queueLowBelow) ? map.growthFocus.queueLowBelow : 3;
  const out = dailyLines({ ...got, lowBelow });
  if (!out.read) throw new Stop("NOELLE_DAILY_NOTHING_READ", `not one of the ${out.unread} checks could be read`);
  if (!dry) {
    const writer = write ?? (await import("../../src/shared/boss/mail/morning.mjs")).writeMorningSection;
    writer(SECTION, { title: "📈 Noelle's daily check", lines: out.lines }, { now });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run({ dry: process.argv.includes("--dry") }).then((r) => {
    if (r.skipped) { console.log(r.skipped); return; }
    for (const l of r.lines) console.log(l);
    console.log(`OUTPUT ${r.read} checks read (${r.unread} not read)`);
  }, (e) => { console.error(String(e?.message ?? e)); process.exit(e?.exit ?? 1); });
}
