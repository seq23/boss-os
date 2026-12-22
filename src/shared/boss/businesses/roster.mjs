/**
 * THE BUSINESS KIT: ONE ROSTER ENTRY PER BUSINESS (her yes 4 Dec 2026, "i like all of this"; overhaul
 * plan gap 2: "i want all these busineses and i want ai to help me run them and i want to do it optimally").
 *
 * The holding-company shape: every business gets the same kit, and adding a business is ONE entry here
 * plus its brain. From an entry the kit derives five things, and nothing else needs writing by hand:
 *   1. its owner: a seat ALREADY on the Boss OS team (`seatOf` = the owner's seat), never a new hire. Her
 *      4 Dec 2026 rulings: the business-kit owners fold into Noelle; "BOSS OS IS ALL BLACK FEMALES" and her
 *      current team is good enough. Migration 0394 retired the five seats 0392 made (merged into Noelle,
 *      never deleted). Noelle is OFF until her word, so work for her goes to Simone with a note
 *      (intake/mail.mjs `holdForOffDesk`); the read-only loops below are scripts and run regardless,
 *   2. its brain (a business brain slug in src/shared/boss/brains/brain.mjs),
 *   3. its daily loop (one duty per business, `loopDutyOf`, owned by its seat; scripts/ops/business-loop-<key>.mjs
 *      runs the shared reader business-loops.mjs for that business alone, all five from one launchd job at
 *      05:20 Central: each grid site up, each own site's leads, each scorecard row's number),
 *   4. its activity scorecard row (activity, never money: her ruling "do not judge money until after 1H
 *      of 2027"); an entry names existing rows, or a `newRow` that `npm run businesses:sync` writes into
 *      src/shared/boss/scorecard/manifest.json, and tests/businessKit.test.ts fails on drift,
 *   5. its playbook, docs/businesses/<key>.md (a short page: what it is for, its loop, what the owner
 *      may and may never do).
 *
 * Signals come from the lists that already exist: the grid (src/shared/boss/searchReadiness/sites.json,
 * `business` names) and the scorecard. A business with no grid site reads its scorecard rows only.
 *
 * PUBLIC REPO: business names, public sites and roles only. Never a client, a person's address, money.
 * WKYS client data never enters Boss OS (wkys brain, 27 Nov 2026): its loop reads only her own site,
 * the count of inquiries and its scorecard row.
 *
 * Pure; shared by the Mac scripts and the tests.
 */

/** The seat, the daily-loop duty and its local_job token, from the key alone (so no second list can drift). */
const snake = (key) => String(key).replace(/-/g, "_");
/** The owner's seat on the current team (an employee id the migrations seat and never retired). */
export const seatOf = (entry) => String(entry?.owner?.seat ?? "");
export const loopDutyOf = (entry) => `duty_business_loop_${snake(entry.key)}`;
export const loopScriptOf = (entry) => `business-loop-${entry.key}.mjs`;
export const PLAYBOOK_DIR = "docs/businesses";

/** Words a scorecard row of the kit may never measure (her ruling: activity, not money, until after 1H 2027). */
export const MONEY_WORDS = /\b(revenue|mrr|sales?|sold|paid|purchases?|orders?|payouts?|\$|dollars?|price|income|profit)\b/i;

/** Noelle, Growth Director (emp_growth): owner of every business on the kit (her ruling 4 Dec 2026). */
export const GROWTH_OWNER = Object.freeze({ seat: "emp_growth", name: "Noelle", title: "Growth Director" });

export const ROSTER = Object.freeze([
  {
    key: "wkys",
    name: "We Keep You Spry",
    brain: "wkys",
    owner: GROWTH_OWNER,
    grid: ["We Keep You Spry"],
    scorecard: { newRow: {
      id: "wkys-inquiries",
      initiative: "We Keep You Spry assessment requests",
      result: "Assessment and engagement requests through the site form",
      business: "spry",
      channel: "site-conversion",
      first: { label: "requests through the site form (28 days)", by: 30, floor: { op: ">=", value: 1 }, reader: "site-leads", params: { host: "wekeepyouspry.com", paths: ["/thanks"] } },
      real: { label: "requests through the site form (28 days)", by: 60, floor: { op: ">=", value: 3 }, reader: "site-leads", params: { host: "wekeepyouspry.com", paths: ["/thanks"] } },
      versionB: { text: "The landing-page blitz re-aimed at the niche that brought the most requests." },
    } },
    never: "Client data never enters Boss OS: it reads her site, the inquiry count and her own pipeline only.",
  },
  {
    key: "time-2-read",
    name: "Time-2-Read (heygetonmylevel included)",
    brain: "time-2-read",
    owner: GROWTH_OWNER,
    grid: ["Time-2-Read"],
    scorecard: { rows: ["t2r-parent-signups", "t2r-institutional"] },
    never: "No online promotion (partnerships only, 23 Nov 2026); heygetonmylevel is never an outreach target; children's names never reach a model.",
  },
  {
    key: "industry-guides",
    name: "Industry Guides",
    brain: "spry",
    owner: GROWTH_OWNER,
    grid: ["Industry Guides"],
    scorecard: { rows: ["industry-guides-leads"] },
    never: "Client and friends' sites are never read or reported here; outreach stays Monique's.",
  },
  {
    key: "youtube",
    map: "youtube-channels",
    name: "YouTube (How We Know, Whisper Almanac)",
    brain: "spry",
    owner: GROWTH_OWNER,
    grid: ["How We Know", "Whisper Almanac"],
    scorecard: { rows: ["how-we-know-youtube", "whisper-almanac-youtube"] },
    never: "Comments are answered only on her word (Monique's Wednesday duty).",
  },
  {
    key: "kdp",
    name: "KDP books",
    brain: "spry",
    owner: GROWTH_OWNER,
    grid: [],
    scorecard: { rows: ["kdp-batch1-keepmyproof", "kdp-batch1-aplayermode", "kdp-batch1-time2read", "kdp-batch1-wedding", "kdp-batch1-uscisexam"] },
    never: "Never publishes past Amazon's ~2 new titles a week; never spends money on ads.",
  },
]);

