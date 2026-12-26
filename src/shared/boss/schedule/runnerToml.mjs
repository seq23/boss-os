/**
 * The wrangler.toml readers for the jobs runner (secret sync and the production binding check).
 *
 * Both used their own line parsers, which guess at valid TOML: a commented quote, an inline table or a single-quoted
 * string read as "missing". One real TOML parser reads for both, and each section used is checked for its type.
 * Kept apart from runner.mjs so the parser is not pulled into the Worker. Pure.
 */
import { parse } from "smol-toml";
import { containerRows } from "./runner.mjs";

const table = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
const word = (v) => (typeof v === "string" && v.trim() ? v : null);

/** The parsed file, or `{ error }` when it is not valid TOML. Never a partial read. */
export function readToml(tomlText) {
  try {
    return { doc: parse(String(tomlText ?? "")) };
  } catch (e) {
    return { error: String(e?.message ?? e).split("\n")[0] };
  }
}

/** The top-level `name`, only when it is a non-empty string. */
export function parseRunnerWorkerName(tomlText) {
  return word(readToml(tomlText).doc?.name);
}

/** A `[vars]` value, only when it is a non-empty string. */
export function parseRunnerVar(tomlText, varName) {
  return word(table(readToml(tomlText).doc?.vars)?.[varName]);
}

/**
 * Does root `wrangler.toml` bind `JOBS_RUNNER` to the jobs-runner Worker under `[env.production]`?
 * Wrangler does NOT inherit bindings into named environments, so a top-level `[[services]]` block
 * does not reach production: `env.production.services` must declare it.
 */
export function hasJobsRunnerBinding(rootWranglerToml, expectedService = "boss-jobs-runner") {
  const services = table(table(readToml(rootWranglerToml).doc?.env)?.production)?.services;
  return Array.isArray(services) && services.some((s) => table(s)?.binding === "JOBS_RUNNER" && s.service === expectedService);
}

/**
 * Never land a container Schedule row without the production `JOBS_RUNNER` service binding wired
 * in root `wrangler.toml`: otherwise the Mac plist is retired while the cloud clock returns
 * `no_token` on every slot.
 */
export function runnerBindingProblems(manifest, rootWranglerToml, runnerWranglerToml = "") {
  const rows = containerRows(manifest);
  if (rows.length === 0) return [];
  for (const [file, text] of [["wrangler.toml", rootWranglerToml], ["workers/jobs-runner/wrangler.toml", runnerWranglerToml]]) {
    const { error } = readToml(text);
    if (error) return [`${file}: not valid TOML, so the JOBS_RUNNER binding is unchecked: ${error}`];
  }
  const expectedService = parseRunnerWorkerName(runnerWranglerToml) ?? "boss-jobs-runner";
  if (!hasJobsRunnerBinding(rootWranglerToml, expectedService)) {
    return [
      `wrangler.toml: ${rows.length} container row(s) (${rows.map((r) => r.id).join(", ")}) exist in the Schedule, `
      + `but [env.production] has no [[env.production.services]] binding = "JOBS_RUNNER" pointing to "${expectedService}"`,
    ];
  }
  return [];
}
