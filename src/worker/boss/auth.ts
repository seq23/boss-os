/**
 * The single gate between the internet and the whole system.
 *
 * Three things hold it shut. The passcode is compared without leaking a timing
 * signal; guessing is rate limited per network and across all of them, because an unlimited guessing
 * endpoint in front of one short secret is not a gate; and every session is
 * bound to a fingerprint of `SESSION_SECRET`, so rotating that secret really
 * does end every session the way the deployment notes say it does.
 *
 * Other people's guessing must not shut the owner out, so two callers do not queue behind it: scheduled
 * jobs sign in with their own long random key, and a phone or computer that signed in before carries a
 * signed mark. A right passcode alone never passes a full limit.
 */

import type { MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import type { Env, Vars } from "./env";
import { newId, sha256Hex } from "./lib/id";
import { AppError } from "./lib/http";

const COOKIE = "boss_session";
const TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days — this is your own phone

/** How many wrong passcodes one network gets, and how long the window lasts. */
export const MAX_UNLOCK_ATTEMPTS = 10;
export const UNLOCK_WINDOW_SECONDS = 15 * 60;
/** How many wrong passcodes every network gets between them in one window. */
export const MAX_UNLOCK_ATTEMPTS_ALL = 30;
/** How long a network that signed in is held only by its own count. */
export const KNOWN_NETWORK_SECONDS = TTL_SECONDS;
/** How long a phone or computer that signed in stays marked. A browser keeps a cookie 400 days at most. */
export const DEVICE_SECONDS = 60 * 60 * 24 * 365;
/** The shortest job key that is honoured: 32 random bytes written in base64url are 43 characters. */
export const MIN_JOB_KEY_LENGTH = 43;
const DEVICE_COOKIE = "boss_device";

/** Constant-time-ish compare so a wrong passcode leaks no timing signal. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * A short fingerprint of the signing secret, stored with every session.
 *
 * The secret itself never leaves this function. Rotating `SESSION_SECRET`
 * changes the fingerprint, every stored session stops matching, and the whole
 * fleet of sessions dies at once — which is the entire point of having a
 * rotatable secret and is what `DEPLOY.md` promises.
 */
export async function sessionFingerprint(env: Env): Promise<string> {
  return (await sha256Hex(`boss-os/session/v1:${env.SESSION_SECRET ?? ""}`)).slice(0, 32);
}

/*
 * THE GUESS LIMITS. Two counts, both in the database: one network's own, and every network's together,
 * so that spreading guesses over many addresses buys nothing. A try takes its place in the count BEFORE
 * the passcode is compared, in one statement, so tries sent at the same moment cannot share a place.
 *
 * A network that signed in within KNOWN_NETWORK_SECONDS is held only by its own count, so other
 * people's guessing does not shut the owner out of the places she normally signs in from. A marked
 * device is held only by a count of its own, on any network. A device already signed in never comes
 * here at all.
 *
 * If the counts cannot be read or saved, nobody new is signed in: the door never turns unlimited.
 */
const WINDOW_MS = UNLOCK_WINDOW_SECONDS * 1000;
const ALL = "all";

interface Slot {
  attempts: number;
  reset_at: number;
  known_until: number;
}

/** One network: an IPv4 address, or the /64 an IPv6 address sits in (the rest of it changes on its own). */
export function networkOf(caller: string): string {
  if (!caller.includes(":")) return caller;
  const [head, tail] = caller.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...gap, ...right].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

function waitWords(until: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000));
  return `Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}. Devices already signed in keep working.`;
}

/** One network's count, or one marked device's, is full. */
const locked = (until: number, now: number) =>
  new AppError(429, "Too many wrong passcodes", `${waitWords(until, now)} If this was not you, change the passcode.`);

const paused = (until: number, now: number) =>
  new AppError(
    429,
    "Sign-in is paused",
    `Too many wrong passcodes have come in from several places. ${waitWords(until, now)} It can take longer while they keep coming.`,
  );

/**
 * Takes one try from a count, or returns null when none is left. A refused try writes nothing, so it
 * never pushes the wait back. `slides`: every try restarts the clock (one network's count); otherwise
 * the window runs from its first try (the shared count), so it always frees itself on time.
 */
