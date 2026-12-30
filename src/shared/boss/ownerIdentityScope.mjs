/**
 * OWNER IDENTITY, ACCOUNT, PROJECT LABEL, AND TASK REPO SCOPE GUARD
 * (Blameless postmortem guard for repeated owner/role/company/account/label/scope mistakes.)
 *
 * Cross-checks every business's owner, agent role, company name, and account record against the
 * owner's authoritative lists (`src/shared/boss/business-map.json`, active employee seats replayed
 * from `migrations/*.sql`, `src/shared/boss/maps/{repos,accounts}.json`, `growth/accountsPlan.json`,
 * `searchReadiness/sites.json`, `today/projects.ts`, `businesses/roster.mjs`, `scorecard/businessGoals.mjs`),
 * and refuses:
 *   1. any wrong/retired/unlisted business owner or mismatched agent role;
 *   2. any unknown or cross-contaminated company / business name across manifests;
 *   3. any account record with an unknown owner, unknown business, wrong business-dedicated inbox,
 *      or excluded business placed on an active social account;
 *   4. any task (or repo allowlist entry) touching a repo outside its named owner's scope;
 *   5. any existing or new project label that differs from the owner's list.
 *
 * Pure: no fs, no network. Every check returns named problems; an empty list is a pass.
 * Rule 0: an empty input list is always a hard problem, never a silent pass.
 */

import { OUTSIDE } from "./agentBridge.mjs";

const norm = (s) => String(s ?? "").trim().toLowerCase();
const plainName = (label) => String(label ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim();
const bareRepo = (repo) => {
  const s = String(repo ?? "").trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  if (!s) return "";
  return s.split("/").pop() ?? "";
};

const RETIRED_BUSINESS_KEYS = Object.freeze({ "industry-guides": "spry" });
export const canonicalBusinessKey = (k) => RETIRED_BUSINESS_KEYS[norm(k)] ?? norm(k);

/** Canonical role bucket so equivalent phrasing ("Growth Director" / "Director of Growth") matches while swapped roles fail. */
function roleBucket(role) {
  const r = norm(role);
  if (!r) return "";
  if (/chief of staff/.test(r)) return "chief_of_staff";
  if (/relationship/.test(r)) return "relationships";
  if (/growth/.test(r)) return "growth";
  if (/technical program manager|engineering/.test(r)) return "engineering";
  if (/archivist|knowledge/.test(r)) return "knowledge";
  if (/systems manager|continuity/.test(r)) return "continuity";
  if (/risk/.test(r)) return "risk";
  if (/research/.test(r)) return "research";
  if (/practice/.test(r)) return "practice";
  if (/event marketing/.test(r)) return "events";
  return r;
}

/**
 * Replay `migrations/*.sql` (stripped of `--` comments) to derive active and retired employee seats.
 * Pure over an array of SQL strings in migration order.
 */
export function replayEmployeeSeats(migrationSqls) {
  const seats = new Map();
  for (const raw of migrationSqls ?? []) {
    const sql = String(raw ?? "").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    for (const block of sql.matchAll(/INSERT(?: OR IGNORE)? INTO employees[\s\S]*?;/g)) {
      for (const m of block[0].matchAll(/\(\s*'(emp_[a-z0-9_]+)',\s*'([a-z]+)',\s*'([^']+)',\s*'([^']+)'/g)) {
        seats.set(m[1], { id: m[1], lane: m[2], name: m[3], role: m[4], status: "active" });
      }
    }
    for (const m of sql.matchAll(/UPDATE employees SET[^;]*?status\s*=\s*'retired'[^;]*?WHERE id\s*(?:=|IN)\s*\(?([^;)]*)/g)) {
      for (const x of m[1].matchAll(/'(emp_[a-z0-9_]+)'/g)) {
        const s = seats.get(x[1]);
        if (s) s.status = "retired";
      }
    }
    for (const m of sql.matchAll(/UPDATE employees SET[^;]*?name\s*=\s*'([^']+)'[^;]*?WHERE id\s*=\s*'(emp_[a-z0-9_]+)'/g)) {
      const s = seats.get(m[2]);
      if (s) s.name = m[1];
    }
    for (const m of sql.matchAll(/UPDATE employees SET[^;]*?role\s*=\s*'([^']+)'[^;]*?WHERE id\s*=\s*'(emp_[a-z0-9_]+)'/g)) {
      const s = seats.get(m[2]);
      if (s) s.role = m[1];
    }
  }
  const all = [...seats.values()];
  return {
    active: all.filter((s) => s.status === "active"),
    retired: all.filter((s) => s.status !== "active"),
  };
}

