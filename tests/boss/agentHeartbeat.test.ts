/**
 * Simone and Noelle never go quiet unheard (agents/heartbeat.ts): every turn beats, and Kendra's tick pages the
 * developer once per block when one is quiet, stuck or costly. Invented data, the network off, a stub Gmail.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OUTAGE_HOLD_MS, alertEmail, beat, quietSince, runHeartbeatChecks } from "../../src/worker/boss/agents/heartbeat";
import { clearSeatRefused, noteSeatRefused, refusedSeats } from "../../src/worker/boss/agents/seatRefused";
import { runKendraChecks } from "../../src/worker/boss/alarms/kendra";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { setOperatingStop } from "../../src/worker/boss/lib/operatingStop";
import { getSetting, setSetting } from "../../src/worker/boss/lib/settings";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { dispatchFailedKey, LOOK_SWITCH_KEY, macKey, TICK_KEY } from "../../src/worker/boss/agents/wakeTimes";
import { all, apiJson, insertTask } from "./helpers";
import { TECH_HOLDS } from "../../src/shared/boss/techDoor.mjs";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";

const map = vi.hoisted(() => ({ noelle: "live" }));
vi.mock("../../src/shared/boss/businessMap.mjs", async (load) => {
  const real = await load<any>();
  return { ...real, statusOf: (name: string) => (name === "Noelle" ? map.noelle : real.statusOf(name)) };
});

const E = env as any;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 15, 20, 0); // Tue 15 Dec 2026, 14:00 Central

async function fakeServiceAccount(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"],
  ) as CryptoKeyPair;
  const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey) as ArrayBuffer;
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n");
  return JSON.stringify({ client_email: "gsc-bot@test.iam.gserviceaccount.com", private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n` });
}

const text = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

/** A Gmail that records each send, decoded: the subject, the recipients and the two bodies. */
function gmail() {
  const sent: { subject: string; to: string; plain: string; html: string; cards: string[] }[] = [];
  const state = { down: false };
  const fetch = vi.fn(async (url: any, init?: any) => {
    const u = String(url);
    if (u.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "fixture", expires_in: 3600 });
    if (!u.endsWith("/messages/send")) throw new Error("unexpected request");
    if (state.down) return new Response("no", { status: 503 });
    const raw = atob(JSON.parse(init.body).raw.replace(/-/g, "+").replace(/_/g, "/"));
    const header = (name: string) => raw.match(new RegExp(`^${name}: (.*)$`, "m"))![1]!.trim();
    const part = (type: string) => text(raw.split(`Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`)[1]!.split("--beat-")[0]!);
    const cards = (await all<{ title: string }>("SELECT title FROM tasks WHERE employee_id = 'emp_chief' AND title LIKE 'Noelle %'")).map((r) => r.title);
    sent.push({ subject: text(header("Subject").replace(/^=\?UTF-8\?B\?|\?=$/g, "")), to: header("To"), plain: part("text/plain"), html: part("text/html"), cards });
    return Response.json({ id: `m${sent.length}` });
  });
  return { sent, state, fetch: fetch as unknown as typeof globalThis.fetch };
}

