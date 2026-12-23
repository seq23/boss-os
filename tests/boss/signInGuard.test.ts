import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../../src/worker/boss/index";
import {
  KNOWN_NETWORK_SECONDS,
  MAX_UNLOCK_ATTEMPTS,
  MAX_UNLOCK_ATTEMPTS_ALL,
  UNLOCK_WINDOW_SECONDS,
  networkOf,
} from "../../src/worker/boss/auth";
import { readUpdates } from "../../src/worker/boss/routes/taskNotices";
import { sha256Hex } from "../../src/worker/boss/lib/id";

/*
 * The limit across every network (23 Dec 2026). The one-network limit is pinned in hardening.test.ts.
 * Every address below is from a range set aside for documentation.
 */

const WINDOW_MS = UNLOCK_WINDOW_SECONDS * 1000;
const START = Date.UTC(2026, 11, 23, 4, 0, 0);

async function send(path: string, init: RequestInit, bindings: unknown = env) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, init), bindings as never, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function unlock(passcode: string, headers: Record<string, string>, bindings: unknown = env) {
  const res = await send(
    "/api/auth/unlock",
    { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ passcode }) },
    bindings,
  );
  const body = await res.json<{ error?: string; hint?: string }>();
  return { status: res.status, body, cookie: res.headers.get("set-cookie") };
}

const from = (ip: string) => ({ "cf-connecting-ip": ip });
const stranger = (i: number) => from(`198.51.100.${i}`);
const right = () => env.BOSS_PASSCODE!;

/** Fills the shared count with one wrong guess from each of `count` different networks. */
async function spread(count: number, first = 1) {
  const statuses: number[] = [];
  for (let i = first; i < first + count; i++) statuses.push((await unlock("wrong-guess", stranger(i))).status);
  return statuses;
}

const rows = async () => (await env.DB.prepare(`SELECT * FROM boss_signin_guard`).all()).results;
const notices = async () =>
  (await env.DB.prepare(`SELECT * FROM boss_task_notices WHERE kind = 'signin_paused'`).all<Record<string, unknown>>()).results;

