/**
 * NOELLE'S LAUNCH DAY (task 47, her words 11 Dec 2026: "fold noelle overhual into another last task and then i can just
 * launch her when im ready"). The spry brain's Growth section holds "### Noelle launch day: pull this first": one line per
 * piece of growth work that waited for her (business, what, where its facts live). On her first run after she is switched
 * on, Noelle reads that list and turns every line into a plan item she brings to Sequoia (noelle-weekly.mjs launch).
 *
 * Pure parts only: parse the list, map each line to a business key, build the plan rows (POST /noelle/plan, kind
 * "order", meta.launch_day) and the card. Rule 0: a list that reads empty is a named stop, never a quiet pass.
 */
import MAP from "../business-map.json" with { type: "json" };

export const LAUNCH_HEADING = "### Noelle launch day: pull this first";
export const LAUNCH_MARK = "launch-read.json";

/** The list's lines, or { error } with a NAMED STOP. */
export function launchDayLines(spryMd) {
  const md = String(spryMd ?? "");
  const at = md.indexOf(LAUNCH_HEADING);
  if (at < 0) return { error: `NAMED STOP [LAUNCH_LIST_MISSING] the spry brain has no "${LAUNCH_HEADING.slice(4)}" section` };
  const rest = md.slice(at + LAUNCH_HEADING.length);
  const end = rest.search(/\n#{1,3} /);
  const body = end < 0 ? rest : rest.slice(0, end);
  const lines = body.split("\n").filter((l) => /^- \S/.test(l)).map((l) => l.slice(2).trim());
  if (!lines.length) return { error: "NAMED STOP [LAUNCH_LIST_EMPTY] the launch-day list has no lines, so Noelle has nothing to bring to Sequoia" };
  return { lines };
}

/** Every business and unit on the map with its names, longest name first so "Spry Labs apps" never reads as "Spry Labs". */
function names(map = MAP) {
  const out = [];
  const walk = (b) => {
    for (const n of [b.label, ...(b.aliases ?? [])]) if (n) out.push({ key: b.key, label: b.label, name: String(n).replace(/\s*\(.*\)\s*$/, "") });
    for (const u of b.units ?? []) walk(u);
  };
  for (const b of map.businesses ?? []) walk(b);
  return out.sort((a, b) => b.name.length - a.name.length);
}

/** One line → { business, label, what, facts, oldRows }. The business is the map name the line starts with, else spry. */
export function readLine(line, map = MAP) {
  const head = line.split(":")[0].trim();
  const hit = names(map).find((n) => head.toLowerCase().startsWith(n.name.toLowerCase()));
  const facts = /Facts?:\s*([^]*?)(?:\.\s*Old rows?\b|$)/.exec(line)?.[1]?.trim().replace(/\.$/, "") ?? null;
  const oldRows = [...line.matchAll(/\bolp_[a-z0-9]+/g)].map((m) => m[0]);
  const what = line.slice(line.indexOf(":") + 1).replace(/\s*Facts?:[^]*$/, "").trim() || line;
  return { business: hit?.key ?? "spry", label: hit ? head : `Spry Labs (${head})`, what, facts, oldRows };
}

/** Plan rows for POST /noelle/plan: one "order" per line, for Sequoia, all scheduled on launch day. */
export function launchPlanItems({ lines, day, week, map = MAP }) {
  return lines.map((line, i) => {
    const r = readLine(line, map);
    return {
      id: `plan:${week}:launch:${String(i + 1).padStart(2, "0")}`,
      business: r.business,
      label: r.label,
      is_focus: false,
      kind: "order",
      channel: null,
      engine: "noelle",
      what: `Bring to Sequoia: ${r.what}`.slice(0, 1000),
      count: 1,
      scheduled_day: day,
      meta: { launch_day: true, for: "Sequoia", facts: r.facts, old_rows: r.oldRows, line: line.slice(0, 2000) },
    };
  });
}

/** The card Sequoia gets: what Noelle will bring her first, one line per item. */
export function launchCard({ items, day, test = false }) {
  const subject = `${test ? "TEST " : ""}Noelle's launch day: ${items.length} thing${items.length === 1 ? "" : "s"} she brings you first`;
  const happened = `Noelle is on. She read her launch-day list (spry brain, Growth) and made ${items.length} plan item${items.length === 1 ? "" : "s"} for ${day}; she brings each one to you herself.`;
  const details = [{ heading: "What she brings you first" }, ...items.map((x, i) => `${i + 1}. ${x.label}: ${x.what.replace(/^Bring to Sequoia:\s*/, "")}`)];
  return { subject, happened, details, decide: [] };
}
