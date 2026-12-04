#!/usr/bin/env node
/**
 * THE MONDAY RE-MEASURE OF HER HOURS (overhaul plan, week 4, 4 Dec 2026: "Measure your hours again against this
 * page"; target: chat time halved, corrections under 10%). First read Monday 14 Dec 2026.
 *
 * Mondays 05:20 Central (duty_hours_measure, Simone's, launchd com.seq.boss-hours-measure) this reads the messages
 * SHE typed to Claude Code last week, Monday to Sunday Central (scripts/ops/lib/typed-messages.mjs; agents never
 * count), and writes the morning section "hours" for Monday's 06:40 email:
 *   · typed messages a day and active hours a day, against the baseline (about 180 a day, 10 to 18 hours, 20–30 Nov);
 *   · the share that were corrections, against 19%;
 *   · where they went: each business, her personal life, and running the AI system itself.
 * Whether a message is a correction and which business it is about is MEANING, so a model reads it, in batches,
 * through the PRIVATE reader only (kind 5, her sessions, with `private: true`: her plan seats, then the capped Claude API, never a free lane): her
 * chat can carry LP names and personal matters. A batch whose answer is not usable is counted as "not read",
 * never guessed. The text never leaves the Mac except to that reader; only counts are written.
 *
 * RULE 0. Logs unreadable → NAMED STOP [HOURS_LOGS_UNREAD] exit 2, no section. No messages found → the section says
 * so and NAMED STOP [HOURS_NONE_FOUND] exit 4 (the reader may be missing her sessions). Every batch unread → the
 * counts still go, corrections and areas say "not read", NAMED STOP [HOURS_NOT_CLASSIFIED] exit 3.
 *
 *   npm run hours:measure            # write Monday's section
 *   npm run hours:measure -- --dry   # print it, write nothing
 */
import { readTypedMessages, activeHours, localDay } from "./lib/typed-messages.mjs";
import { readAnyModel } from "./lib/any-model.mjs";
import { ROSTER } from "../../src/shared/boss/businesses/roster.mjs";

export const BASELINE = Object.freeze({ perDay: 180, hoursLow: 10, hoursHigh: 18, correctionsPct: 19, period: "20–30 Nov" });
export const BATCH = 60;
export const MESSAGE_CHARS = 300;

/** Where a message can go: every business on the roster, her other brains, the system, other. */
export const AREAS = Object.freeze([
  { key: "brokerage", name: "Spry Ventures (the brokerage)" },
  { key: "west-peek-ventures", name: "West Peek Ventures (the fund)" },
  { key: "west-peek", name: "West Peek (the community)" },
  { key: "porch-and-party", name: "Porch & Party" },
  ...ROSTER.map((e) => ({ key: e.key, name: e.name })),
  { key: "spry", name: "Spry Labs apps and other side businesses" },
  { key: "friends", name: "Friends' and clients' work" },
  { key: "personal", name: "Personal life" },
  { key: "system", name: "Running the AI system itself (agents, rules, models, builds, reviews, Open Loops)" },
  { key: "other", name: "None of these" },
]);
const AREA_KEYS = new Set(AREAS.map((a) => a.key));