/** All business and unit entries from `business-map.json`, tagged with kind and optional parent key. */
export function businessEntries(businessMap) {
  const out = [];
  for (const b of businessMap?.businesses ?? []) {
    out.push({ ...b, kind: "business", parent: null });
    for (const u of b.units ?? []) out.push({ ...u, kind: "unit", parent: b.key });
  }
  return out;
}

// ─── 1. Owner and role integrity ─────────────────────────────────────────────

/**
 * Checks every business's owner (`lead`) and every agent's role against `business-map.json`
 * and the active Boss OS seats replayed from migrations.
 */
export function ownerAndRoleProblems({ businessMap, roster = [], seats }) {
  const problems = [];
  const agents = businessMap?.agents ?? [];
  const entries = businessEntries(businessMap);
  const activeSeats = seats?.active ?? [];
  const retiredSeats = seats?.retired ?? [];

  if (!agents.length) return ["RULE 0: business-map.json has no agents"];
  if (!entries.length) return ["RULE 0: business-map.json has no businesses"];
  if (!activeSeats.length) return ["RULE 0: no active employee seats replayed from migrations"];

  const agentByName = new Map();
  const activeById = new Map(activeSeats.map((s) => [s.id, s]));
  const activeByName = new Map(activeSeats.map((s) => [norm(s.name), s]));
  const retiredNames = new Set(retiredSeats.map((s) => norm(s.name)));

  for (const a of agents) {
    const name = String(a?.name ?? "").trim();
    const role = String(a?.role ?? "").trim();
    if (!name) { problems.push("business-map agent has no name"); continue; }
    if (!role) problems.push(`business-map agent ${name}: has no role`);
    if (agentByName.has(norm(name))) problems.push(`business-map agent ${name}: listed twice`);
    agentByName.set(norm(name), a);

    // The Agent Bridge's outside agents run in their vendor's product: the bridge's own list names them.
    const isBridgeOutsider = OUTSIDE.includes(norm(name));
    const isExternalSystem = isBridgeOutsider || a.system === "west-peek-os" || /west peek community/i.test(role);
    if (!isExternalSystem && retiredNames.has(norm(name))) {
      problems.push(`business-map agent ${name}: is a retired seat and cannot be listed as an active owner`);
    }
    const seat = activeByName.get(norm(name));
    if (!isExternalSystem) {
      if (!seat) {
        problems.push(`business-map agent ${name}: not found among active Boss OS employee seats`);
      } else if (role && roleBucket(role) !== roleBucket(seat.role)) {
        problems.push(`business-map agent ${name}: role "${role}" conflicts with active seat role "${seat.role}"`);
      }
    } else if (isBridgeOutsider && seat) {
      problems.push(`business-map agent ${name}: an outside agent of the Agent Bridge but also an active Boss OS seat (${seat.id})`);
    } else if (a.system === "west-peek-os" && seat) {
      problems.push(`business-map agent ${name}: marked west-peek-os but also exists as an active Boss OS seat (${seat.id})`);
    }
  }

  for (const e of entries) {
    const lead = String(e?.lead ?? "").trim();
    if (!lead) {
      problems.push(`business ${e.key}: has no named owner (lead)`);
      continue;
    }
    if (!agentByName.has(norm(lead))) {
      problems.push(`business ${e.key}: owner "${lead}" is not on business-map.json's agents list`);
    }
    if (retiredNames.has(norm(lead))) {
      problems.push(`business ${e.key}: owner "${lead}" is a retired seat`);
    }
  }

  for (const r of roster) {
    const key = r?.key ?? "(no key)";
    const owner = r?.owner ?? {};
    const seatId = String(owner.seat ?? "").trim();
    const ownerName = String(owner.name ?? "").trim();
    const ownerTitle = String(owner.title ?? "").trim();
    if (!seatId || !ownerName || !ownerTitle) {
      problems.push(`roster ${key}: owner must declare seat, name, and title`);
      continue;
    }
    const seat = activeById.get(seatId);
    if (!seat) {
      problems.push(`roster ${key}: owner ${ownerName} (${seatId}) is not an active Boss OS seat`);
      continue;
    }
    if (norm(seat.name) !== norm(ownerName)) {
      problems.push(`roster ${key}: seat ${seatId} belongs to ${seat.name}, not ${ownerName}`);
    }
    if (roleBucket(ownerTitle) !== roleBucket(seat.role)) {
      problems.push(`roster ${key}: owner title "${ownerTitle}" conflicts with seat ${seatId} role "${seat.role}"`);
    }
    const mapAgent = agentByName.get(norm(ownerName));
    if (!mapAgent) {
      problems.push(`roster ${key}: owner ${ownerName} is not on business-map.json's agents list`);
    } else if (mapAgent.system === "west-peek-os") {
      problems.push(`roster ${key}: owner ${ownerName} is a West Peek OS agent and cannot own a Boss OS business-kit entry`);
    } else if (roleBucket(ownerTitle) !== roleBucket(mapAgent.role)) {
      problems.push(`roster ${key}: owner title "${ownerTitle}" conflicts with business-map role "${mapAgent.role}"`);
    }
  }

  return problems;
}

