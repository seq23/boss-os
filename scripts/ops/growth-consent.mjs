#!/usr/bin/env node
/**
 * SEQUOIA'S ONE CONSENT CLICK FOR NOELLE'S NUMBERS (task 47). Run on her Mac through the vault:
 *   cd ~/GitHub/boss-os && npm run -s vault:run -- node scripts/ops/growth-consent.mjs pinterest|youtube [--print]
 * It opens the platform's consent page (read-only scopes, lib/growth-numbers.mjs SCOPES), waits on localhost:8766 for
 * the answer, swaps the code for a refresh token and saves it to the vault (PINTEREST_REFRESH_TOKEN or
 * YOUTUBE_ANALYTICS_REFRESH_TOKEN) through `vault:set` on stdin: the token is never printed or put on a command line.
 * --print only prints the page to open and exits (nothing saved). An agent never clicks the consent itself.
 * Before the first Pinterest click: a free Pinterest developer app (developers.pinterest.com) with the redirect
 * http://localhost:8766/callback, its id and secret in the vault as PINTEREST_APP_ID / PINTEREST_APP_SECRET. YouTube
 * uses the existing Google OAuth client; add the same redirect to it and enable the YouTube Analytics API.
 * Rule 0: the last line is `OUTPUT 1 key saved` or a NAMED STOP, exit non-zero.
 */
import { createServer } from "node:http";
import { spawnSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KEYS, consentUrl, exchangeCode } from "./lib/growth-numbers.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

async function main() {
  const [platform, ...a] = process.argv.slice(2);
  if (!KEYS[platform]) throw new Error("NAMED STOP [USAGE] growth-consent.mjs pinterest|youtube [--print]");
  const state = randomBytes(16).toString("hex");
  const url = consentUrl(platform, process.env, state);
  console.log(`OPEN: ${url}`);
  if (a.includes("--print")) { console.log("OUTPUT 0 keys saved (--print: page only)"); return; }
  spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  const code = await new Promise((resolve, reject) => {
    const srv = createServer((req, res) => {
      const q = new URL(req.url, "http://localhost:8766").searchParams;
      const ok = q.get("state") === state && q.get("code");
      res.writeHead(200, { "content-type": "text/html" }).end(ok ? "<h2>Done. You can close this tab.</h2>" : "<h2>That did not complete.</h2>");
      srv.close();
      ok ? resolve(q.get("code")) : reject(new Error(`NAMED STOP [CONSENT_REFUSED] ${q.get("error") ?? "the answer did not match this run"}`));
    }).listen(8766, "127.0.0.1");
    setTimeout(() => { srv.close(); reject(new Error("NAMED STOP [CONSENT_TIMEOUT] no answer in 10 minutes")); }, 600_000).unref();
  });
  const refresh = await exchangeCode(platform, code, process.env);
  const r = spawnSync("node", [join(REPO, "scripts", "vault", "vault.mjs"), "set", KEYS[platform].refresh], { input: refresh, stdio: ["pipe", "ignore", "pipe"] });
  if (r.status !== 0) throw new Error(`NAMED STOP [VAULT_SET_FAILED] ${KEYS[platform].refresh} not saved (${String(r.stderr).slice(0, 160)})`);
  console.log(`OUTPUT 1 key saved (${KEYS[platform].refresh})`);
}

main().catch((e) => { const m = String(e?.message ?? e); console.log(m.startsWith("NAMED STOP") ? m : `NAMED STOP [CONSENT_FAILED] ${m.slice(0, 200)}`); process.exitCode = 3; });