async function takeSlot(db: D1Database, bucket: string, cap: number, slides: boolean, now: number): Promise<Slot | null> {
  return db
    .prepare(
      `INSERT INTO boss_signin_guard (bucket, attempts, reset_at) VALUES (?1, 1, ?2)
       ON CONFLICT(bucket) DO UPDATE SET
         attempts = CASE WHEN reset_at <= ?3 THEN 1 ELSE attempts + 1 END,
         reset_at = CASE WHEN reset_at <= ?3 OR ?4 = 1 THEN ?2 ELSE reset_at END
       WHERE reset_at <= ?3 OR attempts < ?5
       RETURNING attempts, reset_at, known_until`,
    )
    .bind(bucket, now + WINDOW_MS, now, slides ? 1 : 0, cap)
    .first<Slot>();
}

/** Takes a try from this network's count and, unless it is a known network, from the shared one. */
async function takeTry(db: D1Database, net: string, now: number): Promise<{ shared: Slot | null }> {
  // Read first, so a try that is already refused costs one read and writes nothing.
  const { results } = await db
    .prepare(`SELECT bucket, attempts, reset_at, known_until FROM boss_signin_guard WHERE bucket IN (?1, ?2)`)
    .bind(net, ALL)
    .all<Slot & { bucket: string }>();
  const mine = results.find((r) => r.bucket === net);
  const all = results.find((r) => r.bucket === ALL);
  if (mine && mine.reset_at > now && mine.attempts >= MAX_UNLOCK_ATTEMPTS) throw locked(mine.reset_at, now);
  const known = Boolean(mine && mine.known_until > now);
  if (!known && all && all.reset_at > now && all.attempts >= MAX_UNLOCK_ATTEMPTS_ALL) throw paused(all.reset_at, now);

  // These two statements are the limit itself; the read above only spares the writes.
  if (!(await takeSlot(db, net, MAX_UNLOCK_ATTEMPTS, true, now))) throw locked(now + WINDOW_MS, now);
  if (known) return { shared: null };
  const shared = await takeSlot(db, ALL, MAX_UNLOCK_ATTEMPTS_ALL, false, now);
  if (!shared) {
    // The passcode was never compared, so this network's own count does not keep the try.
    await db.prepare(`UPDATE boss_signin_guard SET attempts = attempts - 1 WHERE bucket = ?1 AND attempts > 0`).bind(net).run();
    throw paused(all && all.reset_at > now ? all.reset_at : now + WINDOW_MS, now);
  }
  return { shared };
}

/** A marked device is held by its own count only: not its network's, which others may share, nor the shared one. */
async function takeDeviceTry(db: D1Database, bucket: string, now: number): Promise<void> {
  const mine = await db
    .prepare(`SELECT bucket, attempts, reset_at, known_until FROM boss_signin_guard WHERE bucket = ?1`)
    .bind(bucket)
    .first<Slot>();
  if (mine && mine.reset_at > now && mine.attempts >= MAX_UNLOCK_ATTEMPTS) throw locked(mine.reset_at, now);
  if (!(await takeSlot(db, bucket, MAX_UNLOCK_ATTEMPTS, true, now))) throw locked(now + WINDOW_MS, now);
}

/**
 * After the right passcode: the count this try came from starts again from nothing, the network is
 * remembered, and only the one try this sign-in took is handed back to the shared count. Other
 * people's guesses stay counted.
 */
async function signedIn(
  db: D1Database,
  buckets: { from: string; net: string },
  remember: boolean,
  shared: Slot | null,
  now: number,
): Promise<void> {
  await db.batch([
    db.prepare(`UPDATE boss_signin_guard SET attempts = 0 WHERE bucket = ?1`).bind(buckets.from),
    db
      .prepare(
        `INSERT INTO boss_signin_guard (bucket, known_until) VALUES (?1, ?2)
         ON CONFLICT(bucket) DO UPDATE SET known_until = ?2`,
      )
      .bind(buckets.net, remember ? now + KNOWN_NETWORK_SECONDS * 1000 : 0),
    db
      .prepare(`UPDATE boss_signin_guard SET attempts = attempts - 1 WHERE bucket = ?1 AND reset_at = ?2 AND attempts > 0`)
      .bind(ALL, shared?.reset_at ?? 0),
    db.prepare(`DELETE FROM boss_signin_guard WHERE reset_at <= ?1 AND known_until <= ?1`).bind(now),
  ]);
}