const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const short = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Last week's seven Central days, Monday first, for a run on `today`. Pure. */
export function lastWeek(today) {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const monday = addDays(today, -((dow + 6) % 7) - 7);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export const INSTRUCTION = [
  "Each numbered line below is one message the owner typed to her AI assistant. For every line, say which area it is about",
  `(one key of: ${AREAS.map((a) => `${a.key} = ${a.name}`).join("; ")})`,
  "and whether it is a correction: she says the assistant got something wrong, did not do what she asked, repeated a",
  "mistake, or she is frustrated with its work. A plain request, a yes, a question or new information is not a correction.",
  "Return every line number exactly once.",
].join(" ");

const SCHEMA = {
  type: "object", required: ["items"],
  properties: { items: { type: "array", items: { type: "object", required: ["n", "area", "correction"], properties: { n: { type: "integer" }, area: { type: "string" }, correction: { type: "boolean" } } } } },
};

/** One batch's answer → [{ area, correction }] in order, or null unless every line came back exactly once. Pure. */
export function readBatch(text, size) {
  let obj; try { obj = JSON.parse(String(text).replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return null; }
  const items = obj?.items;
  if (!Array.isArray(items) || items.length !== size) return null;
  const out = new Array(size).fill(null);
  for (const it of items) {
    const i = Number(it?.n) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= size || out[i] || typeof it.correction !== "boolean") return null;
    out[i] = { area: AREA_KEYS.has(it.area) ? it.area : "other", correction: it.correction };
  }
  return out;
}

/** Classify every message through the private reader, a batch at a time. → [{ area, correction } | null]. */
export async function classify(messages, read = readAnyModel) {
  const out = [];
  for (let i = 0; i < messages.length; i += BATCH) {
    const batch = messages.slice(i, i + BATCH);
    const source = batch.map((m, j) => `${j + 1}. ${String(m.text).replace(/\s+/g, " ").slice(0, MESSAGE_CHARS)}`).join("\n");
    const r = await read({ instruction: INSTRUCTION, source, json: { name: "hours", schema: SCHEMA }, kind: 5, private: true });
    out.push(...(r?.status === "ok" ? readBatch(r.text, batch.length) ?? batch.map(() => null) : batch.map(() => null)));
  }
  return out;
}

const pct = (n, d) => Math.round((100 * n) / d);

/** The section's lines from the week's messages and their labels. Pure. */
export function hoursLines({ days, messages, labels }) {
  const inWeek = messages.length;
  const perDay = Math.round(inWeek / days.length);
  const hours = days.map((d) => activeHours(messages, d));
  const avgHours = Math.round(hours.reduce((a, b) => a + b, 0) / days.length);
  const lines = [
    `Last week (${short(days[0])} to ${short(days[6])}): ${perDay} typed messages a day (baseline about ${BASELINE.perDay}, ${BASELINE.period}), typing in ${avgHours} different hours a day (baseline ${BASELINE.hoursLow} to ${BASELINE.hoursHigh}; most in one day: ${Math.max(...hours)}).`,
  ];
  if (!inWeek) return [`Last week (${short(days[0])} to ${short(days[6])}): no typed messages were found in your Claude Code logs. If you worked in Claude that week, the count is missing sessions and the team is checking it.`];
  const read = labels.filter(Boolean);
  if (!read.length) {
    lines.push("Corrections and where the messages went: not read this week (no private reader answered). The team is fixing it.");
    return lines;
  }
  const corr = read.filter((l) => l.correction).length;
  lines.push(`Corrections: ${pct(corr, read.length)}% of your messages (baseline ${BASELINE.correctionsPct}%; the target is under 10%).`);
  const by = {};
  for (const l of read) by[l.area] = (by[l.area] ?? 0) + 1;
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([k, n]) => `${AREAS.find((a) => a.key === k)?.name.replace(/ \(.*\)$/, "") ?? k} ${pct(n, read.length)}%`);
  lines.push(`Where they went: ${top.join(", ")}.`);
  if (read.length < inWeek) lines.push(`Read for ${read.length} of ${inWeek} messages; the rest could not be read this week.`);
  return lines;
}

export const SECTION_TITLE = "⏱ Your hours last week";

export async function hoursMeasure({ today, read = readTypedMessages, reader = readAnyModel, now = Date.now() }) {
  const days = lastWeek(today);
  const all = await read({ sinceMs: Date.parse(`${days[0]}T00:00:00Z`) - 86_400_000, untilMs: now });
  if (!Array.isArray(all)) return { code: 2, stop: "NAMED STOP [HOURS_LOGS_UNREAD] the Claude Code logs could not be read", lines: null };
  const want = new Set(days);
  const messages = all.filter((m) => want.has(localDay(m.at)));
  if (!messages.length) return { code: 4, stop: "NAMED STOP [HOURS_NONE_FOUND] no typed messages last week", lines: hoursLines({ days, messages, labels: [] }), count: 0 };
  const labels = await classify(messages, reader);
  const readCount = labels.filter(Boolean).length;
  return { code: readCount ? 0 : 3, stop: readCount ? null : "NAMED STOP [HOURS_NOT_CLASSIFIED] no private reader answered", lines: hoursLines({ days, messages, labels }), count: messages.length, readCount };
}

export async function main(argv = process.argv.slice(2)) {
  const { dayOf } = await import("../../src/shared/boss/schedule/clock.mjs");
  const res = await hoursMeasure({ today: dayOf(Date.now()) });
  if (res.stop) console.error(res.stop);
  if (!res.lines) return res.code;
  if (argv.includes("--dry")) console.log([SECTION_TITLE, ...res.lines].join("\n"));
  else {
    const { writeMorningSection } = await import("../../src/shared/boss/mail/morning.mjs");
    writeMorningSection("hours", { title: SECTION_TITLE, lines: res.lines });
  }
  console.log(`OUTPUT ${res.count ?? 0} messages counted (${res.readCount ?? 0} read for corrections and areas)`);
  return res.code;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());
