/**
 * OWNER REQUESTS & APPROVED DECISIONS — TRACKING AND GENERATED STATUS (blameless postmortem guard:
 * "Owner request or approved decision missing or unapplied in the tracking file").
 *
 * Owner requests and approved decisions in this repo live across four authoritative registries:
 *   1. src/shared/boss/business-map.json       — owner rulings on businesses, units, agents, switches,
 *                                                growth focus, and growth scope;
 *   2. src/shared/boss/full-agents.json        — her full-agent ruling, missing capabilities (with Open
 *                                                Loops IDs and due days), and standing limits;
 *   3. src/shared/boss/growth/accountsPlan.json — her consolidated social account plan decision;
 *   4. src/shared/boss/growth/accountsSetup.json — her dated setup plan steps.
 *
 * `src/shared/boss/openLoops/open-loops.json` is the one open-loops tracking file in git that gives
 * EVERY owner request and approved decision a tracked row with its state (`open`, `parked`, `unproven`,
 * `decide`, `applied`) and date. `docs/boss/OWNER_REQUESTS_STATUS.md` is generated deterministically
 * from those sources and `open-loops.json` — never hand-edited.
 *
 * Pure module (no node imports): shared by the generator, the CI validator, and tests.
 */

export const TRACKING_STATES = Object.freeze(["open", "parked", "unproven", "decide", "applied"]);
export const ITEM_KINDS = Object.freeze(["owner-request", "approved-decision"]);
export const SOURCE_PATHS = Object.freeze({
  businessMap: "src/shared/boss/business-map.json",
  fullAgents: "src/shared/boss/full-agents.json",
  accountsPlan: "src/shared/boss/growth/accountsPlan.json",
  accountsSetup: "src/shared/boss/growth/accountsSetup.json",
});

const MANAGED_SOURCES = new Set(Object.values(SOURCE_PATHS));
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOOP_ID_RE = /^[a-z0-9]{6}$/;
const PROOF_PR_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9]\d{0,6}$/;
const OWNER_RE = /^(?:claude|codex|sequoia|noelle|emp_[a-z0-9_]{1,40})$/;
const STATE_ORDER = Object.freeze({ open: 0, decide: 1, unproven: 2, parked: 3, applied: 4 });
const MONTHS = Object.freeze({
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
});

export function isRealDay(s) {
  if (typeof s !== "string" || !DAY_RE.test(s)) return false;
  return new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
}

/** Parse a date like "2026-12-05" or "5 Dec 2026" from prose, or return fallback. Pure. */
function parseDateFromText(text, fallback = null) {
  const s = String(text ?? "");
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(s);
  if (iso && isRealDay(iso[1])) return iso[1];
  const dmy = /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b/i.exec(s);
  if (dmy) {
    const day = `${dmy[3]}-${MONTHS[dmy[2].slice(0, 3).toLowerCase()]}-${dmy[1].padStart(2, "0")}`;
    if (isRealDay(day)) return day;
  }
  return isRealDay(fallback) ? fallback : null;
}

const cleanCell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/**
 * Extract every owner request and approved decision from the four repo registries.
 * Pure: takes parsed JSON objects `{ businessMap, fullAgents, accountsPlan, accountsSetup }`.
 * Each item carries `{ id, kind, item, source, expectedStates, date, until?, loop?, owner? }`.
 */