// ─── 2. Company / business name integrity ────────────────────────────────────

/** Canonical names (lowercase) belonging to one business entry (key, plain label, aliases). */
function namesForBusiness(b) {
  const out = new Set();
  const add = (s) => { const v = norm(s); if (v) out.add(v); };
  add(b.key);
  add(b.label);
  add(plainName(b.label));
  for (const a of b.aliases ?? []) add(a);
  return out;
}

/** Distinct company brand tokens for cross-contamination checks (one business's brand must not label a different business). */
const DISTINCT_BRANDS = Object.freeze([
  { key: "brokerage", patterns: [/\bspry ventures\b/i, /\b8raise\b/i] },
  { key: "west-peek-ventures", patterns: [/\bwest peek ventures\b/i, /\bfund i\b/i] },
  { key: "porch-and-party", patterns: [/\bporch\s*&\s*party\b/i, /\bp&p\b/i] },
  { key: "time-2-read", patterns: [/\btime-?2-?read\b/i, /\bheygetonmylevel\b/i] },
  { key: "spry", patterns: [/\bspry labs\b/i] },
]);

/** Checks that a display name matches one of the owner's canonical business/unit names (or a parenthetical group of them). */
function matchesOwnerNameList(name, allowedSet) {
  const full = norm(name);
  if (!full) return false;
  if (allowedSet.has(full)) return true;
  const base = norm(plainName(name));
  if (base && allowedSet.has(base)) return true;
  const paren = /\(([^)]+)\)/.exec(String(name ?? ""));
  if (paren) {
    const members = paren[1].split(/\s*[,+]\s*/).map((x) => norm(x)).filter(Boolean);
    if (members.length >= 2 && members.every((m) => allowedSet.has(m))) return true;
  }
  return false;
}

/**
 * Checks company and business names across `business-map.json`, `repos.json`, `schedule/manifest.json`,
 * `scorecard/manifest.json`, `emailMap/manifest.json`, `searchReadiness/sites.json`, `businesses/roster.mjs`,
 * and `scorecard/businessGoals.mjs`.
 */
