/**
 * EMAIL ONLY WHEN SHE MUST ACT (owner, 7 Nov 2026: "either consolidate the emails or make those
 * notifications on some page inside boss os only"). Her inbox on 7 Nov: fifteen "Reminder:" emails
 * from Simone in one minute, each "Nothing to decide — this is just so you know."
 *
 * The one gate is `sendNotice` in the drain on her Mac: a notice written with needs_her = 0 never
 * reaches the mail sender; a notice that needs her still does. Synthetic data.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { sendNotice, ON_PAGE, WITH_SIMONE, alarmNoticeEmail } from "../scripts/ops/task-notices.mjs";
import { needsHer, startedBySystem } from "../src/shared/boss/mail/noticeGate.mjs";
import { reminderEmail } from "../src/shared/boss/openLoops/openLoops.mjs";

process.env.BOSS_OS_MAIL_KEY = process.env.BOSS_OS_MAIL_KEY ?? "test-key-not-real";
process.env.BOSS_OS_FALLBACK_MAIL_KEY = process.env.BOSS_OS_FALLBACK_MAIL_KEY ?? "test-fallback-not-real";

const counting = () => {
  const calls: string[] = [];
  const bodies: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => { calls.push(String(url)); bodies.push(String(init?.body ?? "")); return new Response(JSON.stringify({ id: "re_synthetic" }), { status: 200 }); }) as unknown as typeof fetch;
  return { calls, bodies, fetchImpl };
};

const loop = { id: "olp_synthetic", title: "A synthetic loop", finish_line: "Live", next_step: "Sign in to the store", owner: "sequoia", next_date: "2026-11-06" };
const mail = reminderEmail(loop, { origin: "https://boss.example", late: 1, nth: 1 });

describe("the one gate: a notice that needs nothing from her never calls the mail sender", () => {
  it("a reminder written as its writer writes it (needs_her from needsHer) is kept off email", async () => {
    const notice = { kind: "open_loop_reminder", from_name: "Simone", task_id: loop.id, subject: mail.subject, body: mail.body, needs_her: needsHer({ kind: "open_loop_reminder" }) ? 1 : 0 };
    expect(notice.needs_her).toBe(0);
    const { calls, fetchImpl } = counting();
    expect(await sendNotice(notice, { fetchImpl, to: "owner@example.com" })).toBe(ON_PAGE);
    expect(calls).toEqual([]);
  });

  it("a Done notice for work an alarm started by itself, and a pause that restarts itself, stay off email", async () => {
    for (const kind of ["done#0", "stop:CODEX_LIMIT"]) {
      const { calls, fetchImpl } = counting();
      const notice = { kind, from_name: "Kendra", task_id: "tsk_synthetic03", subject: "Done (partial): a synthetic alarm", body: "Synthetic.", needs_her: needsHer({ kind, systemStarted: true }) ? 1 : 0 };
      expect(needsHer({ kind }), `${kind} for work she asked for`).toBe(true);
      expect(await sendNotice(notice, { fetchImpl, to: "owner@example.com" })).toBe(ON_PAGE);
      expect(calls).toEqual([]);
    }
  });

  it("a job that failed goes to her as an alarm with its one recommendation", async () => {
    const notice = {
      kind: "job_failed", from_name: "Simone", task_id: "kdp-books-daily", needs_her: 1,
      subject: "Synthetic office outreach produced nothing",
      body: ["What broke: \"Synthetic office outreach\": It ran and produced 0 emails sent, and nothing says there was nothing to do.",
        "What was lost: Nothing was made on that run.",
        "What is being done: Nothing is fixed yet. A repair is open and Porter has it.",
        "Recommendation: Let the repair run, and pause the job only if you no longer want this work"].join("\n"),
    };
    const laid = alarmNoticeEmail(notice);
    expect(laid).not.toBeNull();
    const { bodies, fetchImpl } = counting();
    expect(await sendNotice(notice, { fetchImpl, to: "owner@example.com" })).toBe(WITH_SIMONE);
    expect(bodies).toEqual([]);
    expect(await sendNotice({ ...notice, tried: "{}" }, { fetchImpl, to: "owner@example.com" })).toBeNull();
    const sent = bodies.join("\n");
    for (const part of ["Synthetic office outreach produced nothing", "Let the repair run", "Sent again in two working days"]) expect(sent).toContain(part);
  });

  it("reads a record it cannot read as no Simone turn", async () => {
    const { bodies, fetchImpl } = counting();
    for (const tried of ["garbage", "null", "[]", "1"]) {
      expect(await sendNotice({ kind: "stopped", needs_her: 1, tried }, { fetchImpl, to: "owner@example.com" }), tried).toBe(WITH_SIMONE);
    }
    expect(bodies).toEqual([]);
  });

  it("a notice that needs her still calls the mail sender (negative proof)", async () => {
    for (const n of [
      { kind: "stopped", needs_her: needsHer({ kind: "stopped" }) ? 1 : 0, tried: "{}" },
      // Work she asked for, however she asked (research, a prep, a reply): its answer is emailed.
      { kind: "done#0", needs_her: needsHer({ kind: "done#0" }) ? 1 : 0 },
      { kind: "missing_secret", needs_her: 1 },
    ]) {
      expect(n.needs_her).toBe(1);
      const { calls, fetchImpl } = counting();
      const out = await sendNotice({ ...n, from_name: "Simone", task_id: "tsk_synthetic04", subject: n.kind === "stopped" ? "Stopped: a synthetic job" : "Your synthetic job", body: "\"A synthetic job\" has an answer. Reply to clear it." }, { fetchImpl, to: "owner@example.com" });
      expect(out, n.kind).not.toBe(ON_PAGE);
      expect(calls.length, `${n.kind}: ${out}`).toBeGreaterThan(0);
    }
  });

  it("an old row with no field goes to Simone, never to silence and never straight to her", async () => {
    const { calls, fetchImpl } = counting();
    const out = await sendNotice({ kind: "could_not_do", from_name: "Simone", task_id: "tsk_synthetic05", subject: "Could not do: a synthetic job", body: "Synthetic. Reply to this email." }, { fetchImpl, to: "owner@example.com" });
    expect(out).toBe(WITH_SIMONE);
    expect(calls).toEqual([]);
  });
});

describe("a repair's stop never reaches her inbox, even on a row from before needs_her (7 Nov 2026)", () => {
  it("the drain answers ON_PAGE without posting anything; her own task's stop still emails", async () => {
    const { sendNotice, ON_PAGE } = await import("../scripts/ops/task-notices.mjs");
    process.env.BOSS_OS_MAIL_KEY = process.env.BOSS_OS_MAIL_KEY ?? "test-key-not-real";
    // The send's archive copy goes to a temp folder, never her Mac's real pending-mail folder.
    const { mkdtempSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
    process.env.BOSS_OS_SENT_MAIL_DIR = mkdtempSync(join(tmpdir(), "notice-gate-sent-"));
    const posts: string[] = [];
    const fetchImpl = (async (url: string) => { posts.push(String(url)); return new Response(JSON.stringify({ id: "x" }), { status: 200 }); }) as any;
    const notice = { kind: "stopped", from_name: "Danielle", task_id: "tsk_m5repair01", subject: "Stopped: Fix a held email", body: '"Fix a held email" — I tried this three times and could not finish: it stopped. To clear it by email, reply.', needs_her: 1, tried: "{}" };
    const repair = { id: "tsk_m5repair01", title: "Fix a held email", input: JSON.stringify({ origin: "repair", repair_kind: "held_mail" }) };
    expect(await sendNotice(notice, { fetchImpl, to: "owner@example.com", task: repair })).toBe(ON_PAGE);
    expect(posts).toEqual([]);
    // Negative proof: the same stop on work she asked for is emailed.
    const hers = { ...repair, input: JSON.stringify({ origin: "email" }) };
    expect(await sendNotice(notice, { fetchImpl, to: "owner@example.com", task: hers })).toBeNull();
    expect(posts.some((u) => u.includes("resend"))).toBe(true);
  });
});

describe("a job of hers that never started is the team's, not her email (7 Nov 2026)", () => {
  it("never claimed → page row; claimed and then failed → her email", async () => {
    const { sendNotice, ON_PAGE, neverStarted } = await import("../scripts/ops/task-notices.mjs");
    const { mkdtempSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
    process.env.BOSS_OS_SENT_MAIL_DIR = mkdtempSync(join(tmpdir(), "notice-never-started-"));
    process.env.BOSS_OS_MAIL_KEY = process.env.BOSS_OS_MAIL_KEY ?? "test-key-not-real";
    const posts: string[] = [];
    const fetchImpl = (async (url: string) => { posts.push(String(url)); return new Response(JSON.stringify({ id: "x" }), { status: 200 }); }) as any;
    const notice = { kind: "stopped", from_name: "Kendra", task_id: "tsk_m5never01", subject: "Stopped: Tools worth knowing about", body: '"Tools worth knowing about" — I tried this three times and could not finish: it did not run. To clear it by email, reply.', needs_her: 1, tried: "{}" };
    const idle = { id: "tsk_m5never01", title: "Tools worth knowing about", input: "{}", error: "No device claimed this run in the 25 hours since it was parked. The claimer on her Mac (com.seq.boss-agent) is not picking work up; the work did not happen." };
    expect(neverStarted(idle)).toBe(true);
    expect(await sendNotice(notice, { fetchImpl, to: "owner@example.com", task: idle })).toBe(ON_PAGE);
    expect(posts).toEqual([]);
    const ran = { ...idle, error: "The research came back empty twice." };
    expect(neverStarted(ran)).toBe(false);
    expect(await sendNotice(notice, { fetchImpl, to: "owner@example.com", task: ran })).toBeNull();
    expect(posts.some((u) => u.includes("resend"))).toBe(true);
  });
});

describe("a row's kind decides at read time, not a stale needs_her (13 Nov 2026)", () => {
  // Rows written before 7 Nov carry the column's default of 1 (migration 0353) and were still emailed.
  it("an old reminder or update row marked needs_her = 1 never reaches the mail sender; a real ask with the same mark does", async () => {
    for (const kind of ["open_loop_reminder", "update"]) {
      const { calls, fetchImpl } = counting();
      expect(await sendNotice({ kind, needs_her: 1, from_name: "Simone", task_id: loop.id, subject: mail.subject, body: mail.body }, { fetchImpl, to: "owner@example.com" }), kind).toBe(ON_PAGE);
      expect(calls, kind).toEqual([]);
    }
    // Negative proof: the same mark on a kind that asks her still emails.
    const { calls, fetchImpl } = counting();
    expect(await sendNotice({ kind: "could_not_do", needs_her: 1, tried: "{}", from_name: "Simone", task_id: "tsk_synthetic06", subject: "Could not do: a synthetic job", body: "Synthetic. Reply to this email." }, { fetchImpl, to: "owner@example.com" })).toBeNull();
    expect(calls.some((u) => u.includes("resend"))).toBe(true);
  });
});

describe("who started it: one rule for the Worker and the morning email (13 Nov 2026)", () => {
  it("a repair and a duty's own run are the system's; anything she asked for, however she asked, is hers", () => {
    expect(startedBySystem({ origin: "repair", repair_kind: "held_mail" })).toBe(true);
    expect(startedBySystem(JSON.stringify({ duty_id: "duty_synthetic", delivers: "sourcing_candidates" }))).toBe(true);
    expect(startedBySystem({}, { dutyRun: true }), "a duty run from before the stamp").toBe(true);
    // Hers: an email to an employee, the employee page, a dated waiting-on check-in, and anything unknown.
    expect(startedBySystem({ from: "o@example.com", duty_id: "duty_synthetic" })).toBe(false);
    expect(startedBySystem({ mail_id: "iml_synthetic" }, { dutyRun: true })).toBe(false);
    expect(startedBySystem({ source: "employee_page", build_ask: true, duty_id: "duty_synthetic" })).toBe(false);
    expect(startedBySystem({ origin: "repair", repair_kind: "waiting_on" })).toBe(false);
    expect(startedBySystem({})).toBe(false);
    expect(startedBySystem("not json")).toBe(false);
  });
});

describe("Kendra's two alarms go as an alarm with nothing for her to do (13 Nov 2026)", () => {
  const duty = { kind: "duty_not_running", needs_her: 1, from_name: "Kendra", task_id: "duty_synthetic", subject: "Not running for 2 days: A synthetic sweep",
    body: 'What broke: "A synthetic sweep" has not run for 2 days. The AI it may use is out of usage.\nWhat was lost: Nothing. The job is kept, and nothing was sent to anyone.\nWhat is being done: It is set to start again by itself when the usage is back, Sat, Nov 14, 3:00 PM Central.' };
  it("the three parts the Worker wrote are the email's parts, line 1 says nothing to do, and no Decide list asks her anything", () => {
    const e = alarmNoticeEmail(duty)!;
    expect(e.layout).toBe("alarm");
    expect(e.text.split("\n")[0]).toBe('"A synthetic sweep" has not run for 2 days. Nothing to do.');
    expect(e.text).toContain("What was lost: Nothing. The job is kept");
    expect(e.text).toContain("Sat, Nov 14, 3:00 PM Central");
    expect(e.text).not.toMatch(/^Decide \(/m);
    expect(e.text).not.toMatch(/only you|try again|drop it/i);
    // Any other notice, or one missing its parts, is not laid out here.
    expect(alarmNoticeEmail({ ...duty, kind: "could_not_do" })).toBeNull();
    expect(alarmNoticeEmail({ ...duty, body: "Synthetic." })).toBeNull();
  });
  it("goes to Simone first, and is emailed once through the mail sender after she could not clear it", async () => {
    const { calls, fetchImpl } = counting();
    expect(await sendNotice(duty, { fetchImpl, to: "owner@example.com" })).toBe(WITH_SIMONE);
    expect(calls).toEqual([]);
    expect(await sendNotice({ ...duty, tried: "{}" }, { fetchImpl, to: "owner@example.com" })).toBeNull();
    expect(calls.filter((u) => u === "https://api.resend.com/emails")).toHaveLength(1);
  });
});

describe("a reply to an ask said by voice", () => {
  const notice = { id: "tn_voice", kind: "simone_result", from_name: "Simone", task_id: "tsk_voice", needs_her: 1, subject: "By voice: call the printer Friday", body: "Noted." };
  const task = { id: "tsk_voice", input: JSON.stringify({ agent: "simone", source: "voice", body: "Call the printer Friday." }) };

  it("goes to her own address as a new message, with no thread and no Re:", async () => {
    const sent: { to: unknown; subject: string; headers?: Record<string, string> }[] = [];
    const fetchImpl = async (_url: unknown, init: { body: string }) => { sent.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); };
    expect(await sendNotice(notice, { fetchImpl: fetchImpl as never, to: "owner@example.com", task: task as never })).toBeNull();
    expect(sent).toHaveLength(1);
    expect([sent[0]!.to].flat()).toEqual(["owner@example.com"]);
    expect(sent[0]!.subject).toMatch(/^By voice: call the printer Friday( ·|$)/);
    expect(sent[0]!.headers?.["In-Reply-To"]).toBeUndefined();
  });

  it("is not sent for any other source", async () => {
    const other = { ...task, input: JSON.stringify({ agent: "simone", source: "boss", body: "x" }) };
    expect(await sendNotice(notice, { fetchImpl: (async () => { throw new Error("sent"); }) as never, to: "owner@example.com", task: other as never }))
      .toBe("The original Simone mail task could not be read");
  });
});

/** One real tick of the drain against a stand-in Boss OS whose pending list holds `held` notices with Simone. */
async function tick(held: number): Promise<{ status: number | null; out: string }> {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/boss/auth/unlock") res.setHeader("set-cookie", "s=1; Path=/");
    res.end(JSON.stringify({ data: req.url === "/api/boss/task-notices/pending" ? { items: [], held_for_simone: held } : {} }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const home = mkdtempSync(path.join(tmpdir(), "notice-tick-"));
  try {
    const { port } = server.address() as { port: number };
    const child = spawn("node", ["scripts/ops/task-notices.mjs"], {
      env: { ...process.env, HOME: home, BOSS_OS_ORIGIN: `http://127.0.0.1:${port}`, BOSS_PASSCODE: "test-not-real", BOSS_JOB_KEY: "test-not-real" },
      timeout: 30_000,
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const status = await new Promise<number | null>((done) => child.on("close", done));
    return { status, out };
  } finally {
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
}

it("the drain's own tick logs the count held for Simone, and stays quiet when none are held", async () => {
  const two = await tick(2);
  expect(two.status).toBe(0);
  expect(two.out).toContain("2 notice(s) with Simone: she has not tried it yet");
  const none = await tick(0);
  expect(none.status).toBe(0);
  expect(none.out).toContain("nothing to send");
  expect(none.out).not.toContain("with Simone");
}, 60_000);
