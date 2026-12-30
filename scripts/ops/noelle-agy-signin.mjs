#!/usr/bin/env node
/**
 * HER AGY LANE'S ONE SIGN-IN (Noelle phase 3, step 7; one click since 5 Dec 2026, her words: "this fucking anti gravity
 * bull shit u want me to do is not fucking working").
 *
 * Noelle's Antigravity lane runs agy inside her walls with its own home (~/.boss-os/noelle/agy-lane), where the
 * login Keychain is shut: her GitHub item and every other sign-in stay out of reach of agy and every command it
 * runs. agy keeps its sign-in in a file in that home (AGY_CLI_FORCE_FILE_TOKEN_STORAGE, set by agyLaneSetup).
 *
 *   npm run noelle:agy-signin            No terminal screen, no code to paste. `agy login` starts inside her walls
 *                                        and asks to open a link; the script prints that ONE Google link (and writes it to
 *                                        ~/.boss-os/noelle/agy-signin-url.txt). She opens it, picks her Google account
 *                                        and allows; Google sends the browser back to agy's own localhost callback,
 *                                        and the script checks the lane by itself. --open also opens the link in her
 *                                        default browser. Waits up to 10 minutes; the link dies with the run.
 *   npm run noelle:agy-signin -- --check read-only: inside the walls, her GitHub item is NOT found and agy is signed
 *                                        in. Prints the two results and OUTPUT, or the NAMED STOP; never a secret.
 * Uses her rendered settings (~/.boss-os/noelle/settings.json, written by every wake). Exit 0 only when both hold.
 * The last line (OUTPUT or NAMED STOP) is also appended to ~/Library/Logs/noelle-agy-signin.log.
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AGY_LANE_HOME, laneAgent, herRoots, agyLaneSetup, agyChecks, agyGate, srtProbe, writeLaneWalls, signinLane, signinLink, OPEN_SHIM, SIGNIN_LINK_FILE, SRT, KEYCHAIN_CANARY } from "./lib/noelle-lane.mjs";

// Every run's last line also goes to ~/Library/Logs/noelle-agy-signin.log: the PR's Outcome reads it (never a secret).
const LOG = join(homedir(), "Library", "Logs", "noelle-agy-signin.log");
const say = (line) => { console.log(line); try { mkdirSync(dirname(LOG), { recursive: true }); appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); } catch { /* the console line stands */ } };
const fail = (code, why) => { say(`NAMED STOP [${code}] ${why}`); console.log("OUTPUT 0"); process.exit(3); };
const settings = process.env.NOELLE_SETTINGS || join(homedir(), ".boss-os", "noelle", "settings.json");
const LINK_OUT = join(AGY_LANE_HOME(), "..", "agy-signin-url.txt"); // beside the lane home of the agent signing in (LANE_AGENT)
const WAIT_MS = Number(process.env.NOELLE_AGY_SIGNIN_WAIT_MS) || 10 * 60_000;
const LINK_MS = Number(process.env.NOELLE_AGY_SIGNIN_LINK_MS) || 60_000;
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

/**
 * `agy login` inside her walls: it listens on the loopback and hands `open` Google's own link. Not `agy acp`: since agy
 * 1.6.6 (29 Dec 2026) its sign-in hands over a local onboarding page instead, which signinLink refuses. agy prints the
 * link with its state on stdout, so nothing it says is echoed or logged; only a failure's Error line, links cut out.
 * Resolves null when agy ended the sign-in well, else the named stop.
 */