export function extractOwnerRequests({ businessMap, fullAgents, accountsPlan, accountsSetup } = {}) {
  const out = [];

  if (businessMap && typeof businessMap === "object") {
    const asOf = isRealDay(businessMap.asOf) ? businessMap.asOf : null;
    const src = SOURCE_PATHS.businessMap;

    for (const a of businessMap.agents ?? []) {
      if (!a?.name) continue;
      if (!a.ruling && a.status === "live") continue;
      const key = String(a.name).toLowerCase();
      const nonLive = a.status !== "live";
      out.push({
        id: `map:agent:${key}`,
        kind: "approved-decision",
        item: `${a.name} (${a.status}${a.until ? ` until ${a.until}` : ""})`,
        source: src,
        expectedStates: nonLive ? ["parked", "open", "decide"] : ["applied"],
        date: isRealDay(a.ruling?.date) ? a.ruling.date : isRealDay(a.since) ? a.since : asOf,
        until: isRealDay(a.until) ? a.until : null,
        loop: null,
        owner: null,
      });
    }

    for (const sw of businessMap.switches ?? []) {
      if (!sw?.key) continue;
      if (!sw.ruling && sw.status === "live") continue;
      const nonLive = sw.status !== "live";
      out.push({
        id: `map:switch:${sw.key}`,
        kind: "approved-decision",
        item: `${sw.label ?? sw.key} (${sw.status})`,
        source: src,
        expectedStates: nonLive ? ["parked", "open", "decide"] : ["applied"],
        date: isRealDay(sw.ruling?.date) ? sw.ruling.date : asOf,
        until: isRealDay(sw.until) ? sw.until : null,
        loop: null,
        owner: null,
      });
    }

    if (Array.isArray(businessMap.growthFocus?.autopilotOnly) && businessMap.growthFocus.autopilotOnly.length) {
      out.push({
        id: "map:growth-focus:autopilot-only",
        kind: "approved-decision",
        item: `Noelle autopilot-only businesses (${businessMap.growthFocus.autopilotOnly.join(", ")})`,
        source: src,
        expectedStates: ["applied"],
        date: parseDateFromText(businessMap.growthFocus.autopilotOnlyWhy, asOf),
        until: null,
        loop: null,
        owner: null,
      });
    }

    for (const b of businessMap.businesses ?? []) {
      if (!b?.key) continue;
      if (b.ruling || b.status !== "live") {
        const nonLive = b.status !== "live";
        out.push({
          id: `map:business:${b.key}`,
          kind: "approved-decision",
          item: `${b.label ?? b.key} (${b.status}${b.until ? ` until ${b.until}` : ""})`,
          source: src,
          expectedStates: nonLive ? ["parked", "open", "decide"] : ["applied"],
          date: isRealDay(b.ruling?.date) ? b.ruling.date : asOf,
          until: isRealDay(b.until) ? b.until : null,
          loop: null,
          owner: null,
        });
      }

      for (const u of b.units ?? []) {
        if (!u?.key) continue;
        if (!u.ruling && u.status === "live") continue;
        const nonLive = u.status !== "live";
        out.push({
          id: `map:unit:${u.key}`,
          kind: "approved-decision",
          item: `${u.label ?? u.key} (${u.status}${u.until ? ` until ${u.until}` : ""})`,
          source: src,
          expectedStates: nonLive ? ["parked", "open", "decide"] : ["applied"],
          date: isRealDay(u.ruling?.date) ? u.ruling.date : asOf,
          until: isRealDay(u.until) ? u.until : null,
          loop: null,
          owner: null,
        });
      }

      if (b.growthScope && typeof b.growthScope === "object") {
        for (const [k, rule] of Object.entries(b.growthScope)) {
          if (k.startsWith("_") || !rule || typeof rule !== "object") continue;
          out.push({
            id: `map:growth-scope:${k}`,
            kind: "approved-decision",
            item: `Growth scope: ${rule.why ?? k}`,
            source: src,
            expectedStates: ["applied"],
            date: isRealDay(rule.ruling?.date) ? rule.ruling.date : asOf,
            until: null,
            loop: null,
            owner: null,
          });
        }
      }
    }
  }

  if (fullAgents && typeof fullAgents === "object") {
    const src = SOURCE_PATHS.fullAgents;
    const capWhat = Object.fromEntries((fullAgents.capabilities ?? []).map((c) => [c.id, c.what]));
    if (fullAgents.ruling) {
      out.push({
        id: "full-agents:ruling",
        kind: "approved-decision",
        item: "Full agents roster (Simone and Noelle)",
        source: src,
        expectedStates: ["applied"],
        date: isRealDay(fullAgents.ruling.date) ? fullAgents.ruling.date : null,
        until: null,
        loop: null,
        owner: null,
      });
    }

    for (const [agent, caps] of Object.entries(fullAgents.agents ?? {})) {
      const aKey = agent.toLowerCase();
      for (const [capId, entry] of Object.entries(caps ?? {})) {
        if (!entry || typeof entry !== "object") continue;
        if (entry.state === "missing") {
          out.push({
            id: `full-agents:${aKey}:${capId}`,
            kind: "owner-request",
            item: `${agent}: ${capWhat[capId] ?? capId}`,
            source: src,
            expectedStates: ["open", "unproven", "decide"],
            date: isRealDay(entry.due) ? entry.due : null,
            until: isRealDay(entry.due) ? entry.due : null,
            loop: typeof entry.loop === "string" ? entry.loop : null,
            owner: null,
          });
        } else if (entry.state === "her_ruling") {
          out.push({
            id: `full-agents:${aKey}:${capId}`,
            kind: "approved-decision",
            item: `${agent}: ${capWhat[capId] ?? capId} (owner ruling)`,
            source: src,
            expectedStates: ["applied", "parked"],
            date: isRealDay(entry.date) ? entry.date : null,
            until: null,
            loop: null,
            owner: null,
          });
        }

        if (Array.isArray(entry.limits)) {
          entry.limits.forEach((lim, idx) => {
            out.push({
              id: `full-agents:limit:${aKey}:${capId}:${idx}`,
              kind: "approved-decision",
              item: `${agent} limit: ${lim?.what ?? capId}`,
              source: src,
              expectedStates: ["applied"],
              date: isRealDay(lim?.date) ? lim.date : null,
              until: null,
              loop: null,
              owner: null,
            });
          });
        }
      }
    }
  }

  if (accountsPlan && typeof accountsPlan === "object" && accountsPlan.decided) {
    out.push({
      id: "accounts-plan:consolidated",
      kind: "approved-decision",
      item: "Consolidated social account plan",
      source: SOURCE_PATHS.accountsPlan,
      expectedStates: ["applied", "open"],
      date: isRealDay(accountsPlan.decided) ? accountsPlan.decided : null,
      until: null,
      loop: null,
      owner: null,
    });
  }

  if (accountsSetup && typeof accountsSetup === "object") {
    const src = SOURCE_PATHS.accountsSetup;
    for (const step of accountsSetup.steps ?? []) {
      if (!step || typeof step.n !== "number") continue;
      const summary = String(step.do ?? "").replace(/\s+/g, " ").trim();
      const short = summary.length > 100 ? `${summary.slice(0, 99)}…` : summary;
      out.push({
        id: `accounts-setup:step-${step.n}`,
        kind: "owner-request",
        item: `Accounts setup #${step.n} (${step.account ?? "setup"}): ${short}`,
        source: src,
        expectedStates: ["open", "unproven", "applied", "parked", "decide"],
        date: isRealDay(step.date) ? step.date : null,
        until: isRealDay(step.date) ? step.date : null,
        loop: null,
        owner: typeof step.who === "string" ? step.who : null,
      });
    }
  }

  return out;
}

