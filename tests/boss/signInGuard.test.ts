import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../../src/worker/boss/index";
import {
  DEVICE_SECONDS,
  KNOWN_NETWORK_SECONDS,
  MAX_UNLOCK_ATTEMPTS,
  MAX_UNLOCK_ATTEMPTS_ALL,
  MIN_JOB_KEY_LENGTH,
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

const JOB_KEY = "test-only-job-key-".padEnd(MIN_JOB_KEY_LENGTH, "x");
const withJobKey = (key = JOB_KEY) => ({ ...env, BOSS_JOB_KEY: key });

/** A sign-in with any body and cookie, as a job or as a phone sends it. */
async function knock(body: Record<string, string>, headers: Record<string, string>, bindings: unknown = env) {
  const res = await send(
    "/api/auth/unlock",
    { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) },
    bindings,
  );
  const cookies = res.headers.get("set-cookie") ?? "";
  return {
    status: res.status,
    body: await res.json<{ error?: string; hint?: string }>(),
    session: /boss_session=[^;]+/.exec(cookies)?.[0] ?? null,
    device: /boss_device=[^;]+/.exec(cookies)?.[0] ?? null,
    cookies,
  };
}

/** What a phone or computer keeps after signing in from `ip`. */
async function markFrom(ip: string, bindings: unknown = env) {
  return (await knock({ passcode: right() }, from(ip), bindings)).device!;
}

const signed = (ip: string, cookie: string) => ({ ...from(ip), cookie });
const sharedCount = async () => Number((await rows()).find((r) => r.bucket === "all")?.attempts ?? 0);

describe("sign-in: scheduled jobs have their own key", () => {
  it("lets the job key in from a new network while the shared count is full, and counts nothing", async () => {
    await spread(MAX_UNLOCK_ATTEMPTS_ALL);
    const before = await rows();

    const job = await knock({ passcode: right(), jobKey: JOB_KEY }, stranger(100), withJobKey());
    expect(job.status).toBe(200);
    expect(job.device).toBeNull();
    expect((await send("/api/system/status", { headers: { cookie: job.session! } }, withJobKey())).status).toBe(200);
    // The key is what let it in, not the passcode sent beside it.
    expect((await knock({ passcode: "not-it", jobKey: JOB_KEY }, stranger(101), withJobKey())).status).toBe(200);
    expect(await rows()).toEqual(before);
  });

  it("refuses a wrong job key, counts it like any wrong try, and never falls back to the passcode", async () => {
    const wrongKey = "w".repeat(MIN_JOB_KEY_LENGTH);
    const first = await knock({ passcode: right(), jobKey: wrongKey }, stranger(1), withJobKey());
    expect(first.status).toBe(401);
    expect(first.body.error).toBe("That job key does not match");
    expect(first.session).toBeNull();
    expect(await sharedCount()).toBe(1);

    for (let i = 1; i < MAX_UNLOCK_ATTEMPTS; i++) await knock({ passcode: "", jobKey: wrongKey }, stranger(1), withJobKey());
    expect((await knock({ passcode: right(), jobKey: wrongKey }, stranger(1), withJobKey())).status).toBe(429);
    expect(await sharedCount()).toBe(MAX_UNLOCK_ATTEMPTS);
  });

  it("says jobs are not affected when wrong job keys fill the count and a key is set", async () => {
    for (let i = 1; i <= MAX_UNLOCK_ATTEMPTS_ALL; i++) await knock({ jobKey: "w".repeat(50) }, stranger(i), withJobKey());
    const [notice] = await notices();
    expect(notice!.body).toContain("Scheduled jobs that hold the job key are not affected.");
    expect(`${notice!.body}`).not.toContain(JOB_KEY);
    expect(`${notice!.body}`).not.toContain("clears by itself");
  });

  it("says jobs may be refused while no key is set", async () => {
    await spread(MAX_UNLOCK_ATTEMPTS_ALL);
    const [notice] = await notices();
    expect(notice!.body).toContain("Scheduled jobs on a new network may be refused until it stops.");
    expect(notice!.body).not.toContain("not affected");
  });

  it.each([
    ["no key is set", () => env, "anything-at-all"],
    ["the key set is too short", () => withJobKey("short-key"), "short-key"],
  ])("reads the passcode as before when %s", async (_why, bindings, sent) => {
    expect((await knock({ passcode: "not-it", jobKey: sent }, stranger(1), bindings())).status).toBe(401);
    expect((await knock({ passcode: right(), jobKey: sent }, stranger(1), bindings())).status).toBe(200);
    await spread(MAX_UNLOCK_ATTEMPTS_ALL, 2);
    expect((await knock({ passcode: right(), jobKey: sent }, stranger(100), bindings())).status).toBe(429);
  });

  it("still lets the job key in when the counts cannot be read", async () => {
    const broken = { ...dbFailingOn(/boss_signin_guard/), BOSS_JOB_KEY: JOB_KEY };
    expect((await knock({ passcode: right(), jobKey: JOB_KEY }, stranger(1), broken)).status).toBe(200);
    expect((await knock({ passcode: right() }, stranger(1), broken)).status).toBe(503);
  });
});