export function companyNameProblems({
  businessMap, repos, schedule, scorecard, emailMap, roster = [], divine9Goals = [], readiness,
}) {
  const problems = [];
  const topBusinesses = businessMap?.businesses ?? [];
  const allEntries = businessEntries(businessMap);
  if (!topBusinesses.length) return ["RULE 0: business-map.json has no businesses"];

  const topByKey = new Map();
  const seenKeys = new Set();
  const allCanonicalNames = new Set();

  for (const e of allEntries) {
    if (!e?.key || !String(e.label ?? "").trim()) {
      problems.push(`business-map entry ${e?.key ?? "(no key)"}: missing key or label`);
      continue;
    }
    if (seenKeys.has(e.key)) problems.push(`business-map key "${e.key}" is listed twice`);
    seenKeys.add(e.key);
    if (e.kind === "business") topByKey.set(e.key, e);
    for (const n of namesForBusiness(e)) allCanonicalNames.add(n);
  }

  const checkManifestBusinesses = (source, pairs, { requireOwnToken = true } = {}) => {
    if (!pairs.length) { problems.push(`RULE 0: ${source} declares no businesses`); return; }
    for (const [rawKey, rawLabel] of pairs) {
      const key = canonicalBusinessKey(rawKey);
      const biz = topByKey.get(key);
      if (!biz) {
        problems.push(`${source}: business key "${rawKey}" is not on business-map.json`);
        continue;
      }
      const label = String(rawLabel ?? "").trim();
      if (!label) {
        problems.push(`${source}: business "${rawKey}" has no display label`);
        continue;
      }
      // Never put another business's distinct company name onto this key.
      for (const brand of DISTINCT_BRANDS) {
        if (brand.key === key) continue;
        if (brand.patterns.some((re) => re.test(label))) {
          problems.push(`${source}: business "${rawKey}" is mislabeled with ${brand.key}'s company name ("${label}")`);
        }
      }
      if (requireOwnToken) {
        const own = namesForBusiness(biz);
        const labelLow = norm(label);
        const ok = [...own].some((token) => token.length >= 3 && labelLow.includes(token))
          || (key === "personal" && /\b(you|boss os|personal)\b/i.test(label))
          || (key === "friends" && /\bfriends\b/i.test(label));
        if (!ok) {
          problems.push(`${source}: business "${rawKey}" label "${label}" does not match business-map.json ("${biz.label}")`);
        }
      }
    }
  };

  if (repos) checkManifestBusinesses("maps/repos.json", Object.entries(repos.businesses ?? {}));
  if (schedule) checkManifestBusinesses("schedule/manifest.json", (schedule.businesses ?? []).map((b) => [b.key, b.label]));
  if (scorecard) checkManifestBusinesses("scorecard/manifest.json", (scorecard.businesses ?? []).map((b) => [b.key, b.label]));
  if (emailMap) checkManifestBusinesses("emailMap/manifest.json", (emailMap.businesses ?? []).map((b) => [b.key, b.label]), { requireOwnToken: false });

  if (readiness) {
    const groups = readiness._groups ?? {};
    const divine9 = groups.divine_9 ?? [];
    const friends = groups.friends ?? [];
    const support = groups.support ?? [];
    const groupSet = new Set([...divine9, ...friends, ...support]);
    if (!groupSet.size) problems.push("RULE 0: searchReadiness/sites.json _groups is empty");
    for (const name of divine9) {
      if (!allCanonicalNames.has(norm(name))) {
        problems.push(`searchReadiness/sites.json _groups.divine_9: "${name}" is not on business-map.json`);
      }
    }
    for (const g of readiness.grid_repos ?? []) {
      if (!groupSet.has(g.business)) {
        problems.push(`searchReadiness/sites.json grid_repos (${g.domain}): business "${g.business}" is not in _groups`);
      }
    }
  }

  for (const r of roster) {
    if (!matchesOwnerNameList(r?.name, allCanonicalNames)) {
      problems.push(`businesses/roster.mjs (${r?.key}): company name "${r?.name}" does not match business-map.json`);
    }
  }

  for (const g of divine9Goals) {
    if (g?.group === "personal") {
      if (!/\bpersonal\b/i.test(String(g?.name ?? ""))) {
        problems.push(`scorecard/businessGoals.mjs (${g?.id}): personal entry "${g?.name}" must name Personal`);
      }
      continue;
    }
    if (!matchesOwnerNameList(g?.name, allCanonicalNames)) {
      problems.push(`scorecard/businessGoals.mjs (${g?.id}): business name "${g?.name}" does not match business-map.json`);
    }
  }

  return problems;
}

// ─── 3. Account record integrity ─────────────────────────────────────────────

/** Business and login-domain rules for dedicated account owners in `maps/accounts.json`. */
const DEDICATED_ACCOUNT_OWNERS = Object.freeze({
  "brokerage-inbox": { businesses: ["brokerage"], domain: "spry.vc" },
  "wpv-inbox": { businesses: ["west-peek-ventures", "west-peek"], domain: "westpeek.ventures" },
  "pnp-inbox": { businesses: ["porch-and-party"], domain: "porchandparty901.com" },
  friend: { businesses: ["friends"], domain: null },
  "kmp-inbox": { businesses: ["spry"], domain: "keepmyproof.com" },
  "pbs-inbox": { businesses: ["spry"], domain: "peacebestillapp.com" },
  "kdp-login": { businesses: ["spry"], domain: null },
  "library-inbox": { businesses: ["spry"], domain: null },
  "library-own": { businesses: ["spry"], domain: null },
  "t2r-inbox": { businesses: ["time-2-read", "spry", "brokerage"], domain: "time-2-read.com" },
  "google-guides": { businesses: ["spry", "brokerage"], domain: "gmail.com" },
});

/** Businesses explicitly excluded from active social accounts in `growth/accountsPlan.json` (`notOnSocial`). */
const NOT_ON_SOCIAL_KEYS = Object.freeze(["industry-guides", "time-2-read", "hicks", "horse", "topbarz"]);
const ALLOWED_ACCOUNT_KEEPERS = Object.freeze(["noelle", "valerie", "camille", "runs by itself"]);

/**
 * Checks every account record in `maps/accounts.json` and `growth/accountsPlan.json` against
 * the owner's business map, repo map, and account-owner registry.
 */