/**
 * Every problem between the repo's owner-request/decision sources, the open-loops tracking file,
 * and (when provided) the committed generated status markdown. Empty array = PASS. Pure.
 */
export function ownerRequestsProblems(sources, openLoopsFile, { statusMarkdown = null } = {}) {
  const problems = [];
  const extracted = extractOwnerRequests(sources);

  // Rule 0: zero extracted items or zero tracking rows is a hard failure, never PASS.
  if (!extracted.length) {
    problems.push("NO_OWNER_REQUESTS: extracted 0 owner requests/decisions from repo sources");
    return problems;
  }
  const rows = Array.isArray(openLoopsFile?.rows) ? openLoopsFile.rows : null;
  if (!rows || !rows.length) {
    problems.push("NO_OPEN_LOOPS_ROWS: open-loops.json has no tracked rows");
    return problems;
  }

  const byId = new Map();
  for (const r of rows) {
    const id = typeof r?.id === "string" ? r.id.trim() : "";
    if (!id) { problems.push(`ROW_NO_ID: a row in open-loops.json has no id (${JSON.stringify(r)})`); continue; }
    if (byId.has(id)) { problems.push(`DUPLICATE_OPEN_LOOP_ROW: "${id}" appears more than once in open-loops.json`); continue; }
    byId.set(id, r);

    if (!ITEM_KINDS.includes(r.kind)) problems.push(`BAD_KIND: ${id} kind "${r.kind}" is not owner-request or approved-decision`);
    if (typeof r.item !== "string" || !r.item.trim()) problems.push(`BAD_ITEM: ${id} needs a plain item description`);
    if (typeof r.source !== "string" || !r.source.trim()) problems.push(`BAD_SOURCE: ${id} needs a source`);
    if (!TRACKING_STATES.includes(r.state)) problems.push(`BAD_STATE: ${id} state "${r.state}" is not one of ${TRACKING_STATES.join(", ")}`);
    if (!isRealDay(r.date)) problems.push(`BAD_DATE: ${id} date "${r.date}" is not a real YYYY-MM-DD day`);
    if (r.until != null && r.until !== "" && !isRealDay(r.until)) problems.push(`BAD_UNTIL: ${id} until "${r.until}" is not a real YYYY-MM-DD day`);
    if (r.loop != null && r.loop !== "" && !LOOP_ID_RE.test(String(r.loop))) problems.push(`BAD_LOOP_ID: ${id} loop "${r.loop}" is not a 6-character Open Loops id`);
    if (r.proof_pr != null && r.proof_pr !== "" && !PROOF_PR_RE.test(String(r.proof_pr))) problems.push(`BAD_PROOF_PR: ${id} proof_pr "${r.proof_pr}" must be "owner/repo#123"`);
    if (r.state === "unproven" && !PROOF_PR_RE.test(String(r.proof_pr ?? ""))) problems.push(`UNPROVEN_NO_PR: ${id} is unproven and must carry proof_pr ("owner/repo#123")`);
    if (r.state === "open" && !OWNER_RE.test(String(r.owner ?? ""))) problems.push(`OPEN_NO_OWNER: ${id} is open and must name a valid owner`);
  }

  const extractedIds = new Set();
  for (const item of extracted) {
    extractedIds.add(item.id);
    const row = byId.get(item.id);
    if (!row) {
      problems.push(`MISSING_OPEN_LOOP_ROW: ${item.id} (${item.source}) — "${item.item}" has no row in src/shared/boss/openLoops/open-loops.json`);
      continue;
    }
    if (row.source !== item.source) {
      problems.push(`SOURCE_MISMATCH: ${item.id} says source "${row.source}", expected "${item.source}"`);
    }
    if (!item.expectedStates.includes(row.state)) {
      problems.push(`STATE_MISMATCH: ${item.id} is "${row.state}" in open-loops.json, but ${item.source} requires one of [${item.expectedStates.join(", ")}]`);
    }
    if (item.date && row.date !== item.date) {
      problems.push(`DATE_MISMATCH: ${item.id} has date "${row.date}" in open-loops.json, but ${item.source} has "${item.date}"`);
    }
    if (item.until && row.until !== item.until) {
      problems.push(`UNTIL_MISMATCH: ${item.id} has until "${row.until ?? ""}" in open-loops.json, but ${item.source} has "${item.until}"`);
    }
    if (item.loop && row.loop !== item.loop) {
      problems.push(`LOOP_MISMATCH: ${item.id} has loop "${row.loop ?? ""}" in open-loops.json, but ${item.source} cites Open Loops "${item.loop}"`);
    }
    if (item.owner && row.state === "open" && row.owner !== item.owner) {
      problems.push(`OWNER_MISMATCH: ${item.id} has owner "${row.owner ?? ""}" in open-loops.json, but ${item.source} assigns "${item.owner}"`);
    }
  }

  for (const r of rows) {
    const id = typeof r?.id === "string" ? r.id.trim() : "";
    if (!id) continue;
    if (MANAGED_SOURCES.has(r.source) && !extractedIds.has(id)) {
      problems.push(`ORPHAN_OPEN_LOOP_ROW: ${id} cites ${r.source}, which no longer defines that item`);
    }
  }

  if (statusMarkdown !== null) {
    const expected = renderOwnerRequestsStatus(sources, openLoopsFile);
    if (statusMarkdown !== expected) {
      problems.push("STALE_STATUS_FILE: docs/boss/OWNER_REQUESTS_STATUS.md does not match the generated output; run `npm run owner-requests:generate`");
    }
  }

  return problems;
}

