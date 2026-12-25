#!/usr/bin/env node
/**
 * THE QUARTERLY AI KEYS CHECK (her ask, 11 Dec 2026: "u can check 1 per qtr not weekly").
 *
 * For every key on the AI keys map (src/shared/boss/maps/ai-keys.json) it makes ONE free, read-only
 * call to the provider (a model list, a key or account read; never a generation, never anything
 * billed), notes the key's last 4 characters and what the provider said, and writes that to Boss OS's
 * private store behind the sign-in (POST /api/boss/ai-keys/check). A key in the vault that is not on
 * the map is reported too. The Worker raises ONE notice for her when anything no longer matches.
 *
 *   npm run ai-keys:check                  launchd: acts only on a quarter's first business day
 *   npm run ai-keys:check -- --force       check now, whatever the day
 *   npm run ai-keys:check -- --dry-run     probe and print; write nothing, no gate
 *
 * WHEN. launchd (com.seq.boss-ai-keys) wakes it at 10:15 Central on the 1st-5th of every month,
 * because the Schedule's slot grammar has no months. It acts only in January, April, July and
 * October, on the first business day (Mon-Fri, not 1 January) or a later wake that quarter when no
 * check has landed yet: a Mac asleep that morning costs a day, never a quarter (`checkDecision`).
 *
 * RULE 0. A run that probes nothing is never a pass:
 *   OUTPUT <n> keys_checked          n = keys the provider answered for (works or refused)
 *   SKIP [<REASON>] next check <day> a wake that is not a check day (exit 0, says so)
 *   NAMED STOP [NO_PASSCODE] 4 · [BOSS_UNREACHABLE] 3 · [VAULT_NAMES_UNREAD] 5 ·
 *              [REPORT_REFUSED] 6 · [NOTHING_PROBED] 2 (written, but no provider answered at all)
 *   DONE ai-keys-check <check id>    the completion sentinel, printed last and only on success
 *
 * A failed call is "unknown" with its reason, never "works": only a provider's explicit refusal of the
 * key is "dead". No key value and no last 4 characters are ever printed; the log holds names only.
 * West Peek keys (WP_*) are stripped from Boss OS's vault:run on purpose, so they are "skipped" by name.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aiKeyNames, checkDecision, reportProblems } from "../../src/shared/boss/maps/aiKeys.mjs";
import { dayOf } from "../../src/shared/boss/schedule/clock.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
const TIMEOUT_MS = 15_000;

const result = (probe, detail = null, observed_tier = null) => ({ probe, detail, observed_tier });
const unknown = (why) => result("unknown", why);

/** One GET with a timeout. Never throws: a network failure is `{ status: 0, error }`. */
async function get(fetchImpl, url, headers) {
  try {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await res.text().catch(() => "");
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text: text.slice(0, 2000) };
  } catch (e) {
    return { status: 0, error: String(e?.name === "TimeoutError" ? "timed out" : e?.cause?.code ?? e?.message ?? e).slice(0, 80) };
  }
}
const failed = (r) => (r.status === 0 ? `network: ${r.error}` : `HTTP ${r.status}`);
/** A 429 or billing refusal that names the free tier is the one free reading of a tier. */
const freeTierSignal = (r) => /free[_ ]tier|FreeTier/i.test(r.text ?? "");

/**
 * The free read-only probe for each provider. Each returns { probe, detail, observed_tier }.
 * `env` carries the other names a probe needs (Cloudflare account ids), never logged.
 */
