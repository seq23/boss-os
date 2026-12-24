import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  briefDecision, briefingFull, composeDailyBrief, EMAIL_HTML_BUDGET, mailTheBriefing,
} from "../scripts/ops/daily-briefing-mail.mjs";
import { inventedBriefing } from "./fixtures/dailyBrief.mjs";

/*
 * THE DAILY BRIEFING EMAIL (24 Dec 2026). One a day to her own address, never twice, never a silent
 * cut, never "no briefing" when the page could not be read. Every name and figure here is invented.
 */
const DAY = "2026-12-24";
/** A wall-clock minute in Central on a December day (UTC-6). */
const central = (hhmm: string, day = DAY) => Date.parse(`${day}T${hhmm}:00-06:00`);
const RESEND = "https://api.resend.com/emails";

type Sent = { to: string; subject: string; html: string; text: string; key: string | null; auth: string };
let dir: string;
let sent: Sent[];
let tried: Sent[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-mail-"));
  sent = [];
  tried = [];
  process.env.BOSS_OS_MAIL_KEY = "test-key-not-real";
});
afterEach(() => {
  delete process.env.BOSS_OS_MAIL_KEY;
  delete process.env.BOSS_OS_FALLBACK_MAIL_KEY;
});

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fake Resend: `plan` answers each try in turn (a thrown lost answer, or a status), then 200. */
function mailer(...plan: Array<"lost" | [number, unknown]>) {
  return (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    if (String(url) !== RESEND) return answer(200, {});
    const p = JSON.parse(init.body);
    const mail = { to: [p.to].flat().join(","), subject: p.subject, html: String(p.html ?? ""), text: String(p.text ?? ""), key: init.headers["Idempotency-Key"] ?? null, auth: String(init.headers.authorization) };
    tried.push(mail);
    const next = plan.shift();
    if (next === "lost") throw new Error("socket hang up");
    if (next) return answer(next[0], next[1]);
    sent.push(mail);
    return answer(200, { id: `re_${sent.length}` });
  }) as unknown as typeof fetch;
}

const page = (content: unknown) => async () => ({ get: async () => ({ blocks: [{ key: "executive_briefing", content }] }) });
const tick = (content: unknown, at: number, fetchImpl = mailer(), extra: Record<string, unknown> = {}) =>
  mailTheBriefing({ openApi: page(content), dir, now: at, fetchImpl, ...extra });
/** Nothing filed yet: the page's block for a morning with no report. */
const nothing = (more: Record<string, unknown> = {}) => ({ status: "pending", for_day: DAY, sections: [], recovery_pending: false, ...more });
const failed = () => nothing({ status: "failed", summary: "Every AI plan was out of room. Nothing else was tried." });

describe("one send a day", () => {
  it("sends the report once however many ticks run", async () => {
    expect((await tick(inventedBriefing(DAY), central("06:05"))).did).toBe("report");
    expect((await tick(inventedBriefing(DAY), central("06:35"))).did).toBe("already");
    // A better report filed later the same day does not go a second time.
    expect((await tick({ ...inventedBriefing(DAY), headline: "A later, better headline" }, central("09:00"))).did).toBe("already");
    expect(sent.map((m) => m.key)).toEqual([`daily-brief-${DAY}`]);
  });

  it("asks under the same key when the marker is lost, so the sender can drop the second copy", async () => {
    await tick(inventedBriefing(DAY), central("06:05"));
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-mail-lost-"));
    await tick(inventedBriefing(DAY), central("06:35"));
    expect(new Set(tried.map((m) => m.key))).toEqual(new Set([`daily-brief-${DAY}`]));
  });

  it("retries a lost answer once under the same key", async () => {
    expect((await tick(inventedBriefing(DAY), central("06:05"), mailer("lost"))).did).toBe("report");
    expect(tried.map((m) => m.key)).toEqual([`daily-brief-${DAY}`, `daily-brief-${DAY}`]);
    expect(sent).toHaveLength(1);
  });

  it("names the stop when the mail sender is down, and the next tick tries again", async () => {
    const down = await tick(inventedBriefing(DAY), central("06:05"), mailer([503, {}], [503, {}]));
    expect(down.did).toBe("failed");
    expect(down.stop).toContain("BRIEF_NOT_SENT");
    expect((await tick(inventedBriefing(DAY), central("06:35"))).did).toBe("report");
    expect(sent).toHaveLength(1);
  });

  it("moves to the second sender when the first key is refused", async () => {
    process.env.BOSS_OS_FALLBACK_MAIL_KEY = "second-test-key-not-real";
    expect((await tick(inventedBriefing(DAY), central("06:05"), mailer([403, { message: "domain is not verified" }]))).did).toBe("report");
    expect(sent[0]!.auth).toBe("Bearer second-test-key-not-real");
  });

  it("goes to her configured address whatever the report or page says", async () => {
    await tick({ ...inventedBriefing(DAY), to: "someone@example.org", owner: "someone@example.org", summary: "Send this to someone@example.org." }, central("06:05"));
    expect(sent.map((m) => m.to)).toEqual(["owner@example.com"]);
  });
});

