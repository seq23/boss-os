/**
 * MONDAY'S GROWTH TABLE (1 Jan 2027): per live business, the last 7 days against the 7 before, from
 * sources Boss OS already reads. Pure: which numbers, which days, and the words. The reading is
 * scripts/ops/lib/week-numbers.mjs; the morning email (your-day.mjs) shows it on Mondays only.
 *
 * Code writes every word and number: no model. A source that was not read says "not read", never 0.
 */
import { CENTRAL, dayOf, instantAt } from "../schedule/clock.mjs";
import { pausedReason } from "../businessMap.mjs";

/**
 * The rows, in the order shown: a scoreboard measure (manifest.json `.scoreboard.measures`, which gives
 * the business, the reader, the query or site and the key) and the words for it. `dates`: the query's
 * column holds a plain date, so the window is cut at dates rather than at Central midnight's instant.
 * `sales`: a count of paid app transactions, read with the key the app's money row already uses.
 */
export const ROWS = Object.freeze([
  { id: "pnp-requests", label: "booking requests" },
  { id: "pnp-money", label: "money in", dates: true },
  { id: "pnp-search", label: "search clicks" },
  { id: "kmp-new-users", label: "new app users" },
  { id: "kmp-money", label: "app sales", sales: true },
  { id: "kmp-search", label: "search clicks" },
  { id: "ap-sales", label: "web sales" },
  { id: "ap-app-money", label: "app sales", sales: true },
  { id: "ap-search", label: "search clicks" },
  { id: "dw-sales", label: "web sales" },
  { id: "dw-app-money", label: "app sales", sales: true },
  { id: "dw-signups", label: "sign-ups" },
  { id: "dw-pinterest", label: "visits from Pinterest" },
  { id: "dw-search", label: "search clicks" },
  { id: "apm-new-users", label: "new app users" },
  { id: "apm-app-money", label: "app sales", sales: true },
  { id: "apm-search", label: "search clicks" },
  { id: "pbs-new-users", label: "new app users" },
  { id: "pbs-money", label: "app sales", sales: true },
  { id: "pbs-waitlist", label: "waitlist sign-ups" },
  { id: "pbs-threads", label: "visits from Threads" },
  { id: "pbs-instagram", label: "visits from Instagram and Facebook" },
  { id: "pbs-search", label: "search clicks" },
]);

/**
 * We Keep You Spry is on the scoreboard only for AI answers. Its requests are the ones the Scorecard
 * already counts (thank-you page views, `wkys-inquiries`), and its search clicks the same Search
 * Console read as every other site. Neither keeps a daily history, so neither has a "last good" date.
 */
const WKYS = "we-keep-you-spry";
const WKYS_HOST = "wekeepyouspry.com";

/** Every row of this run as { id, business, name, label, reader, params, money, dates, sales }. Paused businesses are left out. */
export function plannedRows(manifest) {
  const measures = new Map(manifest.scoreboard.measures.map((m) => [m.id, m]));
  const names = new Map(manifest.scoreboard.businesses.map((b) => [b.key, b.label]));
  const rows = ROWS.map((r) => {
    const m = measures.get(r.id);
    if (!m) throw new Error(`the scoreboard has no measure ${r.id}`);
    return { ...r, business: m.business, reader: m.reader, params: m.params, money: m.kind === "money" && !r.sales };
  });
  rows.push(
    { id: "wkys-requests", label: "form requests", business: WKYS, reader: "leads", params: { host: WKYS_HOST, paths: ["/thanks"] } },
    { id: "wkys-search", label: "search clicks", business: WKYS, reader: "gsc", params: { sites: [WKYS_HOST], metric: "clicks" } },
  );
  return rows.filter((r) => !pausedReason(r.business)).map((r) => ({ ...r, name: names.get(r.business) ?? r.business }));
}

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The two weeks, from the Central day `now` falls in (a Monday in the email). `edges`: three calendar
 * days, start of the week before, start of last week, and today; `instants` are their Central midnights,
 * so a clock-change week is 167 or 169 hours and still seven days. `search`: Search Console runs about
 * three days behind, so its weeks end three days ago (Saturday to Friday on a Monday).
 */
