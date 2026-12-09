/**
 * THE VAULT'S CLAUDE API GATE (model plan draft 3; her words 4 Dec 2026: "claude api fallback is last resort but
 * cap it"). ai-run's credit run, and talk through it, get ANTHROPIC_API_KEY only from
 * `npm run vault:run -- <ai-run> --credit-child …`. So the vault asks the model ledger first: at the cap (once
 * switched on), or with no total it can trust, the run is refused with the named stop and the key is never handed
 * over. ai-run reads the "VAULT GATE:" line into its own stop reason.
 *
 * Only a credit child is gated: every other vault run is untouched, and pays no network call.
 */
/** Is this vault run ai-run's credit child (the one path on the Mac that hands the API key to `claude`)? */
export function isCreditChild(childArgs) {
  return Array.isArray(childArgs) && childArgs.slice(1).includes("--credit-child");
}

/** null when the run may go on; otherwise the refusal line. `ledger` is for tests. */
export async function creditGate(childArgs, env, ledger = null) {
  if (!isCreditChild(childArgs)) return null;
  // Loaded only for a credit child, so no other vault run pays for it.
  const g = await (ledger ?? (await import("../ops/lib/model-ledger.mjs")).macLedger(env)).gate();
  return g.allow ? null : g.line;
}

/**
 * Every OTHER vault run: once the cap is on and the last total the Mac read is at it this month (or Boss OS said the
 * key is out of credit this month), ANTHROPIC_API_KEY
 * is left out of the child's environment, so no other Mac path can spend on the API either. A file read, no network:
 * the total is the one the last gate (any credit run, any-model's API lane, the daily risk watch) wrote.
 */
export async function withoutKeyAtCap(env, now = Date.now()) {
  if (!env.ANTHROPIC_API_KEY) return env;
  const { readFileSync } = await import("node:fs");
  const { homedir } = await import("node:os");
  const { join } = await import("node:path");
  const { capDecision, ledgerMonth } = await import("../../src/shared/models/ledger.mjs");
  let gate = null;
  try { gate = JSON.parse(readFileSync(join(env.BOSS_MODEL_LEDGER_DIR || join(homedir(), ".boss-os", "model-ledger"), "state.json"), "utf8")).gate ?? null; } catch { gate = null; }
  if (!gate || gate.month !== ledgerMonth(now)) return env;
  // A key Anthropic said is out of credit is held back with or without the switch; the cap only once it is on.
  if (gate.enforced !== true && gate.creditOut !== true) return env;
  if (capDecision({ totalCents: gate.totalCents, enforced: gate.enforced === true, creditOut: gate.creditOut === true, stopCents: Number.isFinite(gate.stopCents) ? gate.stopCents : undefined }).allow) return env;
  const { ANTHROPIC_API_KEY: _held, ...rest } = env;
  return rest;
}