/** Scorecard row ids an entry relies on (existing rows plus its new one). Pure. */
export function scorecardIds(entry) {
  return [...(entry.scorecard?.rows ?? []), ...(entry.scorecard?.newRow ? [entry.scorecard.newRow.id] : [])];
}

/** The full scorecard row a `newRow` becomes in the manifest. Pure. */
export function scorecardRowFor(entry, start = "2026-12-04") {
  const r = entry.scorecard?.newRow;
  if (!r) return null;
  return {
    id: r.id, initiative: r.initiative, business: r.business ?? entry.brain,
    owner: `${entry.owner.name} · the daily business loop`,
    // The seat answerable for its version B, and the channel whose expert checklist judges it (scorecard/channels.json).
    agent: entry.owner.seat, channel: r.channel ?? "site-conversion",
    result: r.result, jobs: [], start, kit: entry.key,
    first: r.first, real: r.real, versionB: r.versionB,
  };
}

/** The five parts of the kit for one entry, from the entry and the grid alone. Pure. */
export function kitFor(entry, gridSites = []) {
  const sites = gridSites.filter((s) => (entry.grid ?? []).includes(s.business));
  return {
    key: entry.key,
    owner: { ...entry.owner },
    seat: seatOf(entry),
    brain: entry.brain,
    loop: {
      duty: loopDutyOf(entry),
      script: loopScriptOf(entry),
      signals: [
        ...sites.map((s) => ({ kind: "site_up", domain: s.domain })),
        ...sites.filter((s) => s.lead_source && s.lead_source.kind !== "none").map((s) => ({ kind: "leads", domain: s.domain })),
        ...scorecardIds(entry).map((id) => ({ kind: "scorecard", row: id })),
      ],
    },
    scorecard: scorecardIds(entry),
    playbook: `${PLAYBOOK_DIR}/${entry.key}.md`,
  };
}

/** The kit of every business on the roster. Pure. */
export const businessKit = (roster = ROSTER, gridSites = []) => roster.map((e) => kitFor(e, gridSites));

/**
 * What is wrong with the roster against the lists it relies on. Empty means every business has all five
 * parts. `env`: { brainSlugs, scorecardRows (the manifest's rows), gridSites, fileExists(path),
 * team: [{ id, name }] (the active seats as the migrations leave them, merged or retired ones out),
 * duties: [{ id, owner, localJob }] }.
 */
