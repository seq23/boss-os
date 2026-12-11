/**
 * THE AI KEYS MAP'S RULES (her ask, 11 Dec 2026: one page beside Accounts, checked once a quarter).
 *
 * `ai-keys.json` (public) says which AI provider key a business uses, on which vendor project and
 * tier, and whether it may carry private text. The private store (D1 `ai_key_checks`, behind the
 * Boss OS sign-in) holds what only a live read can know: each key's last 4 characters and what the
 * quarterly probe saw. This module is the one place both halves are judged, by the CI test, the Mac
 * job (npm run ai-keys:check), the Worker route (routes/aiKeys.ts) and the Maps page.
 */

/** Vault names that are AI provider credentials: a provider word, ending KEY or TOKEN. Names only. */
export const AI_KEY_NAME = /(GEMINI|ANTHROPIC|CLAUDE|OPENAI|OPENROUTER|PERPLEXITY|RUNWARE|RUNWAY|ELEVENLABS|HEYGEN|TAVUS|HUGGINGFACE|WORKERS_AI|AI_SEARCH|FISH)[A-Z0-9_]*(KEY|TOKEN)$/;

/** The vault names in a list that are AI provider credentials. Pure. */
export const aiKeyNames = (names) => [...new Set(names)].filter((n) => AI_KEY_NAME.test(n)).sort();

/** What a quarterly probe may record for one key. */
export const PROBES = Object.freeze(["live", "dead", "missing", "skipped", "unknown", "unmapped"]);
/** The tiers a probe can observe. A tier it cannot read is null, never a guess. */
export const OBSERVED_TIERS = Object.freeze(["paid", "free"]);

/** Which class a mapped tier belongs to, for comparing with an observed one. Pure. */
export const tierClass = (tier) => (tier === "free" ? "free" : /^paid/.test(tier ?? "") ? "paid" : null);

/**
 * Names on the map against the vault's names: an AI key in the vault that is not on the map, and a
 * map row whose key is not in the vault. Names only. Pure.
 */
export function coverageProblems(map, vaultNames) {
  const onMap = new Set(map.rows.map((r) => r.name));
  const inVault = new Set(vaultNames);
  return [
    ...aiKeyNames(vaultNames).filter((n) => !onMap.has(n)).map((n) => `${n} is in the vault but not on the AI keys map`),
    ...[...onMap].filter((n) => !inVault.has(n)).sort().map((n) => `${n} is on the AI keys map but not in the vault`),
  ];
}

/** Every row complete, every enum known, no name twice. Pure. */
export function aiKeyShapeProblems(map, repoNames = null) {
  const out = [];
  const seen = new Set();
  for (const r of map.rows ?? []) {
    const id = r.name ?? "(no name)";
    if (!/^[A-Z0-9_]+$/.test(r.name ?? "")) out.push(`${id}: name must be a vault key name`);
    if (seen.has(r.name)) out.push(`${id}: listed twice`);
    seen.add(r.name);
    if (!map.providers?.[r.provider]) out.push(`${id}: provider ${r.provider} is not in providers`);
    if (!(r.tier in (map.tiers ?? {}))) out.push(`${id}: tier ${r.tier} is not in tiers`);
    if (!(r.private_text in (map.private_text ?? {}))) out.push(`${id}: private_text ${r.private_text} is not in private_text`);
    for (const f of ["project", "key_label", "used_by", "source", "as_of", "business"]) if (!r[f]) out.push(`${id}: ${f} is missing`);
    if (r.private_text !== "unknown" && !r.private_why) out.push(`${id}: a yes or no on private text says why`);
    if (r.as_of && !/^\d{4}-\d{2}-\d{2}$/.test(r.as_of)) out.push(`${id}: as_of is not a date`);
    if (r.same_as && !map.rows.some((x) => x.name === r.same_as)) out.push(`${id}: same_as ${r.same_as} is not on the map`);
    if (!Array.isArray(r.repos)) out.push(`${id}: repos must be a list`);
    else if (repoNames) for (const repo of r.repos) if (!repoNames.has(repo)) out.push(`${id}: repo ${repo} is not on the Repos map`);
  }
  if (!out.length && !(map.rows ?? []).length) out.push("the AI keys map has no rows");
  return out;
}