/** One line on Updates when the shared count fills, and no second one for a day however long it goes on. */
async function tellHerOnce(env: Env, now: number): Promise<void> {
  // Said only when it is true: without a job key a scheduled job waits with everyone else.
  const jobs = jobKeyOf(env)
    ? "Scheduled jobs that hold the job key are not affected."
    : "Scheduled jobs on a new network may be refused until it stops.";
  await env.DB
    .prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
       SELECT ?1, 'boss_signin', 'ops', 'Kendra', 'signin_paused', ?2, ?3, ?4, 0
        WHERE NOT EXISTS (SELECT 1 FROM boss_task_notices WHERE task_id = 'boss_signin' AND kind = 'signin_paused' AND created_at > ?5)`,
    )
    .bind(
      newId("tnt"),
      "Sign-in was paused after many wrong passcodes",
      `${MAX_UNLOCK_ATTEMPTS_ALL} wrong passcodes came in within ${UNLOCK_WINDOW_SECONDS / 60} minutes. New sign-ins wait; signed-in devices keep working.\n\n` +
        `Each wait is up to ${UNLOCK_WINDOW_SECONDS / 60} minutes, and the waits go on while the wrong tries keep coming. ` +
        `A phone, computer or network that signed in recently can still sign in. ${jobs} ` +
        `If you did not type these, change the passcode.`,
      now,
      now - 86_400_000,
    )
    .run();
}

/** Runs a step on the counts, turning a database that cannot answer into a refusal. */
async function counted<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.error(`signin_guard_failed: ${err instanceof Error ? err.message : String(err)}`);
    throw new AppError(503, "Sign-in is unavailable", "Wrong passcodes cannot be counted right now, so nobody new is let in. Try again in a few minutes.");
  }
}

/** The line on Updates, if this wrong try filled the shared count. The refusal stands either way. */
async function warnIfFull(env: Env, shared: Slot | null, now: number): Promise<void> {
  if (!shared || shared.attempts < MAX_UNLOCK_ATTEMPTS_ALL) return;
  await tellHerOnce(env, now).catch((err) => console.error(`signin_alert_failed: ${err instanceof Error ? err.message : String(err)}`));
}

/** The job key this Worker holds, or null when none is set or it is too short to go without a limit. */
function jobKeyOf(env: Env): string | null {
  const key = env.BOSS_JOB_KEY ?? "";
  if (key.length >= MIN_JOB_KEY_LENGTH) return key;
  if (key) console.error(`job_key_ignored: shorter than ${MIN_JOB_KEY_LENGTH} characters`);
  return null;
}

/** How a session was opened: jobs sign in with the job key, and some writes are only hers. */
export type OpenedBy = "passcode" | "job_key";

/** The one rule for what only she decides: a session opened with her passcode. No mark is refused too. */
export const openedByHer = (session: { by?: OpenedBy } | null | undefined) => session?.by === "passcode";
export const HERS_ONLY = {
  message: "Sign in with your passcode to do this",
  hint: "Lock Boss OS and unlock it with your passcode. A job key can only read here.",
};

async function openSession(env: Env, by: OpenedBy): Promise<string> {
  const token = newId("ses") + newId("k").slice(2);
  await env.SESSIONS.put(
    `session:${token}`,
    JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(env), by }),
    { expirationTtl: TTL_SECONDS },
  );
  return token;
}

/** What a caller sent. `device` is the id from a mark whose signature and date already held. */
export interface Attempt {
  passcode: string;
  jobKey: string;
  device: string | null;
}

export async function signIn(env: Env, attempt: Attempt, caller = "unknown"): Promise<{ token: string; device: string | null }> {
  if (!env.BOSS_PASSCODE) {
    throw new AppError(500, "No passcode is configured", "Set BOSS_PASSCODE in .dev.vars or as a Worker secret.");
  }

  // Keyed with the signing secret: a plain hash of an address can be worked back by trying every address.
  const net = `net:${(await sha256Hex(`boss-os/signin/v1:${env.SESSION_SECRET ?? ""}:${networkOf(caller)}`)).slice(0, 24)}`;
  const now = Date.now();

  // A job key is too long to guess, so it is compared before any count is read and needs none. A wrong
  // one is a wrong try like any other. Jobs send the passcode too: it is read only while no key is set.
  const jobKey = attempt.jobKey ? jobKeyOf(env) : null;
  if (jobKey) {
    if (safeEqual(await sha256Hex(attempt.jobKey), await sha256Hex(jobKey))) {
      return { token: await openSession(env, "job_key"), device: null };
    }
    const { shared } = await counted(() => takeTry(env.DB, net, now));
    await warnIfFull(env, shared, now);
    throw new AppError(401, "That job key does not match", "Set the same BOSS_JOB_KEY for the job and the Worker.");
  }

  const device = attempt.device ? `dev:${attempt.device}` : null;
  let shared: Slot | null = null;
  if (device) await counted(() => takeDeviceTry(env.DB, device, now));
  else ({ shared } = await counted(() => takeTry(env.DB, net, now)));

  if (!safeEqual(attempt.passcode, env.BOSS_PASSCODE)) {
    await warnIfFull(env, shared, now);
    throw new AppError(401, "That passcode does not match");
  }

  // A caller with no address is not a network that can be remembered.
  await counted(() => signedIn(env.DB, { from: device ?? net, net }, caller !== "unknown", shared, now));

  // The same device keeps its id, so signing in again never gives it a second count of its own.
  return { token: await openSession(env, "passcode"), device: env.SESSION_SECRET ? (attempt.device ?? newId("dev")) : null };
}

/*
 * THE DEVICE MARK: a cookie naming a phone or computer that signed in, with the day it stops counting.
 * Signed with the signing secret AND the passcode, so changing either one clears every mark. Locking
 * one device does not clear its mark.
 */
const deviceSecret = (env: Env) => `boss-os/device/v1:${env.SESSION_SECRET}:${env.BOSS_PASSCODE}`;

/** The id in a mark that is signed by us and still in date, else null. */
export async function readDevice(c: any, env: Env): Promise<string | null> {
  if (!env.SESSION_SECRET) return null;
  const value = await getSignedCookie(c, deviceSecret(env), DEVICE_COOKIE);
  if (!value) return null;
  const [id, until] = value.split(".");
  return id && Number(until) > Date.now() ? id : null;
}

export async function setDeviceCookie(c: any, env: Env, id: string) {
  await setSignedCookie(c, DEVICE_COOKIE, `${id}.${Date.now() + DEVICE_SECONDS * 1000}`, deviceSecret(env), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: DEVICE_SECONDS,
  });
}

export function setSessionCookie(c: any, token: string) {
  const https = new URL(c.req.url).protocol === "https:";
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: https,
    sameSite: "Lax",
    path: "/",
    maxAge: TTL_SECONDS,
  });
}

export async function signOut(c: any, env: Env) {
  const token = getCookie(c, COOKIE);
  if (token) await env.SESSIONS.delete(`session:${token}`);
  deleteCookie(c, COOKIE, { path: "/" });
}

/**
 * Reads a session token and returns the session it names, or null.
 *
 * A stored session whose fingerprint does not match the current
 * `SESSION_SECRET` is not a session: the secret it was issued under has been
 * rotated away, and the record left in KV is a leftover, not an authorisation.
 */
export async function readSession(
  env: Env,
  token: string | undefined,
): Promise<{ id: string; issuedAt: number; by?: OpenedBy } | null> {
  if (!token) return null;
  const raw = await env.SESSIONS.get(`session:${token}`);
  if (!raw) return null;

  let parsed: { id: string; issuedAt: number; fp?: string; by?: OpenedBy };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (parsed.fp !== (await sessionFingerprint(env))) {
    // Rotated out from under this session. Clear the leftover so a rotation
    // actually shrinks what is stored rather than leaving dead keys behind.
    await env.SESSIONS.delete(`session:${token}`);
    return null;
  }
  return { id: parsed.id, issuedAt: parsed.issuedAt, by: parsed.by };
}

/** Gate for every /api route except /api/auth/*. */
export const requireSession: MiddlewareHandler<{ Bindings: Env; Variables: Vars }> = async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!token) throw new AppError(401, "Locked");
  const session = await readSession(c.env, token);
  if (!session) throw new AppError(401, "Session expired");
  c.set("session", session);
  await next();
};
