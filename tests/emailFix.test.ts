/**
 * THE EMAIL FIX (owner, 23 Oct 2026), rules 1, 3 and 4: the senders that stopped mailing her, the
 * stopped-task notice, and the bounce agent. Synthetic data only (the repo is public).
 */
import { describe, expect, it } from "vitest";
import { chooseReplacement } from "../src/worker/boss/outreach/bounceFix";
import { planRisk } from "../scripts/ops/risk-watch.mjs";
import { planLocks } from "../scripts/ops/outside-locks.mjs";
import { planArchive } from "../scripts/ops/archive-audit.mjs";
// @ts-expect-error — plain ESM with no declaration file
import { failedChecksWords, planMail } from "../scripts/ops/repo-change.mjs";

// @ts-expect-error — plain ESM with no declaration file
import { pickPeople } from "../scripts/ops/people-worth-a-call.mjs";
import { ownerLine } from "../src/shared/boss/mail/ownerLayout.mjs";
import { layoutEmail } from "../src/shared/boss/mail/plain.mjs";
import { tailLine } from "../scripts/ops/boss-mail-tail-report.mjs";
import { stoppedEmail, stillStopped, mergeNotices } from "../scripts/ops/task-notices.mjs";
import { layoutProblem, lineProblems, refCode } from "../src/shared/boss/mail/plain.mjs";

describe("the bounce agent finds a replacement at the same organisation, never a guess (rule 4)", () => {
  const base = { bounced: "old.person@clinic-example.com", website: "https://www.clinic-example.com", suppressed: new Set<string>() };
  it("someone there who wrote to us comes first — a proven inbox", () => {
    const c = chooseReplacement({ ...base, pages: [{ url: "https://www.clinic-example.com/contact", html: "info@clinic-example.com" }], repliers: [{ email: "front.desk@clinic-example.com", classification: "not_now", gmail_message_id: "m1" }] });
    expect(c).toEqual({ email: "front.desk@clinic-example.com", source: "replied", source_url: "gmail:message/m1" });
  });
  it("else an address the organisation publishes on its own site, with the page it came from", () => {
    const c = chooseReplacement({ ...base, pages: [{ url: "https://www.clinic-example.com/contact", html: '<a href="mailto:info@clinic-example.com">x</a> vendor@webfirm-example.com' }], repliers: [] });
    expect(c).toEqual({ email: "info@clinic-example.com", source: "website", source_url: "https://www.clinic-example.com/contact" });
  });
  it("never the bounced address, a suppressed one, another organisation's, a complaint or unsubscribe sender — and null rather than a guess", () => {
    expect(chooseReplacement({ ...base, pages: [{ url: "u", html: "old.person@clinic-example.com vendor@webfirm-example.com" }], repliers: [] })).toBeNull();
    expect(chooseReplacement({ ...base, suppressed: new Set(["info@clinic-example.com"]), pages: [{ url: "u", html: "info@clinic-example.com" }], repliers: [] })).toBeNull();
    expect(chooseReplacement({ ...base, pages: [], repliers: [{ email: "boss@clinic-example.com", classification: "unsubscribe", gmail_message_id: "m2" }, { email: "x@clinic-example.com", classification: "complaint", gmail_message_id: "m3" }] })).toBeNull();
    expect(chooseReplacement({ ...base, website: null, pages: [], repliers: [] })).toBeNull();
  });
});

