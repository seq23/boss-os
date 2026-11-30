#!/usr/bin/env node
/**
 * THE INBOX CLEAN-OUT'S OWN GMAIL PERMISSION (owner, 29 Nov 2026: "yes" to the Gmail label permission).
 *
 *   cd ~/GitHub/boss-os && npm run gmail:grant-tidy
 *
 * One sign-in, the same loopback flow, client and checks as `npm run gmail:grant` (its exported helpers, not a
 * copy), but ONE different scope: gmail.modify, which lets scripts/ops/inbox-tidy.mjs archive and label.
 * Said plainly: gmail.modify could also trash, mark read and send. The code confines it: inbox-tidy's
 * `tidyModify` sends only "remove INBOX + add one Tidy/ label" or its undo, and
 * scripts/validate/gmail-metadata-only.mjs fails the build if any other file reads TIDY_GMAIL_REFRESH_TOKEN.
 *
 * The read-only grant is never touched: it keeps its own refresh token (Google does not fold scopes together for
 * an installed app, and this request never sends include_granted_scopes). After the one vault write
 * (TIDY_GMAIL_REFRESH_TOKEN only), both keys are refreshed: the old must still answer exactly gmail.readonly,
 * the new exactly gmail.modify.
 */
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GrantStop, authUrl, exchangeCode, grantedAddress, ownerAddress, vaultSetMany, waitForCode, SIGN_IN_TIMEOUT_MS } from "./gmail-grant.mjs";
import { personalToken } from "./lib/toni-mail.mjs";
import { MODIFY, tidyToken } from "./inbox-tidy.mjs";

const AGAIN = "Run `npm run gmail:grant-tidy` again.";
const b64url = (buf) => Buffer.from(buf).toString("base64url");

function openInBrowser(url) {
  return new Promise((resolve, reject) => { execFile("open", [url], (e) => (e ? reject(e) : resolve())); });
}

export async function runTidyGrant({
  env = process.env, fetchImpl = fetch, openBrowser = openInBrowser, save = vaultSetMany,
  say = (line) => console.log(line), timeoutMs = SIGN_IN_TIMEOUT_MS,
} = {}) {
  const id = String(env.TONI_GMAIL_CLIENT_ID ?? "").trim();
  const secret = String(env.TONI_GMAIL_CLIENT_SECRET ?? "").trim();
  if (!id || !secret || !env.TONI_GMAIL_REFRESH_TOKEN) {
    throw new GrantStop("READ_GRANT_FIRST", "The read-only Gmail permission comes first: run `npm run gmail:grant`, then this. Nothing was saved.");
  }
  const client = { id, secret, source: "TONI_GMAIL_CLIENT_*" };
  const owner = ownerAddress(env);
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(24));

  say("Opening Google in your browser. Sign in with your personal Gmail and click Allow (Simone files mail into Tidy/ labels; she never deletes, trashes, sends or marks anything read).");
  const { code, redirectUri } = await waitForCode({
    state, timeoutMs,
    onListening: async (redirect) => {
      const url = authUrl({ clientId: client.id, redirectUri: redirect, state, challenge, scope: MODIFY });
      try { await openBrowser(url); } catch { say(`Your browser did not open. Paste this into it:\n${url}`); }
    },
  });
  const tokens = await exchangeCode({ fetchImpl, client, code, verifier, redirectUri, scope: MODIFY });
  const address = await grantedAddress({ fetchImpl, access: tokens.access });
  if (address !== owner) throw new GrantStop("WRONG_ACCOUNT", `That sign-in was a different Google account, not your personal Gmail. Nothing was saved. ${AGAIN}`);

  const keys = { TONI_GMAIL_CLIENT_ID: id, TONI_GMAIL_CLIENT_SECRET: secret, TIDY_GMAIL_REFRESH_TOKEN: tokens.refresh };
  try { await tidyToken({ env: keys, fetchImpl }); } catch {
    throw new GrantStop("GRANT_DID_NOT_REFRESH", `The new permission did not renew as exactly gmail.modify. Nothing was saved. ${AGAIN}`);
  }
  await save({ TIDY_GMAIL_REFRESH_TOKEN: tokens.refresh });
  // The read-only grant must be exactly as it was: Toni's jobs refuse anything but gmail.readonly.
  try { await personalToken({ env, fetchImpl }); } catch {
    throw new GrantStop("READ_GRANT_CHANGED", "The clean-out's permission was saved, but the read-only permission no longer renews as read-only. Run `npm run gmail:grant` to restore it.");
  }
  say("Done. Simone can file your inbox into Tidy/ labels (vault: TIDY_GMAIL_REFRESH_TOKEN). The read-only permission is unchanged.");
  return { saved: ["TIDY_GMAIL_REFRESH_TOKEN"] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runTidyGrant().then(() => { process.exitCode = 0; }, (e) => {
    console.error(e instanceof GrantStop ? e.message : `NAMED STOP [GRANT_FAILED] The sign-in stopped unexpectedly. Nothing was saved. ${AGAIN}`);
    process.exitCode = e instanceof GrantStop ? 2 : 1;
  });
}
