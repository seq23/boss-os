/**
 * THE WEST PEEK TECH DOOR (26 Dec 2026). Wren's and Walker's faults reach Simone here. HOW IT BREAKS, each proven on
 * the real route and the real D1:
 *   - called from the public internet, with a session, or with another system's token: 401, nothing filed;
 *   - a request carrying a person, an address, a secret, an unknown field, a repo off the list or too many bytes: 400;
 *   - the same id twice is one task; the same id with other words is refused; two at once never pass the daily cap;
 *   - until the narrow repair turn exists, no turn of Simone's takes one: it waits QUEUED;
 *   - a run that ends badly answers CANNOT to the caller and writes the owner nothing.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { claimSimone, releaseSimone } from "../../src/worker/boss/agents/simone";
import { fileTechRequest, TECH_DAILY_CAP, TECH_DOOR_PATH } from "../../src/worker/boss/agents/simoneTech";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";

const WP = "w".repeat(16) + "0123456789abcdef0123456789abcdef";
const NETWORK = "n".repeat(16) + "0123456789abcdef0123456789abcdef";
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  BOSS_LEDGER_TOKEN: NETWORK, BOSS_LEDGER_TOKEN_WESTPEEK: WP,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;

const url = (query = "") => `https://boss.sequoiataylor.com/api/boss${TECH_DOOR_PATH.slice("/api".length)}${query}`;
const bearer = (token = WP) => ({ authorization: `Bearer ${token}` });
const request = (over: Record<string, unknown> = {}) => ({
  v: 1, id: crypto.randomUUID(), from: "wren", kind: "repair", repo: "west-peek-os",
  component: "nightly export job",
  observed: "The export step stops with exit code 1 after the schema check.",
  expected: "The export finishes and writes one file.",
  proof: "rows=3 status=failed (invented rows)",
  ...over,
});
const post = (body: unknown, headers: Record<string, string> = bearer()) =>
  handleRequest(new Request(url(), { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), outer);
const get = (id: string, headers: Record<string, string> = bearer()) => handleRequest(new Request(url(`?id=${id}`), { headers }), outer);
const answer = async (res: Response) => (await res.json()) as Record<string, any>;
const filed = async () => Number(await env.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE json_extract(input, '$.source') = 'tech_request'`).first("n"));
/** Everything that could reach the owner: a task notice (her Updates and inbox) or a morning line. */
const notices = async () => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM boss_task_notices`).first<{ n: number }>())!.n
  + (await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'notices'`).all<{ body: string }>()).results
    .flatMap((r) => (JSON.parse(r.body).lines ?? []) as unknown[]).length;

describe("who may call the tech door", () => {
  it("no token, a wrong one, another system's, or her session: 401 and nothing filed", async () => {
    const unlock = await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/auth/unlock", {
      method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.9" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE }),
    }), outer);
    const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect(cookie).toContain("=");
    for (const headers of [{}, bearer(WP.slice(0, -1) + "x"), bearer(NETWORK), { cookie }] as Record<string, string>[]) {
      expect((await post(request(), headers)).status, JSON.stringify(Object.keys(headers))).toBe(401);
      expect((await get(crypto.randomUUID(), headers)).status).toBe(401);
    }
    expect(await filed()).toBe(0);
  });

  it("the right token from the public internet (an edge address on the request) is refused", async () => {
    const res = await post(request(), { ...bearer(), "cf-connecting-ip": "198.51.100.7" });
    expect(res.status).toBe(401);
    expect(await filed()).toBe(0);
  });
});