let KEY = "";
let mail: ReturnType<typeof gmail>;
const check = async (now: number, extra: object = {}) => runHeartbeatChecks({ ...E, GSC_SERVICE_ACCOUNT_JSON: KEY, ...extra }, now, mail.fetch);
const watched = async (at: number) => {
  await setSetting(E.DB, "agent_watch_since:simone", String(at));
  await setSetting(E.DB, "agent_watch_since:noelle", String(at));
};
/** Simone is heard at `at`: the Worker's tick, her Mac's check and a finished turn. */
let heard = "";
const simoneAt = async (at: number) => {
  await setSetting(E.DB, TICK_KEY, String(at));
  await setSetting(E.DB, macKey("simone"), String(at));
  heard ||= await insertTask({ employee_id: "emp_chief", status: "done", input: JSON.stringify({ agent: "simone" }) });
  await E.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?").bind(at, heard).run();
};
/** Noelle beats on her own, so a test about Simone is only about Simone. */
const bothBeat = async (at: number) => { await simoneAt(at); await beat(E.DB, "noelle", "call/claim", at); };
const beatOf = async (agent: string) => JSON.parse((await getSetting(E.DB, `agent_heartbeat:${agent}`)) ?? "null");
const spend = (employee: string, ts: number, usd: number) => E.DB.prepare(
  `INSERT INTO usage_ledger (id, ts, lane, route_id, model_id, employee_id, task_id, in_tokens, out_tokens, cost_micros, status, detail)
   VALUES (?, ?, 'ops', 'fixture', 'fixture', ?, NULL, 1, 1, ?, 'ok', NULL)`,
).bind(crypto.randomUUID(), ts, employee, Math.round(usd * 1_000_000)).run();

beforeEach(async () => {
  KEY ||= await fakeServiceAccount();
  map.noelle = "live";
  mail = gmail();
  heard = ""; // each test has its own storage: a remembered id names a row that is gone
  await E.DB.prepare("DELETE FROM usage_ledger").run();
  await E.DB.prepare("DELETE FROM settings WHERE key = 'owner_operating_stop' OR key LIKE 'agent\\_%' ESCAPE '\\'").run();
  await E.DB.prepare("UPDATE tasks SET status = 'done', finished_at = NULL WHERE employee_id IN ('emp_chief','emp_growth')").run();
});

describe("Noelle's quiet counts only her scheduled hours", () => {
  it("counts silence inside the window", () => {
    expect(quietSince("noelle", NOW - 230 * MIN, NOW)).toBe(false);
    expect(quietSince("noelle", NOW - 245 * MIN, NOW)).toBe(true);
  });

  it("does not count the night", () => {
    const lastNight = Date.UTC(2026, 11, 15, 5, 55); // 23:55 Central on the 14th
    const morning = Date.UTC(2026, 11, 15, 16, 5); // 10:05 Central on the 15th
    expect(quietSince("noelle", lastNight, morning)).toBe(false);
  });

  it("holds on the day the clocks go back", () => {
    const lastNight = Date.UTC(2026, 10, 1, 4, 55); // 23:55 CDT, 31 Oct
    expect(quietSince("noelle", lastNight, Date.UTC(2026, 10, 1, 19, 0))).toBe(false); // 13:00 CST: 180 minutes counted
    expect(quietSince("noelle", lastNight, Date.UTC(2026, 10, 1, 20, 30))).toBe(true); // 14:30 CST: 270
  });
});

describe("Simone is quiet when nothing wakes her or nothing finishes", () => {
  const PAT = { GITHUB_SEQ23_PAT: "fixture" };
  const found = async (extra: object = {}) => (await check(NOW, extra)).found.includes("simone:quiet");
  const set = async (tick: number, mac: number, done: number) => {
    await watched(NOW - DAY);
    await beat(E.DB, "noelle", "call/claim", NOW);
    await simoneAt(done);
    await setSetting(E.DB, TICK_KEY, String(tick));
    await setSetting(E.DB, macKey("simone"), String(mac));
  };

  it("a Mac asleep that GitHub covers is no alarm; one GitHub cannot cover is", async () => {
    await set(NOW, NOW - 2 * HOUR, NOW);
    expect(await found(PAT)).toBe(false);
    await setSetting(E.DB, dispatchFailedKey("simone"), String(NOW - MIN));
    expect(await found(PAT)).toBe(true);
    await setSetting(E.DB, dispatchFailedKey("simone"), "0");
    expect(await found()).toBe(true);
    expect(mail.sent[0]!.plain).toContain("Nothing can wake Simone");
  });

  it("the Worker's tick silent for more than 15 minutes is one", async () => {
    await set(NOW - 14 * MIN, NOW, NOW);
    expect(await found(PAT)).toBe(false);
    await setSetting(E.DB, TICK_KEY, String(NOW - 16 * MIN));
    expect(await found(PAT)).toBe(true);
  });

  it("starts the tick's clock the first time, and alarms only if it never comes", async () => {
    await set(NOW, NOW, NOW);
    await E.DB.prepare("DELETE FROM settings WHERE key = ?").bind(TICK_KEY).run();
    expect(await found(PAT)).toBe(false);
    expect(await getSetting(E.DB, TICK_KEY)).toBe(String(NOW));
    expect((await check(NOW + HOUR, PAT)).found).toContain("simone:quiet");
  });

  it("no turn or look finished in 8 hours is one, unless the look is switched off", async () => {
    await set(NOW, NOW, NOW - 7 * HOUR);
    expect(await found(PAT)).toBe(false);
    await simoneAt(NOW - 9 * HOUR);
    await setSetting(E.DB, TICK_KEY, String(NOW));
    await setSetting(E.DB, macKey("simone"), String(NOW));
    await setSetting(E.DB, LOOK_SWITCH_KEY, "off");
    expect(await found(PAT)).toBe(false);
    await setSetting(E.DB, LOOK_SWITCH_KEY, "on");
    expect(await found(PAT)).toBe(true);
  });
});

