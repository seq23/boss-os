/**
 * The one place the Mac scripts reach Google Calendar and Drive for READING with the service
 * account (domain-wide delegation).
 *
 * WHY ONE MODULE (Open Loops b7z5aa, 23 Dec 2026): from 1 Feb 2027 Google's Workspace AI Tools
 * Addendum sends AI-driven access to Gmail, Drive and Calendar through its Workspace MCP servers
 * (calendarmcp / drivemcp / gmailmcp .googleapis.com). Before this file the same RS256 token
 * exchange and the same request shapes were pasted into several scripts; moving them to another
 * transport meant editing every copy. Now there is one token function and one function per call,
 * and `docs/boss/GOOGLE_MCP_MOVE.md` says what is switched on and what still waits.
 *
 * NOTHING HERE CHANGED ON THE WIRE: same endpoints, same query parameters, same scopes, same
 * errors. The token is written out with node:crypto rather than a library, for the reason the
 * scripts always gave: a dependency on a path that touches her mailbox is a supply-chain surface.
 * The credential is passed in by the caller (from the vault); this file never reads the environment.
 */
import { createSign } from "node:crypto";

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const CALENDAR_EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
export const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * A short-lived access token for ONE impersonated user and ONE scope.
 * A refused exchange throws; it never returns an empty token that a caller could mistake for access.
 */
export async function delegatedToken(creds, subject, scope, { fetchImpl = fetch, now = Date.now } = {}) {
  if (!creds?.client_email || !creds?.private_key) throw new Error("the service account is missing its email or key");
  if (!subject || !scope) throw new Error("a delegated token needs a user and a scope");
  const iat = Math.floor(now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: creds.client_email, sub: subject, scope, aud: TOKEN_URL, iat, exp: iat + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${b64url(signer.sign(creds.private_key))}`,
    }),
  });
  if (!res.ok) throw new Error(`token exchange failed with status ${res.status}`);
  const token = (await res.json())?.access_token;
  if (!token) throw new Error("token exchange answered without a token");
  return token;
}

/** Events on the primary calendar between two instants, recurrences expanded, oldest first. */
export async function calendarEvents(token, { timeMin, timeMax, maxResults = 100 }, { fetchImpl = fetch } = {}) {
  const u = new URL(CALENDAR_EVENTS_URL);
  u.searchParams.set("timeMin", timeMin);
  u.searchParams.set("timeMax", timeMax);
  u.searchParams.set("singleEvents", "true");
  u.searchParams.set("orderBy", "startTime");
  u.searchParams.set("maxResults", String(maxResults));
  const res = await fetchImpl(u, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`the calendar answered ${res.status}`);
  return (await res.json()).items ?? [];
}

/** One page of a Drive folder's children (shared drives included). */
export async function driveChildren(token, folderId, pageToken = "", { fetchImpl = fetch } = {}) {
  const u = new URL(DRIVE_FILES_URL);
  u.searchParams.set("q", `'${folderId}' in parents and trashed=false`);
  u.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,size)");
  u.searchParams.set("supportsAllDrives", "true");
  u.searchParams.set("includeItemsFromAllDrives", "true");
  if (pageToken) u.searchParams.set("pageToken", pageToken);
  const r = await fetchImpl(u, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`list ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  return { files: j.files ?? [], nextPageToken: j.nextPageToken ?? "" };
}

/** The bytes of one Drive file; a Google-format file is exported to `exportMime`. Returns null when Drive refuses it. */
export async function driveFileBytes(token, file, exportMime, { fetchImpl = fetch } = {}) {
  const url = exportMime
    ? `${DRIVE_FILES_URL}/${file.id}/export?mimeType=${encodeURIComponent(exportMime)}`
    : `${DRIVE_FILES_URL}/${file.id}?alt=media&supportsAllDrives=true`;
  const d = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` } });
  if (!d.ok) return { ok: false, status: d.status };
  return { ok: true, bytes: Buffer.from(await d.arrayBuffer()) };
}
