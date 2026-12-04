/**
 * THE ENVIRONMENT A `claude -p` CHILD GETS WHEN IT MUST RUN ON HER SEAT.
 *
 * ─── The live defect this closes (21 Sep 2026, 13:00 CT) ───────────────────
 *
 * Her first two real repo changes (rc_m32h8ze2a4hk37pc, rc_m32h946mv0eybxhj) stopped in 3 s with
 * PHASE_DID_NOT_COMPLETE. The plan log:
 *
 *   ⚠ claude.ai connectors are disabled because ANTHROPIC_API_KEY or another auth source is set
 *     and takes precedence over your claude.ai login
 *   Credit balance is too low
 *
 * `repo-change.sh` runs the runner under `npm run vault:run`, which injects EVERY vault secret —
 * ANTHROPIC_API_KEY among them — and the runner spawned `claude` with `env: process.env`. The CLI
 * saw the key, dropped her subscription login, billed an API account with no credit, and refused.
 * The same key also switches off the claude.ai connectors, which is how `credential-check.mjs`
 * (also under vault:run) would have read the Gmail connector as dead.
 *
 * Her rule (CLAUDE.md, "Reserved env names"): ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL and the like
 * are never used for her lanes — Claude Code runs on her seat at $0 API. So every spawn of the CLI
 * from a vault-injected process goes through this: the parent keeps its secrets for the HTTP calls
 * it makes itself; the child gets none of the CLI's auth overrides.
 *
 * WHAT IS STRIPPED: every `ANTHROPIC_*` name, and every `CLAUDE_*` name that is an auth source
 * (`CLAUDE_CODE_OAUTH_TOKEN`, anything with TOKEN / KEY / SECRET / AUTH / CREDENTIAL in it).
 * `CLAUDE_BIN` (a path) and `CLAUDE_CONFIG_DIR` (where the login lives) are kept on purpose.
 */

const CLAUDE_AUTH = /^CLAUDE_(?:CODE_)?(?:.*(?:TOKEN|KEY|SECRET|AUTH|CREDENTIAL).*)$/i;

/** Which names `seatEnv` removes. Exported so the validator and the test read the same rule. */
export function isSeatOverride(name) {
  if (/^ANTHROPIC_/i.test(name)) return true;
  return CLAUDE_AUTH.test(name);
}

/** A copy of `source` with every CLI auth override removed. Never mutates the parent. */
export function seatEnv(source = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(source)) if (!isSeatOverride(k)) out[k] = v;
  return out;
}

/**
 * OFF THE MAC, HER PLAN TOKEN (model plan draft 3, her yes 4 Dec 2026).
 *
 * On her Mac the CLI runs on her login, so `seatEnv` strips every override, the plan token included. A Cloudflare
 * container or a GitHub job has no Mac login: there the child gets exactly one auth name, `CLAUDE_CODE_OAUTH_TOKEN`,
 * read from the vault name `ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN` (or an already-set `CLAUDE_CODE_OAUTH_TOKEN`). That
 * token is her Claude plan, never the API: `ANTHROPIC_API_KEY` and every other override stay stripped.
 */
export const PLAN_TOKEN_NAMES = Object.freeze(["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN"]);

/** True on her Mac (a darwin run that is not a CI or container job). The agy and Codex lanes run only here. */
export function onMac(env = process.env, platform = process.platform) {
  return platform === "darwin" && !env.GITHUB_ACTIONS && !env.CI && env.BOSS_RUNNER !== "container";
}

/** The plan token off the Mac, or null. */
export function planToken(source = process.env) {
  for (const name of PLAN_TOKEN_NAMES) if (typeof source[name] === "string" && source[name].trim()) return source[name].trim();
  return null;
}

/**
 * The child environment for a `claude -p` seat run: her login on the Mac (no auth name at all); off the Mac her plan
 * token as `CLAUDE_CODE_OAUTH_TOKEN`, or null when there is none (the caller skips the lane by name).
 */
export function planSeatEnv(source = process.env, { mac = onMac(source) } = {}) {
  const env = seatEnv(source);
  if (mac) return env;
  const token = planToken(source);
  return token ? { ...env, CLAUDE_CODE_OAUTH_TOKEN: token } : null;
}