/**
 * NOTHING SECRET IN THE PUBLIC FILE: no key value, no last characters, no vendor project ID or
 * number. Checked on every string and every field name. Pure.
 */
export const VALUE_LIKE = [
  [/AIza[0-9A-Za-z_-]{10,}/, "a Google API key value"],
  [/\bsk-[A-Za-z0-9_-]{8,}/, "an sk- key value"],
  [/\b(pplx|hf|r8|xai|gsk)[-_][A-Za-z0-9]{8,}/, "a provider key value"],
  [/\b[A-Za-z0-9_-]{28,}\b/, "a long token-like string"],
  [/[…]|\.\.\.\s?[A-Za-z0-9_-]{4}\b|\bending (in )?[A-Za-z0-9_-]{4}\b|\blast[ -]?4\b/i, "a key's last characters"],
  [/\b\d{6,}\b/, "a project number"],
  [/\b[a-z][a-z0-9]*(-[a-z0-9]+)+-\d{3,}\b/, "a project ID"],
];
const SECRET_FIELDS = /^(value|secret|last_?4|last4|tail|suffix|ending|project_?(id|number)|key_?(id|value))$/i;

export function publicSafetyProblems(map) {
  const out = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
      if (SECRET_FIELDS.test(k)) out.push(`${path}.${k}: a field that would hold a secret or ID`);
      walk(x, `${path}.${k}`);
    }
    else if (typeof v === "string") {
      const text = v.replace(/\b(?=[A-Z0-9_]*[A-Z])[A-Z0-9_]{6,}\b/g, ""); // vault key NAMES are allowed
      for (const [re, what] of VALUE_LIKE) if (re.test(text)) out.push(`${path}: looks like ${what}`);
    }
  };
  for (const [k, v] of Object.entries(map)) if (k !== "_note") walk(v, k);
  return out;
}

/**
 * THE MISMATCHES ONE CHECK RAISES (one Notices line for her): a paid key that now reads free (or a
 * free one that reads paid), a dead key, a mapped key missing from the vault, an AI key in the vault
 * not on the map. "unknown" and "skipped" are shown on the page, never raised: a probe that could not
 * tell is not news about the key. Pure.
 */
export function mismatches(map, results) {
  const byName = new Map(map.rows.map((r) => [r.name, r]));
  const out = [];
  for (const res of results) {
    const row = byName.get(res.name);
    if (res.probe === "unmapped" || !row) { out.push({ name: res.name, why: "in the vault but not on the AI keys map" }); continue; }
    if (res.probe === "dead") out.push({ name: res.name, why: "the provider refused it (dead or revoked)" });
    else if (res.probe === "missing") out.push({ name: res.name, why: "on the map but not in the vault" });
    const want = tierClass(row.tier);
    if (want && res.observed_tier && res.observed_tier !== want) out.push({ name: res.name, why: `mapped ${want}, now reads ${res.observed_tier}` });
  }
  return out;
}

/**
 * A check's report, refused unless it is whole and carries nothing secret beyond a last-4: every
 * mapped key has a result (a run that dropped a key would read as checked), each last4 is exactly 4
 * characters, no detail holds an '@' or anything value-like. Returns the problems. Pure.
 */
