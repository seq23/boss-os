#!/usr/bin/env node
/**
 * SIMONE'S AGY LANE SIGN-IN (the agents' one order, her ask 9 Dec 2026: "now they should have claude first , agy
 * second and codex 3rd"). The same one-link flow as Noelle's (noelle-agy-signin.mjs: no terminal code, no password typed
 * by anyone but her), run with Simone's walls (LANE_AGENT=simone) and her own agy home, ~/.boss-os/simone/agy-lane.
 *
 *   npm run simone:agy-signin              shows one Google link; she picks her account in the browser
 *   npm run simone:agy-signin -- --check   read-only: inside her walls agy answers signed in
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const runtime = join(homedir(), ".boss-os", "simone");
const run = join(runtime, "runs", "agy-signin");
mkdirSync(run, { recursive: true, mode: 0o700 });
const settings = join(runtime, "agy-signin.settings.json");
const template = readFileSync(join(HERE, "simone-permissions.json"), "utf8");
writeFileSync(settings, template.replaceAll("__RUN__", "agy-signin").replaceAll("__SOCKET__", join(run, "none.sock")), { mode: 0o600 });
const r = spawnSync(process.execPath, [join(HERE, "noelle-agy-signin.mjs"), ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, LANE_AGENT: "simone", NOELLE_SETTINGS: settings, NOELLE_AGY_HOME: join(runtime, "agy-lane") },
});
process.exit(r.status ?? 1);