export const PROBERS = {
  async gemini(key, f) {
    const r = await get(f, "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { "x-goog-api-key": key });
    if (r.status === 200) return result("live", null, freeTierSignal(r) ? "free" : null);
    if (/API_KEY_INVALID|API key not valid|API key expired|CONSUMER_SUSPENDED/i.test(r.text ?? "")) return result("dead", `Google refused the key (${r.status})`);
    if (r.status === 429 && freeTierSignal(r)) return result("live", "rate limited on the free tier", "free");
    return unknown(failed(r));
  },
  async anthropic(key, f, name) {
    const oauth = /OAUTH/.test(name);
    const headers = oauth
      ? { authorization: `Bearer ${key}`, "anthropic-version": "2023-06-01", "anthropic-beta": "oauth-2025-04-20" }
      : { "x-api-key": key, "anthropic-version": "2023-06-01" };
    const r = await get(f, "https://api.anthropic.com/v1/models?limit=1", headers);
    if (r.status === 200) return result("live");
    // A sign-in token the models list does not accept proves nothing either way: unknown, never dead.
    if (r.status === 401 && !oauth && r.json?.error?.type === "authentication_error") return result("dead", "Anthropic refused the key (401)");
    return unknown(failed(r));
  },
  async openai(key, f) {
    const r = await get(f, "https://api.openai.com/v1/models", { authorization: `Bearer ${key}` });
    if (r.status === 200) return result("live");
    if (r.status === 401 && /invalid_api_key|Incorrect API key/i.test(r.text ?? "")) return result("dead", "OpenAI refused the key (401)");
    return unknown(failed(r));
  },
  async openrouter(key, f) {
    const r = await get(f, "https://openrouter.ai/api/v1/key", { authorization: `Bearer ${key}` });
    if (r.status === 200 && r.json?.data) {
      const free = r.json.data.is_free_tier;
      return result("live", null, free === true ? "free" : free === false ? "paid" : null);
    }
    if (r.status === 401) return result("dead", "OpenRouter refused the key (401)");
    return unknown(failed(r));
  },
  async "cloudflare-ai"(key, f, _name, env) {
    const urls = ["https://api.cloudflare.com/client/v4/user/tokens/verify",
      ...[env.CLOUDFLARE_ACCOUNT_ID, env.CF2_ACCOUNT_ID].filter(Boolean).map((a) => `https://api.cloudflare.com/client/v4/accounts/${a}/tokens/verify`)];
    let invalid = 0;
    let last = null;
    for (const u of urls) {
      const r = await get(f, u, { authorization: `Bearer ${key}` });
      last = r;
      const status = r.json?.result?.status;
      if (r.status === 200 && status === "active") return result("live");
      if (r.status === 200 && status) return result("dead", `Cloudflare says the token is ${status}`);
      if (r.json?.errors?.some?.((e) => e.code === 1000)) invalid += 1;
    }
    // Invalid on every place a token can live (the user's and each account's) is a refusal.
    if (invalid === urls.length) return result("dead", "Cloudflare does not know this token");
    return unknown(last ? failed(last) : "no verify call made");
  },
  async runway(key, f) {
    const r = await get(f, "https://api.dev.runwayml.com/v1/organization", { authorization: `Bearer ${key}`, "x-runway-version": "2024-11-06" });
    if (r.status === 200) return result("live");
    if (r.status === 401) return result("dead", "Runway refused the key (401)");
    return unknown(failed(r));
  },
  async elevenlabs(key, f) {
    const r = await get(f, "https://api.elevenlabs.io/v1/user/subscription", { "xi-api-key": key });
    if (r.status === 200) { const t = r.json?.tier; return result("live", null, t === "free" ? "free" : t ? "paid" : null); }
    const why = r.json?.detail?.status;
    if (why === "missing_permissions") return result("live", "the key works but may not read its plan");
    if (r.status === 401) return result("dead", "ElevenLabs refused the key (401)");
    return unknown(failed(r));
  },
  async heygen(key, f) {
    // v3 since Dec 2026: HeyGen retired /v2/user/remaining_quota (410, "use GET /v3/users/me").
    const r = await get(f, "https://api.heygen.com/v3/users/me", { "x-api-key": key, accept: "application/json" });
    if (r.status === 200) return result("live");
    if (r.status === 401) return result("dead", "HeyGen refused the key (401)");
    return unknown(failed(r));
  },
  async tavus(key, f) {
    const r = await get(f, "https://tavusapi.com/v2/replicas?limit=1", { "x-api-key": key });
    if (r.status === 200) return result("live");
    if (r.status === 401) return result("dead", "Tavus refused the key (401)");
    return unknown(failed(r));
  },
  async huggingface(key, f) {
    const r = await get(f, "https://huggingface.co/api/whoami-v2", { authorization: `Bearer ${key}` });
    if (r.status === 200) return result("live", null, r.json?.isPro === true ? "paid" : r.json?.isPro === false ? "free" : null);
    if (r.status === 401) return result("dead", "Hugging Face refused the token (401)");
    return unknown(failed(r));
  },
};
/** Providers with no free read-only call: every request they take is billed work. */
export const NO_FREE_PROBE = {
  perplexity: "Perplexity has no free read-only call; every request is a paid search",
  runware: "Runware has no free read-only call; every request is an image task",
  fish: "Fish Audio has no free read-only call this check trusts",
};

/**
 * Probe one map row. Never throws. `vaultNames` is the vault's own name list; `env` the run's env.
 * Returns { name, probe, last4, observed_tier, detail }.
 */
/** Why a row is not this run's to probe, or null when a probe is owed. */
function notOwed(row, { env, vaultNames }) {
  if (!vaultNames.has(row.name)) return result("missing", "not in the vault");
  if (row.name.startsWith("WP_")) return result("skipped", "West Peek keys are kept out of Boss OS's vault run on purpose");
  // vault:run holds the Claude API key back when Anthropic said it is out of credit or the cap is reached.
  if (!env[row.name]) return row.name === "ANTHROPIC_API_KEY" ? result("skipped", "held back by the vault's Claude API cap gate this month (out of credit or at the cap)") : null;
  return NO_FREE_PROBE[row.provider] ? result("skipped", NO_FREE_PROBE[row.provider]) : null;
}

export async function probeRow(row, { env, vaultNames, fetchImpl = fetch }) {
  const out = (r, last4 = null) => ({ name: row.name, last4, ...r });
  const key = env[row.name];
  const last4 = key && key.length >= 12 ? key.slice(-4) : null;
  const skip = notOwed(row, { env, vaultNames });
  if (skip) return out(skip, vaultNames.has(row.name) && !row.name.startsWith("WP_") ? last4 : null);
  if (!key) return out(unknown("in the vault but empty in this run"));
  const prober = PROBERS[row.provider];
  if (!prober) return out(unknown(`no probe for provider ${row.provider}`), last4);
  try { return out(await prober(key, fetchImpl, row.name, env), last4); } catch (e) { return out(unknown(`probe failed: ${String(e?.message ?? e).slice(0, 80)}`), last4); }
}

/** The vault's key names, from the vault itself (WP_ names included). Null when it cannot be read. */
export function readVaultNames() {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/vault/vault.mjs"), "status"], { encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return null;
  const names = [...r.stdout.matchAll(/^\s+([A-Z0-9_]+): PRESENT$/gm)].map((m) => m[1]);
  return names.length ? new Set(names) : null;
}

// Whether this run has said what it owes: a stop before that says it could not count, never nothing owed.
let counted = false;
const owe = (n, why) => {
  counted = true;
  console.log(owedLines(n, "keys_checked", why));
};
const stop = (reason, code, words) => {
  if (!counted) owe(null);
  console.error(`NAMED STOP [${reason}] ${words}`);
  process.exit(code);
};

async function unlock(env, fetchImpl) {
  if (!env.BOSS_PASSCODE) stop("NO_PASSCODE", 4, "BOSS_PASSCODE is not in the environment. Run it through the vault: npm run ai-keys:check");
  try {
    const res = await fetchImpl(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE, jobKey: env.BOSS_JOB_KEY }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) stop("BOSS_UNREACHABLE", 3, `Boss OS refused the unlock (${res.status}); nothing was checked.`);
    return (res.headers.get("set-cookie") ?? "").split(";")[0];
  } catch (e) { return stop("BOSS_UNREACHABLE", 3, `Boss OS did not answer (${e?.message ?? e}); nothing was checked.`); }
}

