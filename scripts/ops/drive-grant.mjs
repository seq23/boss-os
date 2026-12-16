#!/usr/bin/env node
/**
 * SIMONE'S PERSONAL DRIVE PERMISSION (16 Dec 2026, moving Simone off the Mac: her Drive lookups use the claude.ai
 * Google Drive connector, which only her Mac's Claude login carries; a run off the Mac needs a grant of its own).
 *
 *   cd ~/GitHub/boss-os && npm run drive:grant
 *
 * One sign-in, the same loopback flow, client and checks as `npm run gmail:grant` (its exported helpers, not a copy),
 * with ONE scope: drive.metadata.readonly. Said plainly: it lets a job list her Drive files and read their names,
 * owners, dates and sharing, and nothing else. It cannot open a file's contents, change, share, move or delete
 * anything. Before the one vault write (PERSONAL_DRIVE_REFRESH_TOKEN only), the new key must renew as exactly that
 * scope and Drive must say it is her personal account; after it, her read-only Gmail grant must still renew.
 */
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GrantStop, authUrl, exchangeCode, googleReasons, ownerAddress, vaultSetMany, waitForCode, SIGN_IN_TIMEOUT_MS } from "./gmail-grant.mjs";
import { personalToken } from "./lib/toni-mail.mjs";

export const DRIVE_METADATA = "https://www.googleapis.com/auth/drive.metadata.readonly";
const TOKEN = "https://oauth2.googleapis.com/token";
const ABOUT = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)";
const AGAIN = "Run `npm run drive:grant` again.";
const NOTHING_SAVED = "Nothing was saved.";
const b64url = (buf) => Buffer.from(buf).toString("base64url");

function openInBrowser(url) {
  return new Promise((resolve, reject) => { execFile("open", [url], (e) => (e ? reject(e) : resolve())); });
}

/** Which account a Drive token reads, lower-cased; a named stop when Drive is off or does not say. */
export async function driveAddress({ fetchImpl = fetch, access }) {
  let res;
  try { res = await fetchImpl(ABOUT, { headers: { authorization: `Bearer ${access}` }, redirect: "error", signal: AbortSignal.timeout(20_000) }); }
  catch { throw new GrantStop("GOOGLE_UNREACHABLE", `Google could not be reached to read which account signed in. ${NOTHING_SAVED} ${AGAIN}`); }
  const body = await res.json().catch(() => null);
  if (res.status === 403 && googleReasons(body).some((r) => r === "accessNotConfigured" || r === "SERVICE_DISABLED")) {
    throw new GrantStop("DRIVE_API_OFF", [
      `The Google Drive API is turned off in the Google Cloud project that owns this sign-in app. ${NOTHING_SAVED}`,
      "  console.cloud.google.com, signed in as your personal Gmail → the project that holds the Desktop OAuth client → APIs & Services → Library → Google Drive API → Enable.",
      `  Then ${AGAIN.toLowerCase()}`,
    ].join("\n"));
  }
  const address = String(body?.user?.emailAddress ?? "").trim().toLowerCase();
  if (!res.ok || !address) throw new GrantStop("PROFILE_UNREADABLE", `Drive did not say which account signed in (${res.status}). ${NOTHING_SAVED} ${AGAIN}`);
  return address;
}

