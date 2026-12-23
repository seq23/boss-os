/**
 * The Mac's read of her repo categories: the Repos map (src/shared/boss/maps/repos.json), grouped by the
 * one function (src/shared/boss/repos/categories.mjs). Never a copied list.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { categoriesFromMap, isParkedRepo } from "../../../src/shared/boss/repos/categories.mjs";

const MAP = fileURLToPath(new URL("../../../src/shared/boss/maps/repos.json", import.meta.url));

let cached = null;
export function readRepoCategories({ file = MAP, fresh = false } = {}) {
  if (cached && !fresh && file === cached.file) return cached.cats;
  let cats;
  try { cats = categoriesFromMap(JSON.parse(readFileSync(file, "utf8"))); }
  catch (e) { cats = { problem: `the Repos map could not be read (${String(e?.message ?? e).slice(0, 80)})` }; }
  cached = { file, cats };
  return cats;
}

/**
 * PARKED REPOS ARE OFF LIMITS TO THE AUTOMATIC FIXER (7 Nov 2026). The Repos map's parked and retired
 * rows are read here, never copied into code. An unreadable map parks nothing and says why (`problem`),
 * so the caller can print it.
 */
export function parkedRepos(opts) {
  const cats = readRepoCategories(opts);
  return { parked: cats.problem ? [] : (cats.parked ?? []), problem: cats.problem ?? null };
}
export const isParked = (repo, opts) => isParkedRepo(repo, readRepoCategories(opts));