export function accountRecordProblems({ businessMap, repos, accounts, accountsPlan }) {
  const problems = [];
  const topKeys = new Set((businessMap?.businesses ?? []).map((b) => b.key));
  const allMapKeys = new Set(businessEntries(businessMap).map((e) => e.key));
  const repoSet = new Set((repos?.rows ?? []).map((r) => r.repo));
  const accountOwners = accounts?.owners ?? {};
  const accountRows = accounts?.rows ?? [];

  if (!Object.keys(accountOwners).length) return ["RULE 0: maps/accounts.json declares no owners"];
  if (!accountRows.length) return ["RULE 0: maps/accounts.json has no rows"];
  if (!topKeys.size) return ["RULE 0: business-map.json has no businesses"];

  const seenIds = new Set();
  for (const row of accountRows) {
    const id = String(row?.id ?? "").trim();
    if (!id) { problems.push("maps/accounts.json: row has no id"); continue; }
    if (seenIds.has(id)) problems.push(`maps/accounts.json: duplicate account id "${id}"`);
    seenIds.add(id);

    const owner = String(row?.owner ?? "").trim();
    const biz = canonicalBusinessKey(row?.business);
    if (!Object.hasOwn(accountOwners, owner)) {
      problems.push(`account ${id}: owner "${owner}" is not in maps/accounts.json owners list`);
    }
    if (!topKeys.has(biz)) {
      problems.push(`account ${id}: business "${row?.business}" is not on business-map.json`);
    }
    if (!Array.isArray(row?.repos) || !row.repos.length) {
      problems.push(`account ${id}: repos must be a non-empty list (or ["outside"])`);
    } else {
      for (const r of row.repos) {
        if (r !== "outside" && !repoSet.has(r)) {
          problems.push(`account ${id}: repo "${r}" is not on maps/repos.json`);
        }
      }
    }
    if (Object.hasOwn(DEDICATED_ACCOUNT_OWNERS, owner)) {
      const rule = DEDICATED_ACCOUNT_OWNERS[owner];
      if (!rule.businesses.includes(biz)) {
        problems.push(`account ${id}: owner "${owner}" belongs to ${rule.businesses.join("/")}, not "${row?.business}"`);
      }
      if (rule.domain && typeof row.login === "string" && row.login.includes("@")) {
        const loginDomain = row.login.split("@").pop()?.toLowerCase().trim();
        if (loginDomain && loginDomain !== rule.domain) {
          problems.push(`account ${id}: owner "${owner}" expects @${rule.domain}, found "${row.login}"`);
        }
      }
    }
  }

  if (accountsPlan) {
    const active = accountsPlan.active ?? [];
    if (!active.length) {
      problems.push("RULE 0: growth/accountsPlan.json has no active account rows");
    }
    const wposAgents = new Set(
      (businessMap?.agents ?? []).filter((a) => a.system === "west-peek-os").map((a) => norm(a.name)),
    );
    for (const row of active) {
      const label = row?.account ?? "(unnamed account)";
      const keeps = String(row?.keeps ?? "").trim();
      const keepsLow = norm(keeps);
      if (!keeps) {
        problems.push(`accountsPlan "${label}": missing keeps (owner)`);
      } else {
        if (!ALLOWED_ACCOUNT_KEEPERS.some((k) => keepsLow.startsWith(k))) {
          problems.push(`accountsPlan "${label}": keeper "${keeps}" is not on the owner's allowed keepers list`);
        }
        for (const wp of wposAgents) {
          if (new RegExp(`\\b${wp}\\b`, "i").test(keeps)) {
            problems.push(`accountsPlan "${label}": West Peek OS agent "${wp}" cannot keep a growth social account`);
          }
        }
      }
      if (!Array.isArray(row?.businesses) || !row.businesses.length) {
        problems.push(`accountsPlan "${label}": has no businesses listed`);
      } else {
        for (const b of row.businesses) {
          if (!allMapKeys.has(b)) {
            problems.push(`accountsPlan "${label}": business "${b}" is not on business-map.json`);
          }
          if (NOT_ON_SOCIAL_KEYS.includes(b)) {
            problems.push(`accountsPlan "${label}": business "${b}" is excluded by notOnSocial and must not be on an active social account`);
          }
        }
      }
    }
  }

  return problems;
}

// ─── 4. Task repo scope enforcement ──────────────────────────────────────────

const BOSS_OS_FORBIDDEN_BUSINESSES = Object.freeze(["west-peek-ventures", "west-peek", "brokerage"]);