describe("quiet pages once per block", () => {
  it("sends one STUCK email with a red banner to the developer, and not a second", async () => {
    await watched(NOW - DAY);
    await simoneAt(NOW - 2 * HOUR);
    await beat(E.DB, "noelle", "call/claim", NOW);
    expect((await check(NOW)).told).toEqual(["simone:quiet"]);
    expect(mail.sent).toHaveLength(1);
    const [email] = mail.sent;
    expect(email!.subject.startsWith("🔴 STUCK — NEEDS YOU: Simone has gone quiet")).toBe(true);
    expect(email!.to).toContain("sequoia@westpeek.ventures");
    expect(email!.to).toContain("owner@example.com");
    expect(email!.html).toContain("background:#c62828");
    expect(email!.html).toContain("STUCK — NEEDS YOU");
    expect(email!.plain.startsWith("STUCK. ")).toBe(true);

    const again = await check(NOW + HOUR);
    expect(again.found).toContain("simone:quiet");
    expect(again.told).toEqual([]);
    expect(mail.sent).toHaveLength(1);
  });

  it("closes the block on a beat, holds a flap for 12 hours, then pages the new block", async () => {
    await watched(NOW - DAY);
    await bothBeat(NOW - 2 * HOUR);
    await beat(E.DB, "noelle", "call/claim", NOW + DAY);
    await check(NOW);
    expect(mail.sent).toHaveLength(1);

    await simoneAt(NOW + HOUR);
    expect((await check(NOW + HOUR)).found).not.toContain("simone:quiet");

    const flap = await check(NOW + 3 * HOUR); // quiet again within 12 hours of the email
    expect(flap.found).toContain("simone:quiet");
    expect(flap.told).toEqual([]);
    expect(mail.sent).toHaveLength(1);

    expect((await check(NOW + 13 * HOUR)).told).toEqual(["simone:quiet"]);
    expect(mail.sent).toHaveLength(2);
  });

  it("tries again after a failed send, and only then counts it told", async () => {
    await watched(NOW - DAY);
    await bothBeat(NOW - 2 * HOUR);
    await beat(E.DB, "noelle", "call/claim", NOW);
    mail.state.down = true;
    expect((await check(NOW)).notSent).toEqual(["simone:quiet"]);
    mail.state.down = false;
    expect((await check(NOW + HOUR)).told).toEqual(["simone:quiet"]);
    expect(mail.sent).toHaveLength(1);
  });

  it("says not checked when the beat cannot be read, and neither pages nor closes the block", async () => {
    await watched(NOW - DAY);
    await bothBeat(NOW - 2 * HOUR);
    await beat(E.DB, "noelle", "call/claim", NOW);
    await check(NOW);
    // Torn text, and JSON that carries no time: both are unreadable, neither is a fresh beat.
    for (const bad of ["not json", JSON.stringify({ at: "soon" })]) {
      await setSetting(E.DB, TICK_KEY, bad);
      const r = await check(NOW + HOUR);
      expect(r.notChecked).toContain("simone:quiet");
      expect(r.found).not.toContain("simone:quiet");
      expect(mail.sent).toHaveLength(1);
      expect(JSON.parse((await getSetting(E.DB, "agent_alert_told:simone:quiet"))!).open).toBe(true);
    }
  });

  it("does not page an agent who is off, and restarts her clock when she is switched on", async () => {
    await watched(NOW - 3 * DAY);
    await simoneAt(NOW);
    await beat(E.DB, "noelle", "call/claim", NOW - 3 * DAY);
    map.noelle = "off";
    expect((await check(NOW)).found).toEqual([]);
    map.noelle = "live";
    await simoneAt(NOW + HOUR);
    expect((await check(NOW + HOUR)).found).toEqual([]);
    expect(mail.sent).toHaveLength(0);
  });

  it("still watches her when her switch cannot be read, and not when it says stopped", async () => {
    await watched(NOW - DAY);
    await simoneAt(NOW);
    await beat(E.DB, "noelle", "call/claim", NOW - 6 * HOUR);
    await setSetting(E.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "stopped" }));
    expect((await check(NOW)).found).toEqual([]);
    await watched(NOW - DAY);
    await setSetting(E.DB, NOELLE_CONTROL_KEY, "{broken");
    expect((await check(NOW)).told).toEqual(["noelle:quiet"]);
    await E.DB.prepare("DELETE FROM settings WHERE key = ?").bind(NOELLE_CONTROL_KEY).run();
  });

  it("does not page while she has everything stopped", async () => {
    await watched(NOW - 3 * DAY);
    await bothBeat(NOW - 3 * DAY);
    await setOperatingStop(E.DB, true, NOW - 2 * DAY);
    expect((await check(NOW)).found).toEqual([]);
    expect(mail.sent).toHaveLength(0);
  });

  it("does not page the moment she resumes after a stop, though Kendra never ran while stopped", async () => {
    await watched(NOW - 3 * DAY);
    await bothBeat(NOW - 3 * DAY);
    await setOperatingStop(E.DB, true, NOW - 3 * DAY + HOUR);
    await setOperatingStop(E.DB, false, NOW);
    expect((await check(NOW)).found).toEqual([]);
    expect(mail.sent).toHaveLength(0);
    // The floor is the resume, not a free pass: still silent a day later pages.
    expect((await check(NOW + DAY)).told.sort()).toEqual(["noelle:quiet", "simone:quiet"]);
  });

  it("opens a card for Simone about Noelle before the email", async () => {
    await watched(NOW - DAY);
    await simoneAt(NOW);
    await beat(E.DB, "noelle", "call/claim", NOW - 6 * HOUR);
    expect((await check(NOW)).told).toEqual(["noelle:quiet"]);
    expect(mail.sent[0]!.cards).toEqual(["Noelle has gone quiet"]);
    await check(NOW + HOUR);
    expect(await all("SELECT id FROM tasks WHERE title = 'Noelle has gone quiet'")).toHaveLength(1);
  });
});

