/**
 * HER REPO CATEGORIES, FROM THE ONE LIST (owner, 1 Nov 2026: the hard "client repos are never listed or
 * raised" ban is replaced by categories; "a category sets defaults, not bans").
 *
 * The list is src/shared/boss/maps/repos.json, the Repos map. It used to be a section of the `personal`
 * brain; that section was archived on 18 Dec 2026 and every reader stopped (NO_REPO_CATEGORIES). No repo
 * name is copied into code.
 *
 *   mine     her businesses: fully in Boss OS (reports, emails, schedule)
 *   friends  friends & clients: work happens, results stay in their own repo; shown apart on her
 *            pages ("Friends' sites"); in her inbox only when something needs her
 *   system   the plumbing: shown only when it breaks
 *
 * A repo the map files as parked or retired is in `parked` (the automatic fixer never touches it) and is
 * shown apart with the friends, never swept as hers.
 *
 * The one firm line stays in code where it is enforced: client data never feeds her own networks.
 */
export const CATEGORIES = Object.freeze(["mine", "friends", "system"]);
const OFF_LIMITS = new Set(["parked", "retired"]);

const bareRepo = (r) => String(r ?? "").trim().replace(/\/+$/, "").split("/").pop()?.toLowerCase() ?? "";

/**
 * `{ mine, friends, system, parked }` from the Repos map, or `{ problem }` in plain words. RULE 0: no
 * rows or an empty category is a problem, never an empty list that would quietly show or hide everything.
 * Pure.
 */
export function categoriesFromMap(map) {
  const rows = Array.isArray(map?.rows) ? map.rows : [];
  if (!rows.length) return { problem: "the Repos map has no rows, so the repo categories could not be read" };
  const out = { mine: [], friends: [], system: [], parked: [] };
  for (const r of rows) {
    if (OFF_LIMITS.has(r.category)) { out.parked.push(r.repo); out.friends.push(r.repo); }
    else if (CATEGORIES.includes(r.category)) out[r.category].push(r.repo);
  }
  const empty = CATEGORIES.filter((c) => !out[c].length);
  if (empty.length) return { problem: `the Repos map lists no repo under ${empty.join(", ")}` };
  return out;
}

/** Is this repo parked or retired on the Repos map (owner/name and trailing slashes allowed)? */
export function isParkedRepo(repo, cats) {
  const name = bareRepo(repo);
  return Boolean(name && cats && !cats.problem && (cats.parked ?? []).some((r) => r.toLowerCase() === name));
}

/** "mine" | "friends" | "system" | null for a repo name (owner/name and trailing slashes allowed). */
export function categoryOf(repo, cats) {
  const name = bareRepo(repo);
  if (!name || !cats || cats.problem) return null;
  if (name === "~" || name === "bin" || String(repo).trim().startsWith("~/bin")) return cats.system.some((r) => r.toLowerCase() === "seq-bin") ? "system" : null;
  for (const c of CATEGORIES) if (cats[c].some((r) => r.toLowerCase() === name)) return c;
  return null;
}