/**
 * Validates the repository-scope allowlists wired into Boss OS (`HER_REPOS`, `REPO_BUSINESS`,
 * `simoneRepos`, `gridRepos`, `registeredRepos`) against `maps/repos.json`, `EXCLUDED`, and `NO_AUTO_FIX_REPOS`.
 */
export function repoScopeConfigProblems({
  businessMap, repos, herRepos = [], repoBusiness = {}, simoneRepos = [], gridRepos = [],
  registeredRepos = [], isExcluded, noAutoFixRepos = [],
}) {
  const problems = [];
  const repoRows = repos?.rows ?? [];
  if (!repoRows.length) return ["RULE 0: maps/repos.json has no rows"];
  if (!herRepos.length) return ["RULE 0: Noelle's HER_REPOS is empty"];
  if (!gridRepos.length) return ["RULE 0: GRID has no repos"];

  const byRepo = new Map(repoRows.map((r) => [r.repo, r]));
  const noAutoFix = new Set(noAutoFixRepos);
  const mapEntries = businessEntries(businessMap);
  const validBizKeys = new Set([
    ...mapEntries.map((e) => e.key),
    "hicks", "horse", "wpp-llm", "creator-studios",
  ]);

  const checkAllowedRepo = (scopeName, repo, { allowPersonal = false } = {}) => {
    const row = byRepo.get(repo);
    if (!row) {
      problems.push(`${scopeName}: repo "${repo}" is not on maps/repos.json`);
      return;
    }
    if (isExcluded?.(repo)) {
      problems.push(`${scopeName}: repo "${repo}" is excluded by grid.mjs EXCLUDED`);
    }
    if (noAutoFix.has(repo)) {
      problems.push(`${scopeName}: repo "${repo}" is a client no-auto-fix repo`);
    }
    if (row.category === "parked" || row.category === "retired") {
      problems.push(`${scopeName}: repo "${repo}" is ${row.category} on maps/repos.json`);
    }
    if (BOSS_OS_FORBIDDEN_BUSINESSES.includes(row.business)) {
      problems.push(`${scopeName}: repo "${repo}" belongs to ${row.business}, outside Boss OS growth/engineering scope`);
    }
    if (!allowPersonal && row.business === "personal") {
      problems.push(`${scopeName}: repo "${repo}" belongs to personal/system, outside ${scopeName} scope`);
    }
  };

  for (const r of herRepos) {
    checkAllowedRepo("Noelle HER_REPOS", r, { allowPersonal: false });
    const owners = Object.hasOwn(repoBusiness, r) ? repoBusiness[r] : null;
    if (!Array.isArray(owners) || !owners.length) {
      problems.push(`Noelle REPO_BUSINESS: missing business mapping for HER_REPOS repo "${r}"`);
    } else {
      for (const b of owners) {
        if (b !== "*" && !validBizKeys.has(b)) {
          problems.push(`Noelle REPO_BUSINESS (${r}): unknown business key "${b}"`);
        }
      }
    }
  }
  for (const r of Object.keys(repoBusiness)) {
    if (!herRepos.includes(r)) {
      problems.push(`Noelle REPO_BUSINESS: lists "${r}" which is not in HER_REPOS`);
    }
  }

  for (const r of simoneRepos) {
    checkAllowedRepo("Simone SAFE_REPOS", r, { allowPersonal: true });
  }
  for (const r of gridRepos) {
    checkAllowedRepo("GRID", r, { allowPersonal: false });
  }
  for (const r of registeredRepos) {
    checkAllowedRepo("REGISTERED_REPOS", r, { allowPersonal: false });
  }

  // Every West Peek and brokerage repo on maps/repos.json must be refused by isExcluded.
  for (const row of repoRows) {
    if (BOSS_OS_FORBIDDEN_BUSINESSES.includes(row.business) && isExcluded && !isExcluded(row.repo)) {
      problems.push(`grid.mjs EXCLUDED: ${row.business} repo "${row.repo}" is NOT excluded`);
    }
  }

  return problems;
}

/**
 * Checks whether a single task `{ owner, repo, business? }` stays strictly inside its named owner's repo scope.
 * Returns `{ ok: true }` or `{ ok: false, problems: string[] }`.
 */
