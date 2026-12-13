#!/usr/bin/env node
/**
 * A SENDING KEY FOR ANY OF HER MAILBOXES, IN ONE SIGN-IN (her words 11 Dec 2026: "u should be able to
 * send from any one of our accounts"). Chrome add-ons that sit inside Gmail's compose window (DocSend,
 * Calendly) block browser clicks there, so mail is sent with Gmail's API instead, never the browser.
 *
 *   cd ~/GitHub/boss-os && npm run gmail:key -- <NAME> [CLIENT]
 *
 * <NAME> is the vault prefix, e.g. INFO_WESTPEEK -> GMAIL_INFO_WESTPEEK_REFRESH_TOKEN and
 * GMAIL_INFO_WESTPEEK_CLIENT (which saved OAuth client the token belongs to). Scope: gmail.modify
 * (read, send, drafts, trash; never permanent delete).
 *
 * Flow: a one-shot server on 127.0.0.1 (random port), PKCE S256 and a random state. The consent URL is
 * written to ~/.boss-os/gmail-key/consent-url.txt (it holds only the public client id, the challenge and
 * the state) so the coordinator opens it in the Chrome profile of the mailbox being added. She signs in
 * and clicks Allow; Google's answer is exchanged, the mailbox is read back, and only then is the key saved
 * in ONE vault write (vault.mjs set-many, stdin). No token, code or secret is printed; the mailbox is shown
 * masked.
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const VAULT = fileURLToPath(new URL("../vault/vault.mjs", import.meta.url));
// The Desktop client first: the West Peek client is a web client and Google refuses its 127.0.0.1 redirect (redirect_uri_mismatch, 11 Dec 2026).
const CLIENTS = ["RCLONE_MAC_BACKUP_OAUTH_CLIENT", "GMAIL_WESTPEEK_VENTURES_OAUTH_CLIENT"];

const stop = (code, msg) => { console.error(`NAMED STOP [${code}] ${msg} Nothing was saved.`); process.exit(1); };
const name = String(process.argv[2] ?? "").toUpperCase();
if (!/^[A-Z][A-Z0-9_]{1,40}$/.test(name)) stop("NAME", "usage: gmail-key.mjs <NAME> (e.g. INFO_WESTPEEK).");
const which = String(process.argv[3] ?? CLIENTS[0]);
if (!CLIENTS.includes(which)) stop("CLIENT", `client must be one of ${CLIENTS.join(", ")}.`);
const clientId = process.env[`${which}_ID`], clientSecret = process.env[`${which}_SECRET`];
if (!clientId || !clientSecret) stop("CLIENT_MISSING", `${which}_ID/_SECRET are not in the vault.`);

const b64 = (b) => b.toString("base64url");
const verifier = b64(randomBytes(48));
const state = b64(randomBytes(24));
const challenge = b64(createHash("sha256").update(verifier).digest());

const server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const redirect = `http://127.0.0.1:${server.address().port}/`;
const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
  client_id: clientId, redirect_uri: redirect, response_type: "code", scope: SCOPE,
  access_type: "offline", prompt: "select_account consent", code_challenge: challenge,
  code_challenge_method: "S256", state,
});
const dir = join(homedir(), ".boss-os", "gmail-key");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "consent-url.txt"), url + "\n", { mode: 0o600 });
console.log(`consent page ready (${which}); waiting up to 10 minutes for the sign-in.`);

const code = await new Promise((resolve) => {
  const timer = setTimeout(() => stop("TIMEOUT", "no sign-in within 10 minutes."), 10 * 60_000);
  server.on("request", (req, res) => {
    const q = new URL(req.url, redirect).searchParams;
    if (!q.get("code") && !q.get("error")) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "referrer-policy": "no-referrer" });
    if (q.get("state") !== state) { res.end("Refused: this answer was not for this sign-in."); return; }
    if (q.get("error")) { res.end("Google did not grant access. You can close this tab."); stop("DENIED", `Google answered ${q.get("error")}.`); }
    res.end("Done. You can close this tab.");
    clearTimeout(timer); server.close(); resolve(q.get("code"));
  });
});

const tok = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({
  client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, redirect_uri: redirect, grant_type: "authorization_code",
}) }).then((r) => r.json());
if (!tok.refresh_token) stop("NO_REFRESH", `Google gave no lasting key (${tok.error ?? "no refresh_token"}).`);
if (!String(tok.scope ?? "").split(" ").includes(SCOPE)) stop("SCOPE", "Google did not grant gmail.modify.");
const prof = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${tok.access_token}` } }).then((r) => r.json());
if (!prof.emailAddress) stop("PROFILE", "the new key could not read its mailbox.");

const child = spawn(process.execPath, [VAULT, "set-many"], { stdio: ["pipe", "ignore", "inherit"] });
child.stdin.end(JSON.stringify({ [`GMAIL_${name}_REFRESH_TOKEN`]: tok.refresh_token, [`GMAIL_${name}_CLIENT`]: which }));
const exit = await new Promise((r) => child.on("close", r));
if (exit !== 0) stop("VAULT", "the vault write failed.");
console.log(`saved GMAIL_${name}_REFRESH_TOKEN for ${prof.emailAddress.replace(/^(.).*@/, "$1***@")}.`);
