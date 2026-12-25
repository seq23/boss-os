import { describe, expect, it, vi } from "vitest";
import { owedLines, workLines } from "../src/shared/boss/supervision/owed.mjs";
import { ancestralReminder, emailTally, macQuietReminder, tallyOwed } from "../scripts/ops/errand-reminders.mjs";
import { practiceNudges } from "../scripts/ops/practice-nudges.mjs";
import { prepsOwed } from "../scripts/ops/meeting-prep.mjs";
import { loginsOwed, outputLines } from "../scripts/ops/credential-check.mjs";
import { restGuard } from "../scripts/ops/rest-guard.mjs";
import { main as redJobs } from "../scripts/ops/red-jobs.mjs";

// What a sender owed against what it did: the real functions, fake Boss OS and fake mail only.

const senders = (who: string) => [{ name: who, from: `${who} <${who.toLowerCase()}@sequoiataylor.com>`, reply_to: `${who.toLowerCase()}@sequoiataylor.com`, key: "test" }];
const mail = (status: number) => (async () => new Response("{}", { status })) as any;
// Says what it is and can be answered, or the send-time gate holds it and the mail service is never reached.
const notice = { subject: "TEST the reminder for today", happened: "TEST only, nothing to do.", details: [], decide: [] };
const counted = (t: { owed: number; sent: number; unread: boolean }) =>
  workLines(owedLines(tallyOwed(t), "emails sent", "every queue was read and no email was due"));

describe("the email queues count what was due, apart from what could not be looked at", () => {
  it("due and sent is one owed, one done", async () => {
    const t = emailTally();
    await ancestralReminder({ post: async () => ({ due: true, day: "2026-12-30", notice }) }, mail(200), senders, t);
    expect(t).toEqual({ owed: 1, sent: 1, unread: false });
    expect(counted(t).owed_count).toBe(1);
  });

  it("due and refused by the mail service is still owed, so the run is short", async () => {
    const t = emailTally();
    let asked = 0;
    const refused = (async (...a: any[]) => { asked++; return (mail(403) as any)(...a); }) as any;
    await ancestralReminder({ post: async () => ({ due: true, day: "2026-12-30", notice: { ...notice, subject: "TEST a second reminder, refused" } }) }, refused, senders, t);
    expect(asked).toBeGreaterThan(0);
    expect(t).toEqual({ owed: 1, sent: 0, unread: false });
  });

  it("nothing due says why; no answer from the queue is unknown, never zero", async () => {
    const quiet = emailTally();
    await ancestralReminder({ post: async () => ({ due: false, reason: "not the window" }) }, mail(200), senders, quiet);
    expect(counted(quiet)).toMatchObject({ owed_count: 0, owed_why: "every queue was read and no email was due" });

    const none = emailTally();
    await ancestralReminder({ post: async () => undefined }, mail(200), senders, none);
    expect(counted(none).owed_count).toBe(-1);
    expect(counted(none)).not.toHaveProperty("owed_why");

    const missing = emailTally();
    await macQuietReminder({ post: async () => { throw new Error("POST /x → 404"); } }, mail(200), senders, missing);
    expect(counted(missing).owed_count).toBe(-1);
  });

  it("practice nudges: every due one is owed, a refused one is not done, a missing list is unread", async () => {
    const t = emailTally();
    const due = [{ day: "2026-12-24", kind: "morning", notice }, { day: "2026-12-24", kind: "evening", notice }];
    let n = 0;
    await practiceNudges({ post: async () => ({ due }) }, async () => ({ ok: n++ === 0, status: 500 }), senders, t);
    expect(t).toEqual({ owed: 2, sent: 1, unread: false });

    const blind = emailTally();
    await practiceNudges({ post: async () => ({}) }, async () => ({ ok: true }), senders, blind);
    expect(tallyOwed(blind)).toBeNull();
  });
});

describe("a job that could not look never says nothing was owed", () => {
  it("meeting prep with a calendar it could not read", () => {
    expect(prepsOwed(0, ["  ✓ work: 3 events", "  ✗ personal: refused"])).toBeNull();
    expect(prepsOwed(0, ["  ✓ work: 3 events"])).toBe(0);
  });

  it("logins: each is owed once; one that gave no answer leaves the check short", () => {
    const probes = [{ id: "a", state: "live" }, { id: "b", state: "unknown" }];
    const applied = [{ id: "a", state: "live" }, { id: "worker", state: "live" }];
    expect(loginsOwed(probes, applied)).toBe(3);
    expect(outputLines(probes, applied).at(-1)).toBe("OUTPUT 2 logins checked");
  });

  it("the rest guard: unread logs are unknown, a quiet day is one day checked", async () => {
    const at = Date.parse("2026-12-24T18:00:00Z");
    const run = async (read: () => Promise<unknown>) => {
      const lines: string[] = [];
      await restGuard({ now: at, dir: "/nonexistent-rest-guard", read: read as any, send: vi.fn(), log: (l: string) => lines.push(l) });
      return workLines(lines.join("\n")).owed_count;
    };
    expect(await run(async () => null)).toBe(-1);
    expect(await run(async () => [])).toBe(1);
  });

  it("red jobs: none stopped says so; a half that could not be read is unknown", async () => {
    const run = async (duties: () => Promise<unknown[]>) => {
      const lines: string[] = [];
      await redJobs({
        list: () => "PID\tStatus\tLabel\n-\t0\tcom.seq.boss-example\n", logs: () => ({}) as any, duties: duties as any,
        briefs: (async () => []) as any, manifest: (() => ({ rows: [] })) as any, paused: (() => new Map()) as any,
        now: Date.parse("2026-12-24T18:00:00Z"), write: (() => {}) as any, log: (l: string) => lines.push(l), err: () => {},
      });
      return workLines(lines.join("\n"));
    };
    const fine = async () => [{ duty_id: "duty_example", outcome: "succeeded", finished_at: Date.parse("2026-12-24T12:00:00Z") }];
    expect(await run(fine)).toMatchObject({ owed_count: 0, owed_why: "every Mac job and Boss OS duty was read and none had stopped" });
    // No duty run at all is a broken read, never a quiet day.
    expect((await run(async () => [])).owed_count).toBe(-1);
    const blind = await run(async () => { throw new Error("refused"); });
    expect(blind.owed_count).toBe(-1);
  });
});