export function reportProblems(map, results) {
  if (!Array.isArray(results) || !results.length) return ["no results: a check that probed nothing is not a check"];
  const out = [];
  const names = new Set();
  for (const r of results) {
    const name = String(r?.name ?? "");
    if (!/^[A-Z0-9_]+$/.test(name)) { out.push(`"${name}" is not a vault key name`); continue; }
    if (names.has(name)) out.push(`${name}: reported twice`);
    names.add(name);
    if (!PROBES.includes(r.probe)) out.push(`${name}: probe "${r.probe}" is not one of ${PROBES.join(", ")}`);
    if (r.last4 != null && !/^[A-Za-z0-9_-]{4}$/.test(String(r.last4))) out.push(`${name}: last4 must be exactly 4 characters`);
    if (r.observed_tier != null && !OBSERVED_TIERS.includes(r.observed_tier)) out.push(`${name}: observed_tier must be paid, free or absent`);
    const detail = r.detail == null ? "" : String(r.detail);
    if (detail.length > 300) out.push(`${name}: detail is over 300 characters`);
    if (detail.includes("@")) out.push(`${name}: detail holds an '@'`);
    if (/AIza|\bsk-|[A-Za-z0-9_-]{28,}/.test(detail)) out.push(`${name}: detail looks like it holds a key`);
    const mapped = map.rows.some((x) => x.name === name);
    if (r.probe === "unmapped" && mapped) out.push(`${name}: reported unmapped but it is on the map`);
    if (r.probe !== "unmapped" && !mapped) out.push(`${name}: not on the map; report it as unmapped`);
  }
  for (const row of map.rows) if (!names.has(row.name)) out.push(`${row.name}: on the map but the check did not report it`);
  return out;
}

const pad = (n) => String(n).padStart(2, "0");
const QUARTER_MONTHS = [1, 4, 7, 10];
/** The quarter a Central date falls in, as "2027-Q1". Pure. */
export const quarterOf = (ymd) => `${ymd.slice(0, 4)}-Q${Math.floor((Number(ymd.slice(5, 7)) - 1) / 3) + 1}`;
/** Monday-Friday, and not 1 January (New Year's Day). Pure. */
export function isBusinessDay(ymd) {
  const d = new Date(`${ymd}T12:00:00Z`);
  const dow = d.getUTCDay();
  return dow >= 1 && dow <= 5 && ymd.slice(5) !== "01-01";
}
/** The first business day of the quarter that holds a date. Pure. */
export function firstBusinessDayOfQuarter(ymd) {
  const m = QUARTER_MONTHS[Math.floor((Number(ymd.slice(5, 7)) - 1) / 3)];
  for (let day = 1; day <= 7; day++) {
    const c = `${ymd.slice(0, 4)}-${pad(m)}-${pad(day)}`;
    if (isBusinessDay(c)) return c;
  }
  return null;
}

/**
 * DOES TODAY'S WAKE RUN THE CHECK? launchd wakes the job on the 1st-5th of every month (the
 * Schedule's slot grammar has no months); it acts only in a quarter's first month, on its first
 * business day or a later wake that quarter when no check has landed yet (a Mac asleep that morning
 * costs a day, not a quarter). `lastCheckedDay` is the newest check's Central day, or null. Pure.
 */
export function checkDecision(todayYmd, lastCheckedDay) {
  const month = Number(todayYmd.slice(5, 7));
  const first = firstBusinessDayOfQuarter(todayYmd);
  const next = (() => {
    const y = Number(todayYmd.slice(0, 4));
    const nm = QUARTER_MONTHS.find((m) => m > month);
    return firstBusinessDayOfQuarter(nm ? `${y}-${pad(nm)}-01` : `${y + 1}-01-01`);
  })();
  if (!QUARTER_MONTHS.includes(month)) return { run: false, reason: "NOT_QUARTER_MONTH", next };
  if (lastCheckedDay && quarterOf(lastCheckedDay) === quarterOf(todayYmd) && lastCheckedDay >= first) return { run: false, reason: "ALREADY_CHECKED_THIS_QUARTER", next };
  if (todayYmd < first) return { run: false, reason: "BEFORE_FIRST_BUSINESS_DAY", next: first };
  return { run: true, reason: todayYmd === first ? "FIRST_BUSINESS_DAY" : "CATCH_UP", next };
}
