/**
 * Whose a property is, from the one site registry (searchReadiness/sites.json). A client's or
 * friend's site is still watched and can be paused on its own switch, but it is never named in the
 * owner's email or in a public log. The two sites in HANDS_OFF are reported and never acted on:
 * their publishing is being handled elsewhere (brief, 22 Dec 2026).
 */
import SITES from "../searchReadiness/sites.json" with { type: "json" };

const HANDS_OFF = Object.freeze(["wekeepyouspry.com", "virtualagency-os.com"]);

export function siteInfo(domain) {
  if (SITES.dropped.some((s) => s.domain === domain)) return { kind: "dropped", repo: null, tell: false, act: false };
  const row = SITES.grid_repos.find((s) => s.domain === domain);
  if (!row) return { kind: "unlisted", repo: null, tell: false, act: false };
  return { kind: row.category, repo: row.repo, tell: row.category !== "client", act: !HANDS_OFF.includes(domain) };
}

/** What may be printed where anyone can read it. */
export const publicName = (domain) => (siteInfo(domain).tell ? domain : "(a site not named here)");
