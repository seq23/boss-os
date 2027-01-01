/**
 * SIMONE'S HANDS IN GOOGLE: HER WORKSPACE CALENDARS, AND ONE SEND SHE TAPPED.
 *
 * Through the domain-wide delegation service account (GSC_SERVICE_ACCOUNT_JSON), impersonating only
 * the Workspace mailboxes in `WORKSPACE_MAILBOXES` (src/shared/boss/commands/parse.mjs) — never
 * spry.vc, never a mailbox a caller names that is not on that list. Probed 25 Oct 2026: calendar.events
 * and gmail.compose are both granted for both mailboxes.
 *
 *   · Calendar: list the slot (the clash check), insert the event with a Google Meet link and
 *     `sendUpdates=all` (that IS the invite), swap a bounced guest, delete (the live proof's clean-up).
 *   · Gmail: send ONE message whose words she saw word for word and tapped Send on. The only caller
 *     is `sendApprovedEmail` in ./run.ts, which refuses unless the row is in state `approved`.
 *
 * Every failure is returned as a sentence, never thrown with a token or key inside it.
 */
import { stageSentMail } from "../mail/history";
import { throughOwnerDoor } from "../mail/ownerDoor";
import type { Env } from "../env";
import { serviceAccountFrom, mintComposeToken, type ServiceAccount } from "../wealth/gmailDraft";
import { OWNER_TZ, WORKSPACE_MAILBOXES } from "../../../shared/boss/commands/parse.mjs";
import { CENTRAL, dayOf, instantAt } from "../../../shared/boss/schedule/clock.mjs";
import { herOwnEvent, MAIL_WORDS } from "../../../shared/boss/invitations/invitations.mjs";
import { aiLineProblem, type SendApproval } from "../../../shared/boss/mail/aiLine.mjs";
const fromMail = { [MAIL_WORDS]: "1" };

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars";
const FREE_BUSY = "https://www.googleapis.com/calendar/v3/freeBusy";
const GMAIL_SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";

/** Tests swap this for a fake Google; production is the platform fetch. */
const platform: typeof fetch = globalThis.fetch.bind(globalThis);
let fetchImpl: typeof fetch = platform;
export function setCommandFetch(f: typeof fetch | null): void {
  fetchImpl = f ?? platform;
}

const b64url = (bytes: ArrayBuffer | string): string => {
  const raw = typeof bytes === "string" ? new TextEncoder().encode(bytes) : new Uint8Array(bytes);
  let s = "";
  for (const b of raw) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
function pemToDer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----BEGIN [A-Z ]+-----/, "").replace(/-----END [A-Z ]+-----/, "").replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function mailboxAllowed(mailbox: string): boolean {
  return (WORKSPACE_MAILBOXES as readonly string[]).includes(String(mailbox ?? "").toLowerCase());
}

async function calendarToken(creds: ServiceAccount, mailbox: string): Promise<{ ok: true; token: string } | { ok: false; why: string }> {
  const iat = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: creds.client_email, sub: mailbox, scope: EVENTS_SCOPE, aud: TOKEN_ENDPOINT, iat, exp: iat + 3600 }));
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(creds.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claims}.${b64url(sig)}` }).toString(),
  });
  if (!res.ok) return { ok: false, why: `Google refused the calendar sign-in for ${mailbox} (${res.status})` };
  const token = ((await res.json().catch(() => ({}))) as { access_token?: string }).access_token;
  return token ? { ok: true, token } : { ok: false, why: "Google's sign-in answer carried no token" };
}

type Cal = { ok: true; token: string; mailbox: string } | { ok: false; why: string };
export async function calendarFor(env: Env, mailbox: string): Promise<Cal> {
  if (!mailboxAllowed(mailbox)) return { ok: false, why: `${mailbox} is not a Workspace calendar Simone may write` };
  const creds = serviceAccountFrom(env);
  if (!creds) return { ok: false, why: "the Google key is not on the Worker" };
  const t = await calendarToken(creds, mailbox);
  return t.ok ? { ok: true, token: t.token, mailbox } : t;
}

export interface Busy { title: string; start: number; end: number }

interface CalendarEvent {
  id?: string;
  etag?: string;
  eventType?: string;
  status?: string;
  summary?: string;
  transparency?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  organizer?: { self?: boolean };
  description?: string;
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
  attendeesOmitted?: boolean;
  recurrence?: string[];
  recurringEventId?: string;
  extendedProperties?: { private?: Record<string, string> };
}

const EVENTS = `${CALENDAR}/primary/events`;

async function listCalendarEvents(token: string, query: URLSearchParams) {
  const events: CalendarEvent[] = [];
  const seenTokens = new Set<string>();
  let timeZone: string | undefined;
  query.set("maxResults", "50");
  query.set("fields", "timeZone,nextPageToken,items(id,etag,eventType,status,summary,description,transparency,start,end,organizer/self,attendees(self,responseStatus),attendeesOmitted,recurrence,recurringEventId,extendedProperties/private)");
  for (let page = 0; page < 5; page++) {
    const res = await fetchImpl(`${EVENTS}?${query}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return { ok: false, why: `the calendar could not be read (${res.status})` } as const;
    const result = (await res.json().catch(() => null)) as { items?: CalendarEvent[]; nextPageToken?: string; timeZone?: string } | null;
    if (!result || !Array.isArray(result.items)) return { ok: false, why: "Google Calendar did not return the events for this time" } as const;
    events.push(...result.items);
    timeZone ??= result.timeZone;
    const nextPage = result.nextPageToken;
    if (!nextPage) return { ok: true, events, timeZone } as const;
    if (seenTokens.has(nextPage)) break;
    seenTokens.add(nextPage);
    query.set("pageToken", nextPage);
  }
  return { ok: false, why: "Google Calendar could not confirm all matching events" } as const;
}

