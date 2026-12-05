#!/usr/bin/env node
/**
 * HER AGY LANE'S ONE SIGN-IN (Noelle phase 3, step 7; her yes "i want it all done", 4 Dec 2026).
 *
 * Noelle's Antigravity lane runs agy inside her walls with its own home (~/.boss-os/noelle/agy-lane), where the
 * login Keychain is shut: her GitHub item and every other sign-in stay out of reach of agy and every command it
 * runs. agy then keeps its sign-in in its own file store in that home, holding only Antigravity's sign-in.
 *
 *   npm run noelle:agy-signin            Sequoia, once: agy opens inside the same walls, plus her terminal (signinWalls:
 *                                        allowPty, the sign-in only); she signs in in the browser and pastes any code.
 *   npm run noelle:agy-signin -- --check read-only: inside the walls, her GitHub item is NOT found and agy is signed
 *                                        in. Prints the two results and OUTPUT, or the NAMED STOP; never a secret.
 * Uses her rendered settings (~/.boss-os/noelle/settings.json, written by every wake). Exit 0 only when both hold.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { herRoots, agyLaneSetup, agyChecks, agyGate, srtProbe, writeLaneWalls, signinWalls, SRT, KEYCHAIN_CANARY } from "./lib/noelle-lane.mjs";

const fail = (code, why) => { console.log(`NAMED STOP [${code}] ${why}`); console.log("OUTPUT 0"); process.exit(3); };
const settings = process.env.NOELLE_SETTINGS || join(homedir(), ".boss-os", "noelle", "settings.json");
let roots;
try { roots = herRoots(readFileSync(settings, "utf8")); } catch (e) { fail("AGY_NO_WALLS", `her settings could not be read (${String(e?.message ?? e).slice(0, 120)})`); }
if (!existsSync(SRT)) fail("NO_SANDBOX_RUNTIME", `${SRT} is missing (npm ci in boss-os)`);
const agy = process.env.NOELLE_AGY_REAL || [join(homedir(), ".local/bin/agy"), "/opt/homebrew/bin/agy"].find((p) => existsSync(p));
if (!agy) fail("AGY_UNAVAILABLE", "no agy CLI on this Mac");
const lane = agyLaneSetup({ roots, agy, dir: mkdtempSync(join(tmpdir(), "noelle-agy-")) });
if (lane.stop) fail(lane.stop.code, lane.stop.why);
// The same order as her agy lane: probe her walls first, and only when they hold write the walls file agy runs under.
const probe = srtProbe({ config: lane.config, roots, cd: roots.write[roots.write.length - 1], dir: dirname(lane.file) });
if (!probe.ok) fail("AGY_SANDBOX_OPEN", `her walls did not hold in the probe, so agy does not run: ${probe.lines.filter((l) => !/^(WALLED|READ|WROTE) /.test(l)).join("; ")}`);
writeLaneWalls(lane);
const cd = lane.home;

if (!process.argv.includes("--check")) {
  // Her sign-in only: the same walls with the terminal let through (signinWalls); the check below runs without it.
  const signin = signinWalls(lane);
  writeLaneWalls(signin);
  console.log("agy opens inside Noelle's lane walls. Sign in with Google in the browser that opens (if it shows a code, paste it here), then type /exit.");
  spawnSync(SRT, ["--settings", signin.file, "--", signin.bin], { stdio: "inherit", env: signin.env, cwd: cd });
}
const c = agyChecks({ ...lane, cd });
console.log(`keychain inside the walls: ${KEYCHAIN_CANARY} ${c.keychain.status === 0 ? "FOUND" : c.keychain.status === 44 ? "not found" : `unknown (exit ${c.keychain.status})`}`);
console.log(`agy inside the walls: ${c.signin.status === 0 && !/sign in/i.test(c.signin.out) ? "signed in" : "not signed in"}`);
const gate = agyGate(c);
if (gate) fail(gate.code, gate.why);
console.log(`OUTPUT her agy lane holds: the Keychain is shut and agy is signed in from ${lane.home}`);
