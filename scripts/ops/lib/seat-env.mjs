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
 * HER PLAN TOKEN FIRST, ON THE MAC TOO (her words 9 Dec 2026: "My recommendation is to tie each system to its own
 * account so the sign-in stops deciding: Boss OS on the seq.taylor token, which is already in the vault, and West
 * Peek OS on a West Peek plan token." — "yes do this now").
 *
 * Until 9 Dec the Mac ran every seat on whatever account the Mac's Claude Code was signed into; that day the Mac was
 * signed into the West Peek account and every Boss OS seat silently billed West Peek's plan. Now a seat run gets
 * exactly one auth name, `CLAUDE_CODE_OAUTH_TOKEN`, read from the vault name `ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN` (her
 * seq.taylor plan, `claude setup-token`, saved 28 Nov 2026) or an already-set `CLAUDE_CODE_OAUTH_TOKEN`, on the Mac and
 * off it. Only when there is no token does the Mac fall back to its login; off the Mac there is then no seat (null).
 * `ANTHROPIC_API_KEY` and every other override stay stripped either way.
 *
 * NOT FOR CONNECTOR RUNS. Proven 9 Dec 2026 on the Mac: a `claude -p` run on the token loads no claude.ai connectors
 * (its init event lists none; the same run on the login lists them). A run that reads Gmail, Calendar or Drive through
 * a connector (duty-kit's askClaudeJson, credential-check's connector probe, kdp-signin's Gmail read) keeps `seatEnv`,
 * the login, and says so where it spawns.
 */
export const PLAN_TOKEN_NAMES = Object.freeze(["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN"]);

/** True on her Mac (a darwin run that is not a CI or container job). The agy and Codex lanes run only here. */
export function onMac(env = process.env, platform = process.platform) {
  return platform === "darwin" && !env.GITHUB_ACTIONS && !env.CI && env.BOSS_RUNNER !== "container";
}

/** Her plan token, or null. */
export function planToken(source = process.env) {
  for (const name of PLAN_TOKEN_NAMES) if (typeof source[name] === "string" && source[name].trim()) return source[name].trim();
  return null;
}

/** What a seat run authenticates as: "plan token", "Mac login" (Mac, no token) or null (off the Mac, no token). */
export function seatAuth(source = process.env, { mac = onMac(source) } = {}) {
  if (planToken(source)) return "plan token";
  return mac ? "Mac login" : null;
}

/**
 * The child environment for a `claude -p` seat run: her plan token as `CLAUDE_CODE_OAUTH_TOKEN` whenever there is one;
 * with none, the Mac login on the Mac (no auth name at all) and null off it (the caller skips the lane by name).
 */
export function planSeatEnv(source = process.env, { mac = onMac(source) } = {}) {
  const env = seatEnv(source);
  const token = planToken(source);
  if (token) return { ...env, CLAUDE_CODE_OAUTH_TOKEN: token };
  return mac ? env : null;
}

/** The one log line a seat run writes, so its log says which account paid: `seat: plan token` / `seat: Mac login`. */
export function seatLine(source = process.env, opts) {
  return `seat: ${seatAuth(source, opts) ?? "none (off the Mac with no plan token)"}`;
}

/**
 * `node scripts/ops/lib/seat-env.mjs run -- <cmd> [args...]`: the shell scripts' way onto the same rule. Run under
 * vault:run (so the token is in the parent), it writes the seat line to stderr, runs <cmd> with `planSeatEnv`, passes
 * SIGTERM/SIGINT/SIGHUP on to it and exits with its code. No seat (off the Mac, no token) is exit 3, NAMED STOP [NO_SEAT].
 */
async function main(argv) {
  const sep = argv.indexOf("--");
  if (argv[0] !== "run" || sep < 0 || sep === argv.length - 1) {
    console.error("usage: node scripts/ops/lib/seat-env.mjs run -- <command> [args...]");
    process.exit(2);
  }
  const env = planSeatEnv(process.env);
  if (!env) {
    console.error(`NAMED STOP [NO_SEAT] ${seatLine(process.env)}`);
    process.exit(3);
  }
  console.error(seatLine(process.env));
  const { spawn } = await import("node:child_process");
  const { constants } = await import("node:os");
  const [cmd, ...args] = argv.slice(sep + 1);
  const child = spawn(cmd, args, { stdio: "inherit", env });
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => child.kill(sig));
  child.on("error", (e) => { console.error(`NAMED STOP [SEAT_START_FAILED] ${cmd}: ${e.code ?? e.message}`); process.exit(127); });
  child.on("exit", (code, signal) => process.exit(code ?? 128 + (constants.signals[signal] ?? 0)));
}

if (process.argv[1] && import.meta.url === (await import("node:url")).pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
