#!/usr/bin/env node
/**
 * ARE HER ADDRESS SETTINGS IN PLACE, EVERYWHERE THEY ARE READ? (#815, 13 Dec 2026)
 *
 * The code holds none of her addresses (src/shared/boss/settings/ownerAddresses.mjs), so a Worker that goes live
 * before its secrets would refuse her own mail. This says, per place and setting, PRESENT or ABSENT; for the vault
 * (the only place a value can be read back) also whether the value has the right shape and count. It never prints,
 * logs or passes on the command line what a setting holds.
 *
 *   npm run settings:check     every place: vault, Boss OS Worker, mail fan-out Worker, GitHub. Read-only.
 *   npm run settings:push      copies the four from the vault to every place that reads them, on stdin, then checks.
 *   … --deploy                 what `deploy:production` runs before it touches production: the Workers and GitHub.
 *   … --deploy --only mail-fanout    the same for the fan-out Worker alone (scripts/deploy/mail-fanout.mjs).
 *
 * Exit: 0 all in place · 1 NAMED STOP [SETTING_MISSING] · 2 NAMED STOP [SETTINGS_NOT_READ] (a place did not answer:
 * unknown is never "present").
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { OWNER_SETTINGS, OWNER_SETTING_NAMES, addressList, ownerSenders, settingProblem } from "../../src/shared/boss/settings/ownerAddresses.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const REPO = "seq23/boss-os";
export const PLACES = Object.freeze({
  vault: { label: "the vault", fix: "npm run vault:set <NAME> (it asks for the value and shows nothing)" },
  worker: { label: "the Boss OS Worker", fix: "npm run settings:push", wrangler: ["--env", "production"] },
  "mail-fanout": { label: "the mail fan-out Worker", fix: "npm run settings:push", wrangler: ["-c", "workers/industry-guides-mail-fanout/wrangler.toml"] },
  cloud: { label: "GitHub (the reviewed-main environment)", fix: "npm run settings:push" },
});
export const namesFor = (place) => OWNER_SETTING_NAMES.filter((n) => OWNER_SETTINGS[n].places.includes(place));

const exec = (cmd, args, input) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", input: input ?? "", timeout: 120_000 });

/** The setting NAMES one place holds, or null when it did not answer. `run` is injectable for the tests. */
export function namesIn(place, { run = exec, env = process.env } = {}) {
  try {
    if (place === "vault") return new Set(OWNER_SETTING_NAMES.filter((n) => String(env[n] ?? "").trim()));
    if (place === "cloud") {
      // Inside Actions the token cannot list an environment's secrets: deploy.yml says which are set, by name.
      if (env.GITHUB_ACTIONS === "true") return typeof env.SETTINGS_IN_CLOUD === "string" ? new Set(env.SETTINGS_IN_CLOUD.split(",").map((s) => s.trim()).filter(Boolean)) : null;
      const r = run("gh", ["secret", "list", "--repo", REPO, "--env", "reviewed-main", "--json", "name"]);
      return r.status === 0 ? new Set(JSON.parse(r.stdout).map((s) => s.name)) : null;
    }
    const r = run("npx", ["wrangler", "secret", "list", "--format", "json", ...PLACES[place].wrangler]);
    return r.status === 0 ? new Set(JSON.parse(r.stdout).map((s) => s.name)) : null;
  } catch {
    return null;
  }
}

/** One line per place and setting, and what is wrong. Pure but for `read` (place → Set of names, or null). */
export function checkSettings({ places, read, env = process.env }) {
  const lines = [], missing = [], unread = [];
  for (const place of places) {
    const { label, fix } = PLACES[place];
    const held = read(place);
    if (!held) { unread.push(label); lines.push(`NOT READ  ${label} did not answer, so nothing about it is known`); continue; }
    for (const name of namesFor(place)) {
      const problem = !held.has(name) ? "is not set" : place === "vault" ? settingProblem(name, env) : null;
      if (problem) missing.push({ place, name, problem, fix });
      const shape = place === "vault" && !problem ? ` (${addressList(env[name]).length} address${addressList(env[name]).length === 1 ? "" : "es"}, right shape)` : "";
      lines.push(`${held.has(name) ? "PRESENT" : "ABSENT "}  ${name} in ${label}${shape}${problem && held.has(name) ? `: ${problem}` : ""}`);
    }
    if (place === "vault") {
      // Both must be on the list of who may instruct Boss OS, or her own mail is refused.
      for (const name of ["BOSS_NOTIFY_TO", "BROKERAGE_MAILBOX"]) {
        if (settingProblem(name, env) || ownerSenders(env).includes(addressList(env[name])[0])) continue;
        const problem = "is not one of the addresses in BOSS_EXTRA_OWNER_SENDERS, so mail from it would be refused";
        missing.push({ place, name, problem, fix });
        lines.push(`WRONG     ${name} ${problem}`);
      }
    }
  }
  return { lines, missing, unread };
}

/** The NAMED STOP, or null when every setting is in place. */
export function stopWords({ missing, unread }) {
  if (missing.length) {
    return { code: 1, text: ["NAMED STOP [SETTING_MISSING] Nothing was deployed or changed. Her mail would be refused without these:",
      ...missing.map((m) => `  ${m.name} in ${PLACES[m.place].label}: ${m.problem}. Fix: ${m.fix}`)].join("\n") };
  }
  if (unread.length) return { code: 2, text: `NAMED STOP [SETTINGS_NOT_READ] ${unread.join(", ")} could not be read, so it is not known whether her address settings are in place. Nothing was deployed or changed.` };
  return null;
}

/**
 * Copy the vault's values to every place that reads them. A vault value that is missing or misshapen stops the whole
 * copy before anything is written. Each value goes on the command's stdin: never in its arguments, never printed.
 */
export function pushSettings({ env = process.env, run = exec, say = console.log } = {}) {
  const wrong = checkSettings({ places: ["vault"], read: () => namesIn("vault", { env }), env });
  const stop = stopWords(wrong);
  if (stop) throw new Error(stop.text);
  for (const place of ["worker", "mail-fanout", "cloud"]) {
    for (const name of namesFor(place)) {
      const value = addressList(env[name]).join(",");
      const r = place === "cloud"
        ? run("gh", ["secret", "set", name, "--repo", REPO, "--env", "reviewed-main"], value)
        : run("npx", ["wrangler", "secret", "put", name, ...PLACES[place].wrangler], value);
      if (r.status !== 0) throw new Error(`NAMED STOP [SETTING_NOT_SAVED] ${name} was not saved in ${PLACES[place].label} (exit ${r.status}). Everything above this line was saved; run it again.`);
      say(`Saved ${name} in ${PLACES[place].label} (value not shown).`);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1] : null;
  if (only && !PLACES[only]) { console.error(`NAMED STOP [USAGE] no such place: ${only}`); process.exit(2); }
  if (argv.includes("--push")) {
    try { pushSettings(); } catch (e) { console.error(e.message); process.exit(1); }
  }
  const places = only ? [only] : argv.includes("--deploy") ? ["worker", "mail-fanout", "cloud"] : Object.keys(PLACES);
  const result = checkSettings({ places, read: (p) => namesIn(p) });
  for (const l of result.lines) console.log(l);
  const stop = stopWords(result);
  if (stop) { console.error(stop.text); process.exit(stop.code); }
  console.log(`OK: every address setting is in place (${places.map((p) => PLACES[p].label).join(", ")}).`);
}