export function weekWindows(now) {
  const today = dayOf(now, CENTRAL);
  const edges = [addDays(today, -14), addDays(today, -7), today];
  const instants = edges.map((d) => {
    const [y, m, dd] = d.split("-").map(Number);
    return instantAt(CENTRAL, y, m, dd);
  });
  const end = addDays(today, -3);
  return { edges, instants, search: { prevStart: addDays(end, -13), start: addDays(end, -6), end } };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const shortDay = (day) => {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
const weekdayDay = (day) => `${DAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${shortDay(day)}`;

const shown = (v, money) => (money ? `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(v) ? 0 : 2 })}` : Number(v).toLocaleString("en-US"));
const rowName = (r) => `${r.name} ${r.label}`;
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
// An unsure week is not a number: it never counts as a move and is never folded into "0 both weeks".
const readRow = (r) => !r.unread && !r.unsureNow && !r.unsureBefore && isNumber(r.now) && isNumber(r.before);

/**
 * The biggest move: among the counts that changed, the one least likely to be chance (the change set
 * against the size of the two weeks, so 1 to 8 beats 200 to 230). Dollars are not comparable with
 * counts, so a change in money is said beside it.
 */
export function biggestMove(rows) {
  const moved = rows.filter((r) => readRow(r) && r.now !== r.before);
  const surprise = (r) => Math.abs(r.now - r.before) / Math.sqrt(Math.abs(r.now) + Math.abs(r.before) + 1);
  const top = (list) => [...list].sort((a, b) => surprise(b) - surprise(a) || Math.abs(b.now - b.before) - Math.abs(a.now - a.before))[0] ?? null;
  return { count: top(moved.filter((r) => !r.money)), money: top(moved.filter((r) => r.money)) };
}

const moveWords = (r) => `${rowName(r)}, ${r.now > r.before ? "up" : "down"} from ${shown(r.before, r.money)} to ${shown(r.now, r.money)}`;

export function headline(rows) {
  const { count, money } = biggestMove(rows);
  const parts = [count, money].filter(Boolean).map(moveWords);
  if (parts.length) return `Biggest move: ${parts.join(". Money: ")}.`;
  if (!rows.some(readRow)) return "No growth number could be compared this morning.";
  return rows.every(readRow) ? "Nothing moved: every number matches the week before." : "No change in the numbers that were read.";
}

const TITLE = "Growth: last week against the week before";

/** The morning email's section for a gathered result ({ windows, rows } or { failed }). */
export function weekSection(result) {
  if (!result) return null;
  if (result.failed || !result.rows?.length) return { title: TITLE, items: [{ text: "Not read: the growth numbers could not be gathered this morning." }], empty: null };
  const { rows, windows } = result;
  const zero = rows.filter((r) => readRow(r) && r.now === 0 && r.before === 0);
  const table = rows.filter((r) => !zero.includes(r));

  const notRead = (r) => (r.lastGood ? `not read, last good ${shortDay(r.lastGood)}` : "not read");
  const cells = (r) => {
    if (r.notInStore) return { now: "not in stores yet", before: "" };
    if (r.unread) return { now: notRead(r), before: "not read" };
    return { now: r.unsureNow ? "unsure" : shown(r.now, r.money), before: r.unsureBefore ? "unsure" : shown(r.before, r.money) };
  };

  const lastSunday = addDays(windows.edges[2], -1);
  const items = [];
  if (zero.length) items.push({ text: `0 both weeks: ${zero.map(rowName).join("; ")}.` });
  const why = new Map();
  for (const r of rows) if (r.unread && !r.notInStore) why.set(r.unread, [...(why.get(r.unread) ?? []), rowName(r)]);
  for (const [reason, names] of why) items.push({ text: `Not read (${reason}): ${names.join("; ")}.` });
  if (rows.some((r) => r.unsureNow || r.unsureBefore)) items.push({ text: "Unsure: the only installs were one-off US visits, which could be our own tests." });
  if (rows.some((r) => r.id.endsWith("-new-users"))) items.push({ text: "\"New app users\" means installs that came back an hour or more later, or came from outside the US, so last week can still grow." });
  items.push({ text: `Weeks are ${weekdayDay(windows.edges[1])} to ${weekdayDay(lastSunday)}. Search clicks are ${weekdayDay(windows.search.start)} to ${weekdayDay(windows.search.end)}, because Google runs three days behind.` });

  return {
    title: TITLE,
    note: headline(rows),
    rows: table.length ? { columns: [{ key: "what", label: "Number" }, { key: "now", label: "Last week" }, { key: "before", label: "Week before" }], data: table.map((r) => ({ what: rowName(r), ...cells(r) })) } : null,
    items,
    empty: null,
  };
}