export function checkTaskRepoScope(task, ctx) {
  const problems = [];
  const ownerRaw = String(task?.owner ?? "").trim();
  const repo = bareRepo(task?.repo);
  if (!ownerRaw) problems.push("task has no named owner");
  if (!repo) problems.push("task has no target repo");
  if (problems.length) return { ok: false, problems };

  const {
    businessMap, repos, seats, herRepos = [], repoBusiness = {}, simoneRepos = [],
    isExcluded, noAutoFixRepos = [],
  } = ctx;
  const byRepo = new Map((repos?.rows ?? []).map((r) => [r.repo.toLowerCase(), r]));
  const repoRow = byRepo.get(repo.toLowerCase());
  const noAutoFix = new Set(noAutoFixRepos.map((r) => r.toLowerCase()));

  const agents = businessMap?.agents ?? [];
  const activeSeats = seats?.active ?? [];
  const retiredSeats = seats?.retired ?? [];

  // Resolve owner by name or seat id.
  const seatById = activeSeats.find((s) => s.id === ownerRaw);
  const retiredById = retiredSeats.find((s) => s.id === ownerRaw || norm(s.name) === norm(ownerRaw));
  const resolvedName = seatById?.name ?? ownerRaw;
  const mapAgent = agents.find((a) => norm(a.name) === norm(resolvedName));
  const activeSeat = seatById ?? activeSeats.find((s) => norm(s.name) === norm(resolvedName));

  if (retiredById && !activeSeat) {
    problems.push(`owner "${ownerRaw}" is a retired seat and may not touch any repo`);
    return { ok: false, problems };
  }
  if (!mapAgent && !activeSeat) {
    problems.push(`owner "${ownerRaw}" is not on the owner's agent or active employee list`);
    return { ok: false, problems };
  }
  if (!repoRow) {
    problems.push(`repo "${repo}" is not on maps/repos.json (unknown repo outside scope)`);
    return { ok: false, problems };
  }
  if (repoRow.category === "parked" || repoRow.category === "retired") {
    problems.push(`repo "${repoRow.repo}" is ${repoRow.category} on maps/repos.json and out of scope for ${resolvedName}`);
  }

  const ownerKey = norm(resolvedName);
  const herSet = new Set(herRepos.map((r) => r.toLowerCase()));
  const simoneSet = new Set(simoneRepos.map((r) => r.toLowerCase()));

  if (ownerKey === "noelle") {
    if (!herSet.has(repoRow.repo.toLowerCase())) {
      problems.push(`Noelle task touches "${repoRow.repo}" which is outside Noelle's HER_REPOS scope`);
    } else if (task.business) {
      const allowed = repoBusiness[repoRow.repo] ?? [];
      if (!allowed.includes("*") && !allowed.includes(task.business)) {
        problems.push(`Noelle task for business "${task.business}" touches "${repoRow.repo}" (allowed: ${allowed.join(", ") || "none"})`);
      }
    }
  } else if (ownerKey === "danielle") {
    if (isExcluded?.(repoRow.repo)) {
      problems.push(`Danielle task touches excluded repo "${repoRow.repo}" (outside Boss OS scope)`);
    }
    if (noAutoFix.has(repoRow.repo.toLowerCase())) {
      problems.push(`Danielle task touches client no-auto-fix repo "${repoRow.repo}"`);
    }
    if (BOSS_OS_FORBIDDEN_BUSINESSES.includes(repoRow.business)) {
      problems.push(`Danielle task touches ${repoRow.business} repo "${repoRow.repo}", outside Danielle's scope`);
    }
  } else if (ownerKey === "simone") {
    if (!simoneSet.has(repoRow.repo.toLowerCase())) {
      problems.push(`Simone task touches "${repoRow.repo}" which is outside Simone's SAFE_REPOS scope`);
    }
  } else if (ownerKey === "monique") {
    const moniqueAllowed = repoRow.repo === "boss-os"
      || repoRow.business === "brokerage"
      || repoRow.business === "time-2-read"
      || ["local-guides-generator", "local-guides-citation-velocity"].includes(repoRow.repo);
    if (!moniqueAllowed) {
      problems.push(`Monique task touches "${repoRow.repo}" (${repoRow.business}), outside Monique's scope`);
    }
  } else if (ownerKey === "wren" || ownerKey === "walker") {
    if (repoRow.business !== "west-peek-ventures") {
      problems.push(`${resolvedName} (West Peek OS) task touches "${repoRow.repo}" (${repoRow.business}), outside West Peek Ventures scope`);
    }
  } else if (ownerKey === "parker") {
    if (repoRow.business !== "west-peek") {
      problems.push(`Parker task touches "${repoRow.repo}" (${repoRow.business}), outside West Peek community scope`);
    }
  } else if (ownerKey === "camille") {
    const camilleAllowed = ["boss-os", "p-n-p", "local-guides-generator"].includes(repoRow.repo);
    if (!camilleAllowed) {
      problems.push(`Camille task touches "${repoRow.repo}" (${repoRow.business}), outside Camille's scope`);
    }
  } else {
    // Other active Boss OS seats (Zora, Kendra, Toni, Imani): boss-os only.
    if (repoRow.repo !== "boss-os") {
      problems.push(`${resolvedName} task touches "${repoRow.repo}" (${repoRow.business}), outside ${resolvedName}'s boss-os scope`);
    }
  }

  if (task.business && ownerKey !== "noelle" && repoRow.repo !== "boss-os" && repoRow.repo !== "search-loop") {
    const wantBiz = canonicalBusinessKey(task.business);
    if (wantBiz !== repoRow.business) {
      problems.push(`task business "${task.business}" disagrees with repo "${repoRow.repo}" business "${repoRow.business}"`);
    }
  }

  return problems.length ? { ok: false, problems } : { ok: true, problems: [] };
}