/** A Drive access token from the saved grant, refused unless it renews as exactly drive.metadata.readonly. */
export async function driveToken({ env = process.env, fetchImpl = fetch } = {}) {
  const { TONI_GMAIL_CLIENT_ID: id, TONI_GMAIL_CLIENT_SECRET: secret, PERSONAL_DRIVE_REFRESH_TOKEN: refresh } = env;
  if (!id || !secret || !refresh) throw new GrantStop("NO_DRIVE_GRANT", "There is no Drive permission yet: run `npm run drive:grant` on the Mac.");
  let res;
  try {
    res = await fetchImpl(TOKEN, { method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }) });
  } catch { throw new GrantStop("GOOGLE_UNREACHABLE", "Google could not be reached to renew the Drive permission."); }
  if (res.status === 400 || res.status === 401) throw new GrantStop("DRIVE_GRANT_EXPIRED", "Google refused the saved Drive permission (a password change, a removed grant, or the sign-in app still in Testing mode, where Google ends it after 7 days). Run `npm run drive:grant` again.");
  const grant = await res.json().catch(() => null);
  if (!res.ok || !grant?.access_token || grant.scope !== DRIVE_METADATA) throw new GrantStop("DRIVE_GRANT_WRONG_SCOPE", "The saved Drive permission is not exactly drive.metadata.readonly. Run `npm run drive:grant` again.");
  return grant.access_token;
}

export async function runDriveGrant({
  env = process.env, fetchImpl = fetch, openBrowser = openInBrowser, save = vaultSetMany,
  say = (line) => console.log(line), timeoutMs = SIGN_IN_TIMEOUT_MS,
} = {}) {
  const id = String(env.TONI_GMAIL_CLIENT_ID ?? "").trim();
  const secret = String(env.TONI_GMAIL_CLIENT_SECRET ?? "").trim();
  if (!id || !secret || !env.TONI_GMAIL_REFRESH_TOKEN) {
    throw new GrantStop("READ_GRANT_FIRST", `The read-only Gmail permission comes first: run \`npm run gmail:grant\`, then this. ${NOTHING_SAVED}`);
  }
  const client = { id, secret, source: "TONI_GMAIL_CLIENT_*" };
  const owner = ownerAddress(env);
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(24));

  say("Opening Google in your browser. Sign in with your personal Gmail and click Allow (Simone can see your Drive files' names, owners, dates and sharing; she can't open, change, share or delete anything).");
  const { code, redirectUri } = await waitForCode({
    state, timeoutMs,
    onListening: async (redirect) => {
      const url = authUrl({ clientId: client.id, redirectUri: redirect, state, challenge, scope: DRIVE_METADATA });
      try { await openBrowser(url); } catch { say(`Your browser did not open. Paste this into it:\n${url}`); }
    },
  });
  const tokens = await exchangeCode({ fetchImpl, client, code, verifier, redirectUri, scope: DRIVE_METADATA });
  const address = await driveAddress({ fetchImpl, access: tokens.access });
  if (address !== owner) throw new GrantStop("WRONG_ACCOUNT", `That sign-in was a different Google account, not your personal Gmail. ${NOTHING_SAVED} ${AGAIN}`);
  try { await driveToken({ env: { TONI_GMAIL_CLIENT_ID: id, TONI_GMAIL_CLIENT_SECRET: secret, PERSONAL_DRIVE_REFRESH_TOKEN: tokens.refresh }, fetchImpl }); }
  catch { throw new GrantStop("GRANT_DID_NOT_REFRESH", `The new permission did not renew as exactly drive.metadata.readonly. ${NOTHING_SAVED} ${AGAIN}`); }
  await save({ PERSONAL_DRIVE_REFRESH_TOKEN: tokens.refresh });
  try { await personalToken({ env, fetchImpl }); } catch {
    throw new GrantStop("READ_GRANT_CHANGED", "The Drive permission was saved, but the read-only Gmail permission no longer renews as read-only. Run `npm run gmail:grant` to restore it.");
  }
  say("Done. Simone can list your Drive files off the Mac (vault: PERSONAL_DRIVE_REFRESH_TOKEN). The read-only Gmail permission is unchanged.");
  return { saved: ["PERSONAL_DRIVE_REFRESH_TOKEN"] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runDriveGrant().then(() => { process.exitCode = 0; }, (e) => {
    console.error(e instanceof GrantStop ? e.message : `NAMED STOP [GRANT_FAILED] The sign-in stopped unexpectedly. ${NOTHING_SAVED} ${AGAIN}`);
    process.exitCode = e instanceof GrantStop ? 2 : 1;
  });
}
