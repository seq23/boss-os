/**
 * Whose a property is, from the one site registry (searchReadiness/sites.json). A client's or
 * friend's site is watched and nothing is ever changed on it: no pause, no card, no sitemap. She is
 * told about it in her private email and it is never named in a public repo or public log. The two
 * sites in HANDS_OFF are hers, reported and never acted on: their publishing is handled elsewhere
 * (brief, 22 Dec 2026).
 */
import SITES from "../searchReadiness/sites.json" with { type: "json" };

const HANDS_OFF = Object.freeze(["wekeepyouspry.com", "virtualagency-os.com"]);

export function siteInfo(domain) {
  if (SITES.dropped.some((s) => s.domain === domain)) return { kind: "dropped", repo: null, tell: false, act: false };
  const row = SITES.grid_repos.find((s) => s.domain === domain);
  if (!row) return { kind: "unlisted", repo: null, tell: false, act: false };
  const client = row.category === "client";
  return { kind: row.category, repo: row.repo, tell: !client, act: !client && !HANDS_OFF.includes(domain) };
}

export const DROPPED = Object.freeze(SITES.dropped.map((s) => s.domain));
/** Every site the list says is watched: what Google's own list is compared with. */
export const OURS = Object.freeze(SITES.grid_repos.map((s) => s.domain).filter((d) => !DROPPED.includes(d)));

/** What may be printed where anyone can read it. */
export const publicName = (domain) => (siteInfo(domain).tell ? domain : "(a site not named here)");
