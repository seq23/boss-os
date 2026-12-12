/**
 * WHERE THINGS LIVE: THE PURE PARTS (overhaul task 10, 12 Dec 2026; Zora's duty_where_map).
 *
 * `where.json` is the one map of where each part of the system lives and what to do when something goes
 * wrong. These functions say what on that map the machine disagrees with (a path that is gone, a command
 * that no longer exists, a runbook file that moved) and write the short ~/README.md pointer from it. The Mac
 * side (scripts/ops/where-map.mjs) hands in how to look at the machine, so tests never touch the disk.
 */

/** Shell words that are not programs to look for. */
const BUILTINS = new Set(["cd", "echo", "export", "source", "."]);

/** `~/x` → `<home>/x`; anything else unchanged. Pure. */
export const expandHome = (p, home) => (String(p).startsWith("~/") ? `${home}/${String(p).slice(2)}` : String(p));

/** Every backticked span in a runbook step's words. Pure. */
export function codeSpans(text) {
  return [...String(text ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean);
}

/**
 * What one code span asks the machine for: `{ paths, programs, npmScripts }`. A span is split on `&&`, `;` and
 * `|`; each part's first word is a program (a `~/` or `/` path is a path to a program), `npm run [-s] x` names a
 * boss-os script, and every other `~/` word is a path that must exist. Placeholders (plain words like site or repo, or
 * written <name>) ask for nothing. Pure.
 */
export function needsOf(span) {
  const out = { paths: [], programs: [], npmScripts: [] };
  for (const part of String(span).split(/&&|;|\|/)) {
    const words = part.trim().match(/"[^"]*"|\S+/g) ?? [];
    if (!words.length) continue;
    const [first, ...rest] = words.filter((w) => !/[<>]/.test(w)); // <name> is a placeholder, never a thing to find
    if (!first) continue;
    if (BUILTINS.has(first)) { for (const w of rest) if (w.startsWith("~/")) out.paths.push(w); continue; }
    if (first.startsWith("~/") || first.startsWith("/")) out.paths.push(first);
    else out.programs.push(first);
    if (first === "npm" && rest[0] === "run") {
      const name = rest.slice(1).find((w) => !w.startsWith("-"));
      if (name) out.npmScripts.push(name);
    }
    for (const w of rest) if (w.startsWith("~/")) out.paths.push(w);
  }
  return out;
}

/** What the map itself gets wrong, before any machine is read (ids, empty fields). Pure. */
export function manifestProblems(map) {
  const p = [];
  const homes = Array.isArray(map?.homes) ? map.homes : [];
  const steps = Array.isArray(map?.runbook) ? map.runbook : [];
  if (!homes.length) p.push("the map lists no homes");
  if (!steps.length) p.push("the map lists no runbook steps");
  const seen = new Set();
  for (const h of homes) {
    if (!h?.id || seen.has(h.id)) p.push(`home "${h?.thing ?? "?"}" needs one unique id`);
    seen.add(h?.id);
    if (!String(h?.thing ?? "").trim() || !String(h?.for ?? "").trim()) p.push(`home ${h?.id ?? "?"} needs what it is and what it is for`);
    if (!(h?.paths ?? []).length && !(h?.urls ?? []).length) p.push(`home ${h?.id ?? "?"} says nowhere it lives`);
    if (!String(h?.runbook ?? "").trim()) p.push(`home ${h?.id ?? "?"} has no runbook`);
    for (const u of h?.urls ?? []) if (!/^https:\/\//.test(u)) p.push(`home ${h?.id ?? "?"}: ${u} is not an https link`);
  }
  for (const s of steps) if (!String(s?.when ?? "").trim() || !String(s?.do ?? "").trim()) p.push("a runbook step needs when and what to do");
  return p;
}

/**
 * Every place the machine disagrees with the map. `look` = { exists(path), onPath(program), npmScripts: Set }.
 * Returns { checked, problems }: `checked` counts the things looked at (paths, programs, scripts), so a run
 * that looked at nothing is visible. Pure apart from what `look` does.
 */
export function machineProblems(map, look, home) {
  const problems = [];
  let checked = 0;
  const path = (p, where) => { checked += 1; if (!look.exists(expandHome(p, home))) problems.push(`${where}: ${p} is not on this Mac`); };
  for (const h of map?.homes ?? []) {
    for (const p of h.paths ?? []) path(p, `home ${h.id}`);
    if (String(h.runbook ?? "").startsWith("~/")) path(h.runbook, `home ${h.id}'s runbook`);
  }
  for (const s of map?.runbook ?? []) {
    for (const span of codeSpans(s.do)) {
      const n = needsOf(span);
      for (const p of n.paths) path(p, `"${s.when}"`);
      for (const prog of n.programs) { checked += 1; if (!look.onPath(prog)) problems.push(`"${s.when}": the command ${prog} is not installed`); }
      for (const name of n.npmScripts) { checked += 1; if (!look.npmScripts.has(name)) problems.push(`"${s.when}": boss-os has no npm script ${name}`); }
    }
  }
  return { checked, problems };
}

/** The ~/README.md the duty writes: a short pointer, the homes, and the Mac's own counts. Pure. */
export function readmeText(map, counts, day) {
  const c = (k) => (Number.isFinite(counts?.[k]) ? String(counts[k]) : "not read");
  const lines = [
    "# What lives where on this Mac",
    "",
    `Written by Zora's weekly check (boss-os scripts/ops/where-map.mjs) on ${day}. Do not edit: change the map in boss-os src/shared/boss/maps/where.json.`,
    "The full map and the runbook (what to do when something breaks): Boss OS, Maps, Where things live (https://boss.sequoiataylor.com/?tab=where), and section 1 of the succession book.",
    `On this Mac today: ${c("repos")} folders in ~/GitHub, ${c("brains")} brain copies in ~/Brains, ${c("jobs")} scheduled jobs (com.seq.*), ${c("skills")} skills. Nothing is deleted, only archived (~/Archive).`,
    "",
    ...(map?.homes ?? []).map((h) => `- **${h.thing}**: ${[...(h.paths ?? []), ...(h.urls ?? [])].join(", ")}`),
  ];
  return `${lines.join("\n")}\n`;
}

/** The runbook as table rows for the succession book: [when, what to do]. Pure. */
export const runbookRows = (map) => (map?.runbook ?? []).map((s) => [s.when, s.do]);
/** The homes as table rows: [thing, where, for, runbook]. Pure. */
export const homeRows = (map) => (map?.homes ?? []).map((h) => [h.thing, [...(h.paths ?? []), ...(h.urls ?? [])].join(", "), h.for, h.runbook]);
