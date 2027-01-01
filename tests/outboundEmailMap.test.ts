import { installerJobs, slotTimes } from "../scripts/ops/lib/schedule.mjs";
import schedule from "../src/shared/boss/schedule/manifest.json";
import { parseRepoCategories } from "../src/shared/boss/repos/categories.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FUND_SIDE_CHASSIS_SENDERS } from "../scripts/ops/notify.mjs";
import { BUSINESSES } from "../src/worker/boss/outreach/catalog";
import { findEntry } from "../src/shared/boss/businessMap.mjs";
import { OWNER_OK_CROSSINGS, fundCrossings } from "./helpers/fundCrossings";
import { addressProblems, categoryProblems, checkOtherRepos, citedIn, isClientRepo, isScanned as mapScanned, isScannedBin, readManifest, sends, shapeProblems, siblingRepos, uncovered } from "../scripts/ops/lib/email-map.mjs";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

/**
 * docs/OUTBOUND_EMAIL_MAP.md is read by code, so it is a rule and not a wish (owner, 12 Oct 2026:
 * "Boss should hold the artifact that explains the cadence and types of emails and schedule").
 *
 * 1. Every inventory row whose Code cell starts with `boss-os` cites files that exist here.
 * 2. Every stable Id appears in the document exactly once.
 * 3. Every tracked file in this repo that calls an email transport is cited by some boss-os row,
 *    so a new sender that is not on the map fails here, by name.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAP_PATH = "docs/OUTBOUND_EMAIL_MAP.md";
const MAP = readFileSync(path.join(ROOT, MAP_PATH), "utf8");

interface Row {
  id: string;
  code: string;
}

/** The inventory table: the one whose header row starts `| Id |`. */
export function inventoryRows(doc: string): Row[] {
  const lines = doc.split("\n");
  const start = lines.findIndex((l) => /^\|\s*Id\s*\|/.test(l));
  if (start === -1) return [];
  const header = cells(lines[start] ?? "");
  const codeAt = header.indexOf("Code");
  const rows: Row[] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const c = cells(line);
    rows.push({ id: (c[0] ?? "").replace(/`/g, "").trim(), code: c[codeAt] ?? "" });
  }
  return rows;
}

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((s) => s.trim());
}

/**
 * Turn a Code cell such as `boss-os src/worker/boss/outreach/engine.ts, gmail.ts` or
 * `boss-os scripts/ops/task-notices.mjs + notify.mjs` into repo paths. A bare name sits in the
 * directory of the path before it, or at the repo root; flags (`--send`) and `~` paths (outside
 * the repo) are not file citations.
 */
export function citedPaths(code: string, exists: (p: string) => boolean): { found: string[]; missing: string[] } {
  const found: string[] = [];
  const missing: string[] = [];
  let dir = "";
  for (const piece of code.replace(/^boss-os\s+/, "").split(/[,+;]/)) {
    const token = piece.trim().split(/\s+/)[0] ?? "";
    if (!token || token.startsWith("-") || token.startsWith("~") || !/\.[a-z]+$/i.test(token)) continue;
    const candidates = token.includes("/") ? [token] : [path.posix.join(dir, token), token];
    const hit = candidates.find(exists);
    if (hit) found.push(hit);
    else missing.push(candidates[0] ?? token);
    if (token.includes("/")) dir = path.posix.dirname(token);
  }
  return { found, missing };
}

/** What counts as calling an email transport: the Resend endpoint, Gmail's send, the Workers
 *  send_email binding, or the Mac lanes' shared Resend helper. */
const TRANSPORT = [
  /api\.resend\.com\/emails/,
  /["'`/]messages\/send["'`]/,
  /\benv\.EMAIL\.send\(/,
  /\bemployeeMail\(/,
  // A held Gmail draft sent as is (her one-tap "Send as is", combined boss fix 23 Oct 2026).
  /["'`/]drafts\/send["'`]/,
];

/** Fixtures and docs name the endpoints without sending anything. */
function isScanned(file: string): boolean {
  if (!/\.(ts|tsx|mjs|js|cjs|sh|py)$/.test(file)) return false;
  return !/^(tests|e2e|scripts\/validate|docs)\//.test(file) && !/\.test\.[a-z]+$/.test(file);
}

export function uncitedSenders(files: Array<{ file: string; source: string }>, cited: Set<string>): string[] {
  return files
    .filter(({ file, source }) => isScanned(file) && TRANSPORT.some((re) => re.test(source)))
    .map(({ file }) => file)
    .filter((file) => !cited.has(file));
}

/**
 * CHASSIS COPIES WHOSE FUNCTION IS THE FUND'S (owner, 12 Oct 2026: Boss OS and the fund are two
 * businesses and never cross). These files were copied in with the chassis and still send, but what
 * they send is the fund's (capital matches, buyer hunts, people, LP digests), so their rows live on
 * the fund's own map, never on this one. ONE closed list: a file here must still exist and still
 * send, or the exemption is stale and fails by name.
 */
// The list lives in scripts/ops/notify.mjs so the From guard reads the same one.

const exists = (p: string) => existsSync(path.join(ROOT, p));
const bossRows = inventoryRows(MAP).filter((r) => /^boss-os\b/.test(r.code));

describe("docs/OUTBOUND_EMAIL_MAP.md is read by code", () => {
  it("has boss-os rows (hard fail on zero)", () => {
    expect(bossRows.length, "no boss-os rows parsed from the map: the table or its Code column moved").toBeGreaterThan(0);
  });

  it("every boss-os row cites files that exist in this repo", () => {
    const bad: string[] = [];
    for (const row of bossRows) {
      const { found, missing } = citedPaths(row.code, exists);
      if (found.length === 0) bad.push(`${row.id}: cites no file that exists (${row.code})`);
      for (const m of missing) bad.push(`${row.id}: ${m} does not exist`);
    }
    expect(bad).toEqual([]);
  });

  it("every stable Id appears in the document exactly once", () => {
    const rows = inventoryRows(MAP);
    expect(rows.length).toBeGreaterThan(0);
    const bad = rows
      .map((r) => ({ id: r.id, n: MAP.split(`\`${r.id}\``).length - 1 }))
      .filter((r) => !r.id || r.n !== 1)
      .map((r) => `${r.id || "(empty id)"} appears ${r.n} times`);
    expect(bad).toEqual([]);
  });

  it("every file here that calls an email transport is cited by a boss-os row", () => {
    const cited = new Set([...bossRows.flatMap((r) => citedPaths(r.code, exists).found), ...FUND_SIDE_CHASSIS_SENDERS]);
    const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
      .split("\n")
      .filter((f) => f && isScanned(f) && existsSync(path.join(ROOT, f)))
      .map((file) => ({ file, source: readFileSync(path.join(ROOT, file), "utf8") }));
    const senders = files.filter(({ source }) => TRANSPORT.some((re) => re.test(source)));
    expect(senders.length, "the transport scan found no senders at all: the patterns went stale").toBeGreaterThan(0);
    const uncited = uncitedSenders(files, cited);
    expect(
      uncited,
      `These files send email but are not on the map. Add each to ${MAP_PATH} (and its page) in the same PR:\n  ${uncited.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every fund-side chassis exemption still exists and still sends (no stale exemption)", () => {
    const stale = FUND_SIDE_CHASSIS_SENDERS.filter(
      (f) => !exists(f) || !TRANSPORT.some((re) => re.test(readFileSync(path.join(ROOT, f), "utf8"))),
    );
    expect(stale, `Remove these from FUND_SIDE_CHASSIS_SENDERS: they no longer exist or no longer send:\n  ${stale.join("\n  ")}`).toEqual([]);
  });

  it("the scan catches a new sender and the parser reads bare names against the previous path", () => {
    const cited = new Set(["scripts/ops/notify.mjs"]);
    const out = uncitedSenders(
      [
        { file: "scripts/ops/new-lane.mjs", source: 'await fetch("https://api.resend.com/emails", {})' },
        { file: "scripts/ops/notify.mjs", source: 'await fetch("https://api.resend.com/emails", {})' },
        { file: "tests/x.test.ts", source: 'fetch("https://api.resend.com/emails")' },
      ],
      cited,
    );
    expect(out).toEqual(["scripts/ops/new-lane.mjs"]);
    const real = (p: string) => ["scripts/ops/task-notices.mjs", "scripts/ops/notify.mjs", "wrangler.toml"].includes(p);
    expect(citedPaths("boss-os scripts/ops/task-notices.mjs + notify.mjs", real)).toEqual({
      found: ["scripts/ops/task-notices.mjs", "scripts/ops/notify.mjs"],
      missing: [],
    });
    expect(citedPaths("boss-os scripts/ops/task-notices.mjs --nudge --send, wrangler.toml env.production, ~/x.sh", real).found).toEqual([
      "scripts/ops/task-notices.mjs",
      "wrangler.toml",
    ]);
  });
});

describe("the map and the side-business review are linked where people look", () => {
  const readme = readFileSync(path.join(ROOT, "README.md"), "utf8");
  const ops = readFileSync(path.join(ROOT, "docs/boss/OPERATIONS.md"), "utf8");
  it.each([
    ["README.md", readme, "docs/"],
    ["docs/boss/OPERATIONS.md", ops, "../"],
  ])("%s links both docs and states the same-PR rule", (_name, text, prefix) => {
    expect(text).toContain(`(${prefix}OUTBOUND_EMAIL_MAP.md)`);
    expect(text).toContain(`(${prefix}SIDE_BUSINESS_REVIEW.md)`);
    expect(text).toMatch(/Email the businesses send/);
    expect(text).toMatch(/same PR/);
  });
  it("the map names the Email Map page as the living version, generated from the manifest (31 Oct 2026)", () => {
    expect(MAP.split("\n")[0]).toBe("Living map: Boss OS → ☰ More → Email Map (/?tab=emails), generated from src/shared/boss/emailMap/manifest.json.");
    expect(exists("src/shared/boss/emailMap/manifest.json")).toBe(true);
    expect(MAP).toMatch(/every Id below is a manifest row with the same owner/);
    expect(MAP).not.toContain("Repo copy; the page is the living version");
  });
  it("the side-business review starts with its source page and the repo-copy line", () => {
    for (const [file, url] of <Array<[string, string]>>[
      ["docs/SIDE_BUSINESS_REVIEW.md", "https://claude.ai/artifact/3ohvZx7uCRdWqaHXSJm9Ab"],
    ]) {
      const text = readFileSync(path.join(ROOT, file), "utf8");
      expect(text.split("\n")[0]).toBe(`Source: ${url}`);
      expect(text).toContain("Repo copy; the page is the living version; refreshed when it changes.");
    }
  });

  // 4 Dec 2026 (rc_m90yhh4cdbm915w4): the README and the operations page sent her to the review's OLD living page
  // for two weeks (196ce693 moved the review's Source line and left both pointers behind). One address, held here.
  it("README and OPERATIONS point at the same living page the review's own Source line names", () => {
    const review = readFileSync(path.join(ROOT, "docs/SIDE_BUSINESS_REVIEW.md"), "utf8");
    const source = (review.split("\n")[0] ?? "").replace(/^Source: /, "");
    expect(source).toMatch(/^https:\/\/claude\.ai\/artifact\/\w+$/);
    for (const [name, text] of <Array<[string, string]>>[["README.md", readme], ["docs/boss/OPERATIONS.md", ops]]) {
      const pointer = text.match(/SIDE_BUSINESS_REVIEW\.md\)\s*\(living page:\s*(\S+?);/)?.[1];
      expect(pointer, `${name}: no "(living page: <url>;" after its SIDE_BUSINESS_REVIEW.md link`).toBeTruthy();
      expect(pointer, `${name} points at another living page than the review's own Source line`).toBe(source);
    }
  });

  // The review's enumerable claims are checked against their sources, not retyped: every Divine 9 name in sites.json
  // has a section, and each section's status word is the business map's (names and statuses only, never prose).
  it("the review names every Divine 9 business with the status the business map gives it", () => {
    const review = readFileSync(path.join(ROOT, "docs/SIDE_BUSINESS_REVIEW.md"), "utf8");
    const names = (JSON.parse(readFileSync(path.join(ROOT, "src/shared/boss/searchReadiness/sites.json"), "utf8"))._groups?.divine_9 ?? []) as string[];
    expect(names.length, "sites.json _groups.divine_9 read empty").toBeGreaterThan(0);
    const sections = new Map(
      review.split(/^### /m).slice(1).map((s) => [(s.split("\n")[0] ?? "").trim(), s] as [string, string]),
    );
    const problems: string[] = [];
    for (const name of names) {
      const entry = findEntry(name);
      if (!entry) { problems.push(`${name}: not on src/shared/boss/business-map.json`); continue; }
      const section = sections.get(name);
      if (!section) { problems.push(`${name}: no "### ${name}" section in the review`); continue; }
      const said = section.match(/^Status \(business map\): \*\*(\w+)\*\*/m)?.[1];
      if (said !== entry.status) problems.push(`${name}: the review says "${said ?? "nothing"}", the business map says "${entry.status}"`);
    }
    expect(problems, `Bring docs/SIDE_BUSINESS_REVIEW.md in line with the business map in the same PR:\n  ${problems.join("\n  ")}`).toEqual([]);
  });
});

/**
 * EVERY PATH HAS AN OWNER (owner, 12 Oct 2026: Team → Duties is the single operations view). The
 * owner of each map row lives in ONE file beside the map, and the page is compiled from the map and
 * that file, so a path with no owner fails here, by name, before it can reach the screen.
 */
describe("every path on the map has an owner, and Team → Duties is built from the map", () => {
  const OWNERS_PATH = "docs/outbound_email_owners.json";
  const ownersFile = JSON.parse(readFileSync(path.join(ROOT, OWNERS_PATH), "utf8")) as {
    outside: string[];
    owners: Record<string, { seat?: string; why?: string }>;
  };
  const castNames = (
    JSON.parse(readFileSync(path.join(ROOT, "src/client/public/employees-boss/CASTING.json"), "utf8")).cast as Array<{ name: string }>
  ).map((c) => c.name);
  const ids = inventoryRows(MAP).map((r) => r.id);

  it("reads rows and seats (hard fail on zero)", () => {
    expect(ids.length, "no rows parsed from the map").toBeGreaterThan(0);
    expect(castNames.length, "no seats parsed from CASTING.json").toBeGreaterThan(0);
  });

  it("every map row has an owner entry with a seat and a reason", () => {
    const missing = ids.filter((id) => !ownersFile.owners[id]?.seat?.trim() || !ownersFile.owners[id]?.why?.trim());
    expect(
      missing,
      `These paths on ${MAP_PATH} have no owner. Add each to ${OWNERS_PATH} with the seat that owns it and why, in the same PR:\n  ${missing.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every owner entry names a row still on the map", () => {
    const stale = Object.keys(ownersFile.owners).filter((id) => !ids.includes(id));
    expect(stale, `${OWNERS_PATH} names paths the map no longer has; remove them:\n  ${stale.join("\n  ")}`).toEqual([]);
  });

  it("every owner is a seat on the roster or a named outside owner", () => {
    const allowed = new Set([...castNames, ...ownersFile.outside]);
    const bad = Object.entries(ownersFile.owners)
      .filter(([, o]) => !allowed.has(o.seat ?? ""))
      .map(([id, o]) => `${id}: "${o.seat}" is not a seat in CASTING.json or listed in "outside"`);
    expect(bad).toEqual([]);
  });

  it("the page imports the map and the owners file themselves, never a copy", () => {
    const src = readFileSync(path.join(ROOT, "src/client/boss/operationsSource.ts"), "utf8");
    expect(src).toContain('from "../../../docs/OUTBOUND_EMAIL_MAP.md?raw"');
    expect(src).toContain('from "../../../docs/outbound_email_owners.json"');
  });
});

/**
 * BOSS OS AND THE FUND NEVER CROSS (owner, 12 Oct 2026). #77 and #78 put the fund's sending paths
 * and a fund seat onto this map and onto Team -> Duties, in a public repo. This fails, by Id and by
 * the term found, on any map row, any owner entry, or the map document itself naming the fund's
 * repos, its senders, its people or its investors. Their rows belong on the fund's own map.
 */
describe("Boss OS and the fund never cross on the map", () => {
  const ownersRaw = JSON.parse(readFileSync(path.join(ROOT, "docs/outbound_email_owners.json"), "utf8")) as {
    outside: string[];
    owners: Record<string, { seat?: string; why?: string }>;
  };
  const rowLines = MAP.split("\n").filter((l) => /^\|\s*`[^`]+`\s*\|/.test(l));

  it("reads rows and owners (hard fail on zero)", () => {
    expect(rowLines.length).toBeGreaterThan(0);
    expect(Object.keys(ownersRaw.owners).length).toBeGreaterThan(0);
  });

  it("no map row, no owner entry, no outside seat and no line of the map names the fund", () => {
    const entries: Array<[string, string]> = [
      ...rowLines.map((l): [string, string] => [`map row ${(l.match(/`([^`]+)`/) ?? [])[1]}`, l]),
      ...Object.entries(ownersRaw.owners).map(([id, o]): [string, string] => [`owner ${id}`, `${id} ${o.seat ?? ""} ${o.why ?? ""}`]),
      ...ownersRaw.outside.map((s): [string, string] => [`outside seat "${s}"`, s]),
      ...MAP.split("\n").map((l, i): [string, string] => [`${MAP_PATH}:${i + 1}`, l]),
    ];
    const hits = fundCrossings(entries);
    expect(hits, `The fund's paths and seats never go on the Boss OS map; move them to the fund's own map:\n  ${hits.join("\n  ")}`).toEqual([]);
  });

  it("the guard catches each term (it is not watching an empty room)", () => {
    const probes = [
      "| `x` | West Peek | e | os@westpeek.ventures | t |",
      "| `x` | b | e | hello@joinwestpeek.com | t |",
      "| `x` | b | e | f | t | west-peek-os src/a.ts |",
      "Porter (West Peek OS)",
      "replies to Scooter",
      "LPs who replied",
      "an investor update",
    ];
    for (const p of probes) expect(fundCrossings([["probe", p]]), p).not.toEqual([]);
    expect(fundCrossings([["clean", "| `monique-outreach` | The Industry Guides | Reporter of help | hello@uscisexam.com |"]])).toEqual([]);
  });

  it("an OK'd crossing allows only its own row and its own terms", () => {
    const ids = MAP.split("\n").map((l) => (/^\|\s*`([^`]+)`\s*\|/.exec(l) ?? [])[1]).filter(Boolean);
    for (const id of Object.keys(OWNER_OK_CROSSINGS)) expect(ids, `${id} is OK'd but not on the map`).toContain(id);
    // Its own term passes; any other term on the same row, or the same term on another row, still fails.
    expect(fundCrossings([["r", "| `monique-prospects` | b | e | LP_MAILBOX | t |"]])).toEqual([]);
    expect(fundCrossings([["r", "| `monique-prospects` | b | e | a@westpeek.ventures | t |"]])).not.toEqual([]);
    expect(fundCrossings([["r", "| `monique-prospects` | b | replies to Scooter | LP_MAILBOX | t |"]])).not.toEqual([]);
    expect(fundCrossings([["r", "| `monique-prospects` | b | an investor update | LP_MAILBOX | t |"]])).not.toEqual([]);
    expect(fundCrossings([["r", "| `her-tap-send` | b | e | a@westpeek.ventures | t |"]])).not.toEqual([]);
    expect(fundCrossings([["r", "| `repo-change` | b | LPs who replied | t |"]])).not.toEqual([]);
    expect(fundCrossings([["docs/x.md:3", "LPs who replied"]])).not.toEqual([]);
  });
});

/**
 * EVERY OUTREACH SENDER IS ON THE MAP (13 Oct 2026, Memphis Senior Care Homes). A business added to
 * the outreach catalog sends from a new address; the map must name that address in a boss-os row's
 * From cell, and the vertical's own site emails each have their row and owner, so a new vertical
 * cannot start sending unseen.
 */
describe("every outreach sender and every Memphis Senior Care Homes path is on the map", () => {
  const header = cells(MAP.split("\n").find((l) => /^\|\s*Id\s*\|/.test(l)) ?? "");
  const fromAt = header.indexOf("From");
  const statusAt = header.indexOf("Status");
  const lines = MAP.split("\n").filter((l) => /^\|\s*`[^`]+`\s*\|/.test(l));
  const byId = new Map(lines.map((l) => [(l.match(/`([^`]+)`/) ?? [])[1] ?? "", cells(l)]));
  const owners = JSON.parse(readFileSync(path.join(ROOT, "docs/outbound_email_owners.json"), "utf8")).owners as Record<string, { seat?: string }>;

  it("reads the From column and the catalog (hard fail on zero)", () => {
    expect(fromAt).toBeGreaterThan(0);
    expect(BUSINESSES.length).toBeGreaterThan(0);
  });

  it("every catalog sender appears in the From cell of a boss-os row", () => {
    const froms = lines.filter((l) => /^boss-os\b/.test(cells(l)[header.indexOf("Code")] ?? "")).map((l) => cells(l)[fromAt] ?? "");
    const missing = BUSINESSES.map((b) => b.sender).filter((sender) => !froms.some((f) => f.split(/[\s,<>]+/).includes(sender)));
    expect(missing, `Outreach senders with no row on ${MAP_PATH}:\n  ${missing.join("\n  ")}`).toEqual([]);
  });

  it("Memphis Senior Care Homes has its outreach row and its five site-email rows, each owned, unread ones SUSPECTED", () => {
    const outreach = byId.get("memphis-senior-outreach");
    expect(outreach, "memphis-senior-outreach row").toBeTruthy();
    expect(outreach![fromAt]).toBe("hello@theindustryguides.com");
    expect(outreach![statusAt]).toBe("CONFIRMED");
    const site = ["senior-lead-notification", "senior-facility-teaser", "senior-facility-release", "senior-pass-notice", "senior-family-followups"];
    for (const id of [...site, "memphis-senior-outreach"]) {
      expect(byId.has(id), `${id} is not on the map`).toBe(true);
      expect(owners[id]?.seat, `${id} has no owner`).toBeTruthy();
    }
    for (const id of site) {
      const row = byId.get(id)!;
      expect(row[fromAt], id).toBe("The Industry Guides <hello@theindustryguides.com>");
      expect(row.join(" "), id).toContain("local-guides-generator-senior-living");
      expect(row.join(" "), id).toContain("RESEND_API_KEY");
      // Nobody read these functions on main, so the row may not claim CONFIRMED.
      expect(row[statusAt], id).toBe("SUSPECTED");
    }
  });
});

// The map’s trigger times come from the job that runs, including KDP’s monthly 1st.
describe("the outbound inventory agrees with its sending jobs", () => {
  const readInstaller = (name: string) => readFileSync(path.join(ROOT, "scripts/ops", name), "utf8");
  const agentInstaller = readInstaller("install-agent-launchd.sh");
  const movedLabels = new Set(Array.from(agentInstaller.matchAll(/^cloud_moved (.+)$/gm), ([, argument = ""]) => {
    const ref = argument.match(/^"\$(\w+)"$/)?.[1];
    if (!ref) return argument;
    const label = agentInstaller.match(new RegExp(`^${ref}="([^"]+)"$`, "m"))?.[1];
    if (!label) throw new Error(`Cannot resolve cloud_moved argument ${argument}`);
    return label;
  }));

  // These installers build the calendar XML in nested loops before writing the plist.
  const expandCalendar = (source: string, variable: string) => {
    const loops = source.match(/for H in ([\d ]+); do\s+for M in ([\d ]+); do/);
    const entry = source.match(/<dict><key>Hour<\/key><integer>\$H<\/integer><key>Minute<\/key><integer>\$M<\/integer><\/dict>/)?.[0];
    if (!loops?.[1] || !loops[2] || !entry) throw new Error(`Cannot read the calendar loop for ${variable}`);
    const hours = loops[1].split(" ").map(Number);
    const minutes = loops[2].split(" ").map(Number);
    const cutoff = source.match(/\[ "\$H" = (\d+) \] && \[ "\$M" -gt (\d+) \] && continue/)?.slice(1).map(Number);
    const entries = hours.flatMap((hour) => minutes
      .filter((minute) => !cutoff || hour !== cutoff[0] || minute <= (cutoff[1] ?? 0))
      .map((minute) => entry.replace("$H", String(hour)).replace("$M", String(minute))));
    return source.replace(`$${variable}  </array>`, entries.join("\n") + "</array>");
  };

  const jobs = {
    ...installerJobs(expandCalendar(agentInstaller, "RC_INTERVALS")),
    ...installerJobs(expandCalendar(readInstaller("install-simone-commands.sh"), "INTERVALS")),
    ...installerJobs(readInstaller("install-boss-mail-tail.sh")),
  };
  const externalJobs = new Map(schedule.rows.flatMap((row) =>
    ("launchd" in row.trigger ? row.trigger.launchd ?? [] : []).map((label) => [label, row.slots] as const)));
  const workerJobs = new Map(schedule.rows.flatMap(({ trigger }) =>
    "clock" in trigger && trigger.clock === "worker" && trigger.repo === "boss-os"
      ? Object.entries(trigger.ticks ?? {}).map(([file, slots]) => [path.basename(file), slots] as const)
      : []));
  const page = new Map(readManifest(ROOT).rows.map((row: { id: string; runs: string }) => [row.id, row.runs]));
  const runsWhere: Record<string, string> = {
    "Mac launchd": "mac",
    "Mac launchd (folded)": "folded",
    "Folded into morning email": "folded",
    "Folded into Spry Labs weekly": "spry-weekly",
    "GitHub Actions": "github",
    "GitHub Actions (inert)": "inert",
    "Cloudflare (inert)": "inert",
    "Cloudflare cron": "cloud-cron",
    "Cloudflare on event": "cloud-event",
    "Claude session": "session",
    "Not email": "not-email",
  };
  const labels = /com\.seq\.[a-z0-9.-]+/g;
  const rows = inventoryRows(MAP);
  const rowOf = (id: string) => MAP.split("\n").find((line) => line.startsWith(`| \`${id}\` |`)) ?? "";
  const labelProblems = (line: string) => [...new Set(line.match(labels) ?? [])].flatMap((label) => {
    if (movedLabels.has(label)) return [`${label} moved to the cloud`];
    if (label in jobs || cells(line)[9]?.includes("~/bin")) return [];
    return [`${label} has no Boss OS installer`];
  });
  const runsProblems = (id: string, line: string) => {
    const where = cells(line)[7] ?? "";
    const runs = page.get(id);
    return runs === undefined || runsWhere[where] === runs ? [] : [`${where} disagrees with manifest runs=${runs}`];
  };
  const timeProblems = (line: string) => {
    const columns = cells(line);
    const trigger = columns[6] ?? "";
    const sources = [...trigger.matchAll(labels)];
    const workflow = trigger.match(/\b[\w-]+\.yml\b/)?.[0];
    const check = (text: string, slots: string[], source: string) => {
      const stated = Array.from(text.matchAll(/\b(\d\d):(\d\d)\b/g), ([time, h, m]) => ({ time, mins: Number(h) * 60 + Number(m) }));
      if (!stated.length && slots.some((slot) => /^[a-z0-9,]+ \d\d:\d\d/.test(slot))) {
        return [`${source} has calendar times missing from the Trigger cell`];
      }
      const allowed = new Set(slots.flatMap((slot) => {
        const monthly = slot.match(/^day(\d+) (\d\d):(\d\d)$/);
        if (monthly) return text.match(/\b(\d+)(?:st|nd|rd|th)\b/)?.[1] === monthly[1]
          ? [Number(monthly[2]) * 60 + Number(monthly[3])] : [];
        return slotTimes(slot).map(({ mins }) => mins);
      }));
      return stated.filter(({ mins }) => !allowed.has(mins))
        .map(({ time }) => `${source} does not run at ${time} Central`);
    };
    if (workflow && columns[9]?.startsWith("boss-os ")) {
      const slots = workerJobs.get(workflow);
      return slots ? check(trigger, slots, workflow) : [`${workflow} is missing from the Boss OS Worker schedule`];
    }
    return sources.flatMap(({ 0: label, index }, i) => {
      const slots = jobs[label] ?? (columns[9]?.includes("~/bin") ? externalJobs.get(label) : undefined);
      return slots ? check(trigger.slice(i === 0 ? 0 : index, sources[i + 1]?.index), slots, label) : [];
    });
  };

  const problemsByRow = (check: (id: string, line: string) => string[]) =>
    rows.flatMap(({ id }) => check(id, rowOf(id)).map((problem) => `${id}: ${problem}`));

  it("names installed launchd labels and leaves retired labels out", () => {
    expect(problemsByRow((_, line) => labelProblems(line))).toEqual([]);
  });

  it("agrees with the Email Map page on where each path runs", () => {
    expect(problemsByRow(runsProblems)).toEqual([]);
  });

  it("uses trigger times carried by the installers and the Worker clock", () => {
    expect(problemsByRow((_, line) => timeProblems(line))).toEqual([]);
  });

  it("rejects planted label, location and time drift", () => {
    expect(labelProblems(rowOf("errand-reminders").replace("job-errand-reminders.yml", "com.seq.boss-errand-reminders")))
      .toEqual(["com.seq.boss-errand-reminders moved to the cloud"]);
    expect(labelProblems(rowOf("repo-change").replaceAll("com.seq.boss-repo-change", "com.seq.boss-imaginary-job")))
      .toEqual(["com.seq.boss-imaginary-job has no Boss OS installer"]);
    expect(runsProblems("repo-change", rowOf("repo-change").replace("Mac launchd", "GitHub Actions")))
      .toEqual(["GitHub Actions disagrees with manifest runs=mac"]);
    expect(timeProblems(rowOf("repo-change").replace("21:40", "21:41")))
      .toEqual(["com.seq.boss-repo-change does not run at 21:41 Central"]);
    expect(timeProblems(rowOf("simone-your-day").replace("06:40", "06:41")))
      .toEqual(["job-your-day.yml does not run at 06:41 Central"]);
    expect(timeProblems(rowOf("kdp-surface-report").replace("monthly, 1st", "daily")))
      .toContain("com.seq.kdp-surface does not run at 10:30 Central");
    expect(timeProblems(rowOf("kdp-surface-report").replace(" at 10:30", "")))
      .toContain("com.seq.kdp-surface has calendar times missing from the Trigger cell");
  });
});

describe("the 22 Oct 2026 repairs stay repaired", () => {
  const rowOf = (id: string) => MAP.split("\n").find((l) => l.startsWith(`| \`${id}\` |`)) ?? "";
  const installer = readFileSync(path.join(ROOT, "scripts/ops/install-agent-launchd.sh"), "utf8");

  it("Porch & Party's five paths are on the map, from hello@porchandparty901.com through Cloudflare Email Service", () => {
    const ids = ["pnp-valerie-todo", "pnp-new-request", "pnp-invoices", "pnp-hold-reminders", "pnp-customer-reminders"];
    for (const id of ids) {
      const row = rowOf(id);
      expect(row, `${id} missing`).not.toBe("");
      expect(row).toContain("hello@porchandparty901.com");
      expect(row).toContain("Cloudflare Email Service");
      expect(row).toMatch(/\| p-n-p /);
    }
    // The Marketplace "Renew listing" reminder was removed from p-n-p on 13 Nov 2026 (Facebook offers no renew): it must not come back on the map.
    expect(rowOf("pnp-marketplace-renew")).toBe("");
    expect(rowOf("pnp-valerie-todo")).toMatch(/7 AM.*Your week/);
  });

  it("the new Boss OS senders (Toni, Zora) are on the map with their launchd labels", () => {
    expect(rowOf("toni-risk-watch")).toMatch(/com\.seq\.boss-risk-watch.*com\.seq\.boss-outside-locks/);
    expect(rowOf("zora-archive-audit")).toContain("com.seq.boss-archive-audit");
    for (const label of ["com.seq.boss-risk-watch", "com.seq.boss-outside-locks", "com.seq.boss-archive-audit"]) expect(installer).toContain(label);
  });

  it("the tail on her Boss OS mail is on the map, folded into Simone's morning email (23 Oct 2026), and its label is installed", () => {
    const row = rowOf("simone-mail-tail-report");
    expect(row).toContain("Simone <simone@sequoiataylor.com>");
    expect(row).toContain("com.seq.boss-mail-tail");
    expect(row).toContain("BOSS_OS_MAIL_KEY");
    expect(row).toMatch(/NO EMAIL since 23 Oct 2026/);
    const report = readFileSync(path.join(ROOT, "scripts/ops/boss-mail-tail-report.mjs"), "utf8");
    expect(report).not.toMatch(/\bsendAs\(|employeeMail\(|sendAsEmployee\(/);
    expect(report).toMatch(/toMorning\("tail", \{ lines: \[line\] \}\)/);
    expect(installer).toContain('bash "$REPO/scripts/ops/install-boss-mail-tail.sh"');
    expect(installer).toContain('require_loaded "$MAILTAIL_LABEL"');
    const tail = readFileSync(path.join(ROOT, "scripts/ops/install-boss-mail-tail.sh"), "utf8");
    expect(tail).toContain('MT_LABEL="com.seq.boss-mail-tail"');
    // The tick exits at once; without this launchd kills the tail agent it just started.
    expect(tail).toContain("<key>AbandonProcessGroup</key><true/>");
    // A finished agent is ended once its stream's result event lands, so the report never waits on it.
    const run = readFileSync(path.join(ROOT, "scripts/ops/boss-mail-tail-run.sh"), "utf8");
    expect(run).toMatch(/grep -q '"type":"result"' "\$TAIL_LOG"[\s\S]{0,120}pkill -TERM -P "\$AGENT"[\s\S]{0,40}kill "\$AGENT"/);
    // On the seq.taylor plan token through the seat runner, which passes the watchdog's SIGTERM on (9 Dec 2026).
    expect(run).toMatch(/exec node scripts\/vault\/vault\.mjs run -- node scripts\/ops\/lib\/seat-env\.mjs run -- "\$CLAUDE" -p/);
  });

  it("one morning email (23 Oct 2026): Zora's audit and Toni's locks send nothing; Toni sends only money at risk", () => {
    expect(rowOf("zora-archive-audit")).toMatch(/NO EMAIL since 23 Oct 2026/);
    expect(rowOf("toni-risk-watch")).toMatch(/^\| `toni-risk-watch` \| Boss OS \(personal\) \| Money at risk now/);
    expect(rowOf("simone-your-day")).toMatch(/ONE morning email.*Waits for Camille.s briefing until 07:45 Central/);
    for (const f of ["scripts/ops/archive-audit.mjs", "scripts/ops/outside-locks.mjs"]) {
      expect(readFileSync(path.join(ROOT, f), "utf8"), f).not.toMatch(/\bsendAs\(|employeeMail\(|sendAsEmployee\(/);
    }
    const risk = readFileSync(path.join(ROOT, "scripts/ops/risk-watch.mjs"), "utf8");
    expect((risk.match(/\bsendAs\(/g) ?? []).length).toBe(1);
    expect(risk).toMatch(/if \(plan\.urgent\) \{/);
  });
});

/**
 * THE EMAIL MAP PAGE (owner, 31 Oct 2026: "one Email Map page inside Boss OS, all businesses").
 * src/shared/boss/emailMap/manifest.json is the one list the page renders, every business, the fund
 * included (her ruling: Boss OS may handle anything she wants). This fails, by name, on a file in
 * this repo that SENDS (a transport, or a call to a helper that wraps one) with no manifest row
 * citing it; on a cited path that is gone; on a row of this document missing from the manifest or
 * owned by someone else there; on an address that is not a business sending address (public repo).
 */
describe("the Email Map page's manifest covers every sender", () => {
  const manifest = readManifest(ROOT);
  const owners = (JSON.parse(readFileSync(path.join(ROOT, "docs/outbound_email_owners.json"), "utf8")) as { owners: Record<string, { seat: string }> }).owners;
  const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && existsSync(path.join(ROOT, f)))
    .map((file) => ({ file, source: readFileSync(path.join(ROOT, file), "utf8") }));

  it("reads rows for every business (hard fail on zero) and every row is whole", () => {
    expect(manifest.rows.length).toBeGreaterThan(50);
    expect(shapeProblems(manifest)).toEqual([]);
  });

  it("names business sending addresses only (the repo is public)", () => {
    expect(addressProblems(manifest)).toEqual([]);
  });

  it("every file in this repo that sends email is cited by a manifest row", () => {
    const senders = tracked.filter(({ file, source }) => mapScanned(file) && sends(source));
    expect(senders.length, "the sender scan found nothing: the patterns went stale").toBeGreaterThan(10);
    const missing = uncovered(tracked, manifest, "boss-os");
    expect(missing, `These files send email and no row of src/shared/boss/emailMap/manifest.json cites them:\n  ${missing.join("\n  ")}`).toEqual([]);
  });

  it("every boss-os path a row cites exists", () => {
    const gone = [...citedIn(manifest, "boss-os")].filter((p) => !exists(p));
    expect(gone).toEqual([]);
  });

  it("every row of this document is on the page, with the same owner", () => {
    const ids = new Map(manifest.rows.map((r: { id: string; owner: string }) => [r.id, r.owner]));
    const bad = inventoryRows(MAP).flatMap((r) =>
      !ids.has(r.id) ? [`${r.id}: not in the manifest`] : ids.get(r.id) !== owners[r.id]?.seat ? [`${r.id}: owner ${ids.get(r.id)} on the page, ${owners[r.id]?.seat} in the owners file`] : []);
    expect(inventoryRows(MAP).length).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });

  it("the guard is not watching an empty room", () => {
    const probe = [{ file: "scripts/ops/new-sender.mjs", source: "await sendAsEmployee('Simone', msg)" }, { file: "src/worker/boss/x.ts", source: "fetch('https://api.resend.com/emails')" }, { file: "scripts/ops/site.mjs", source: "call('/api/outreach/send', body)" }];
    expect(uncovered(probe, manifest, "boss-os")).toEqual(probe.map((p) => p.file));
    expect(uncovered([{ file: "tests/x.test.ts", source: "sendAsEmployee(" }], manifest, "boss-os")).toEqual([]);
    expect(addressProblems({ rows: [{ to: "someone@gmail.com" }] })).toHaveLength(1);
    expect(shapeProblems({ ...manifest, rows: [...manifest.rows, { ...manifest.rows[0]!, pause: "" }] }).length).toBeGreaterThan(0);
    expect(shapeProblems({ ...manifest, rows: [...manifest.rows, { ...manifest.rows[0]!, id: "probe-noname", name: "" }] }).join(" ")).toMatch(/probe-noname: name is empty/);
    expect(shapeProblems({ ...manifest, rows: [...manifest.rows, { ...manifest.rows[0]!, id: "probe-long", name: "x".repeat(41) }] }).join(" ")).toMatch(/probe-long: name is \d+ characters/);
    // A sender from her own mailbox that does not say so would be filed under "leave on" in the Succession Book.
    const fromHer = { ...manifest.rows[0]!, id: "probe-her", from: "Your personal Gmail", as_her: undefined };
    expect(shapeProblems({ ...manifest, rows: [...manifest.rows, fromHer] }).join(" ")).toMatch(/probe-her: sends from her own mailbox/);
    expect(shapeProblems({ ...manifest, rows: [...manifest.rows, { ...fromHer, as_her: true, plain_stop: "Ask Claude to deploy it" }] }).join(" ")).toMatch(/probe-her: plain_stop/);
  });

  // 8 Nov 2026: the Mac check read only repos a row already cited, so a sender in a repo with no row
  // (Horse's SMTP email, Hicks's publish notice, a creator site's sign-in link) was never seen.
  it("the Mac scan reaches every repo checkout of hers, ~/bin's extensionless scripts and SMTP senders", () => {
    const base = mkdtempSync(path.join(tmpdir(), "email-map-"));
    for (const n of ["boss-os", "uncited-repo", "parked-repo", ".wt-something", "_archive", "not-a-repo"]) {
      mkdirSync(path.join(base, n, n === "not-a-repo" ? "x" : ".git"), { recursive: true });
    }
    const cats = parseRepoCategories("## Repo categories\n**Mine**\n- A: uncited-repo\n**Friends & clients**\n- Parked indefinitely (x): parked-repo\n**The system**\n- boss-os\n");
    const found = siblingRepos(path.join(base, "boss-os"), cats);
    expect(found).toContain("uncited-repo");
    expect(found).not.toContain("parked-repo");
    expect(found.filter((r) => /^[._]|^boss-os$|^not-a-repo$/.test(r))).toEqual([]);
    expect(isScannedBin("land")).toBe(true);
    expect(isScannedBin("README.md")).toBe(false);
    expect(sends("with smtplib.SMTP_SSL(host, port) as s:")).toBe(true);
    expect(sends("import smtplib  # mentioned only")).toBe(false);
  });

  // Owner, 1 Nov 2026: the client-repo ban is replaced by her repo categories (personal brain).
  it("every cited or scanned repo must sit in a category; a Friends & clients repo is known by its category", () => {
    const cats = parseRepoCategories("## Repo categories\n**Mine — hers**\n- Biz (x): mine-repo, other-mine\n**Friends & clients**\n- Friends: pal-repo (Pal)\n- Older (guess, confirm): old-site\n**The system**\n- boss-os (dash), seq-bin (~/bin: land, CI sweep)\n");
    const row = (repo: string) => ({ ...manifest.rows[0]!, id: `probe-${repo}`, code: [{ repo, paths: ["x.py"] }] });
    expect(categoryProblems({ rows: [row("mine-repo"), row("pal-repo"), row("~/bin"), row("external")] }, ["boss-os"], cats)).toEqual([]);
    expect(categoryProblems({ rows: [row("unknown-repo")] }, [], cats).join(" ")).toMatch(/unknown-repo/);
    expect(categoryProblems({ rows: [] }, [], parseRepoCategories(""))[0]).toMatch(/NAMED STOP \[NO_REPO_CATEGORIES\]/);
    expect(isClientRepo("seq23/pal-repo", cats)).toBe(true);
    expect(isClientRepo("old-site", cats)).toBe(true);
    expect(isClientRepo("mine-repo", cats)).toBe(false);
  });

  it("the page renders the manifest itself and sits in ☰ More next to Brains", () => {
    const page = readFileSync(path.join(ROOT, "src/client/boss/pages/EmailMap.tsx"), "utf8");
    expect(page).toContain('from "@shared/boss/emailMap/manifest.json"');
    const shell = readFileSync(path.join(ROOT, "src/client/boss/components/Shell.tsx"), "utf8");
    expect(shell).toMatch(/label: "Maps", tabs: \[[^\n]*"brains", "repos", "domains", "sites", "accounts", "aikeys", "emails"/);
  });

  // The other repos are read where their checkouts are (her Mac); CI has only this repo.
  // Paths only here (fast); `npm run email-map:check` also scans those repos for uncited senders.
  const others = checkOtherRepos(manifest, ROOT, { scanSenders: false });
  it.runIf(others.checked.length > 0)("every path a row cites in another repo exists on its default branch", () => {
    expect(others.problems).toEqual([]);
  });
});