function signIn() {
  const caught = join(lane.home, SIGNIN_LINK_FILE);
  for (const f of [caught, LINK_OUT]) rmSync(f, { force: true }); // a link from an earlier run is dead: never shown
  const shimDir = mkdtempSync(join(tmpdir(), "noelle-agy-open-"));
  writeFileSync(join(shimDir, "open"), OPEN_SHIM);
  chmodSync(join(shimDir, "open"), 0o755);
  const s = signinLane(lane, shimDir);
  writeLaneWalls(s);
  const child = spawn(SRT, ["--settings", s.file, "--", s.bin, "login"], { env: s.env, cwd: cd, stdio: ["pipe", "pipe", "pipe"] });
  const rerun = `run \`${laneAgent().signin}\` again for a fresh one`;
  return new Promise((done) => {
    let shown = false, errors = "", over = false;
    const t0 = Date.now();
    const finish = (stop) => {
      if (over) return; over = true;
      clearInterval(poll); clearTimeout(timer);
      child.kill("SIGTERM");
      child.stdout.destroy(); child.stderr.destroy(); // whatever agy left running never holds this script open
      for (const f of [caught, LINK_OUT, shimDir]) rmSync(f, { force: true, recursive: true });
      done(stop);
    };
    const timer = setTimeout(() => finish({ code: "AGY_SIGNIN_TIMEOUT", why: `no sign-in within ${Math.round(WAIT_MS / 60_000)} min; the link is dead now: ${rerun}` }), WAIT_MS);
    const poll = setInterval(() => {
      if (shown) return;
      if (!existsSync(caught)) {
        if (Date.now() - t0 > LINK_MS) finish({ code: "AGY_SIGNIN_NO_LINK", why: `agy did not ask to open a sign-in link within ${LINK_MS / 1000}s` });
        return;
      }
      const l = signinLink(readFileSync(caught, "utf8"));
      if (l.stop) return finish(l.stop);
      shown = true;
      writeFileSync(LINK_OUT, `${l.link}\n`, { mode: 0o600 });
      console.log("Open this link, pick your Google account and allow. Nothing to paste; this finishes by itself:");
      console.log(l.link);
      console.log(`(also in ${LINK_OUT}; agy waits on localhost:${l.port} inside the walls)`);
      if (process.argv.includes("--open")) spawnSync("/usr/bin/open", [l.link]);
    }, 250);
    child.stdout.resume(); // drained and dropped: it carries the link with its state
    child.stderr.on("data", (d) => { errors = (errors + d).slice(-4000); });
    const ended = (c, sig) => {
      if (c === 0) return finish(null); // the checks inside the walls still have to agree
      const said = (errors.match(/^Error:.*$/m)?.[0] ?? "").replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<link>").replace(/(state|code|code_challenge|token)=[^\s&]+/gi, "$1=<cut>").slice(0, 200);
      finish({ code: "AGY_SIGNIN_FAILED", why: `agy login ended without signing in (exit ${c ?? sig})${said ? `: ${said}` : ""}; ${rerun}` });
    };
    child.on("error", (e) => finish({ code: "AGY_SIGNIN_EXITED", why: `agy could not start inside her walls: ${String(e.message).slice(0, 200)}` }));
    child.on("close", ended); // close, not exit: its Error line has arrived
    child.on("exit", (c, sig) => setTimeout(() => ended(c, sig), 1000)); // something it started still holds the pipes
    for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { finish({ code: "AGY_SIGNIN_STOPPED", why: `stopped by ${sig}` }); });
  });
}

if (!process.argv.includes("--check")) {
  const stop = await signIn();
  if (stop) fail(stop.code, stop.why);
  console.log("agy answered: signed in. Checking the lane inside its walls...");
}
const c = agyChecks({ ...lane, cd });
console.log(`keychain inside the walls: ${KEYCHAIN_CANARY} ${c.keychain.status === 0 ? "FOUND" : c.keychain.status === 44 ? "not found" : `unknown (exit ${c.keychain.status})`}`);
console.log(`agy inside the walls: ${c.signin.status === 0 && !/sign in/i.test(c.signin.out) ? "signed in" : /sign in/i.test(c.signin.out) ? "not signed in" : "not known (agy usage did not answer)"}`);
const gate = agyGate(c);
if (gate) fail(gate.code, gate.why);
say(`OUTPUT her agy lane holds: the Keychain is shut and agy is signed in from ${lane.home}`);