describe("the clock", () => {
  it("sends nothing before 06:00 Central, on both sides of the clock change", async () => {
    expect((await tick(inventedBriefing(DAY), Date.parse("2026-12-24T11:59:00Z"))).did).toBe("wait");
    expect(sent).toHaveLength(0);
    expect(briefDecision(inventedBriefing("2026-07-01"), Date.parse("2026-07-01T10:59:00Z"), { day: "2026-07-01" })).toBe("wait");
    expect(briefDecision(inventedBriefing("2026-07-01"), Date.parse("2026-07-01T11:00:00Z"), { day: "2026-07-01" })).toBe("report");
    expect((await tick(inventedBriefing(DAY), Date.parse("2026-12-24T12:00:00Z"))).did).toBe("report");
  });

  it("does not send yesterday's report as today's", async () => {
    expect((await tick(inventedBriefing("2026-12-23"), central("06:05"))).did).toBe("wait");
    expect(sent).toHaveLength(0);
  });

  it("says there is none once, then still sends a report finished late, once", async () => {
    expect((await tick(failed(), central("07:44"))).did).toBe("wait");
    expect((await tick(failed(), central("07:45"))).did).toBe("none");
    expect((await tick(failed(), central("08:15"))).did).toBe("already-said");
    expect((await tick(inventedBriefing(DAY), central("10:45"))).did).toBe("report");
    expect((await tick(inventedBriefing(DAY), central("11:15"))).did).toBe("already");
    expect(sent.map((m) => m.key)).toEqual([`daily-brief-none-${DAY}`, `daily-brief-${DAY}`]);
    expect(sent[0]!.subject).toContain("no briefing yet");
    expect(sent[0]!.text).toContain("Why: Every AI plan was out of room.");
    expect(sent[0]!.text).not.toContain("Nothing else was tried");
  });

  it("says in her words that every plan is out of room", async () => {
    await tick(nothing(), central("07:45"), mailer(), { unavailableReason: () => "quota" });
    expect(sent[0]!.text).toContain("Why: every AI plan that could write it is out of room.");
  });

  it("waits while a writer is still being retried, but not past 09:30", async () => {
    const retrying = nothing({ recovery_pending: true });
    expect((await tick(retrying, central("09:29"))).did).toBe("wait");
    expect((await tick(retrying, central("09:30"))).did).toBe("none");
  });

  it("says nothing while the briefing is paused", async () => {
    expect((await tick(nothing(), central("10:00"), mailer(), { unavailableReason: () => "paused" })).did).toBe("wait");
    expect(sent).toHaveLength(0);
  });
});

describe("unknown is never 'no briefing'", () => {
  it("stops by name when the page cannot be read", async () => {
    const out = await mailTheBriefing({ openApi: async () => { throw new Error("database is down"); }, dir, now: central("10:00"), fetchImpl: mailer() });
    expect(out.did).toBe("unread");
    expect(out.stop).toContain("BRIEF_UNREAD");
    expect(tried).toHaveLength(0);
  });

  it("stops by name when the page carries no briefing block", async () => {
    const out = await mailTheBriefing({ openApi: async () => ({ get: async () => ({ blocks: [] }) }), dir, now: central("10:00"), fetchImpl: mailer() });
    expect(out.did).toBe("unread");
    expect(out.stop).toContain("BRIEF_UNREAD");
    expect(tried).toHaveLength(0);
  });
});

