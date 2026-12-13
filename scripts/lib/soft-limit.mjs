/**
 * A COUNT OR SIZE OF OUR OWN TEXT NEVER FAILS A BUILD (her rule `no-petty-tests`, boss-os
 * src/shared/boss/rules.json): "at most it warns with 10%+ cushion. Hard limits only where an outside
 * system or she set the number." The one helper every test and validator uses for such a number.
 *
 *   softMax(label, value, limit)  warns when value is within 10% of the limit or past it; never throws.
 *   softMin(label, value, floor)  warns when value is within 10% of the floor or under it; never throws.
 *
 * Each returns "ok" | "near" | "over" (softMax) or "ok" | "near" | "under" (softMin), so a test can
 * assert on the verdict. A value that is not a finite number is NOT a count: it is broken output
 * (a field that vanished, a parse that failed), so it throws, and the build fails on it as it should.
 *
 * When a limit is set, it sits 10%+ past today's value, so today's build prints no warning.
 * Outside-set limits (Gmail clip, SMS, Stripe, store fields, D1, GitHub's 140-char status) and limits she
 * set stay hard `expect`s; they never come through here.
 */

export const NEAR = 0.1;

function finite(what, n) {
  if (typeof n !== "number" || !Number.isFinite(n)) {
    throw new TypeError(`soft limit: ${what} is ${String(n)}, not a number: broken output, not a count`);
  }
}

function check(label, value, bound) {
  if (typeof label !== "string" || !label.trim()) throw new TypeError("soft limit: a warning needs a label");
  finite(`${label} value`, value);
  finite(`${label} limit`, bound);
}

/** The default reporter: a GitHub annotation in Actions (shown on the run), a plain stderr line elsewhere. */
export function warnSoft(message) {
  const inActions = typeof process !== "undefined" && process?.env?.GITHUB_ACTIONS === "true";
  if (inActions) console.log(`::warning title=Soft limit (no-petty-tests)::${message}`);
  else console.warn(`SOFT LIMIT (warning only, never a failure): ${message}`);
}

export function softMax(label, value, limit, warn = warnSoft) {
  check(label, value, limit);
  if (value > limit) {
    warn(`${label}: ${value} is past its soft limit of ${limit}. Raise the limit or trim; the build still passes.`);
    return "over";
  }
  if (value >= limit * (1 - NEAR)) {
    warn(`${label}: ${value} is within 10% of its soft limit of ${limit}.`);
    return "near";
  }
  return "ok";
}

export function softMin(label, value, floor, warn = warnSoft) {
  check(label, value, floor);
  if (value < floor) {
    warn(`${label}: ${value} is under its soft floor of ${floor}. Lower the floor or add; the build still passes.`);
    return "under";
  }
  if (value <= floor * (1 + NEAR)) {
    warn(`${label}: ${value} is within 10% of its soft floor of ${floor}.`);
    return "near";
  }
  return "ok";
}