describe("stuck and costly", () => {
  const calm = async () => { await watched(NOW - DAY); await bothBeat(NOW); };
  const card = async (over: { status: string; attempts: number; error?: string; at?: number }) => {
    const id = await insertTask({ employee_id: "emp_chief", title: "Book the venue", status: over.status });
    await E.DB.prepare("UPDATE tasks SET attempts = ?, error = ?, finished_at = ?, created_at = ? WHERE id = ?")
      .bind(over.attempts, over.error ?? null, over.at ?? NOW - HOUR, (over.at ?? NOW) - DAY, id).run();
  };

  it("pages a card that keeps failing", async () => {
    await calm();
    await card({ status: "failed", attempts: 2 });
    expect((await check(NOW)).told).toEqual(["simone:stuck"]);
    expect(mail.sent[0]!.subject).toBe("🔴 STUCK — NEEDS YOU: Simone is stuck on the same work");
    expect(mail.sent[0]!.plain).toContain("Book the venue");
  });

  it("does not page one failure, a wait for plan room, or an old card", async () => {
    await calm();
    await card({ status: "failed", attempts: 1 });
    await card({ status: "queued", attempts: 5, error: "CLAUDE_LIMIT" });
    await card({ status: "failed", attempts: 4, at: NOW - 5 * DAY });
    expect((await check(NOW)).found).toEqual([]);
    expect(mail.sent).toHaveLength(0);
  });

  it("pages spend far above her usual day", async () => {
    await calm();
    for (let d = 1; d <= 14; d++) await spend("emp_chief", NOW - DAY - d * DAY + HOUR, 1);
    await spend("emp_chief", NOW - HOUR, 10);
    expect((await check(NOW)).told).toEqual(["simone:costly"]);
    expect(mail.sent[0]!.plain).toContain("$10.00");
    expect(mail.sent[0]!.plain).toContain("$1.00");
  });

  it("does not page under three times the usual, or under the $2 floor", async () => {
    await calm();
    for (let d = 1; d <= 14; d++) await spend("emp_chief", NOW - DAY - d * DAY + HOUR, 1);
    await spend("emp_chief", NOW - HOUR, 2.9);
    await spend("emp_growth", NOW - HOUR, 1.9);
    expect((await check(NOW)).found).toEqual([]);
  });
});

