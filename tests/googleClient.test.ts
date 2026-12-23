import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
// @ts-expect-error plain .mjs, no types
import { delegatedToken, calendarEvents, driveChildren, driveFileBytes, TOKEN_URL, CALENDAR_EVENTS_URL, DRIVE_FILES_URL } from "../scripts/ops/lib/google-client.mjs";
// @ts-expect-error plain .mjs, no types
import { readCalendar, calendarToken } from "../scripts/ops/calendar-sync.mjs";

// An invented key made for this file only; it opens nothing.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const creds = { client_email: "robot@example-project.iam.example", private_key: privateKey };

type Call = { url: string; init?: any };
function fakeFetch(answers: Array<{ status?: number; json?: unknown; text?: string; bytes?: string }>) {
  const calls: Call[] = [];
  const impl = async (url: any, init?: any) => {
    calls.push({ url: String(url), init });
    const a = answers[calls.length - 1] ?? { status: 500 };
    const status = a.status ?? 200;
    return {
      ok: status >= 200 && status < 300, status,
      json: async () => a.json ?? {}, text: async () => a.text ?? "",
      arrayBuffer: async () => new TextEncoder().encode(a.bytes ?? "").buffer,
    };
  };
  return { impl, calls };
}
const claimsOf = (init: any) => JSON.parse(Buffer.from(String(new URLSearchParams(String(init.body)).get("assertion")).split(".")[1], "base64url").toString());

describe("delegatedToken", () => {
  it("asks for one user and one scope, no wider", async () => {
    const f = fakeFetch([{ json: { access_token: "tok-1" } }]);
    const t = await delegatedToken(creds, "someone@example.test", "https://www.googleapis.com/auth/calendar.readonly", { fetchImpl: f.impl, now: () => 1_700_000_000_000 });
    expect(t).toBe("tok-1");
    expect(f.calls[0]!.url).toBe(TOKEN_URL);
    const c = claimsOf(f.calls[0]!.init);
    expect(c).toMatchObject({ iss: creds.client_email, sub: "someone@example.test", scope: "https://www.googleapis.com/auth/calendar.readonly", aud: TOKEN_URL, iat: 1_700_000_000, exp: 1_700_003_600 });
  });
  it("a refused exchange throws and never hands back a token", async () => {
    const f = fakeFetch([{ status: 401 }]);
    await expect(delegatedToken(creds, "a@example.test", "s", { fetchImpl: f.impl })).rejects.toThrow(/status 401/);
  });
  it("an answer with no token is a refusal, not an empty token", async () => {
    const f = fakeFetch([{ json: {} }]);
    await expect(delegatedToken(creds, "a@example.test", "s", { fetchImpl: f.impl })).rejects.toThrow(/without a token/);
  });
  it("a missing key or user stops before any request is sent", async () => {
    const f = fakeFetch([]);
    await expect(delegatedToken({ client_email: "x" }, "a@example.test", "s", { fetchImpl: f.impl })).rejects.toThrow(/missing/);
    await expect(delegatedToken(creds, "", "s", { fetchImpl: f.impl })).rejects.toThrow(/needs a user/);
    expect(f.calls.length).toBe(0);
  });
});

describe("calendarEvents", () => {
  it("sends the same query the morning brief always sent", async () => {
    const f = fakeFetch([{ json: { items: [{ id: "e1" }] } }]);
    const items = await calendarEvents("tok", { timeMin: "2026-12-23T00:00:00.000Z", timeMax: "2027-01-20T00:00:00.000Z" }, { fetchImpl: f.impl });
    expect(items).toEqual([{ id: "e1" }]);
    const u = new URL(f.calls[0]!.url);
    expect(u.origin + u.pathname).toBe(CALENDAR_EVENTS_URL);
    expect(Object.fromEntries(u.searchParams)).toEqual({ timeMin: "2026-12-23T00:00:00.000Z", timeMax: "2027-01-20T00:00:00.000Z", singleEvents: "true", orderBy: "startTime", maxResults: "100" });
    expect(f.calls[0]!.init.headers.authorization).toBe("Bearer tok");
  });
  it("a calendar that answers 403 is an error, not an empty day", async () => {
    const f = fakeFetch([{ status: 403 }]);
    await expect(calendarEvents("tok", { timeMin: "a", timeMax: "b" }, { fetchImpl: f.impl })).rejects.toThrow("the calendar answered 403");
  });
  it("a calendar with no items key is an empty list", async () => {
    const f = fakeFetch([{ json: {} }]);
    expect(await calendarEvents("tok", { timeMin: "a", timeMax: "b" }, { fetchImpl: f.impl })).toEqual([]);
  });
});