function calendarWindow(start: number, end: number) {
  return new URLSearchParams({
    timeMin: new Date(start).toISOString(), timeMax: new Date(end).toISOString(), singleEvents: "true", orderBy: "startTime",
  });
}

function calendarMidnight(date: string | undefined, zone: string | undefined) {
  if (!date || !zone || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  try {
    const instant = instantAt(zone, year, month, day);
    return dayOf(instant, zone) === date ? instant : NaN;
  } catch {
    return NaN;
  }
}

type CalendarEntry = Busy & { dates: { start: string; endExclusive: string } | null; busy: boolean };

export async function calendarAgenda(env: Env, mailbox: string, start: number, end: number, includeFree = true,
  // A daily agent run reads only the titles of events she made herself: an invitation's title is its sender's words.
  ownTitlesOnly = false) {
  const cal = await calendarFor(env, mailbox);
  if (!cal.ok) return cal;
  const listed = await listCalendarEvents(cal.token, calendarWindow(start, end));
  if (!listed.ok) return listed;
  const events: CalendarEntry[] = [];
  for (const event of listed.events) {
    if (event.status === "cancelled") continue;
    if (event.attendees?.find((attendee) => attendee.self)?.responseStatus === "declined") continue;
    const busy = event.transparency !== "transparent";
    if (!includeFree && !busy) continue;
    const startDate = event.start?.date;
    const endDate = event.end?.date;
    const eventStart = startDate ? calendarMidnight(startDate, listed.timeZone) : Date.parse(event.start?.dateTime ?? "");
    const eventEnd = startDate ? calendarMidnight(endDate, listed.timeZone) : Date.parse(event.end?.dateTime ?? event.start?.dateTime ?? "");
    if ((startDate || includeFree) && !(eventEnd > eventStart)) {
      return { ok: false, why: "Google Calendar did not confirm an event's time" } as const;
    }
    if (eventStart < end && eventEnd > start) {
      events.push({
        title: ownTitlesOnly && !herOwnEvent(event) ? "(title not shown)"
          : String(event.summary ?? (includeFree ? "(untitled event)" : "(busy)")).slice(0, 120),
        start: eventStart, end: eventEnd,
        dates: startDate && endDate ? { start: startDate, endExclusive: endDate } : null,
        busy,
      });
    }
  }
  return { ok: true, events, timeZone: listed.timeZone ?? null } as const;
}

/** Declined, free and cancelled events do not clash. */
export async function clashes(env: Env, mailbox: string, start: number, end: number,
  ownTitlesOnly = false): Promise<{ ok: true; busy: Busy[] } | { ok: false; why: string }> {
  const result = await calendarAgenda(env, mailbox, start, end, false, ownTitlesOnly);
  if (!result.ok) return result;
  return { ok: true, busy: result.events.map(({ title, start, end }) => ({ title, start, end })) };
}

export interface TimeWindow { start: number; end: number }

/** Compute open time windows inside [start, end] given any set of busy intervals. Pure. */
export function computeFreeWindows(start: number, end: number, busy: TimeWindow[]): TimeWindow[] {
  if (!(end > start)) return [];
  const merged: TimeWindow[] = [];
  const sorted = busy
    .map((b) => ({ start: Math.max(start, b.start), end: Math.min(end, b.end) }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  for (const interval of sorted) {
    const prev = merged.at(-1);
    if (prev && interval.start <= prev.end) prev.end = Math.max(prev.end, interval.end);
    else merged.push({ ...interval });
  }
  const free: TimeWindow[] = [];
  let cursor = start;
  for (const interval of merged) {
    if (interval.start > cursor) free.push({ start: cursor, end: interval.start });
    cursor = Math.max(cursor, interval.end);
  }
  if (cursor < end) free.push({ start: cursor, end });
  return free;
}

/** Query Google Calendar freeBusy across Sequoia's mailbox and any guest emails, returning merged busy & free slots. */
export async function calendarFreeBusy(
  env: Env,
  input: { mailbox: string; start: number; end: number; guests?: string[]; timeZone?: string },
): Promise<
  | { ok: true; timeZone: string; calendars: Record<string, TimeWindow[]>; busy: TimeWindow[]; free: TimeWindow[]; errors: Record<string, string[]> }
  | { ok: false; why: string }
> {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return cal;
  const timeZone = input.timeZone || CENTRAL;
  const items = [...new Set([input.mailbox.toLowerCase(), ...(input.guests ?? []).map((g) => g.trim().toLowerCase()).filter(Boolean)])];
  const res = await fetchImpl(FREE_BUSY, {
    method: "POST",
    headers: { authorization: `Bearer ${cal.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      timeMin: new Date(input.start).toISOString(),
      timeMax: new Date(input.end).toISOString(),
      timeZone,
      items: items.map((id) => ({ id })),
    }),
  });
  if (!res.ok) return { ok: false, why: `Google Calendar freeBusy could not be read (${res.status})` };
  const data = (await res.json().catch(() => null)) as {
    calendars?: Record<string, { busy?: Array<{ start?: string; end?: string }>; errors?: Array<{ reason?: string; domain?: string }> }>;
  } | null;
  if (!data || !data.calendars || typeof data.calendars !== "object") {
    return { ok: false, why: "Google Calendar did not return freeBusy results" };
  }
  const calendars: Record<string, TimeWindow[]> = {};
  const errors: Record<string, string[]> = {};
  const allBusy: TimeWindow[] = [];
  for (const id of items) {
    const entry = data.calendars[id];
    const intervals: TimeWindow[] = [];
    for (const b of entry?.busy ?? []) {
      const s = Date.parse(b.start ?? "");
      const e = Date.parse(b.end ?? "");
      if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
        intervals.push({ start: s, end: e });
        allBusy.push({ start: s, end: e });
      }
    }
    calendars[id] = intervals;
    if (entry?.errors?.length) {
      errors[id] = entry.errors.map((err) => String(err.reason ?? "unavailable"));
    }
  }
  const mergedBusy: TimeWindow[] = [];
  for (const b of allBusy.sort((a, b) => a.start - b.start || a.end - b.end)) {
    const prev = mergedBusy.at(-1);
    if (prev && b.start <= prev.end) prev.end = Math.max(prev.end, b.end);
    else mergedBusy.push({ ...b });
  }
  return {
    ok: true,
    timeZone,
    calendars,
    busy: mergedBusy,
    free: computeFreeWindows(input.start, input.end, mergedBusy),
    errors,
  };
}

function editableCalendarEvent(event: CalendarEvent): event is CalendarEvent & { id: string; etag: string } {
  return Boolean(event.id && event.etag && event.status === "confirmed" && event.eventType === "default" &&
    event.organizer?.self === true && !event.recurrence?.length && !event.recurringEventId);
}

function eventHasGuests(event: CalendarEvent): boolean {
  return Boolean(event.attendeesOmitted || event.attendees?.some((a) => !a.self));
}

/** Calendar uses separate date-only and timestamp fields. Read either in the requested representation. */
function blockTime(value: CalendarEvent["start"], allDay: boolean) {
  if (!allDay) return value?.date ? NaN : Date.parse(value?.dateTime ?? "");
  if (!value?.date || value.dateTime) return NaN;
  const instant = Date.parse(value.date);
  return Number.isFinite(instant) && dayOf(instant, "UTC") === value.date ? instant : NaN;
}

interface CalendarBlockTarget {
  mailbox: string;
  title: string;
  allDay: boolean;
  from: number;
}

async function findCalendarBlock(token: string, input: CalendarBlockTarget) {
  // Include the full range of calendar-zone offsets for a date-only event, then match its exact date.
  const day = 86_400_000;
  const query = input.allDay ? calendarWindow(input.from - day, input.from + day) : calendarWindow(input.from, input.from + 1000);
  const listed = await listCalendarEvents(token, query);
  if (!listed.ok) return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
  const matches = listed.events.filter((event) => event.status !== "cancelled" && event.summary === input.title &&
    blockTime(event.start, input.allDay) === input.from);
  if (matches.length > 1) return { ok: false, code: "CALENDAR_BLOCK_AMBIGUOUS" } as const;
  const event = matches[0];
  if (!event) return { ok: false, code: "CALENDAR_BLOCK_NOT_FOUND" } as const;
  const end = blockTime(event.end, input.allDay);
  if (!editableCalendarEvent(event) || !(end > input.from)) return { ok: false, code: "CALENDAR_BLOCK_NOT_EDITABLE" } as const;
  return { ok: true, event, end } as const;
}

/** Edit one exact event Sequoia owns (solo block or meeting with guests), notifying guests when present. */
export async function editCalendarBlock(env: Env, input: CalendarBlockTarget & {
  to: number; newTitle: string; duration?: number; requestKey: string; notifyGuests?: boolean; mailWords?: boolean;
}) {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
  const marker = "bossSimoneMove";
  const endMarker = "bossSimoneMoveEnd";
  const receipt = (event: CalendarEvent, expectedId?: string) => {
    const properties = event.extendedProperties?.private;
    const end = blockTime(event.end, input.allDay);
    if (editableCalendarEvent(event) && (!expectedId || event.id === expectedId) && event.summary === input.newTitle &&
        blockTime(event.start, input.allDay) === input.to && end > input.to &&
        (input.duration === undefined || end - input.to === input.duration) &&
        properties?.[marker] === input.requestKey && properties[endMarker] === String(end)) {
      const notifiedGuests = eventHasGuests(event) && input.notifyGuests !== false;
      return { ok: true, eventId: event.id, title: event.summary, end, notifiedGuests } as const;
    }
    return { ok: false, code: "CALENDAR_BLOCK_CHANGED" } as const;
  };

  const recovered = await listCalendarEvents(cal.token, new URLSearchParams({
    privateExtendedProperty: `${marker}=${input.requestKey}`,
  }));
  if (!recovered.ok) return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
  if (recovered.events.length === 1) return receipt(recovered.events[0]!);
  if (recovered.events.length > 1) return { ok: false, code: "CALENDAR_BLOCK_AMBIGUOUS" } as const;

  const found = await findCalendarBlock(cal.token, input);
  if (!found.ok) return found;
  const { event, end: oldEnd } = found;

  const end = input.to + (input.duration ?? (oldEnd - input.from));
  if (input.title === input.newTitle && input.from === input.to && oldEnd === end) {
    return { ok: false, code: "CALENDAR_BLOCK_UNCHANGED" } as const;
  }
  const hasGuests = eventHasGuests(event);
  const sendUpdates = hasGuests && input.notifyGuests !== false ? "all" : "none";
  const eventTime = (instant: number) => input.allDay ? { date: dayOf(instant, "UTC") } : { dateTime: new Date(instant).toISOString() };
  const res = await fetchImpl(`${EVENTS}/${encodeURIComponent(event.id)}?sendUpdates=${sendUpdates}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${cal.token}`, "content-type": "application/json", "if-match": event.etag },
    body: JSON.stringify({
      ...(input.title !== input.newTitle ? { summary: input.newTitle } : {}),
      ...(input.from !== input.to ? { start: { ...event.start, ...eventTime(input.to) } } : {}),
      ...(oldEnd !== end ? { end: { ...event.end, ...eventTime(end) } } : {}),
      extendedProperties: { private: { [marker]: input.requestKey, [endMarker]: String(end), ...(input.mailWords ? fromMail : {}) } },
    }),
  });
  if (res.status === 404 || res.status === 410 || res.status === 412) return { ok: false, code: "CALENDAR_BLOCK_CHANGED" } as const;
  if (!res.ok) return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
  const saved = await res.json().catch(() => null) as CalendarEvent | null;
  return saved ? receipt(saved, event.id) : { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
}

export type CalendarBlockVersion = { id: string; etag: string; sendUpdates?: "all" | "none" };

/** Remove only the originally selected version, even if a retry finds a replacement at that time. */
export async function cancelCalendarBlock(env: Env, input: CalendarBlockTarget & { notifyGuests?: boolean }, previous: CalendarBlockVersion | null,
  pin: (version: CalendarBlockVersion) => Promise<CalendarBlockVersion | null>) {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
  let target = previous;
  if (!target) {
    const found = await findCalendarBlock(cal.token, input);
    if (!found.ok) return found;
    const hasGuests = eventHasGuests(found.event);
    const sendUpdates: "all" | "none" = hasGuests && input.notifyGuests !== false ? "all" : "none";
    target = { id: found.event.id, etag: found.event.etag, sendUpdates };
  }
  const current = await pin(target);
  if (!current) return { ok: false, code: "STALE_SIMONE_RUN" } as const;
  if (!/^"[^"\r\n]+"$/.test(current.etag)) return { ok: false, code: "CALENDAR_BLOCK_NOT_EDITABLE" } as const;
  const sendUpdates = current.sendUpdates ?? "none";
  const res = await deleteCalendarEvent(cal.token, current.id, current.etag, sendUpdates);
  if (res.status === 204 || res.status === 410) return { ok: true, eventId: current.id, notifiedGuests: sendUpdates === "all" } as const;
  if (res.status === 404 || res.status === 412) return { ok: false, code: "CALENDAR_BLOCK_CHANGED" } as const;
  return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
}

/** Create the event with a Meet link and invite the guests. `sendUpdates=all` is what emails them. */
export async function createInvite(env: Env, input: { mailbox: string; title: string; start: number; minutes: number; guests: string[]; requestId: string; description?: string; eventId?: string; mailWords?: boolean }):
  Promise<{ ok: true; eventId: string; meet: string | null; htmlLink: string | null } | { ok: false; why: string }> {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return cal;
  const body = {
    ...(input.eventId ? { id: input.eventId } : {}),
    summary: input.title,
    description: input.description ?? "",
    ...(input.mailWords ? { extendedProperties: { private: fromMail } } : {}),
    start: { dateTime: new Date(input.start).toISOString() },
    end: { dateTime: new Date(input.start + input.minutes * 60_000).toISOString() },
    attendees: input.guests.map((email) => ({ email })),
    conferenceData: { createRequest: { requestId: input.requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
  };
  const res = await fetchImpl(`${CALENDAR}/primary/events?conferenceDataVersion=1&sendUpdates=all`, {
    method: "POST", headers: { authorization: `Bearer ${cal.token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (!res.ok) return { ok: false, why: `Google Calendar refused the event (${res.status})` };
  const e = (await res.json().catch(() => ({}))) as any;
  if (typeof e.id !== "string" || (input.eventId && input.eventId !== e.id)) {
    return { ok: false, why: "Google Calendar did not confirm the event ID" };
  }
  const meet = e.hangoutLink ?? (e.conferenceData?.entryPoints ?? []).find((p: any) => p.entryPointType === "video")?.uri ?? null;
  return { ok: true, eventId: e.id, meet, htmlLink: e.htmlLink ?? null };
}

/** Recover an invite the provider may have created before its receipt reached Boss OS. */
export async function readInvite(env: Env, input: { mailbox: string; eventId: string; start: number; minutes: number; guest: string }) {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return cal;
  const res = await fetchImpl(`${CALENDAR}/primary/events/${encodeURIComponent(input.eventId)}`, {
    headers: { authorization: `Bearer ${cal.token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) return { ok: false, why: `the existing invite could not be checked (${res.status})` } as const;
  const e = (await res.json().catch(() => ({}))) as any;
  if (e.id !== input.eventId || e.status === "cancelled" || Date.parse(e.start?.dateTime) !== input.start ||
      Date.parse(e.end?.dateTime) !== input.start + input.minutes * 60_000 ||
      !(e.attendees ?? []).some((attendee: any) => attendee.email?.toLowerCase() === input.guest.toLowerCase())) {
    return { ok: false, why: "the saved calendar event does not match the invitation" } as const;
  }
  return { ok: true, eventId: e.id as string, meet: e.hangoutLink ?? null, htmlLink: e.htmlLink ?? null } as const;
}

/** Swap one guest for another on the SAME event (a bounced address); the new one is invited. */
export async function replaceGuest(env: Env, input: { mailbox: string; eventId: string; from: string; to: string }): Promise<{ ok: true } | { ok: false; why: string }> {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return cal;
  const url = `${CALENDAR}/primary/events/${encodeURIComponent(input.eventId)}`;
  const got = await fetchImpl(url, { headers: { authorization: `Bearer ${cal.token}` } });
  if (!got.ok) return { ok: false, why: `the event could not be read (${got.status})` };
  const e = (await got.json().catch(() => ({}))) as any;
  const kept = (e.attendees ?? []).filter((a: any) => String(a.email).toLowerCase() !== input.from.toLowerCase());
  const res = await fetchImpl(`${url}?sendUpdates=all`, {
    method: "PATCH", headers: { authorization: `Bearer ${cal.token}`, "content-type": "application/json" },
    body: JSON.stringify({ attendees: [...kept, { email: input.to }] }),
  });
  return res.ok ? { ok: true } : { ok: false, why: `Google Calendar refused the change (${res.status})` };
}

/** Delete an event Simone made (the live proof cleans up after itself). Guests are not emailed. */
export async function deleteInvite(env: Env, input: { mailbox: string; eventId: string }): Promise<{ ok: true } | { ok: false; why: string }> {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return cal;
  const res = await deleteCalendarEvent(cal.token, input.eventId);
  return res.ok || res.status === 410 ? { ok: true } : { ok: false, why: `Google Calendar refused the delete (${res.status})` };
}

function deleteCalendarEvent(token: string, eventId: string, etag?: string, sendUpdates: "all" | "none" = "none") {
  return fetchImpl(`${EVENTS}/${encodeURIComponent(eventId)}?sendUpdates=${sendUpdates}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}`, ...(etag ? { "if-match": etag } : {}) },
  });
}

const MESSAGE_ID = /^<[!-;=?-~]+@[!-;=?-~]+>$/;
export function mime(input: { from: string; to: string; subject: string; text: string; inReplyTo?: string | null }): string {
  const enc = (s: string) => btoa(unescape(encodeURIComponent(s)));
  // A reply on the person's own thread (an invitation she answered): In-Reply-To and References. The Message-ID is an
  // outsider's header, so only one bare msg-id (<left@right>, no spaces, angle brackets or line breaks) is threaded;
  // anything else could add a header line, and the reply goes out unthreaded instead (audit B5, 28 Nov 2026).
  const id = input.inReplyTo && MESSAGE_ID.test(input.inReplyTo) ? input.inReplyTo : null;
  const thread = id ? [`In-Reply-To: ${id}`, `References: ${id}`] : [];
  return [
    `From: Sequoia Taylor <${input.from}>`, `To: ${input.to}`, `Subject: =?UTF-8?B?${enc(input.subject)}?=`, ...thread,
    `MIME-Version: 1.0`, `Content-Type: text/plain; charset="UTF-8"`, `Content-Transfer-Encoding: base64`, ``, enc(input.text),
  ].join("\r\n");
}

/**
 * Send one email she approved. Called ONLY from `sendApprovedEmail` (./run.ts) after her Send.
 */
export async function sendOne(env: Env, input: { from: string; to: string; subject: string; text: string; approval: SendApproval; command_id?: string; inReplyTo?: string | null; threadId?: string | null }): Promise<{ ok: true; messageId: string } | { ok: false; why: string }> {
  // THE AI LINE (mail/aiLine.mjs): every caller says who approved the words; unsaid is held.
  const noLine = aiLineProblem(input);
  if (noLine) return { ok: false, why: noLine };
  if (!mailboxAllowed(input.from)) return { ok: false, why: `${input.from} is not a mailbox Simone may send from` };
  const creds = serviceAccountFrom(env);
  if (!creds) return { ok: false, why: "the Google key is not on the Worker" };
  const tok = await mintComposeToken(creds, input.from, fetchImpl);
  if (!tok.ok) return { ok: false, why: `Google refused the sign-in (${tok.status})` };
  // The one door (mail/ownerDoor.ts): an email she asked Simone to send to HERSELF meets the required minimum.
  input = await throughOwnerDoor(env, input, { where: "an email Simone sends on her word", replyTo: input.from });
  const { inReplyTo, threadId, approval: _approval, ...mail } = input;
  const receipt = await stageSentMail(env, { ...mail, in_reply_to: inReplyTo ?? null, employee_id: "emp_chief" });
  const res = await fetchImpl(GMAIL_SEND, {
    method: "POST", headers: { authorization: `Bearer ${tok.token}`, "content-type": "application/json" },
    body: JSON.stringify(threadId ? { raw: b64url(mime(input)), threadId } : { raw: b64url(mime(input)) }),
  });
  if (!res.ok) { await receipt.failed(); return { ok: false, why: `Gmail refused it (${res.status})` }; }
  const j = (await res.json().catch(() => ({}))) as { id?: string };
  await receipt.accepted(String(j.id));
  return { ok: true, messageId: String(j.id ?? "") };
}

/*
 * ─── INVITATIONS (Simone's "Go?" card, 8 Nov 2026) ───────────────────────────────────────────
 * Three calendar hands, each used only from invitations/tap.ts after HER tap, and two reads the morning
 * duty uses. Same Workspace list, same delegation; spry.vc is never on the list, so never written.
 */

type AwaitingEvent = { id: string; uid: string | null; title: string; start: number; end: number | null; allDay: boolean; where: string | null; organizer: { name: string | null; email: string } | null };

/** The events in one events.list page that are still waiting for her answer (self attendee, needsAction). Pure. */
function awaitingFrom(items: Array<any>): AwaitingEvent[] {
  const events: AwaitingEvent[] = [];
  for (const e of items) {
    if (e.status === "cancelled") continue;
    const me = (e.attendees ?? []).find((a: any) => a.self);
    if (!me || me.responseStatus !== "needsAction" || me.organizer) continue;
    const allDay = !e.start?.dateTime;
    // An all-day event starts at her midnight (a fixed 06:00Z was 01:00 CDT in summer).
    const [ay, am, ad] = String(e.start?.date ?? "").split("-").map(Number) as [number, number, number];
    const start = allDay ? instantAt(CENTRAL, ay, am, ad) : Date.parse(e.start.dateTime);
    if (!Number.isFinite(start)) continue;
    const end = e.end?.dateTime ? Date.parse(e.end.dateTime) : null;
    events.push({
      id: String(e.id), uid: e.iCalUID ? String(e.iCalUID) : null, title: String(e.summary ?? "An event").slice(0, 140), start, end, allDay,
      where: e.location ? String(e.location).slice(0, 160) : null,
      organizer: e.organizer?.email ? { name: e.organizer.displayName ?? null, email: String(e.organizer.email).toLowerCase() } : null,
    });
  }
  return events;
}

/** Events on a Workspace calendar still waiting for her answer (self attendee, needsAction). */
export async function awaitingReply(env: Env, mailbox: string, from: number, to: number):
  Promise<{ ok: true; events: AwaitingEvent[] } | { ok: false; why: string }> {
  const cal = await calendarFor(env, mailbox);
  if (!cal.ok) return cal;
  const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "100" });
  const res = await fetchImpl(`${CALENDAR}/primary/events?${q}`, { headers: { authorization: `Bearer ${cal.token}` } });
  if (!res.ok) return { ok: false, why: `the calendar could not be read (${res.status})` };
  const j = (await res.json().catch(() => ({}))) as { items?: Array<any> };
  return { ok: true, events: awaitingFrom(j.items ?? []) };
}

/** Pages read per calendar: past this the read is refused rather than silently short (a missed invite is the worst answer). */
const CONNECTED_CALENDAR_PAGES = 6;

/**
 * A connected personal Google calendar (her own OAuth sign-in, calendar.readonly), READ ONLY: one GET per page of
 * `events.list` on the primary calendar, nothing else. Google cannot filter on her answer, so every page of the
 * window is read and `awaitingFrom` keeps only the needsAction ones. A page that fails, or a window with more than
 * six pages, is `ok: false` (unread), never "nothing waiting". The token comes from the caller; it is never logged.
 */
export async function connectedAwaitingReply(token: string, from: number, to: number, f: typeof fetch):
  Promise<{ ok: true; events: AwaitingEvent[] } | { ok: false; why: string }> {
  const events: AwaitingEvent[] = [];
  let pageToken = "";
  for (let page = 0; page < CONNECTED_CALENDAR_PAGES; page++) {
    const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250", ...(pageToken ? { pageToken } : {}) });
    let res: Response;
    try { res = await f(`${CALENDAR}/primary/events?${q}`, { method: "GET", headers: { authorization: `Bearer ${token}` }, redirect: "manual", signal: AbortSignal.timeout(15_000) }); }
    catch { return { ok: false, why: "the calendar did not answer" }; }
    if (!res.ok) {
      // Google's reason code only (accessNotConfigured, insufficientPermissions, rateLimitExceeded), never its message.
      const reason = ((await res.json().catch(() => null)) as { error?: { errors?: Array<{ reason?: unknown }> } } | null)?.error?.errors?.[0]?.reason;
      return { ok: false, why: `the calendar could not be read (${res.status}${typeof reason === "string" && /^\w{1,40}$/.test(reason) ? " " + reason : ""})` };
    }
    const j = await res.json().catch(() => null) as { items?: Array<any>; nextPageToken?: string } | null;
    if (!j || !Array.isArray(j.items)) return { ok: false, why: "the calendar answered with something Simone could not read" };
    events.push(...awaitingFrom(j.items));
    if (!j.nextPageToken) return { ok: true, events };
    pageToken = j.nextPageToken;
  }
  return { ok: false, why: "the calendar has more events in the next 60 days than Simone reads in one morning" };
}

/** Has she already answered the event with this UID on that calendar? status null = not on it. */
export async function selfAnswer(env: Env, mailbox: string, uid: string): Promise<{ ok: true; status: string | null; eventId: string | null } | { ok: false; why: string }> {
  const cal = await calendarFor(env, mailbox);
  if (!cal.ok) return cal;
  const res = await fetchImpl(`${CALENDAR}/primary/events?${new URLSearchParams({ iCalUID: uid, maxResults: "1" })}`, { headers: { authorization: `Bearer ${cal.token}` } });
  if (!res.ok) return { ok: false, why: `the calendar could not be read (${res.status})` };
  const e = (((await res.json().catch(() => ({}))) as { items?: any[] }).items ?? [])[0];
  if (!e) return { ok: true, status: null, eventId: null };
  const me = (e.attendees ?? []).find((a: any) => a.self);
  return { ok: true, status: me?.responseStatus ?? null, eventId: String(e.id) };
}

/** Her answer to a calendar invite: accepted or declined, sent to the organizer (sendUpdates=all). */
export async function answerInvite(env: Env, input: { mailbox: string; uid: string; response: "accepted" | "declined" }): Promise<{ ok: true } | { ok: false; why: string; notOnCalendar?: boolean }> {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return cal;
  const found = await fetchImpl(`${CALENDAR}/primary/events?${new URLSearchParams({ iCalUID: input.uid, maxResults: "1" })}`, { headers: { authorization: `Bearer ${cal.token}` } });
  if (!found.ok) return { ok: false, why: `the calendar could not be read (${found.status})` };
  const e = (((await found.json().catch(() => ({}))) as { items?: any[] }).items ?? [])[0];
  if (!e) return { ok: false, why: "the invite is not on that calendar", notOnCalendar: true };
  const attendees = (e.attendees ?? []).map((a: any) => (a.self ? { ...a, responseStatus: input.response } : a));
  const res = await fetchImpl(`${CALENDAR}/primary/events/${encodeURIComponent(e.id)}?sendUpdates=all`, {
    method: "PATCH", headers: { authorization: `Bearer ${cal.token}`, "content-type": "application/json" }, body: JSON.stringify({ attendees }),
  });
  return res.ok ? { ok: true } : { ok: false, why: `Google Calendar refused the answer (${res.status})` };
}

export type CalendarBlockPeriod =
  | { allDay: true; start: string; end: string }
  | { allDay: false; start: number; end: number | null };

export const OFFSET_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/;
const offsetTimestamp = (value: unknown): value is string => typeof value === "string" && OFFSET_TIMESTAMP.test(value);

export function dateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = Date.parse(value);
  return Number.isFinite(instant) && dayOf(instant, "UTC") === value;
}

/** A read window an agent may ask for: two offset timestamps, in order, at most 14 days. */
export function calendarReadWindow(from: unknown, to: unknown): { start: number; end: number } | null {
  if (!offsetTimestamp(from) || !offsetTimestamp(to)) return null;
  const start = Date.parse(from);
  const end = Date.parse(to);
  return Number.isFinite(start) && Number.isFinite(end) && end > start && end - start <= 14 * 86_400_000 ? { start, end } : null;
}

/** A new block from an agent's arguments: `date`/`through` (all day) or `at`/`minutes`, never before `after`. */
export function newBlockPeriod(args: Record<string, unknown>, after: number): CalendarBlockPeriod | null {
  const { at, minutes } = args;
  if ("date" in args || "through" in args) {
    const { date, through = date } = args;
    if (!dateOnly(date) || !dateOnly(through) || date < dayOf(after, OWNER_TZ) ||
        through < date || at !== undefined || minutes !== undefined) return null;
    const end = dayOf(Date.parse(through), "UTC", 1);
    return dateOnly(end) ? { allDay: true, start: date, end } : null;
  }
  if (!offsetTimestamp(at) || typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return null;
  const start = Date.parse(at);
  return Number.isFinite(start) && start > after ? { allDay: false, start, end: start + minutes * 60_000 } : null;
}

/** Put an event on her own calendar with no guests: nobody is emailed (sendUpdates=none). */
export async function putOnCalendar(env: Env, input: CalendarBlockPeriod & { mailbox: string; title: string; where: string | null; note: string; eventId?: string; mailWords?: boolean }):
  Promise<{ ok: true; eventId: string } | { ok: false; why: string }> {
  const cal = await calendarFor(env, input.mailbox);
  if (!cal.ok) return cal;
  const period = input.allDay
    ? { start: { date: input.start }, end: { date: input.end } }
    : {
        start: { dateTime: new Date(input.start).toISOString() },
        end: { dateTime: new Date(input.end && input.end > input.start ? input.end : input.start + 3_600_000).toISOString() },
      };
  const body = { summary: input.title, location: input.where ?? undefined, description: input.note, ...period,
    ...(input.mailWords ? { extendedProperties: { private: fromMail } } : {}) };
  const url = `${CALENDAR}/primary/events`;
  const headers = { authorization: `Bearer ${cal.token}`, "content-type": "application/json" };
  let res = await fetchImpl(`${url}?sendUpdates=none`, {
    method: "POST", headers, body: JSON.stringify({ ...body, id: input.eventId }),
  });
  const duplicateId = res.status === 409 ? input.eventId : undefined;
  if (duplicateId) res = await fetchImpl(`${url}/${encodeURIComponent(duplicateId)}`, { headers });
  if (!res.ok) return { ok: false, why: `Google Calendar refused the event (${res.status})` };
  const event = (await res.json().catch(() => null)) as {
    id?: string; status?: string; summary?: string; attendees?: unknown[]; attendeesOmitted?: boolean;
    start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string };
  } | null;
  if (typeof event?.id !== "string" || !event.id || (input.eventId && event.id !== input.eventId)) {
    return { ok: false, why: "Google Calendar did not confirm the event ID" };
  }
  if (input.eventId && (event.status !== "confirmed" || event.attendeesOmitted || event.attendees?.length || event.summary !== input.title ||
      (input.allDay
        ? event.start?.date !== period.start.date || event.end?.date !== period.end.date
        : Date.parse(event.start?.dateTime ?? "") !== input.start ||
          Date.parse(event.end?.dateTime ?? "") !== Date.parse(period.end.dateTime ?? "")))) {
    return { ok: false, why: "The saved calendar event does not match the requested block" };
  }
  return { ok: true, eventId: event.id };
}