/** The same database, except that any statement matching `what` cannot run. */
function dbFailingOn(what: RegExp) {
  return {
    ...env,
    DB: {
      prepare: (sql: string) => {
        if (what.test(sql)) throw new Error("D1_ERROR: test says the database is not answering");
        return env.DB.prepare(sql);
      },
      batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements),
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sign-in: one limit across every network", () => {
  it("stops guesses that are spread over many networks, and says how long to wait", async () => {
    expect(await spread(MAX_UNLOCK_ATTEMPTS_ALL)).toEqual(Array(MAX_UNLOCK_ATTEMPTS_ALL).fill(401));

    const next = await unlock("wrong-guess", stranger(200));
    expect(next.status).toBe(429);
    expect(next.body.error).toBe("Sign-in is paused");
    expect(next.body.hint).toContain("Try again in 15 minutes. Devices already signed in keep working.");

    // The right passcode from a network never seen before waits too.
    const owner = await unlock(right(), stranger(201));
    expect(owner.status).toBe(429);
    expect(owner.cookie).toBeNull();
  });

  it("holds the limit when the guesses arrive at the same moment", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => unlock("wrong-guess", stranger(i + 1))));
    expect(results.filter((r) => r.status === 401)).toHaveLength(MAX_UNLOCK_ATTEMPTS_ALL);
    expect(results.filter((r) => r.status === 429)).toHaveLength(50 - MAX_UNLOCK_ATTEMPTS_ALL);
    // A try the shared limit turned away was never compared, so no network's own count keeps it.
    const kept = (await rows()).filter((r) => r.bucket !== "all").reduce((n, r) => n + Number(r.attempts), 0);
    expect(kept).toBe(MAX_UNLOCK_ATTEMPTS_ALL);
  });

  it("keeps no address in the counts, and clears counts that have run out", async () => {
    await spread(5);
    for (const row of await rows()) expect(row.bucket).toMatch(/^(all|net:[0-9a-f]{24})$/);
    // Nor a hash that anyone could rebuild from an address alone.
    const plain = `net:${(await sha256Hex("198.51.100.1")).slice(0, 24)}`;
    expect((await rows()).map((r) => r.bucket)).not.toContain(plain);

    vi.setSystemTime(START + WINDOW_MS);
    expect((await unlock(right(), stranger(100))).status).toBe(200);
    // What is left: the network that just signed in, and the shared count.
    expect(await rows()).toHaveLength(2);
  });

  it("holds one network's limit when its guesses arrive at the same moment", async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => unlock("wrong-guess", stranger(1))));
    expect(results.filter((r) => r.status === 401)).toHaveLength(MAX_UNLOCK_ATTEMPTS);
    expect(results.filter((r) => r.status === 429)).toHaveLength(25 - MAX_UNLOCK_ATTEMPTS);
    // What was refused on the network's own count never touched the shared one.
    expect((await rows()).find((r) => r.bucket === "all")?.attempts).toBe(MAX_UNLOCK_ATTEMPTS);
  });

  it("reads only the address Cloudflare sets, not one the caller writes", async () => {
    const statuses: number[] = [];
    for (let i = 0; i <= MAX_UNLOCK_ATTEMPTS; i++) {
      const headers = { ...stranger(1), "x-forwarded-for": `192.0.2.${i + 1}`, "x-real-ip": `192.0.2.${i + 101}` };
      statuses.push((await unlock("wrong-guess", headers)).status);
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it("counts the addresses inside one IPv6 /64 as one network", async () => {
    expect(networkOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(networkOf("2001:0db8:0001:0002::1"));
    expect(networkOf("2001:db8::1")).not.toBe(networkOf("2001:db8:0:1::1"));
    expect(networkOf("198.51.100.7")).toBe("198.51.100.7");

    for (let i = 1; i <= MAX_UNLOCK_ATTEMPTS; i++) await unlock("wrong-guess", from(`2001:db8:1:2::${i}`));
    expect((await unlock("wrong-guess", from("2001:db8:1:2:ffff::9"))).status).toBe(429);
    expect((await unlock("wrong-guess", from("2001:db8:1:3::9"))).status).toBe(401);
  });

  it("frees itself on time, however much is tried while it waits", async () => {
    // The wait runs from the first wrong try, not the last.
    await spread(MAX_UNLOCK_ATTEMPTS_ALL - 1);
    vi.setSystemTime(START + 5 * 60_000);
    await spread(1, 90);

    vi.setSystemTime(START + 10 * 60_000);
    const waiting = await unlock("wrong-guess", stranger(100));
    expect(waiting.status).toBe(429);
    expect(waiting.body.hint).toContain("Try again in 5 minutes.");

    vi.setSystemTime(START + WINDOW_MS - 1);
    const almost = await unlock(right(), stranger(101));
    expect(almost.status).toBe(429);
    expect(almost.body.hint).toContain("Try again in 1 minute.");

    vi.setSystemTime(START + WINDOW_MS);
    expect((await unlock(right(), stranger(101))).status).toBe(200);
  });

  it("frees one network fifteen minutes after its last counted guess", async () => {
    for (let i = 0; i < MAX_UNLOCK_ATTEMPTS - 1; i++) await unlock("wrong-guess", stranger(1));
    vi.setSystemTime(START + 5 * 60_000);
    await unlock("wrong-guess", stranger(1));

    vi.setSystemTime(START + 5 * 60_000 + WINDOW_MS - 1);
    expect((await unlock(right(), stranger(1))).status).toBe(429);
    vi.setSystemTime(START + 5 * 60_000 + WINDOW_MS);
    expect((await unlock(right(), stranger(1))).status).toBe(200);
  });

  it("keeps a signed-in device working, and lets a network she signed in from sign in again", async () => {
    const home = from("203.0.113.5");
    const signedIn = await unlock(right(), home);
    const cookie = /boss_session=[^;]+/.exec(signedIn.cookie ?? "")![0];

    await spread(MAX_UNLOCK_ATTEMPTS_ALL);
    expect((await unlock("wrong-guess", stranger(100))).status).toBe(429);

    expect((await send("/api/system/status", { headers: { cookie } })).status).toBe(200);
    expect((await unlock("typo", home)).status).toBe(401);
    expect((await unlock(right(), home)).status).toBe(200);

    // It is still held by its own count.
    for (let i = 0; i < MAX_UNLOCK_ATTEMPTS; i++) await unlock("wrong-guess", home);
    expect((await unlock(right(), home)).status).toBe(429);
  });

  it("forgets a known network after thirty days, and never remembers a caller with no address", async () => {
    const home = from("203.0.113.5");
    await unlock(right(), home);
    await unlock(right(), {});

    vi.setSystemTime(START + KNOWN_NETWORK_SECONDS * 1000 - WINDOW_MS);
    await spread(MAX_UNLOCK_ATTEMPTS_ALL);
    expect((await unlock(right(), {})).status).toBe(429);

    vi.setSystemTime(START + KNOWN_NETWORK_SECONDS * 1000);
    await spread(MAX_UNLOCK_ATTEMPTS_ALL, 100);
    expect((await unlock(right(), home)).status).toBe(429);
  });

  it("does not let the right passcode wipe other people's guesses", async () => {
    await spread(MAX_UNLOCK_ATTEMPTS_ALL - 1);
    expect((await unlock(right(), stranger(100))).status).toBe(200);
    expect((await rows()).find((r) => r.bucket === "all")?.attempts).toBe(MAX_UNLOCK_ATTEMPTS_ALL - 1);

    expect((await unlock("wrong-guess", stranger(101))).status).toBe(401);
    expect((await unlock("wrong-guess", stranger(102))).status).toBe(429);
  });

  it("writes nothing for a try that is already refused", async () => {
    await spread(MAX_UNLOCK_ATTEMPTS_ALL);
    const before = await rows();
    for (let i = 0; i < 10; i++) await unlock("wrong-guess", stranger(100 + i));
    expect(await rows()).toEqual(before);
  });
});

describe("sign-in: she is told once", () => {
  it("puts one line on Updates, and no second one for a day", async () => {
    await spread(MAX_UNLOCK_ATTEMPTS_ALL - 1);
    expect(await notices()).toHaveLength(0);
    await spread(1, 100);
    expect(await notices()).toHaveLength(1);
    await spread(5, 110);

    vi.setSystemTime(START + WINDOW_MS);
    await spread(MAX_UNLOCK_ATTEMPTS_ALL, 120);
    expect(await notices()).toHaveLength(1);

    const notice = (await notices())[0]!;
    expect(notice.needs_her).toBe(0);
    const page = await readUpdates(env.DB);
    const line = page.rows.find((r) => r.kind === "signin_paused")!;
    expect(line.title).toBe("Sign-in was paused after many wrong passcodes");
    expect(line.line).toContain("30 wrong passcodes came in within 15 minutes.");
    expect(line.line.endsWith("keep working.")).toBe(true);
    const words = `${notice.subject}\n${notice.body}`;
    for (const secret of ["wrong-guess", right(), "198.51.100", "net:"]) expect(words).not.toContain(secret);

    vi.setSystemTime(START + 86_400_000 + WINDOW_MS);
    await spread(MAX_UNLOCK_ATTEMPTS_ALL, 160);
    expect(await notices()).toHaveLength(2);
  });

  it("refuses the guess the same way when the line cannot be written", async () => {
    await spread(MAX_UNLOCK_ATTEMPTS_ALL - 1);
    const last = await unlock("wrong-guess", stranger(100), dbFailingOn(/boss_task_notices/));
    expect(last.status).toBe(401);
    expect((await unlock("wrong-guess", stranger(101))).status).toBe(429);
  });
});

describe("sign-in: when the count cannot be kept, nobody new gets in", () => {
  const sessions = async () => (await env.SESSIONS.list({ prefix: "session:" })).keys.length;

  it.each([
    ["read", /SELECT bucket/],
    ["counted", /INSERT INTO boss_signin_guard/],
    ["saved after the right passcode", /known_until = \?2/],
  ])("refuses when it cannot be %s", async (_step, statement) => {
    const before = await sessions();
    const res = await unlock(right(), stranger(1), dbFailingOn(statement));
    expect(res.status).toBe(503);
    expect(res.body.error).toBe("Sign-in is unavailable");
    expect(res.cookie).toBeNull();
    expect(await sessions()).toBe(before);
  });

  it("records its own migration", async () => {
    const row = await env.DB.prepare(`SELECT 1 AS n FROM schema_version WHERE migration = '0430_boss_signin_guard'`).first();
    expect(row).toBeTruthy();
  });
});
