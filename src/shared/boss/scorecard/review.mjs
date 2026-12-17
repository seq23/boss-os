/**
 * THE REVIEW BEFORE A PAUSE (owner, 16 Dec 2026: "we def need some intelligence and POVs by experts behind any
 * changes that could turn something off"; expert panel the same day, must-fix 5: "Code writes the facts block and
 * checks every number in the LLM prose").
 *
 * When version B has run and missed, the row is "Pause proposed" and nothing is switched off. Before her Monday
 * email goes out, one review is written for it:
 *   - CODE writes the facts: the floor, this week's number, the weekly numbers, when version B was asked and went
 *     live, how many readings since, the range chance alone could give, and same-channel lessons with their count.
 *   - THE MODEL writes only the skeptic's case (first), the likely cause, a recommendation (pause or keep), what
 *     keeping costs and what pausing loses, as the channel's FIXED expert roles against its FIXED checks
 *     (channels.json), never experts it invents.
 *   - CODE checks the answer: its shape, its recommendation, and every number in its words must appear in the
 *     facts. A review that fails the check is not used; her line says the review did not finish.
 * A miss with too few readings never reaches a review: the judge already runs it longer to a date.
 * Her tap, the review's recommendation and the outcome 60 days on are logged (record.decisions); after 10
 * decisions weekly learn reports how often she agreed and how often the review proved right.
 * Pure: no I/O here. The Mac runs the model (scripts/ops/scorecard-monday.mjs, kind 2 of the model plan).
 */
import { addDays, channelOf, countRangeTop, daysBetween, floorDate, floorWords, shortDate, valueWords } from "./scorecard.mjs";

export const REVIEW_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["skeptic", "cause", "recommendation", "keepCost", "pauseLoss"],
  properties: {
    skeptic: { type: "string", description: "Written first: the strongest case that this miss is not what it looks like." },
    cause: { type: "string", description: "The most likely cause of the miss, from the checks." },
    recommendation: { type: "string", enum: ["pause", "keep"] },
    keepCost: { type: "string", description: "One sentence: what keeping it running costs her." },
    pauseLoss: { type: "string", description: "One sentence: what pausing it loses." },
  },
});

const FIELDS = ["skeptic", "cause", "keepCost", "pauseLoss"];
const MAX_CHARS = 400;

/**
 * The facts block, written by code only. `row` is the manifest row, `rec` the record that proposed the pause,
 * `lessons` every row's lessons (the facts keep the same channel's, other rows only). Numbers only. Pure.
 */
export function reviewFacts({ row, rec, today, channels = null, lessons = [], bDays = 30 }) {
  const key = rec.missed ?? "first";
  const m = row[key];
  const last = (rec.history ?? []).at(-1) ?? {};
  const value = last[key] ?? null;
  const ch = channelOf(row, channels);
  const weekly = (rec.history ?? []).slice(-8).map((h) => ({ week: h.week, value: Number.isFinite(h[key]) ? h[key] : null }));
  const count = m.floor.op === ">=" && !m.unit && !m.delta && Number.isInteger(value);
  const same = lessons.filter((l) => l.channel && l.channel === row.channel && l.rowId !== row.id);
  return {
    initiative: row.initiative,
    channel: ch.label,
    result: row.result,
    measure: m.label,
    floor: floorWords(m),
    numberNow: valueWords(m, value),
    weekly,
    versionB: row.versionB.text,
    versionBBundled: Boolean(row.versionB.bundled),
    versionBAskedOn: rec.bAskedOn ?? null,
    versionBLiveOn: rec.bOn ?? null,
    daysLive: rec.bOn ? daysBetween(rec.bOn, today) : null,
    weeklyReadingsSinceLive: (rec.history ?? []).filter((h) => rec.bOn && h.week > rec.bOn).length,
    channelNeedsWeeks: ch.minWeeks ?? 4,
    chanceRangeTop: count ? countRangeTop(value) : null,
    realFloorDate: floorDate(row.real.by, rec.start),
    sameChannelLessons: { n: same.length, worked: same.filter((l) => l.worked).length, texts: same.slice(-3).map((l) => l.text) },
    proposedOn: rec.pauseProposedOn ?? today,
    keepAgainOn: addDays(today, bDays),
    keepWindowDays: bDays,
  };
}