describe("Toni's routine risk folds into the morning email; only money at risk is its own email (rules 1, 3)", () => {
  const plan = planRisk([
    { key: "openrouter", state: "alert", was: "ok", line: "New OpenRouter spend: $0.0120 since the last check (balance $3.10). Something called a paid model." },
    { key: "renewal:example.com", state: "alert", was: null, line: "example.com renews November 2." },
    { key: "charge:abc", state: "notice", was: null, line: 'Charge notice October 22: example.com — "Your receipt" (personal Gmail).' },
    { key: "cloudflare", state: "stop", was: null, line: "Cloudflare bills cannot be read: the token has no Billing Read permission." },
    { key: "dkim:example.org", state: "alert", was: null, line: "example.org: no Google DKIM key published." },
    { key: "sender:guides", state: "paused", was: "ok", line: "hello@example.org: bounce rate 4% — already paused." },
    { key: "sender:other", state: "ok", was: "alert", line: "fine" },
  ]);
  it("money at risk → a problem email after the team's fix job is open; renewals → Decide; receipts → a line; chores → fix jobs; bounces → the bounce agent", () => {
    expect(plan.urgent?.subject).toBe("Paid AI calls are being charged — the team is on it");
    expect(plan.urgent?.ref).toBe("risk:openrouter");
    expect(plan.fixes.map((f) => f.title)).toEqual([
      "Paid AI calls on OpenRouter — switch them back to free",
      "Toni cannot check Cloudflare bills",
      "Publish the Google DKIM key for example.org",
    ]);
    expect(plan.decide.map((d) => d.title)).toEqual(["Renew example.com?"]);
    expect(plan.decide[0]!.buttons[0]!.url).toMatch(/^https:\/\/lookup\.icann\.org\//);
    expect(plan.lines).toEqual([
      "Outreach from other is back to normal.",
      { text: 'New receipt from example.com: "Your receipt".', links: [{ label: "Open the email", url: expect.stringMatching(/^https:\/\/mail\.google\.com\/mail\/u\/0\/#search\//) }] },
      "Couldn't check Cloudflare bills today; the team has it and will look again tomorrow.",
    ]);
    const laid = layoutProblem({ who: "Toni", ...plan.urgent! });
    expect(laid.problems).toEqual([]);
    expect(laid.text).toMatch(/^What happened: New OpenRouter spend: \$0\.0120 since the last check \(balance \$3\.10\)\.\nWhat we did: Opened a job/);
  });
  it("every line and decision it writes is plain", () => {
    for (const l of plan.lines) expect(lineProblems(typeof l === "string" ? l : l.text)).toEqual([]);
    for (const d of plan.decide) expect(lineProblems(`${d.title} ${d.body}`)).toEqual([]);
  });
  it("account locks are hers to answer (Decide, one tap to the notice); a gone lock is a line; an unreadable mailbox is a fix job", () => {
    const l = planLocks([
      { key: "lock:spry:linkedin.com:x", state: "alert", domain: "linkedin.com", subject: "Your account is restricted", line: 'October 21 linkedin.com: "Your account is restricted" (personal Gmail).' },
      { key: "lock:spry:etsy.com:y", state: "cleared", was: "alert", line: "gone" },
      { key: "mailbox:spry", state: "stop", line: "The spry.vc mailbox could not be read (403)." },
    ]);
    expect(l.decide.map((d) => d.title)).toEqual(["Answer the linkedin.com notice on your account?"]);
    expect(l.lines).toEqual(["An account notice from etsy.com is outside the latest check window."]);
    expect(l.fixes.length).toBe(1);
  });
});

describe("Zora's audit and the tail are lines, not emails (rule 1)", () => {
  it("Zora: one line for what was fixed and filed; flagged items name their owner; an unreadable source is a fix job", () => {
    const p = planArchive({ fixing: 2, filed: 1, flagged: [{ owner: "Camille", line: "The research index is 20 days old." }], stops: [{ key: "open_loops", line: "x" }] });
    expect(p.lines).toEqual([
      "Zora's Friday check: 2 out-of-date documents are being brought up to date by Danielle; 1 delivered piece filed where you can find it.",
      "Zora flagged to Camille: The research index is 20 days old.",
    ]);
    expect(p.fixes.map((f) => f.title)).toEqual(["Zora cannot check open loops"]);
  });
  it("the tail: the report's plain second line; an INCOMPLETE run says it is still being worked on", () => {
    expect(tailLine("Fix the footer\nDanielle fixed the footer link and it is live.\nFRICTION_FIXED: 1", "Re: Fix the footer")).toEqual({ line: 'Your email "Fix the footer": Danielle fixed the footer link and it is live.', incomplete: false });
    expect(tailLine("x\n\nINCOMPLETE: ended\nFRICTION_FIXED: 0", "Make the cover").line).toBe('Your email "Make the cover": still being worked on; the team is finishing it.');
  });
});

describe("a Stopped email is a problem email, and only while it is true (rule 3)", () => {
  const notice = { from_name: "Simone", task_id: "tsk_m5jh8bjbxmhtfz1w", subject: "Stopped: Make the cover [tsk_m5jh8bjbxmhtfz1w]", body: '"Make the cover" stopped and did not finish.\n\nWaiting on: a word from you. Why: I tried this 3 times and could not finish: the model answered without the file. To clear it by email: reply "try again".\n\nReply to this email and your answer goes straight back to this job. tsk_m5jh8bjbxmhtfz1w' };
  it("What happened → What we did → Status, one Decide, the job code hidden in the header", () => {
    const e = stoppedEmail(notice);
    expect(e.problems).toEqual([]);
    // The owner layout (7 Nov 2026): a stop waits on her reply, so its subject carries the REF code.
    expect(e.subject).toBe(`Stopped: Make the cover · REF ${refCode("tsk_m5jh8bjbxmhtfz1w")}`);
    // 23 Nov 2026 live read: the words to reply with are quoted, and the same three choices are offered everywhere.
    expect(e.text.split("\n")[0]).toMatch(/^"Make the cover" stopped before it finished.* Reply "try again", "drop it", or what to change\.$/);
    expect(e.text.match(/try again/g)?.length).toBe(2);
    expect(e.text).toContain('What happened: "Make the cover" stopped before it finished: the model answered without the file.');
    expect(e.text).toContain("What we did: Tried it 3 times, and sent nothing to anyone outside Boss OS.");
    expect(e.text).toContain("What was lost: Nothing. Everything was kept as it was.");
    expect(e.text).toMatch(/^Status: Waiting for your word\./m);
    expect(e.refs).toEqual(["tsk_m5jh8bjbxmhtfz1w"]);
    // The code never shows as words; the one place it rides is the button's link to the job's own
    // screen (as in the morning email's taskUrl), so the button opens that job, not the home page.
    expect(`${e.subject}${e.text.replace(/https?:\/\/\S+/g, "")}`).not.toMatch(/tsk_/);
    expect(e.text).toContain("See the job in Boss OS: https://boss.sequoiataylor.com/?task=tsk_m5jh8bjbxmhtfz1w");
  });
  it("the router's refusal is said in her words, and the button opens the job itself (6 Nov 2026 live read)", () => {
    const refused = { ...notice, body: notice.body.replace("the model answered without the file", "No model on this place satisfied policy: 8 of 15 refused at capability — model is cleared to low risk, task is high") };
    const e = stoppedEmail(refused);
    expect(e.problems).toEqual([]);
    expect(e.text).not.toMatch(/satisf|policy|capability|cleared to low risk/i);
    expect(e.text).toContain("none of the AI models this job is allowed to use was cleared for work this important");
    expect(e.text).not.toMatch(/See the job in Boss OS: https:\/\/boss\.sequoiataylor\.com\/\s*$/m);
  });
  it("a task that is running or done again is a false alarm; duplicates are one email", () => {
    expect(stillStopped({ status: "running" })).toBe(false);
    expect(stillStopped({ status: "done" })).toBe(false);
    expect(stillStopped(null)).toBe(false);
    expect(stillStopped({ status: "failed" })).toBe(true);
    const groups = mergeNotices([notice, { ...notice, subject: "Stopped: Make the cover" }, { ...notice, from_name: "Toni" }]);
    expect(groups.length).toBe(2);
    expect(groups[0]!.also.length).toBe(1);
  });
});

import { doneSubject, shortJobTitle } from "../src/shared/boss/service/doneSubject.mjs";
describe("a finished job's subject says whether it was done (6 Nov 2026 live read)", () => {
  it("a result that did not do the thing is 'Needs you', never 'Done'; no address or half title in the subject", () => {
    const title = "Send one gentle nudge to Lauren Taylor (lauren@bearimpactfund.com), in our existing thread from the West Peek address";
    const s = doneSubject(title, "The nudge to Lauren has not been sent, and she is not marked as nudged.\n\nDetails…");
    expect(s).toMatch(/^Needs you: Send one gentle nudge to Lauren Taylor, in our existing thread/);
    expect(s).not.toContain("@");
    expect(s.length).toBeLessThanOrEqual(82);
    expect(doneSubject("Find buyers of Moonshot AI", "Here they are: two buyers.")).toBe("Done: Find buyers of Moonshot AI");
    expect(shortJobTitle("x ".repeat(60))).toMatch(/…$/);
  });
});

describe("the reaper's log sentence is said to her plainly (7 Nov 2026 live read)", () => {
  it("never the claimer, a launchd label or 'her Mac'", async () => {
    const { plainStopWhy } = await import("../scripts/ops/task-notices.mjs");
    const said = plainStopWhy("No device claimed this run in the 25 hours since it was parked. The claimer on her Mac (com.seq.boss-agent) is not picking work up; the work did not happen.");
    expect(said).toBe("your Mac did not pick the work up, so it never started");
    expect(plainStopWhy("mac-mini claimed this run 3 hours ago and never reported. The runner most likely stopped with the machine; the work did not happen.")).toBe("the Mac running it stopped before it finished");
  });
});

describe("the 23 Nov 2026 live read of last week's emails", () => {
  it("a red change names only the checks that failed, never a passing one", () => {
    const w = failedChecksWords("Cloudflare Pages: pass, build validate: fail");
    expect(w).toContain("build validate");
    expect(w).not.toContain("Cloudflare Pages");
    expect(failedChecksWords("")).toBe("what failed");
  });
  it("a slipped correspondence says days and a dated year, never a bare number or a yearless date", () => {
    const now = Date.parse("2026-11-23T12:00:00Z");
    const last = new Date(now - 92 * 86_400_000).toISOString();
    const c = { email: "a.person@example.com", name: "A. Person", sent: 30, received: 26, first_at: "2025-11-20T18:00:00Z", last_at: last, last_outbound_at: last };
    const why = pickPeople([c], {}, now).map((p: any) => p.why).join(" ");
    expect(why).toMatch(/it has been 92 days\./);
    expect(why).toMatch(/since November 20, 2025/);
  });
  it("line 1 never adds a full stop after a quote that already ends a sentence", () => {
    expect(ownerLine('Law 9: "Do not claim it when unsupported."', "One small thing to do, below.")).toBe('Law 9: "Do not claim it when unsupported." One small thing to do, below.');
    expect(ownerLine('They said "maybe"', "Nothing to do")).toBe('They said "maybe". Nothing to do.');
  });
  it("a plan's question keeps one full stop after the agent's own pick", () => {
    const m = planMail({ row: { id: "rc_synthetic01" }, out: { in_plain: { change: "a page", so_that: "it reads well", bullets: ["One thing."] } }, chosen: "boss-os", asks: [{ question: "Count them or exempt them?", default: "Exempt all four." }], ready: false } as any);
    const all = JSON.stringify(m);
    expect(all).toContain("My pick: Exempt all four.");
    expect(all).not.toMatch(/four\.\./);
  });
  it("the shared layout: house-blue links, long words wrap, one detail is a sentence, a divider is not a bullet", () => {
    const one = layoutEmail({ who: "Toni", subject: "A synthetic note", lead: "Nothing to do.", details: ["One plain line about https://example.com/a/very/long/path"] } as any);
    expect(one.html).toMatch(/<style>a\{color:#1F4E8C\}<\/style><\/head>/);
    // break-word wraps a long link without shrinking table columns; "anywhere" split "Neuralink" and "Open ›" mid-word in the deal grid.
    expect(one.html).toMatch(/overflow-wrap:break-word/);
    expect(one.html).not.toMatch(/overflow-wrap:anywhere|word-break:break-(word|all)/);
    expect(one.html).not.toMatch(/<li/);
    const many = layoutEmail({ who: "Toni", subject: "A synthetic note", lead: "Nothing to do.", details: ["First", "---", "Second"] } as any);
    expect(many.html.match(/<li/g)?.length).toBe(2);
    expect(many.html).not.toMatch(/>---</);
    expect(many.text).not.toMatch(/^- ---$/m);
  });
});