describe("sign-in: a device that signed in before", () => {
  it("is marked with a signed cookie that lasts a year and that scripts on the page cannot read", async () => {
    const first = await knock({ passcode: right() }, from("203.0.113.5"));
    const mark = first.cookies.slice(first.cookies.indexOf("boss_device="));
    expect(mark).toContain(`Max-Age=${DEVICE_SECONDS}`);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(mark).toContain(flag);
    expect(mark).not.toContain(right());
  });

  it("gets in from a new network while the shared count is full", async () => {
    const phone = await markFrom("203.0.113.5");
    await spread(MAX_UNLOCK_ATTEMPTS_ALL);
    expect((await knock({ passcode: right() }, stranger(100))).status).toBe(429);
    expect((await knock({ passcode: right() }, signed("198.51.100.100", phone))).status).toBe(200);
    // And from the network it has just been on, without the mark, as a network that signed in.
    expect((await knock({ passcode: right() }, stranger(100))).status).toBe(200);
  });

  it("is held to ten wrong tries of its own, wherever it is, and no other count moves", async () => {
    const phone = await markFrom("203.0.113.5");
    for (let i = 1; i <= MAX_UNLOCK_ATTEMPTS; i++) {
      expect((await knock({ passcode: "typo" }, signed(`198.51.100.${i}`, phone))).status).toBe(401);
    }
    const shut = await knock({ passcode: right() }, signed("198.51.100.60", phone));
    expect(shut.status).toBe(429);
    expect(shut.body.error).toBe("Too many wrong passcodes");
    expect(await sharedCount()).toBe(0);
    expect((await knock({ passcode: right() }, stranger(60))).status).toBe(200);

    vi.setSystemTime(START + WINDOW_MS);
    expect((await knock({ passcode: right() }, signed("198.51.100.60", phone))).status).toBe(200);
  });

  it("is not shut out by someone who shares its network and uses up that network's tries", async () => {
    const phone = await markFrom("203.0.113.5");
    for (let i = 0; i < MAX_UNLOCK_ATTEMPTS; i++) await unlock("wrong-guess", stranger(1));
    expect((await knock({ passcode: right() }, stranger(1))).status).toBe(429);
    expect((await knock({ passcode: right() }, signed("198.51.100.1", phone))).status).toBe(200);
  });

  it("is treated as any stranger when its mark is forged, or signed under another secret or passcode", async () => {
    const phone = await markFrom("203.0.113.5");
    const otherSecret = await markFrom("203.0.113.6", { ...env, SESSION_SECRET: "another-secret" });
    const otherPasscode = await markFrom("203.0.113.7", { ...env, BOSS_PASSCODE: "test-passcode", SESSION_SECRET: "" });
    expect(otherPasscode).toBeNull();
    const beforeChange = await knock({ passcode: "old-passcode" }, from("203.0.113.8"), { ...env, BOSS_PASSCODE: "old-passcode" });
    await spread(MAX_UNLOCK_ATTEMPTS_ALL);

    const forged = [
      "boss_device=dev_made_up",
      `boss_device=dev_made_up.${START * 2}`,
      phone.replace(/dev_./, "dev_~"),
      otherSecret,
      beforeChange.device!,
    ];
    for (const [i, cookie] of forged.entries()) {
      expect((await knock({ passcode: right() }, signed(`198.51.100.${100 + i}`, cookie))).status, cookie).toBe(429);
    }
  });

  it("stops counting a mark after a year", async () => {
    const phone = await markFrom("203.0.113.5");

    vi.setSystemTime(START + DEVICE_SECONDS * 1000 - 1);
    await spread(MAX_UNLOCK_ATTEMPTS_ALL);
    expect((await knock({ passcode: right() }, signed("198.51.100.100", phone))).status).toBe(200);

    vi.setSystemTime(START + DEVICE_SECONDS * 1000);
    expect((await knock({ passcode: right() }, signed("198.51.100.101", phone))).status).toBe(429);
  });

  it("keeps one id however often it signs in, and locking does not clear the mark", async () => {
    const phone = await markFrom("203.0.113.5");
    const again = await knock({ passcode: right() }, signed("203.0.113.5", phone));
    const id = (cookie: string) => cookie.split("=")[1]!.split(".")[0];
    expect(id(again.device!)).toBe(id(phone));

    const locked = await send("/api/auth/lock", { method: "POST", headers: { cookie: `${again.session}; ${again.device}` } });
    expect(locked.headers.get("set-cookie")).toContain("boss_session=;");
    expect(locked.headers.get("set-cookie")).not.toContain("boss_device");
  });

  it("is refused like everyone else when the counts cannot be kept", async () => {
    const phone = await markFrom("203.0.113.5");
    for (const statement of [/SELECT bucket/, /INSERT INTO boss_signin_guard/, /known_until = \?2/]) {
      const res = await knock({ passcode: right() }, signed("198.51.100.1", phone), dbFailingOn(statement));
      expect(res.status, String(statement)).toBe(503);
      expect(res.session).toBeNull();
    }
  });
});

describe("sign-in: a burst while wrong tries are counted", () => {
  it("lets in all twelve correct sign-ins that come from known devices or the job key", async () => {
    const devices: string[] = [];
    for (let i = 1; i <= 6; i++) devices.push(await markFrom(`203.0.113.${i}`, withJobKey()));
    for (let i = 1; i <= 25; i++) await knock({ passcode: "wrong-guess" }, stranger(i), withJobKey());

    const results = await Promise.all([
      ...devices.map((cookie, i) => knock({ passcode: right() }, signed(`198.51.100.${100 + i}`, cookie), withJobKey())),
      ...devices.map((_, i) => knock({ passcode: right(), jobKey: JOB_KEY }, stranger(200 + i), withJobKey())),
    ]);
    expect(results.map((r) => r.status)).toEqual(Array(12).fill(200));
    expect(await sharedCount()).toBe(25);
  });
});