/** The instruction: the channel's fixed experts and checks, skeptic first, the facts' numbers only. Pure. */
export function reviewInstruction(row, channels = null) {
  const ch = channelOf(row, channels);
  const experts = ch.experts?.length ? ch.experts.join(" and ") : "an operations reliability lead and a chief of staff";
  return [
    `You are a review panel of two: ${experts}. A small business owner must decide whether to pause one piece of work that missed its floor after a version B. Nothing is deleted by a pause, and a restart is one tap.`,
    "Write the skeptic's case first: the strongest reason this miss is not what it looks like (measurement, too little time, a cause outside the work).",
    `Then answer each check in your head and give the most likely cause: ${(ch.checks ?? []).join(" ")}`,
    "Then recommend pause or keep, and say in one plain sentence each what keeping it costs her and what pausing it loses.",
    "Use ONLY numbers and dates that appear in FACTS. Write each date exactly as FACTS has it (2026-12-01), never as a month name. Write no other number. Never name a person, a company, an address or a link.",
    `Keep each field under ${MAX_CHARS} characters, in plain words, with no dashes. Answer as JSON only.`,
  ].join("\n");
}

/** Every number written in a text, as written ("12", "3.5", "2026"); a date's parts count as numbers too. */
// A date is one token, copied whole from the facts; its parts never make a day count or a month number allowed.
const DATE = /\d{4}-\d\d-\d\d/g;
export const datesIn = (text) => String(text ?? "").match(DATE) ?? [];
export const numbersIn = (text) => (String(text ?? "").replace(DATE, " ").match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));

/**
 * Check a model answer against its facts: the shape, the recommendation, no address or link, and every number
 * in its words found in the facts. Returns { ok: true, review } or { ok: false, problems }. Pure.
 */
export function checkReview(text, facts) {
  let j;
  try { j = typeof text === "string" ? JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")) : text; } catch { return { ok: false, problems: ["the answer is not JSON"] }; }
  if (!j || typeof j !== "object") return { ok: false, problems: ["the answer is not an object"] };
  const problems = [];
  if (!["pause", "keep"].includes(j.recommendation)) problems.push(`recommendation "${j.recommendation}" is not pause or keep`);
  for (const f of FIELDS) {
    if (typeof j[f] !== "string" || !j[f].trim()) problems.push(`${f} is empty`);
    else if (j[f].length > MAX_CHARS) problems.push(`${f} is too long`);
  }
  const words = FIELDS.map((f) => j[f] ?? "").join(" ");
  if (/@|https?:|www\./i.test(words)) problems.push("it carries an address or a link");
  const allowed = new Set(numbersIn(JSON.stringify(facts)));
  const invented = [...new Set(numbersIn(words).filter((n) => !allowed.has(n)))];
  if (invented.length) problems.push(`numbers not in the facts: ${invented.slice(0, 5).join(", ")}`);
  const dates = new Set(datesIn(JSON.stringify(facts)));
  const badDates = [...new Set(datesIn(words).filter((d) => !dates.has(d)))];
  if (badDates.length) problems.push(`dates not in the facts: ${badDates.slice(0, 5).join(", ")}`);
  if (problems.length) return { ok: false, problems };
  // Checked dates are shown to her in plain words.
  const plain = (t) => String(t).trim().replace(DATE, (d) => shortDate(d));
  return { ok: true, review: Object.fromEntries([...FIELDS.map((f) => [f, plain(j[f])]), ["recommendation", j.recommendation]]) };
}

/**
 * How the review is doing, from every row's decisions (her tap, the review's recommendation, a check 60 days
 * on). A decision to keep is checkable on its check day: the row back on track there means keeping was right.
 * Reported once there are 10 decisions (expert panel: a reviewer she always overrides, or that always says
 * pause, gets cut). `rows` = scorecard state rows. Pure.
 */
export function reviewerScore(rows, today, min = 10) {
  const all = Object.values(rows ?? {}).flatMap((row) => (row?.record?.decisions ?? []).map((d) => ({ ...d, history: row.record.history ?? [] })));
  const withReview = all.filter((d) => d.recommended === "pause" || d.recommended === "keep");
  const agreed = withReview.filter((d) => d.recommended === d.chose).length;
  const saidPause = withReview.filter((d) => d.recommended === "pause").length;
  // Checked only once a reading exists on or after the check date: no reading yet is not a miss.
  const checkable = withReview.filter((d) => d.chose === "keep" && d.checkOn && d.checkOn <= today && d.history.some((h) => h.week >= d.checkOn));
  const right = checkable.filter((d) => {
    const at = d.history.find((h) => h.week >= d.checkOn);
    const recovered = at?.state === "On track";
    return recovered === (d.recommended === "keep");
  }).length;
  const ready = withReview.length >= min;
  const line = ready
    ? `The pause review: ${withReview.length} decisions; you agreed with it ${agreed} times; it suggested pausing ${saidPause} times; of ${checkable.length} you kept running and could check 60 days on, it was right ${right} times.${agreed === 0 || saidPause === withReview.length ? " It may be time to change or cut it." : ""}`
    : null;
  return { decisions: withReview.length, agreed, saidPause, checkable: checkable.length, right, ready, line };
}