export function kitProblems(roster, env) {
  const out = [];
  const keys = new Set();
  const rowsById = new Map((env.scorecardRows ?? []).map((r) => [r.id, r]));
  for (const e of roster) {
    const at = `business ${e?.key ?? "(no key)"}`;
    if (!e?.key || !/^[a-z0-9-]+$/.test(e.key)) { out.push(`${at}: a key of lower-case letters, digits and dashes`); continue; }
    if (keys.has(e.key)) out.push(`${at}: listed twice`);
    keys.add(e.key);
    const n = e.owner?.name ?? "";
    if (!n || !e.owner?.title || !e.owner?.seat) out.push(`${at}: an owner needs a seat, a name and a title`);
    if (!(env.brainSlugs ?? []).includes(e.brain)) out.push(`${at}: brain ${e.brain} is not a business brain`);
    const ids = scorecardIds(e);
    const nrIds = new Set(e.scorecard?.newRow ? [e.scorecard.newRow.id] : []);
    if (!ids.length) out.push(`${at}: no activity scorecard row`);
    for (const id of ids) {
      const row = rowsById.get(id);
      if (!row) { out.push(`${at}: scorecard row ${id} is not in the manifest (run npm run businesses:sync)`); continue; }
      // The loop reads and reports each row's FIRST number only; a new kit row may not judge money at either floor.
      const label = nrIds.has(id) ? `${row.first?.label ?? ""} ${row.real?.label ?? ""}` : String(row.first?.label ?? "");
      if (MONEY_WORDS.test(label)) out.push(`${at}: scorecard row ${id} judges money ("${label.trim()}"); the kit measures activity until after 1H 2027`);
    }
    const nr = scorecardRowFor(e);
    if (nr && JSON.stringify(rowsById.get(nr.id) ?? null) !== JSON.stringify({ ...nr, start: rowsById.get(nr.id)?.start ?? nr.start })) {
      out.push(`${at}: scorecard row ${nr.id} differs from the roster (run npm run businesses:sync)`);
    }
    for (const g of e.grid ?? []) {
      if (!(env.gridSites ?? []).some((s) => s.business === g)) out.push(`${at}: grid business ${g} has no site in sites.json`);
    }
    const kit = kitFor(e, env.gridSites ?? []);
    if (!kit.loop.signals.length) out.push(`${at}: its daily loop would read nothing`);
    if (!env.fileExists?.(kit.playbook)) out.push(`${at}: no playbook at ${kit.playbook}`);
    if (!env.fileExists?.(`scripts/ops/${kit.loop.script}`)) out.push(`${at}: no loop script at scripts/ops/${kit.loop.script}`);
    // The owner is someone on the CURRENT team (an active seat), never a new name: her 4 Dec 2026 ruling.
    const seat = (env.team ?? []).find((s) => s.id === kit.seat);
    if (!seat) out.push(`${at}: owner ${n} (${kit.seat || "no seat"}) is not on the current Boss OS team`);
    else if (seat.name !== n) out.push(`${at}: seat ${kit.seat} is ${seat.name}, the roster says ${n}`);
    const duty = (env.duties ?? []).find((d) => d.id === kit.loop.duty);
    if (!duty) out.push(`${at}: no daily loop duty ${kit.loop.duty} in the migrations`);
    else {
      if (duty.owner !== kit.seat) out.push(`${at}: ${kit.loop.duty} is owned by ${duty.owner}, not ${kit.seat}`);
      if (duty.localJob !== kit.loop.script) out.push(`${at}: ${kit.loop.duty} runs ${duty.localJob}, not ${kit.loop.script}`);
    }
  }
  return out;
}

/**
 * The Boss OS names on the team brain (`team`, "Who's who"): the bold first cell of each row of the
 * "## Boss OS" table. null when the text is missing or carries no Boss OS row: UNREAD, never "nobody".
 */
export function teamFromBrain(md) {
  const text = String(md ?? "");
  const at = text.search(/^## Boss OS\b/m);
  if (at < 0) return null;
  const rest = text.slice(at + 3);
  const end = rest.search(/^## /m);
  const section = end < 0 ? rest : rest.slice(0, end);
  const names = [...section.matchAll(/^\|\s*\*\*([^*|]+)\*\*\s*\|/gm)].map((m) => m[1].trim());
  return names.length ? names : null;
}

/** Owners on the roster the team brain does not list. `team` null → one UNREAD line, never a pass. */
export function ownersOffTeam(roster, team) {
  if (!Array.isArray(team) || team.length === 0) return ["UNREAD: the team brain could not be read, so no owner was checked"];
  const on = new Set(team.map((n) => String(n).toLowerCase()));
  return roster.filter((e) => !on.has(String(e.owner?.name ?? "").toLowerCase()))
    .map((e) => `business ${e.key}: owner ${e.owner?.name || "(none)"} is not on the team brain's Boss OS list`);
}

/** The scorecard manifest with every roster `newRow` written in (existing start dates kept). Pure. */
export function syncScorecard(manifest, roster = ROSTER, start = new Date().toISOString().slice(0, 10)) {
  const rows = [...manifest.rows];
  for (const e of roster) {
    const nr = scorecardRowFor(e, start);
    if (!nr) continue;
    const i = rows.findIndex((r) => r.id === nr.id);
    if (i === -1) rows.push(nr);
    else rows[i] = { ...nr, start: rows[i].start ?? nr.start };
  }
  return { ...manifest, rows };
}

/** A starter playbook for a new entry (written by businesses:sync only when none exists). Pure. */
export function playbookStub(entry) {
  return [
    `# ${entry.name}: playbook`,
    "",
    `Owner: ${entry.owner.name}, ${entry.owner.title}. Brain: \`${entry.brain}\` (read first). Kit entry: \`src/shared/boss/businesses/roster.mjs\` (\`${entry.key}\`).`,
    "",
    "## What it is for",
    "[MISSING]",
    "",
    "## The daily loop (05:20 Central)",
    "Reads each grid site (up or not), each own site's leads count and each scorecard row's number; a reading that moved is one line in Simone's morning email, and every reading is on the business status feed. A source it cannot read says \"not read\", never fine.",
    "",
    "## Never",
    entry.never ?? "[MISSING]",
    "",
  ].join("\n");
}
