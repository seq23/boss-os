#!/usr/bin/env node
/**
 * EVERY BUSINESS-KIT OWNER IS ON THE TEAM BRAIN (her rulings 4 Dec 2026: the business-kit owners fold into
 * Noelle; "BOSS OS IS ALL BLACK FEMALES" and her current team is good enough, so no owner is a new name).
 *
 * Reads the live `team` brain ("Who's who") and checks every owner on src/shared/boss/businesses/roster.mjs
 * against its Boss OS table (`teamFromBrain`, `ownersOffTeam`). RULE 0: a brain that cannot be read, or that
 * carries no Boss OS row, is UNREAD, exit 3, never a pass. CI has no passcode, so CI runs --self-test; the live
 * read runs on her Mac and in the land's outcome check.
 *
 *   npm run vault:run -- node scripts/validate/business-owners-on-team.mjs     # live (BOSS_PASSCODE)
 *   node scripts/validate/business-owners-on-team.mjs --file ~/Brains/team.md   # her read-only copy
 *   node scripts/validate/business-owners-on-team.mjs --self-test
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ROSTER, teamFromBrain, ownersOffTeam } from "../../src/shared/boss/businesses/roster.mjs";

const ORIGIN = process.env.BOSS_ORIGIN ?? "https://boss.sequoiataylor.com";

/** The team brain's text, or null with why (never a guess). */
export async function readTeamBrain({ file = null, env = process.env, fetchImpl = fetch } = {}) {
  if (file) {
    try { return { md: readFileSync(file, "utf8"), from: file }; } catch (e) { return { md: null, why: `could not read ${file}: ${e.code ?? e.message}` }; }
  }
  if (!env.BOSS_PASSCODE) return { md: null, why: "BOSS_PASSCODE is not set (run through the vault, or pass --file)" };
  try {
    const u = await fetchImpl(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE, jobKey: env.BOSS_JOB_KEY }) });
    if (!u.ok) return { md: null, why: `Boss OS refused the passcode (${u.status})` };
    const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
    const g = await fetchImpl(`${ORIGIN}/api/boss/brains/team`, { headers: { cookie } });
    if (!g.ok) return { md: null, why: `the team brain answered ${g.status}` };
    return { md: (await g.json())?.data?.body_md ?? null, from: "the live team brain", why: "the team brain had no body" };
  } catch (e) {
    return { md: null, why: `Boss OS did not answer (${e.message})` };
  }
}

/** One verdict: { code, lines }. 0 = every owner listed, 1 = an owner missing, 3 = UNREAD. Pure. */
export function verdict(roster, read) {
  const team = teamFromBrain(read?.md);
  const problems = ownersOffTeam(roster, team);
  if (!team) return { code: 3, lines: [`NAMED STOP [TEAM_BRAIN_UNREAD] ${problems[0]}${read?.why ? `: ${read.why}` : ""}`] };
  if (problems.length) return { code: 1, lines: ["BUSINESS OWNERS NOT ON THE TEAM:", ...problems] };
  const owners = [...new Set(roster.map((e) => e.owner.name))];
  return { code: 0, lines: [`BUSINESS OWNERS OK — ${roster.length} businesses, owner(s) ${owners.join(", ")}, each on the team brain's Boss OS list of ${team.length} (${read.from}).`] };
}

function selfTest() {
  const good = "## Boss OS — 2\n\n| Name | Title |\n|---|---|\n| **Simone** | Chief |\n| **Noelle** | Growth |\n";
  const cases = [
    ["the real roster against a team that lists Noelle passes", verdict(ROSTER, { md: good, from: "fixture" }).code === 0],
    ["an owner the team does not list fails", verdict([{ ...ROSTER[0], owner: { seat: "emp_x", name: "Odessa", title: "t" } }], { md: good, from: "fixture" }).code === 1],
    ["an unread brain is UNREAD, never a pass", verdict(ROSTER, { md: null, why: "down" }).code === 3],
    ["a brain with no Boss OS table is UNREAD", verdict(ROSTER, { md: "# Who's who\n\nnothing", from: "fixture" }).code === 3],
  ];
  const bad = cases.filter(([, ok]) => !ok);
  for (const [name, ok] of cases) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  return bad.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) process.exit(selfTest());
  const i = args.indexOf("--file");
  const read = await readTeamBrain({ file: i >= 0 ? args[i + 1] : null });
  const v = verdict(ROSTER, read);
  for (const l of v.lines) (v.code ? console.error : console.log)(l);
  process.exit(v.code);
}