describe("filing and reading a request", () => {
  it("a repair is QUEUED as one Mac-only tech task, answers flat, and reads back by id", async () => {
    const body = request();
    const res = await post(body);
    expect(res.status).toBe(200);
    const first = await answer(res);
    expect(first).toMatchObject({ ok: true, id: body.id, state: "QUEUED" });
    expect(first.data).toBeUndefined();
    const row = await env.DB.prepare(`SELECT json_extract(input, '$.source') AS source, json_extract(input, '$.agent_mac_only') AS mac,
      json_extract(input, '$.tech.observed') AS observed, status FROM tasks WHERE json_extract(input, '$.tech.id') = ?`).bind(body.id).first();
    expect(row).toEqual({ source: "tech_request", mac: 1, observed: body.observed, status: "queued" });
    expect(await answer(await get(body.id))).toMatchObject({ ok: true, id: body.id, state: "QUEUED" });
    expect((await get(crypto.randomUUID())).status).toBe(404);
  });

  it("the same id twice is one task; the same id with other words is 409", async () => {
    const body = request();
    expect((await post(body)).status).toBe(200);
    expect(await answer(await post(body))).toMatchObject({ ok: true, id: body.id, state: "QUEUED" });
    expect((await post({ ...body, observed: "A different fault entirely." })).status).toBe(409);
    expect(await filed()).toBe(1);
  });

  it("an unknown field, a repo off the list, too many bytes or a half second read: 400, nothing filed or cut short", async () => {
    const bad: Record<string, unknown>[] = [
      { approved: true },
      { repo: "someone-else/repo" },
      { repo: "bin" },
      { from: "owner" },
      { kind: "send" },
      { component: "c".repeat(121) },
      // 800 two-byte characters: under 1500 characters, over 1500 bytes.
      { observed: "é".repeat(800) },
      { expected: "e".repeat(601) },
      { proof: "p".repeat(1501) },
      { kind: "second_read", pr: 4 },
      { kind: "second_read", pr: 4, head_sha: "abc123" },
    ];
    for (const over of bad) expect((await post(request(over))).status, Object.keys(over).join()).toBe(400);
    expect((await post("{not json")).status).toBe(400);
    expect((await post(JSON.stringify(request()) + " ".repeat(20_000))).status).toBe(400);
    expect(await filed()).toBe(0);
  });

  it("a person, an address, a secret or an investor on file is refused; an invented example address is not", async () => {
    await env.DB.prepare(`INSERT INTO lps (id, name, created_at, updated_at) VALUES ('lp_t', 'Quillfeather Holdings', 1, 1)`).run();
    for (const observed of [
      "Mail to someone@gmail.com bounced in the export step.",
      "Marjorie Delacroix-Whitfield reported that the export fails.",
      "Scooter saw the export fail this morning.",
      "The quillfeather holdings row breaks the export.",
      "The send to pat@example.com.invalidhost.io bounces.",
      "The job logs api_key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 and stops.",
    ]) {
      const res = await post(request({ observed }));
      expect(res.status, observed).toBe(400);
      expect(JSON.stringify(await answer(res))).not.toContain("Delacroix");
    }
    expect(await filed()).toBe(0);
    expect((await post(request({ observed: "The test send to test@example.com fails in the export step." }))).status).toBe(200);
  });

  it("a name list that cannot be read refuses", async () => {
    const broken = { ...outer, WP_OS_DB: new Proxy(env.DB, { get: (db, key) => key === "prepare"
      ? (sql: string) => { if (/FROM lps/.test(sql)) throw new Error("unreadable"); return db.prepare(sql); }
      : Reflect.get(db, key).bind(db) }) } as unknown as Env;
    const res = await handleRequest(new Request(url(), { method: "POST", headers: { "content-type": "application/json", ...bearer() }, body: JSON.stringify(request()) }), broken);
    expect(res.status).toBe(400);
    expect(await filed()).toBe(0);
  });

  it(`takes ${TECH_DAILY_CAP} new requests a day and refuses the next in words; a replay still answers; two at once never pass it`, async () => {
    const bodies = Array.from({ length: TECH_DAILY_CAP - 1 }, () => request());
    for (const b of bodies) expect((await post(b)).status).toBe(200);
    const now = Date.now();
    const both = await Promise.allSettled([fileTechRequest(env, request(), now), fileTechRequest(env, request(), now)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await filed()).toBe(TECH_DAILY_CAP);
    const over = await post(request());
    expect(over.status).toBe(429);
    expect((await answer(over)).error).toContain("already filed today");
    expect((await post(bodies[0])).status).toBe(200);
    expect(await filed()).toBe(TECH_DAILY_CAP);
  });
});

describe("what happens to a filed request", () => {
  it("no turn takes it yet: it stays QUEUED on her Mac and on a GitHub run", async () => {
    const body = request();
    await post(body);
    expect(await claimSimone(env)).toBeNull();
    expect(await claimSimone(env, Date.now(), true)).toBeNull();
    expect(await claimSimone(env, Date.now(), false, "turn_1")).toBeNull();
    expect(await answer(await get(body.id))).toMatchObject({ state: "QUEUED" });
  });

  it("a stop for a spent model lane says it is waiting; a run that ends badly answers CANNOT and writes the owner nothing", async () => {
    const body = request();
    await post(body);
    const task = await env.DB.prepare(`SELECT id FROM tasks WHERE json_extract(input, '$.tech.id') = ?`).bind(body.id).first<{ id: string }>();
    const run = () => env.DB.prepare(`UPDATE tasks SET status = 'running', attempts = COALESCE(attempts, 0) + 1 WHERE id = ? RETURNING attempts`)
      .bind(task!.id).first<{ attempts: number }>();

    expect(await releaseSimone(env, task!.id, (await run())!.attempts, "SIMONE_LANE_LIMIT")).toBe(true);
    const waiting = await answer(await get(body.id));
    expect(waiting.state).toBe("QUEUED");
    expect(waiting.why).toContain("no model lane");

    for (let i = 0; i < 2; i++) await releaseSimone(env, task!.id, (await run())!.attempts, "SIMONE_NOTHING_DONE", { zero: true });
    const ended = await answer(await get(body.id));
    expect(ended).toMatchObject({ state: "CANNOT" });
    expect(ended.why).toContain("SIMONE_NOTHING_DONE");
    expect(await notices()).toBe(0);

    // The other ending: runs that stop until the attempts are spent.
    const other = request();
    await post(other);
    const second = await env.DB.prepare(`SELECT id FROM tasks WHERE json_extract(input, '$.tech.id') = ?`).bind(other.id).first<{ id: string }>();
    for (let i = 0; i < 10 && (await answer(await get(other.id))).state !== "CANNOT"; i++) {
      const started = await env.DB.prepare(`UPDATE tasks SET status = 'running', attempts = COALESCE(attempts, 0) + 1 WHERE id = ? RETURNING attempts`)
        .bind(second!.id).first<{ attempts: number }>();
      await releaseSimone(env, second!.id, started!.attempts, "NOTHING_DONE");
    }
    expect(await answer(await get(other.id))).toMatchObject({ state: "CANNOT" });
    expect(await notices()).toBe(0);
  });
});