// ─── 5. Project label enforcement ────────────────────────────────────────────

/**
 * Builds the owner's authoritative set of canonical project labels (lowercase) from
 * `business-map.json` (businesses + units labels, plain names, aliases) and
 * `searchReadiness/sites.json` (`_groups`: divine_9, friends, support).
 */
export function ownerProjectLabels({ businessMap, readiness }) {
  const labels = new Set();
  const add = (s) => { const v = norm(s); if (v) labels.add(v); };
  for (const e of businessEntries(businessMap)) {
    add(e.label);
    add(plainName(e.label));
    for (const a of e.aliases ?? []) add(a);
  }
  const groups = readiness?._groups ?? {};
  for (const g of ["divine_9", "friends", "support"]) {
    for (const n of groups[g] ?? []) add(n);
  }
  return labels;
}

/**
 * Checks one project label against the owner's canonical project label list.
 * Strips an optional `" — <qualifier>"` suffix (the `PROJECTS` format in `today/projects.ts`)
 * and requires an exact (case-insensitive) match against `ownerLabels` — no fuzzy or open-ended
 * prefix matching, so any renamed, misspelled, or invented project label fails.
 */
export function checkProjectLabel(label, ownerLabels, { key = null, never = [] } = {}) {
  const raw = String(label ?? "").trim();
  if (!raw) return "project label is empty";
  for (const forbidden of never ?? []) {
    const f = String(forbidden ?? "").trim();
    if (f && new RegExp(`(^|[^a-z0-9])${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(raw)) {
      return `project label "${raw}" matches excluded name "${f}"`;
    }
  }
  const base = raw.split(/\s+—\s+/)[0].trim();
  if (!base) return `project label "${raw}" has no base name`;
  const low = norm(base);
  if (ownerLabels.has(low)) return null;
  if (key === "west_peek_raise" && low === "west peek fund i" && ownerLabels.has("west peek") && ownerLabels.has("fund i")) {
    return null;
  }
  return `project label "${raw}" (base "${base}") differs from the owner's list`;
}

/**
 * Validates every project label in `today/projects.ts` (`PROJECTS`), `businesses/roster.mjs` (`ROSTER`),
 * and `scorecard/businessGoals.mjs` (`DIVINE_9_GOALS`) against the owner's list.
 */
export function projectLabelProblems({ businessMap, readiness, projects = [], roster = [], divine9Goals = [] }) {
  const ownerLabels = ownerProjectLabels({ businessMap, readiness });
  if (!ownerLabels.size) return ["RULE 0: owner project label list is empty"];
  if (!projects.length) return ["RULE 0: PROJECTS list is empty"];

  const problems = [];
  const never = readiness?.never ?? [];
  for (const p of projects) {
    const err = checkProjectLabel(p?.name, ownerLabels, { key: p?.key, never: p?.lane === "west_peek" ? [] : never });
    if (err) problems.push(`today/projects.ts (${p?.key ?? "?"}): ${err}`);
  }
  for (const r of roster) {
    if (!matchesOwnerNameList(r?.name, ownerLabels)) {
      problems.push(`businesses/roster.mjs (${r?.key ?? "?"}): project label "${r?.name}" differs from the owner's list`);
    }
  }
  for (const g of divine9Goals) {
    if (g?.group === "personal") {
      if (!/^personal(\s*\(boss os\))?$/i.test(String(g?.name ?? "").trim())) {
        problems.push(`scorecard/businessGoals.mjs (${g?.id ?? "?"}): project label "${g?.name}" differs from the owner's list`);
      }
      continue;
    }
    if (!matchesOwnerNameList(g?.name, ownerLabels)) {
      problems.push(`scorecard/businessGoals.mjs (${g?.id ?? "?"}): project label "${g?.name}" differs from the owner's list`);
    }
  }
  return problems;
}