export async function main(argv = process.argv.slice(2), { env = process.env, fetchImpl = fetch, readNames = readVaultNames } = {}) {
  counted = false;
  const dry = argv.includes("--dry-run");
  const force = argv.includes("--force");
  const map = JSON.parse(readFileSync(path.join(ROOT, "src/shared/boss/maps/ai-keys.json"), "utf8"));
  const today = dayOf(Date.now());
  let cookie = null;

  if (!dry) {
    cookie = await unlock(env, fetchImpl);
    let last;
    try {
      const res = await fetchImpl(`${ORIGIN}/api/boss/ai-keys`, { headers: { cookie }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      last = (await res.json())?.data;
    } catch (e) { stop("BOSS_UNREACHABLE", 3, `could not read the last check (${e?.message ?? e}); a check day cannot be told, so nothing was checked.`); }
    const decision = checkDecision(today, last?.checked_at ? dayOf(last.checked_at) : null);
    if (!force && !decision.run) {
      console.log(`SKIP [${decision.reason}] ${today} is not a check day; next check ${decision.next}.`);
      owe(0, `${today} is not a check day; the next check is ${decision.next}`);
      console.log("OUTPUT 0 keys_checked (not a check day)");
      return;
    }
    console.log(`Checking: ${force ? "forced" : decision.reason} (${today}).`);
  }

  const vaultNames = readNames();
  if (!vaultNames) stop("VAULT_NAMES_UNREAD", 5, "the vault's key names could not be read (vault.mjs status); nothing was checked.");

  // Said before the first probe, so a run killed half way reads as short.
  owe(map.rows.filter((row) => !notOwed(row, { env, vaultNames })).length);
  const results = [];
  for (const row of map.rows) results.push(await probeRow(row, { env, vaultNames, fetchImpl }));
  const onMap = new Set(map.rows.map((r) => r.name));
  for (const n of aiKeyNames([...vaultNames])) if (!onMap.has(n)) results.push({ name: n, probe: "unmapped", last4: null, observed_tier: null, detail: null });

  for (const r of results) console.log(`${r.name}: ${r.probe}${r.observed_tier ? ` (reads ${r.observed_tier})` : ""}${r.detail ? `: ${r.detail}` : ""}`);
  const answered = results.filter((r) => r.probe === "live" || r.probe === "dead").length;

  const problems = reportProblems(map, results);
  if (problems.length) stop("REPORT_REFUSED", 6, `the report is not whole: ${problems.slice(0, 5).join("; ")}`);

  if (dry) {
    console.log(`OUTPUT ${answered} keys_checked (dry run: nothing written)`);
    if (!answered) stop("NOTHING_PROBED", 2, "no provider answered for any key.");
    return;
  }

  let back;
  try {
    const res = await fetchImpl(`${ORIGIN}/api/boss/ai-keys/check`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ results }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await res.text();
    if (!res.ok) stop("REPORT_REFUSED", 6, `Boss OS refused the report (${res.status}): ${text.slice(0, 300)}`);
    back = JSON.parse(text)?.data;
  } catch (e) { stop("BOSS_UNREACHABLE", 3, `the report did not reach Boss OS (${e?.message ?? e}).`); }

  const off = back?.mismatches ?? [];
  console.log(off.length ? `To look at (one notice raised): ${off.map((m) => `${m.name} (${m.why})`).join("; ")}` : "Every key matches the map.");
  console.log(`OUTPUT ${answered} keys_checked`);
  if (!answered) stop("NOTHING_PROBED", 2, "the report was written, but no provider answered for any key.");
  console.log(`DONE ai-keys-check ${back?.check_id}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { if (!counted) owe(null); console.error(`NAMED STOP [CHECK_CRASHED] ${e?.message ?? e}`); process.exit(1); });
}
