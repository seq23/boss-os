/**
 * The single gate between the internet and the whole system.
 *
 * Three things hold it shut. The passcode is compared without leaking a timing
 * signal; guessing is rate limited per network and across all of them, because an unlimited guessing
 * endpoint in front of one short secret is not a gate; and every session is
 * bound to a fingerprint of `SESSION_SECRET`, so rotating that secret really
 * does end every session the way the deployment notes say it does.
 */

import type { MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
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

/** Constant-time-ish compare so a wrong passcode leaks no timing signal. */
function safeEqual(a: string, b: string): boolean {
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
 * people's guessing does not shut the owner out of the places she normally signs in from. A device
 * already signed in never comes here at all.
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

const lockedNetwork = (until: number, now: number) =>
  new AppError(429, "Too many wrong passcodes", `${waitWords(until, now)} If this was not you, change the passcode.`);

const paused = (until: number, now: number) =>
  new AppError(429, "Sign-in is paused", `Too many wrong passcodes have come in from several places. ${waitWords(until, now)}`);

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
  if (mine && mine.reset_at > now && mine.attempts >= MAX_UNLOCK_ATTEMPTS) throw lockedNetwork(mine.reset_at, now);
  const known = Boolean(mine && mine.known_until > now);
  if (!known && all && all.reset_at > now && all.attempts >= MAX_UNLOCK_ATTEMPTS_ALL) throw paused(all.reset_at, now);

  // These two statements are the limit itself; the read above only spares the writes.
  if (!(await takeSlot(db, net, MAX_UNLOCK_ATTEMPTS, true, now))) throw lockedNetwork(now + WINDOW_MS, now);
  if (known) return { shared: null };
  const shared = await takeSlot(db, ALL, MAX_UNLOCK_ATTEMPTS_ALL, false, now);
  if (!shared) {
    // The passcode was never compared, so this network's own count does not keep the try.
    await db.prepare(`UPDATE boss_signin_guard SET attempts = attempts - 1 WHERE bucket = ?1 AND attempts > 0`).bind(net).run();
    throw paused(all && all.reset_at > now ? all.reset_at : now + WINDOW_MS, now);
  }
  return { shared };
}

/**
 * After the right passcode: this network starts again from nothing and is remembered, and only the one
 * try this sign-in took is handed back to the shared count. Other people's guesses stay counted.
 */
async function signedIn(db: D1Database, net: string, remember: boolean, shared: Slot | null, now: number): Promise<void> {
  await db.batch([
    db
      .prepare(`UPDATE boss_signin_guard SET attempts = 0, known_until = ?2 WHERE bucket = ?1`)
      .bind(net, remember ? now + KNOWN_NETWORK_SECONDS * 1000 : 0),
    db
      .prepare(`UPDATE boss_signin_guard SET attempts = attempts - 1 WHERE bucket = ?1 AND reset_at = ?2 AND attempts > 0`)
      .bind(ALL, shared?.reset_at ?? 0),
    db.prepare(`DELETE FROM boss_signin_guard WHERE reset_at <= ?1 AND known_until <= ?1`).bind(now),
  ]);
}

/** One line on Updates when the shared count fills, and no second one for a day however long it goes on. */
async function tellHerOnce(db: D1Database, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
       SELECT ?1, 'boss_signin', 'ops', 'Kendra', 'signin_paused', ?2, ?3, ?4, 0
        WHERE NOT EXISTS (SELECT 1 FROM boss_task_notices WHERE task_id = 'boss_signin' AND kind = 'signin_paused' AND created_at > ?5)`,
    )
    .bind(
      newId("tnt"),
      "Sign-in was paused after many wrong passcodes",
      `${MAX_UNLOCK_ATTEMPTS_ALL} wrong passcodes came in within ${UNLOCK_WINDOW_SECONDS / 60} minutes. New sign-ins wait; signed-in devices keep working.\n\n` +
        `It clears by itself. A network you signed in from in the last ${KNOWN_NETWORK_SECONDS / 86_400} days can still sign in. ` +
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

export async function signIn(env: Env, passcode: string, caller = "unknown"): Promise<string> {
  if (!env.BOSS_PASSCODE) {
    throw new AppError(500, "No passcode is configured", "Set BOSS_PASSCODE in .dev.vars or as a Worker secret.");
  }

  // Keyed with the signing secret: a plain hash of an address can be worked back by trying every address.
  const net = `net:${(await sha256Hex(`boss-os/signin/v1:${env.SESSION_SECRET ?? ""}:${networkOf(caller)}`)).slice(0, 24)}`;
  const now = Date.now();
  const { shared } = await counted(() => takeTry(env.DB, net, now));

  if (!safeEqual(passcode, env.BOSS_PASSCODE)) {
    if (shared && shared.attempts >= MAX_UNLOCK_ATTEMPTS_ALL) {
      // The refusal stands whether or not the line can be written.
      await tellHerOnce(env.DB, now).catch((err) => console.error(`signin_alert_failed: ${err instanceof Error ? err.message : String(err)}`));
    }
    throw new AppError(401, "That passcode does not match");
  }

  // A caller with no address is not a network that can be remembered.
  await counted(() => signedIn(env.DB, net, caller !== "unknown", shared, now));

  const token = newId("ses") + newId("k").slice(2);
  await env.SESSIONS.put(
    `session:${token}`,
    JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(env) }),
    { expirationTtl: TTL_SECONDS },
  );
  return token;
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
): Promise<{ id: string; issuedAt: number } | null> {
  if (!token) return null;
  const raw = await env.SESSIONS.get(`session:${token}`);
  if (!raw) return null;

  let parsed: { id: string; issuedAt: number; fp?: string };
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
  return { id: parsed.id, issuedAt: parsed.issuedAt };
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
