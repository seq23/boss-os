import { describe, expect, it, vi } from "vitest";
import { salvageHandoff } from "../scripts/ops/simone.mjs";
import { unheardLines } from "../src/worker/boss/intake/voiceNotes";
import { simoneActivityLine } from "../src/shared/boss/mail/morning.mjs";
import {
  ERRAND_TZ,
  errandOffer,
  errandProblems,
  errandReplyNotice,
  extractConfirmationNumber,
  readErrandReply,
} from "../src/shared/boss/commands/parse.mjs";
import { validateSimoneOwnSend } from "../src/shared/boss/commands/simoneMail.mjs";
import { actionStop, extractBookingProof } from "../scripts/ops/lib/simone-browser.mjs";
import { computeFreeWindows } from "../src/worker/boss/commands/google";
import { followupNotice, parseCentralTimestamp } from "../src/worker/boss/agents/simoneAsks";
import { simoneFollowupsDue } from "../scripts/ops/errand-reminders.mjs";

describe("Simone Phases 1–5 (pure unit coverage)", () => {
  describe("Phase 1: clean human tone + morning email spend visibility (NO budget cap)", () => {
    it("strips internal jargon from handoff notices and voice note notices", () => {
      const badJson = salvageHandoff("not-json", { roster: [], message: { body: "" } });
      expect(badJson.dropped[0]).not.toMatch(/HANDOFF_UNREADABLE|NAMED STOP|\[tsk_/);
      expect(badJson.dropped[0]).toMatch(/couldn’t read my own handoff note/i);

      const dropped = salvageHandoff(JSON.stringify([{ employee: "emp_research", words: "Unquoted ask" }]), {
        roster: [{ id: "emp_research", name: "Camille", role: "Research", department: "research" }],
        message: { body: "Something else" },
      });
      expect(dropped.dropped[0]).not.toMatch(/HANDOFF_DROPPED|NAMED STOP|\[tsk_/);
      expect(dropped.dropped[0]).toContain("Camille");

      const voice = unheardLines([{ filename: "memo.m4a", reason: "audio too large" }]);
      expect(voice[0]).not.toMatch(/NAMED STOP|VOICE_NOTE_NOT_TRANSCRIBED|\[tsk_/);
      expect(voice[0]).toContain("memo.m4a");
    });

    it("formats Simone's daily activity/spend line for morning email visibility without any cap", () => {
      expect(simoneActivityLine({ runs: 0, spendCents: 0 })).toBe("Simone yesterday: no runs, $0.00 API spend.");
      expect(simoneActivityLine({ runs: 1, spendCents: 42 })).toBe("Simone yesterday: 1 run, $0.42 API spend.");
      expect(simoneActivityLine({ runs: 7, spendCents: 1235 })).toBe("Simone yesterday: 7 runs, $12.35 API spend.");
      expect(simoneActivityLine({ runs: 5, spendCents: 5000 })).not.toMatch(/cap|limit|budget/i);
    });
  });

  describe("Phase 2: remove outbound money word-list vetoes, keep action-time stops", () => {
    it("allows ordinary booking wording mentioning card or pay in errands and send_as_simone", () => {
      expect(
        errandProblems({
          subject: "Reservation request",
          request: "a table for two on Friday, December 12; please let us know if a card hold is required or if we pay on arrival",
        }),
      ).toEqual([]);

      const send = validateSimoneOwnSend({
        from: "simone@sequoiataylor.com",
        to: "host@bistro.example.com",
        subject: "Table for Sequoia Taylor (pay on arrival?)",
        body: "Hello, could you let us know if a card hold is required or if payment is on arrival? Best, Simone",
      });
      expect(send.ok).toBe(true);
    });

    it("keeps card-number regex and browser action-time stops intact", () => {
      expect(errandProblems({ subject: "Booking", request: "table for 2, card 4111 1111 1111 1111" }).join()).toMatch(/long number/);

      const blankEl = { password: false, card: false, checkbox: false, label: "", pressable: true, scopePassword: false, scopeCard: false, scopeAgreement: false };
      const blankPage = { captcha: false, paymentFrame: false };
      expect(actionStop({ action: "click", effect: "ordinary", element: { ...blankEl, card: true }, page: blankPage })).toBe("PAYMENT");
      expect(actionStop({ action: "click", effect: "ordinary", element: { ...blankEl, scopeCard: true }, page: blankPage })).toBe("PAYMENT");
      expect(actionStop({ action: "click", effect: "ordinary", element: { ...blankEl, scopeAgreement: true }, page: blankPage })).toBe("TERMS");
      expect(actionStop({ action: "click", effect: "ordinary", element: { ...blankEl, password: true }, page: blankPage })).toBe("PASSWORD");
      expect(actionStop({ action: "click", effect: "ordinary", element: blankEl, page: { ...blankPage, captcha: true } })).toBe("CAPTCHA");
    });
  });

  describe("Phase 3: FreeBusy open-window calculation", () => {
    it("merges overlapping busy blocks and returns open windows", () => {
      const t = (h: number) => Date.parse(`2026-12-12T${String(h).padStart(2, "0")}:00:00-06:00`);
      const free = computeFreeWindows(t(9), t(17), [
        { start: t(10), end: t(11) },
        { start: t(10) + 30 * 60_000, end: t(12) },
        { start: t(14), end: t(15) },
      ]);
      expect(free).toEqual([
        { start: t(9), end: t(10) },
        { start: t(12), end: t(14) },
        { start: t(15), end: t(17) },
      ]);
    });
  });

  describe("Phase 4: Central time default + structured confirmation proof", () => {
    it("uses America/Chicago for ERRAND_TZ", () => {
      expect(ERRAND_TZ).toBe("America/Chicago");
    });

    it("extracts confirmation_number and cancellation_policy for email errands and displays them in the notice", () => {
      expect(extractConfirmationNumber("Your confirmation number is RES-4821.")).toBe("RES-4821");
      expect(extractConfirmationNumber("Please send a confirmation email.")).toBeNull();

      const replyText = "We have confirmed your table for 8:00 pm on Friday. Confirmation #: BKG-9042. Free cancellation up to 24 hours before your reservation.";
      const offer = errandOffer(replyText);
      expect(offer.confirmation_number).toBe("BKG-9042");
      expect(offer.cancellation_policy).toContain("Free cancellation up to 24 hours");

      const read = readErrandReply(replyText, "host@bistro.example.test", "Re: Reservation request");
      const notice = errandReplyNotice({
        to: "host@bistro.example.test",
        asked: "a table for 2 on Friday at 8:00 pm",
        read,
        kind: "confirmed",
        confirmed: true,
        booking: { at: Date.parse("2026-12-12T02:00:00Z"), tz: ERRAND_TZ },
        decideOpen: false,
      });
      expect(notice.details.some((d) => d === "Confirmation number: BKG-9042")).toBe(true);
      expect(notice.details.some((d) => d.startsWith("Cancellation policy: Free cancellation up to 24 hours"))).toBe(true);
    });

    it("extracts confirmation_number and cancellation_policy from browser booking confirmation text", () => {
      const proof = extractBookingProof("You're booked! Reservation #778123 for 2 guests. Cancel at least 12 hours ahead for no fee.");
      expect(proof.confirmation_number).toBe("778123");
      expect(proof.cancellation_policy).toContain("Cancel at least 12 hours ahead");
    });
  });

  describe("Phase 5: follow-through timestamps, plain notices, and daily chaser script", () => {
    it("parses YYYY-MM-DD in Central time (09:00 America/Chicago) and builds plain-English notices", () => {
      const dec12 = parseCentralTimestamp("2026-12-12");
      expect(dec12).toBe(Date.parse("2026-12-12T15:00:00.000Z")); // 9:00 AM CST (UTC-6)

      const notice = followupNotice({
        id: "ask_1",
        subject: "Call Dr. Lee's office",
        summary: "Remind me on the 12th to confirm appointment.",
        status: "open",
        proof: null,
        next_chase_at: null,
        remind_at: dec12,
        kind: "reminder",
        unconfirmed_voice: 0,
        last_chased_at: null,
        created_at: Date.parse("2026-12-08T15:00:00Z"),
        updated_at: Date.parse("2026-12-08T15:00:00Z"),
      });
      expect(notice.subject).toBe("Reminder: Call Dr. Lee's office");
      expect(notice.happened).toContain("Central time");
      expect(notice.happened).not.toMatch(/NAMED STOP|\[tsk_/);
    });

    it("sends due follow-ups from Simone and marks them chased", async () => {
      const posted: Array<{ path: string; body?: unknown }> = [];
      const api = {
        post: vi.fn(async (path: string, body?: unknown) => {
          posted.push({ path, body });
          if (path === "/simone/followups/due") {
            return {
              followups: [
                { id: "ask_42", kind: "reminder", subject: "Reminder: Renew passport", happened: "Here is your reminder.", details: ["Check expiry date."] },
              ],
            };
          }
          return { chased: true };
        }),
      };
      const fakeFetch = vi.fn(async () => new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }));
      const senders = () => [{ name: "Simone", from: "Simone <simone@sequoiataylor.com>", reply_to: "simone@sequoiataylor.com", key: "test-key" }];

      const res = await simoneFollowupsDue(api, fakeFetch as unknown as typeof fetch, senders as never);
      expect(res.sent).toBe(1);
      expect(res.failed).toEqual([]);
      expect(posted).toEqual([
        { path: "/simone/followups/due", body: undefined },
        { path: "/simone/followups/chased", body: { id: "ask_42" } },
      ]);
    });
  });
});