describe("readCalendar through the shared client (the morning-brief read)", () => {
  const event = {
    id: "evt-1", iCalUID: "evt-1@example.test", status: "confirmed", summary: "Weekly sync",
    start: { dateTime: "2026-12-30T11:00:00-06:00", timeZone: "America/Chicago" }, end: { dateTime: "2026-12-30T11:30:00-06:00" },
    hangoutLink: "https://meet.example.test/abc",
    attendees: [{ email: "me@example.test", self: true, responseStatus: "tentative" }, { email: "other@example.test", responseStatus: "accepted" }],
  };
  it("returns her events with her own answer and the join link, same fields as before", async () => {
    const f = fakeFetch([{ json: { access_token: "tok" } }, { json: { items: [event, { id: "gone", status: "cancelled", start: { dateTime: "2026-12-30T09:00:00Z" } }] } }]);
    const out = await readCalendar(creds, "me@example.test", 28, { fetchImpl: f.impl, now: () => Date.parse("2026-12-23T12:00:00Z") });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ calendar_uid: "evt-1", title: "Weekly sync", duration_min: 30, response: "tentative", join_url: "https://meet.example.test/abc", calendar: "me@example.test" });
    expect(claimsOf(f.calls[0]!.init).scope).toBe("https://www.googleapis.com/auth/calendar.readonly");
    const q = new URL(f.calls[1]!.url).searchParams;
    expect(q.get("timeMin")).toBe("2026-12-22T12:00:00.000Z");
    expect(q.get("timeMax")).toBe("2027-01-20T12:00:00.000Z");
  });
  it("a refused token makes the whole read fail instead of returning an empty calendar", async () => {
    const f = fakeFetch([{ status: 400 }]);
    await expect(readCalendar(creds, "me@example.test", 28, { fetchImpl: f.impl })).rejects.toThrow(/token exchange failed/);
    expect(f.calls.length).toBe(1);
  });
  it("calendarToken still asks for read-only calendar and nothing wider", async () => {
    const f = fakeFetch([{ json: { access_token: "t" } }]);
    await calendarToken(creds, "me@example.test", { fetchImpl: f.impl });
    expect(claimsOf(f.calls[0]!.init).scope).toBe("https://www.googleapis.com/auth/calendar.readonly");
  });
});

describe("Drive reads", () => {
  it("lists a folder's children with shared drives included, and passes the page token on", async () => {
    const f = fakeFetch([{ json: { files: [{ id: "f1", name: "a", mimeType: "text/plain" }], nextPageToken: "p2" } }]);
    const page = await driveChildren("tok", "folder-9", "p1", { fetchImpl: f.impl });
    expect(page).toEqual({ files: [{ id: "f1", name: "a", mimeType: "text/plain" }], nextPageToken: "p2" });
    const u = new URL(f.calls[0]!.url);
    expect(u.origin + u.pathname).toBe(DRIVE_FILES_URL);
    expect(Object.fromEntries(u.searchParams)).toEqual({ q: "'folder-9' in parents and trashed=false", fields: "nextPageToken,files(id,name,mimeType,size)", supportsAllDrives: "true", includeItemsFromAllDrives: "true", pageToken: "p1" });
  });
  it("a refused listing throws, it is never an empty folder", async () => {
    const f = fakeFetch([{ status: 403, text: "no" }]);
    await expect(driveChildren("tok", "x", "", { fetchImpl: f.impl })).rejects.toThrow(/list 403/);
  });
  it("exports a Google-format file and downloads any other, and reports a refusal", async () => {
    const f = fakeFetch([{ bytes: "hello" }, { bytes: "raw" }, { status: 404 }]);
    const a = await driveFileBytes("tok", { id: "d1" }, "text/plain", { fetchImpl: f.impl });
    expect(a.ok && Buffer.from(a.bytes).toString()).toBe("hello");
    expect(f.calls[0]!.url).toBe(`${DRIVE_FILES_URL}/d1/export?mimeType=text%2Fplain`);
    const b = await driveFileBytes("tok", { id: "d2" }, null, { fetchImpl: f.impl });
    expect(b.ok && Buffer.from(b.bytes).toString()).toBe("raw");
    expect(f.calls[1]!.url).toBe(`${DRIVE_FILES_URL}/d2?alt=media&supportsAllDrives=true`);
    expect(await driveFileBytes("tok", { id: "d3" }, null, { fetchImpl: f.impl })).toEqual({ ok: false, status: 404 });
  });
});

describe("the call inventory cannot go stale", () => {
  const root = join(__dirname, "..");
  const URL_RE = /gmail\.googleapis\.com|googleapis\.com\/(upload\/)?(drive|calendar)\//;
  const walk = (dir: string, out: string[] = []) => {
    for (const n of readdirSync(dir)) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(mjs|ts|tsx)$/.test(n) && !n.endsWith(".d.mts")) out.push(p);
    }
    return out;
  };
  it("every file that calls Gmail, Drive or Calendar is named in docs/boss/GOOGLE_MCP_MOVE.md", () => {
    const doc = readFileSync(join(root, "docs/boss/GOOGLE_MCP_MOVE.md"), "utf8");
    const files = [...walk(join(root, "src")), ...walk(join(root, "scripts"))]
      .map((p) => relative(root, p))
      .filter((p) => !p.startsWith("scripts/validate/")) // the guards quote these URLs as patterns; they make no call
      .filter((p) => URL_RE.test(readFileSync(join(root, p), "utf8")));
    expect(files.length).toBeGreaterThan(20); // a scan that sees nothing proves nothing
    const missing = files.filter((p) => !doc.includes("`" + p + "`"));
    expect(missing).toEqual([]);
  });
});