describe("every turn writes a beat", () => {
  const token = `olt_${"d".repeat(64)}`;
  const machine = { authorization: `Bearer ${token}` };
  beforeEach(async () => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    await setSetting(E.DB, TOKEN_KEY, [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join(""));
  });

  it("Simone's tick beats, and only with the machine token", async () => {
    expect((await apiJson("/api/simone/wake", { method: "POST", body: {} })).status).toBe(401);
    expect(await beatOf("simone")).toBeNull();
    expect((await apiJson("/api/simone/wake", { method: "POST", body: {}, headers: machine })).status).toBe(200);
    expect((await beatOf("simone")).via).toBe("wake");
  });

  it("Noelle's claim beats, and only with the machine token", async () => {
    await apiJson("/api/growth/noelle/call/claim", { method: "POST", body: { device_id: "mac" } });
    expect(await beatOf("noelle")).toBeNull();
    expect((await apiJson("/api/growth/noelle/call/claim", { method: "POST", body: { device_id: "mac" }, headers: machine })).status).toBe(200);
    expect((await beatOf("noelle")).via).toBe("call/claim");
  });

  it("a cloud turn that takes work beats for Simone", async () => {
    await fileSimoneMessage(E, { source: "boss_inbound_mail", subject: "A venue", body: "Find the opening hours.", from: "owner@example.test" }, undefined, 1);
    const later = Date.now() + 31 * MIN;
    expect(await claimSimone(E, later, true)).not.toBeNull();
    expect(await beatOf("simone")).toEqual({ at: later, via: "cloud" });
  });

  it("Kendra's hourly check is what runs it", async () => {
    await watched(NOW - DAY);
    await simoneAt(NOW - 2 * HOUR);
    await beat(E.DB, "noelle", "call/claim", NOW);
    vi.stubGlobal("fetch", mail.fetch);
    try {
      const out = await runKendraChecks({ ...E, GSC_SERVICE_ACCOUNT_JSON: KEY }, NOW);
      expect(out.beats).toMatchObject({ told: ["simone:quiet"] });
      expect(mail.sent.filter((m) => m.subject.includes("Simone has gone quiet"))).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("has a subject and banner for every state", () => {
    for (const state of ["refused", "quiet", "stuck", "costly", "outage"] as const) {
      const email = alertEmail("noelle", state, "Noelle is broken.");
      expect(email.subject.startsWith("🔴 STUCK — NEEDS YOU: Noelle ")).toBe(true);
      expect(email.html).toContain("background:#c62828");
    }
  });
});

describe("a refused sign-in is told the first time", () => {
  const token = `olt_${"e".repeat(64)}`;
  const machine = { authorization: `Bearer ${token}` };
  beforeEach(async () => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    await setSetting(E.DB, TOKEN_KEY, [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join(""));
    await watched(NOW - DAY);
    await bothBeat(NOW);
  });

  it("emails on the first refusal, once, though she is still beating, and closes when that side answers", async () => {
    await noteSeatRefused(E.DB, "simone", "github", "SEAT_TOKEN_REFUSED", NOW);
    expect((await check(NOW)).told).toEqual(["simone:refused"]);
    expect(mail.sent[0]!.subject).toContain("Simone cannot sign in to Claude");
    expect(mail.sent[0]!.plain).toContain("the GitHub secret claude code oauth token");
    expect(await all("SELECT id FROM tasks WHERE title = 'Simone cannot sign in to Claude' AND status = 'queued'")).toHaveLength(1);

    await noteSeatRefused(E.DB, "simone", "github", "SEAT_TOKEN_REFUSED", NOW + MIN);
    await bothBeat(NOW + HOUR);
    expect((await check(NOW + HOUR)).told).toEqual([]);
    expect(mail.sent).toHaveLength(1);

    await clearSeatRefused(E.DB, "simone", "mac"); // her Mac answering proves nothing about GitHub
    expect((await check(NOW + HOUR)).found).toContain("simone:refused");
    await clearSeatRefused(E.DB, "simone", "github");
    expect((await check(NOW + HOUR)).found).not.toContain("simone:refused");
  });

  it("says nothing about a Noelle switched off, stuck card or refused sign-in", async () => {
    await watched(NOW - DAY);
    await bothBeat(NOW);
    await noteSeatRefused(E.DB, "noelle", "github", "SEAT_TOKEN_REFUSED", NOW);
    const id = await insertTask({ employee_id: "emp_growth", title: "Fixture pin", status: "failed" });
    await E.DB.prepare("UPDATE tasks SET attempts = 3, finished_at = ?, created_at = ? WHERE id = ?").bind(NOW - HOUR, NOW - DAY, id).run();
    map.noelle = "off";
    expect((await check(NOW)).told).toEqual([]);
    expect(mail.sent).toHaveLength(0);
  });

  it("an ordinary failed turn is not a refused sign-in", async () => {
    await noteSeatRefused(E.DB, "noelle", "github", "NOELLE_LANE_FAILED her Claude seat gave no answer", NOW);
    expect(await refusedSeats(E.DB, "noelle")).toEqual([]);
    expect((await check(NOW)).found).toEqual([]);
  });

  it("Simone's own release is what records it, and a release that did not take records nothing", async () => {
    await fileSimoneMessage(E, { source: "boss_inbound_mail", subject: "A venue", body: "Find the hours.", from: "owner@example.test" }, undefined, 1);
    const call = (await claimSimone(E))!;
    const release = (lease: number) => apiJson("/api/simone/release", { method: "POST", body: { id: call.id, lease, code: "SEAT_TOKEN_REFUSED" }, headers: machine });
    await release(call.lease + 5);
    expect(await refusedSeats(E.DB, "simone")).toEqual([]);
    expect((await release(call.lease)).status).toBe(200);
    expect(await refusedSeats(E.DB, "simone")).toEqual([{ lane: "mac", code: "SEAT_TOKEN_REFUSED" }]);
  });
});

describe("an outage held for Simone reaches the developer the same day", () => {
  const calm = async (at: number) => { await watched(NOW - DAY); await bothBeat(at); };
  const held = (id: string, kind: string, subject: string, at: number) => E.DB.prepare(
    `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Kendra',?,?,'What broke: x',?,1)`,
  ).bind(id, `m-${id}`, kind, subject, at).run();

  it("says it after three hours, once, and again only for a new one", async () => {
    await calm(NOW);
    await held("a", "morning_missing", "Your morning email did not go out today", NOW - OUTAGE_HOLD_MS + 60_000);
    expect((await check(NOW)).told).toEqual([]);
    expect((await check(NOW + 60_000)).told).toEqual(["simone:outage"]);
    expect(mail.sent[0]!.subject).toBe("🔴 STUCK — NEEDS YOU: Simone has not cleared an outage");
    expect(mail.sent[0]!.plain).toContain("Your morning email did not go out today");
    await bothBeat(NOW + HOUR);
    expect((await check(NOW + HOUR)).told).toEqual([]);
    await held("b", "duty_not_running", "Not running for 2 days: Count the chairs", NOW + HOUR - OUTAGE_HOLD_MS);
    expect((await check(NOW + HOUR)).told).toEqual(["simone:outage"]);
    expect(mail.sent[1]!.plain).toContain("Count the chairs");
  });

  it("says nothing about an ordinary stopped job or a settled outage", async () => {
    await calm(NOW);
    await held("c", "stopped", "Stopped: a draft", NOW - 5 * HOUR);
    await held("d", "morning_missing", "Your morning email did not go out today", NOW - 5 * HOUR);
    await E.DB.prepare("UPDATE boss_task_notices SET sent_at = ? WHERE id = 'd'").bind(NOW - HOUR).run();
    expect((await check(NOW)).told).toEqual([]);
  });
});

describe("a repair only a person can finish: one email, ever", () => {
  const filed = async (tech: Record<string, unknown>, at: number) => {
    const id = await insertTask({ employee_id: "emp_chief", status: "queued", input: JSON.stringify({ source: "tech_request", tech: { repo: "boss-os" }, ...tech }) });
    await E.DB.prepare("UPDATE tasks SET created_at = ? WHERE id = ?").bind(at, id).run();
    return id;
  };
  const repairs = () => mail.sent.filter((m) => m.subject.includes("A repair in"));
  beforeEach(async () => {
    await E.DB.prepare("DELETE FROM settings WHERE key LIKE 'tech_mail:%'").run();
    await E.DB.prepare("DELETE FROM tasks WHERE json_extract(input, '$.source') = 'tech_request'").run();
    await watched(NOW - DAY);
    await bothBeat(NOW);
  });

  it("a held request is emailed once, with its reason and pull request, and never again", async () => {
    const id = await filed({ tech_hold: 1, tech_answer: { state: "CANNOT", why: TECH_HOLDS.PROTECTED_PATH, pr: 12 } }, NOW - MIN);
    const first = await check(NOW);
    expect(first.told).toContain(`tech:${id}`);
    expect(repairs()).toHaveLength(1);
    expect(repairs()[0]!.subject).toBe("\u{1F534} STUCK — NEEDS YOU: A repair in boss-os needs a person");
    expect(repairs()[0]!.plain).toContain(TECH_HOLDS.PROTECTED_PATH);
    expect(repairs()[0]!.plain).toContain("https://github.com/seq23/boss-os/pull/12");
    await check(NOW + HOUR);
    await check(NOW + DAY);
    expect(repairs()).toHaveLength(1);
  });

  it("a second read with no answer for a day is named as one, with its pull request", async () => {
    await filed({ tech: { repo: "boss-os", kind: "second_read", pr: 7, head_sha: "b".repeat(40) } }, NOW - DAY - MIN);
    await check(NOW);
    const reads = mail.sent.filter((m) => m.subject.includes("A second read in"));
    expect(reads.map((m) => m.subject)).toEqual(["\u{1F534} STUCK — NEEDS YOU: A second read in boss-os has had no answer for a day"]);
    expect(reads[0]!.plain).toContain("https://github.com/seq23/boss-os/pull/7");
  });

  it("a request with no answer is emailed when it is a day old, not before; an answered one never", async () => {
    await filed({}, NOW - DAY + MIN);
    await filed({ tech_answer: { state: "DONE" } }, NOW - 3 * DAY);
    await check(NOW);
    expect(repairs()).toHaveLength(0);
    await bothBeat(NOW + 2 * MIN);
    await check(NOW + 2 * MIN);
    expect(repairs().map((m) => m.subject)).toEqual(["\u{1F534} STUCK — NEEDS YOU: A repair in boss-os has had no answer for a day"]);
  });

  it("an email that did not go is not counted as told, and is sent by the next check", async () => {
    const id = await filed({ tech_hold: 1, tech_answer: { state: "CANNOT", why: "Held." } }, NOW - MIN);
    mail.state.down = true;
    const failed = await check(NOW);
    expect(failed.notSent).toContain(`tech:${id}`);
    expect(failed.told).not.toContain(`tech:${id}`);
    mail.state.down = false;
    expect((await check(NOW + HOUR)).told).toContain(`tech:${id}`);
    expect(repairs()).toHaveLength(1);
  });

  it("a check that cannot read the list says not checked, never that nothing is owed", async () => {
    await filed({ tech_hold: 1 }, NOW - MIN);
    const DB = new Proxy(E.DB, {
      get(target, key) {
        if (key === "prepare") return (sql: string) => { if (sql.includes("tech_mail:")) throw new Error("D1 is down"); return target.prepare(sql); };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const out = await runHeartbeatChecks({ ...E, DB, GSC_SERVICE_ACCOUNT_JSON: KEY }, NOW, mail.fetch);
    expect(out.notChecked).toContain("tech:stuck");
    expect(repairs()).toHaveLength(0);
  });
});

describe("the Cloudflare backup answering nothing pages once", () => {
  const turn = async (agent: string, answered: 0 | 1, ts: number) => {
    const task = await insertTask({ status: "done" });
    const id = crypto.randomUUID();
    const put = "INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, ?, ?)";
    await E.DB.prepare(put).bind(`tev_turn_${id}`, task, ts - 1000, "container_turn", JSON.stringify({ agent })).run();
    await E.DB.prepare(put).bind(`tev_run_${id}`, task, ts, "container_run", JSON.stringify({ seconds: 1, answered })).run();
  };
  const quietChecks = async (at: number) => { await watched(at - DAY); await bothBeat(at); };

  it("three turns with no answer: one email through the alert door, none for the next failure", async () => {
    await setSetting(E.DB, "agents_container", "on");
    await quietChecks(NOW);
    await turn("simone", 0, NOW - 3 * MIN);
    await turn("simone", 0, NOW - 2 * MIN);
    expect((await check(NOW)).told).toEqual([]);
    await turn("simone", 0, NOW - MIN);
    expect((await check(NOW)).told).toEqual(["simone:container"]);
    expect(mail.sent.map((m) => m.subject)).toEqual([expect.stringContaining("cannot answer from the Cloudflare backup")]);
    await turn("simone", 0, NOW + MIN);
    await quietChecks(NOW + 2 * MIN);
    expect((await check(NOW + 2 * MIN)).told).toEqual([]);
    expect(mail.sent).toHaveLength(1);
  });

  it("one answered turn among the last three, or the backup off, is not an outage", async () => {
    await quietChecks(NOW);
    for (const [i, answered] of ([0, 0, 0] as const).entries()) await turn("simone", answered, NOW - (9 - i) * MIN);
    expect((await check(NOW)).found).toEqual([]);
    await setSetting(E.DB, "agents_container", "on");
    await turn("simone", 1, NOW - MIN);
    expect((await check(NOW)).found).toEqual([]);
    expect(mail.sent).toHaveLength(0);
  });
});
