import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { setCommandFetch } from "../../src/worker/boss/commands/google";
import { recordSimoneActivityMorningLine, simoneActivitySummary } from "../../src/worker/boss/mail/morningSection";
import { dueFollowups, markFollowupChased } from "../../src/worker/boss/agents/simoneAsks";
import { errandReplied, getCommand, reminderNotice } from "../../src/worker/boss/commands/run";
import { DEFAULT_MAILBOX } from "../../src/shared/boss/commands/parse.mjs";

const NOW = Date.parse("2026-12-08T15:00:00Z");

async function testKeyPem(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n");
  return `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`;
}

let serviceAccountJson = "";

describe("Simone Phases 1–5 (Worker + D1 integration)", () => {
  beforeEach(async () => {
    if (!serviceAccountJson) {
      serviceAccountJson = JSON.stringify({ client_email: "simone-test@example.iam.gserviceaccount.com", private_key: await testKeyPem() });
    }
    (env as any).GSC_SERVICE_ACCOUNT_JSON = serviceAccountJson;
    await env.DB.exec("DELETE FROM simone_asks");
    await env.DB.exec("DELETE FROM morning_sections");
    await env.DB.exec("DELETE FROM claude_api_ledger");
    await env.DB.exec("DELETE FROM boss_commands");
    await env.DB.exec("DELETE FROM task_events");
    await env.DB.exec("DELETE FROM tasks WHERE employee_id = 'emp_chief'");
  });

  afterEach(() => {
    setCommandFetch(null);
  });

  it("Phase 1: records Simone daily activity/spend line into morning_sections without any budget cap", async () => {
    await fileSimoneMessage(env as any, { source: "boss_page", subject: "Check calendar", body: "Check my calendar tomorrow" }, "k1", NOW - 3_600_000);
    await fileSimoneMessage(env as any, { source: "boss_page", subject: "Book lunch", body: "Book lunch Friday" }, "k2", NOW - 1_800_000);
    await env.DB.prepare(
      `INSERT INTO claude_api_ledger (id, month, at, source, caller, kind, model, in_tokens, out_tokens, cents, cost_known, created_at)
       VALUES ('led_1', '2026-12', ?, 'simone_run', 'simone', 'short', 'claude-sonnet', 1000, 500, 135, 1, ?)`,
    ).bind(NOW - 1_800_000, NOW - 1_800_000).run();

    const summary = await simoneActivitySummary(env.DB, NOW);
    expect(summary).toEqual({ runs: 2, spendCents: 135, line: "Simone yesterday: 2 runs, $1.35 API spend." });

    const written = await recordSimoneActivityMorningLine(env.DB, "2026-12-08", NOW);
    expect(written.problems).toEqual([]);
    const row = await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'operations'`).first<{ body: string }>();
    expect(JSON.parse(row!.body).lines).toContain("Simone yesterday: 2 runs, $1.35 API spend.");
  });

  it("Phase 3: moves and cancels meetings WITH guests passing sendUpdates=all, and queries FreeBusy in Central time", async () => {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const guestMeeting = {
      id: "mtg_guest_1",
      etag: '"etag-v1"',
      status: "confirmed",
      eventType: "default",
      organizer: { self: true },
      summary: "Investor sync",
      start: { dateTime: "2026-12-10T16:00:00Z" },
      end: { dateTime: "2026-12-10T16:30:00Z" },
      attendees: [{ email: "alex@example.com", responseStatus: "accepted" }],
      extendedProperties: { private: {} as Record<string, string> },
    };

    setCommandFetch((async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "tok_test" }), { status: 200 });
      }
      calls.push({ method, url, body });
      if (url.includes("/calendar/v3/freeBusy")) {
        const req = JSON.parse(body!);
        expect(req.timeZone).toBe("America/Chicago");
        return new Response(JSON.stringify({
          calendars: {
            [DEFAULT_MAILBOX]: { busy: [{ start: "2026-12-10T16:00:00Z", end: "2026-12-10T17:00:00Z" }] },
            "alex@example.com": { busy: [{ start: "2026-12-10T18:00:00Z", end: "2026-12-10T19:00:00Z" }] },
          },
        }), { status: 200 });
      }
      if (method === "GET" && url.includes("privateExtendedProperty=")) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (method === "GET" && url.includes("/events?")) {
        return new Response(JSON.stringify({ timeZone: "America/Chicago", items: [guestMeeting] }), { status: 200 });
      }
      if (method === "PATCH") {
        const patch = JSON.parse(body!);
        const updated = {
          ...guestMeeting,
          etag: '"etag-v2"',
          start: patch.start ?? guestMeeting.start,
          end: patch.end ?? guestMeeting.end,
          extendedProperties: patch.extendedProperties,
        };
        Object.assign(guestMeeting, updated);
        return new Response(JSON.stringify(updated), { status: 200 });
      }
      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch);

    const quote = "Move Investor sync to 11am Central, or cancel Investor sync if needed.";
    await fileSimoneMessage(env as any, { source: "boss_page", subject: "Calendar", body: quote }, "cal_1", NOW);
    const call = (await claimSimone(env as any, NOW))!;

    // 1) FreeBusy across Sequoia + guest
    const fb = await simoneTool(env as any, {
      id: call.id,
      lease: call.lease,
      tool: "calendar_free_busy",
      task: JSON.stringify({
        from: "2026-12-10T09:00:00-06:00",
        to: "2026-12-10T14:00:00-06:00",
        guests: ["alex@example.com"],
      }),
    }, NOW);
    expect(fb).toMatchObject({ ok: true, receipt: "calendar_free_busy", timeZone: "America/Chicago" });
    if (fb.ok && "free" in fb) {
      expect(fb.free).toHaveLength(3); // 9-10, 11-12, 13-14 CT
    }

    // 2) Move meeting WITH guests -> sendUpdates=all
    const moved = await simoneTool(env as any, {
      id: call.id,
      lease: call.lease,
      tool: "edit_calendar_block",
      task: JSON.stringify({
        quote,
        title: "Investor sync",
        from: "2026-12-10T10:00:00-06:00",
        to: "2026-12-10T11:00:00-06:00",
      }),
    }, NOW);
    expect(moved).toMatchObject({ ok: true, receipt: "mtg_guest_1", notified_guests: true });
    expect(calls.find((c) => c.method === "PATCH")?.url).toContain("sendUpdates=all");

    // 3) Cancel meeting WITH guests -> sendUpdates=all
    const cancelled = await simoneTool(env as any, {
      id: call.id,
      lease: call.lease,
      tool: "cancel_calendar_block",
      task: JSON.stringify({
        quote,
        title: "Investor sync",
        from: "2026-12-10T11:00:00-06:00",
      }),
    }, NOW);
    expect(cancelled).toMatchObject({ ok: true, receipt: "mtg_guest_1", state: "cancelled", notified_guests: true });
    expect(calls.find((c) => c.method === "DELETE")?.url).toContain("sendUpdates=all");
  });

  it("Phase 4: errand confirmation persists confirmation_number & cancellation_policy and formats reminder in Central time", async () => {
    const cmdId = "cmd_booking_p4";
    const spec = { to: "host@bistro.example.test", ask: "Book a table for 2 on Friday, December 11 at 8:00 pm", owner_email: "seq.taylor@gmail.com" };
    const initResult = { request: "a table for 2 at Bistro on Friday, December 11 at 8:00 pm", sent_at: NOW };
    await env.DB.prepare(
      `INSERT INTO boss_commands (id, mail_id, kind, state, spec, result, created_at, updated_at) VALUES (?, NULL, 'errand', 'sent', ?, ?, ?, ?)`,
    ).bind(cmdId, JSON.stringify(spec), JSON.stringify(initResult), NOW, NOW).run();

    const row = (await getCommand(env as any, cmdId))!;
    const ok = await errandReplied(env as any, row, {
      from: "host@bistro.example.test",
      subject: "Re: Reservation request",
      text: "Your table for 2 is confirmed for 8:00 pm. Confirmation number: CONF-5591. Please cancel at least 24 hours in advance to avoid a no-show fee.",
      dmarc: true,
    }, NOW + 60_000);
    expect(ok).toBe(true);

    const saved = (await getCommand(env as any, cmdId))!;
    const savedResult = JSON.parse(saved.result);
    expect(savedResult.confirmation_number).toBe("CONF-5591");
    expect(savedResult.cancellation_policy).toContain("24 hours in advance");

    const notice = JSON.parse(saved.notice!);
    expect(notice.details.some((d: string) => d === "Confirmation number: CONF-5591")).toBe(true);
    expect(notice.details.some((d: string) => d.startsWith("Cancellation policy:"))).toBe(true);

    const reminder = reminderNotice(spec, savedResult, "tok_123");
    expect((reminder.details ?? []).some((d) => d.includes("Central time"))).toBe(true);
    expect((reminder.details ?? []).some((d) => d === "Confirmation number: CONF-5591")).toBe(true);
  });

  it("Phase 5: log_ask, set_reminder, list_open_asks, complete_ask, and daily chaser lifecycle", async () => {
    await fileSimoneMessage(env as any, { source: "boss_page", subject: "Follow-through", body: "Remind me on the 12th to sign the lease and track the plumber quote." }, "p5_1", NOW);
    const call = (await claimSimone(env as any, NOW))!;

    const logged = await simoneTool(env as any, {
      id: call.id,
      lease: call.lease,
      tool: "log_ask",
      task: JSON.stringify({ subject: "Plumber quote", summary: "Waiting on written quote from Ace Plumbing." }),
    }, NOW);
    expect(logged).toMatchObject({ ok: true });
    const askId = (logged as any).ask.id;

    const rem = await simoneTool(env as any, {
      id: call.id,
      lease: call.lease,
      tool: "set_reminder",
      task: JSON.stringify({ subject: "Sign the lease", remind_at: "2026-12-12" }),
    }, NOW);
    expect(rem).toMatchObject({ ok: true });
    const remId = (rem as any).reminder.id;

    const listed = await simoneTool(env as any, { id: call.id, lease: call.lease, tool: "list_open_asks" }, NOW);
    expect(listed).toMatchObject({ ok: true });
    expect((listed as any).rows).toHaveLength(2);

    // Nothing due yet at NOW
    expect(await dueFollowups(env.DB, NOW)).toEqual([]);

    // 25 hours later: open ask is due for daily chase; Dec 12 reminder is not due yet
    const dayLater = NOW + 25 * 3_600_000;
    const due1 = await dueFollowups(env.DB, dayLater);
    expect(due1.map((d) => d.id)).toEqual([askId]);

    // Marking ask chased advances next_chase_at by 24h (stays open)
    expect(await markFollowupChased(env.DB, askId, dayLater)).toBe(true);
    expect(await dueFollowups(env.DB, dayLater + 1000)).toEqual([]);

    // On Dec 12 at 9:05 AM Central: reminder is due, and marking it chased closes it out
    const dec12 = Date.parse("2026-12-12T15:05:00Z");
    const due2 = await dueFollowups(env.DB, dec12);
    expect(due2.some((d) => d.id === remId)).toBe(true);
    expect(await markFollowupChased(env.DB, remId, dec12)).toBe(true);

    // Complete the open ask with proof
    const done = await simoneTool(env as any, {
      id: call.id,
      lease: call.lease,
      tool: "complete_ask",
      task: JSON.stringify({ id: askId, proof: "Quote received and forwarded." }),
    }, dec12);
    expect(done).toMatchObject({ ok: true, ask: { id: askId, status: "done", proof: "Quote received and forwarded." } });

    const remaining = await simoneTool(env as any, { id: call.id, lease: call.lease, tool: "list_open_asks" }, dec12);
    expect((remaining as any).rows).toEqual([]);
  });
});