/**
 * Deterministically render the generated markdown status file listing every owner-requested item
 * and approved decision with its state and date. Pure.
 */
export function renderOwnerRequestsStatus(sources, openLoopsFile) {
  const rows = [...(openLoopsFile?.rows ?? [])].sort((a, b) => {
    const sa = STATE_ORDER[a.state] ?? 99;
    const sb = STATE_ORDER[b.state] ?? 99;
    if (sa !== sb) return sa - sb;
    const da = String(a.date ?? "9999-12-31");
    const db = String(b.date ?? "9999-12-31");
    if (da !== db) return da < db ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  });

  const counts = Object.fromEntries(TRACKING_STATES.map((s) => [s, 0]));
  for (const r of rows) if (Object.prototype.hasOwnProperty.call(counts, r.state)) counts[r.state] += 1;

  const extractedCount = extractOwnerRequests(sources).length;
  const lines = [
    "<!-- GENERATED by scripts/ops/generate-owner-requests-status.mjs — do not edit by hand -->",
    "# Owner Requests & Approved Decisions Status",
    "",
    "Generated from `src/shared/boss/openLoops/open-loops.json` and the repo's four owner-ruling registries",
    "(`business-map.json`, `full-agents.json`, `accountsPlan.json`, `accountsSetup.json`).",
    "Regenerate with `npm run owner-requests:generate`. Verified in CI by `npm run validate:owner-requests`.",
    "",
    `- **Total tracked items:** ${rows.length} (${extractedCount} from repo registries)`,
    `- **By state:** ${TRACKING_STATES.map((s) => `${s}: ${counts[s]}`).join(" · ")}`,
    "",
    "| ID | Item | Kind | State | Date | Review / Due | Loop | Owner | Source |",
    "|---|---|---|---|---|---|---|---|---|",
  ];

  for (const r of rows) {
    lines.push(
      `| \`${cleanCell(r.id)}\` | ${cleanCell(r.item)} | ${cleanCell(r.kind)} | **${cleanCell(r.state)}** | ${cleanCell(r.date)} | ${cleanCell(r.until ?? "—")} | ${cleanCell(r.loop ?? "—")} | ${cleanCell(r.owner ?? "—")} | \`${cleanCell(r.source)}\` |`,
    );
  }

  lines.push("");
  return lines.join("\n");
}