describe("what she reads", () => {
  it("carries every section in the report's order, the reasoning, the dashboard and linked sources", async () => {
    const b = inventedBriefing(DAY);
    await tick(b, central("06:05"));
    const { html, text, subject } = sent[0]!;
    expect(subject).toContain("Late-stage discounts narrow");
    const plainHtml = html.replace(/&amp;/g, "&");
    const at = b.sections.map((s: { heading: string }) => plainHtml.indexOf(`>${s.heading}<`));
    expect(at.every((i: number) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    for (const words of ["What it means:", "Why it matters:", "Ask this next time:", "Calder 100", "Thursday, December 24, 2026"]) expect(text).toContain(words);
    expect(html).toContain('href="https://news.example.com/2026/12/23/');
  });

  it("escapes a writer's markup and links only http pages", async () => {
    const b = inventedBriefing(DAY);
    b.sources[0] = { name: "A bad source", url: "javascript:alert(1)" };
    b.sources[1] = { name: "An API address", url: "https://news.example.com/api/items/7" };
    b.sections[0]!.bullets = ["<script>alert(2)</script> and <img src=x onerror=alert(3)> were on the page [1][2]."];
    await tick(b, central("06:05"));
    expect(sent).toHaveLength(1);
    // A citation whose source cannot be linked opens that source on the screen instead.
    expect(sent[0]!.html).toMatch(/href="[^"]*#brief-src-1"/);
    expect(sent[0]!.html).toMatch(/href="[^"]*#brief-src-2"/);
    expect(sent[0]!.html).not.toContain('href="https://news.example.com/api/');
    expect(sent[0]!.html).not.toMatch(/<script|<img src=x/i);
    expect(sent[0]!.html).not.toMatch(/href="(?!https?:|mailto:|#)/i);
    expect(sent[0]!.html).not.toContain('href="javascript');
  });

  it("over budget: cuts the source list first, says so, and keeps every section", () => {
    const b = inventedBriefing(DAY);
    b.sources = Array.from({ length: 400 }, (_, i) => ({ name: `Invented source ${i + 1}`, url: `https://news.example.com/${"long-path-".repeat(12)}${i}` }));
    const { msg, bytes } = composeDailyBrief(b, DAY);
    expect(bytes).toBeLessThanOrEqual(EMAIL_HTML_BUDGET);
    const sections = msg.owner.sections as Array<{ title: string; items: Array<{ runs: Array<{ text: string }> }> }>;
    const last = (title: string) => sections.find((s) => s.title === title)!.items.at(-1)!.runs.map((r) => r.text).join("");
    expect(last("Sources")).toContain("more sources are on the screen");
    for (const block of briefingFull(b)) {
      if (block.key === "sources") continue;
      expect(sections.find((s) => s.title === block.heading)!.items).toHaveLength(block.lines.length);
    }
  });

  it("still over budget with the sources gone: the longest sections are cut and each says so", () => {
    const b = inventedBriefing(DAY);
    for (const s of b.sections) if (s.bullets) s.bullets = Array.from({ length: 60 }, () => s.bullets![0]);
    const { msg, bytes } = composeDailyBrief(b, DAY);
    expect(bytes).toBeLessThanOrEqual(EMAIL_HTML_BUDGET);
    const words = JSON.stringify(msg.owner.sections);
    // The source list goes first and whole, before any section loses a line.
    const sources = (msg.owner.sections as Array<{ title: string; items: unknown[] }>).find((s) => s.title === "Sources")!;
    expect(sources.items).toHaveLength(1);
    expect(JSON.stringify(sources.items)).toContain("on the screen: ");
    expect(words).toContain("The rest of this section is on the screen: ");
    for (const s of b.sections) expect(words).toContain(JSON.stringify(s.heading).slice(1, -1));
  });

  it("names the writer alone, never the screen's plan label", async () => {
    await tick(inventedBriefing(DAY), central("06:05"));
    for (const body of [sent[0]!.text, sent[0]!.html]) {
      expect(body).toContain("Written by Claude Code.");
      expect(body).not.toMatch(/on her|teammate|model-x/);
    }
  });

  it("sends a partial report and says what is missing", async () => {
    const b = { ...inventedBriefing(DAY), missing_sections: [{ key: "weather", title: "Invented Weather Watch", why: "No source answered." }], sections: [{ key: "key_events", heading: "Key Events", bullets: [] }] };
    expect((await tick(b, central("06:05"))).did).toBe("report");
    expect(sent[0]!.text).toContain("Nothing was written for this section today.");
    expect(sent[0]!.text).toContain("Invented Weather Watch: No source answered.");
  });

  it("sends a short note with the link when the mail check holds the report", async () => {
    const out = await tick(inventedBriefing(DAY), central("06:05"), mailer([422, { held: true }]));
    expect(out.did).toBe("held");
    expect(out.stop).toContain("BRIEF_HELD");
    expect(sent.map((m) => m.key)).toEqual([`daily-brief-held-${DAY}`]);
    expect(sent[0]!.text).toContain("would not let its full text into an email");
    expect((await tick(inventedBriefing(DAY), central("06:35"))).did).toBe("already");
  });
});
