/**
 * THE AI LINE (owner, 1 Jan 2027: at the bottom and not in the way). HOW IT BREAKS:
 *   - the line doubled, or an old lane's line not recognised and a second one added;
 *   - the line placed above a footer or an unsubscribe link, in the text or the HTML;
 *   - approval left unsaid and read as approved;
 *   - a partner's approved or typed mail given the line;
 *   - an agent lane (outreach sequence, errand, photo ask, corporate outreach) going without it.
 * Every name and address here is invented.
 */
import { describe, expect, it } from "vitest";
import { aiLineFor, aiLineProblem, endsWithAiLine, htmlLines, htmlWithAiLine, placeAiLine } from "../src/shared/boss/mail/aiLine.mjs";
import { photoAskEmail } from "../src/shared/boss/pnp/photoAsk.mjs";
import { BUSINESSES } from "../src/worker/boss/outreach/catalog";
import { composeEmail } from "../src/worker/boss/outreach/compose";
import { govOutbox } from "../scripts/ops/errand-reminders.mjs";
import { errandMail, errandPayloadProblems } from "../scripts/ops/notify.mjs";
// @ts-expect-error -- plain ESM Mac runner with no type file
import { senderClient } from "../scripts/ops/pnp-corporate-outreach.mjs";

const LINE = "Sent by an AI assistant for Example Co.";
const count = (text: string, part: string) => text.split(part).length - 1;
const last = (text: string) => text.trimEnd().split("\n").pop()!;

describe("one line, last, never doubled", () => {
  it("keeps a lane's own line and moves it under everything else, once", () => {
    const out = placeAiLine(`Hello\n\n${LINE}\n\nSigned\nExample Co\n1 Example Street`, aiLineFor("Another Co"));
    expect(last(out)).toBe(LINE);
    expect(count(out, "AI assistant")).toBe(1);
    expect(placeAiLine(out, aiLineFor("Another Co"))).toBe(out);
  });

  it("knows every lane's existing line, so none gets a second one", () => {
    const lines = [
      LINE, // West Peek's AUTONOMOUS_SEND_LINE has this shape
      "Sent by Simone, an AI assistant for Sequoia Taylor.",
      "Noelle is the AI growth assistant on Sequoia's team.",
      "Noelle is the AI growth assistant on Sequoia's team. A reply to this email reaches her.",
    ];
    for (const line of lines) expect(placeAiLine(`Hi\n\n${line}`, aiLineFor("X")), line).toBe(`Hi\n\n${line}`);
    // The gated send's old joined footer splits: the link stays, the line drops below it.
    const old = placeAiLine(`Hi\n\n${LINE} Unsubscribe with one click: https://example.invalid/u/1`);
    expect(old).toBe(`Hi\n\nUnsubscribe with one click: https://example.invalid/u/1\n\n${LINE}`);
  });

  it("leaves alone a sentence about AI and a quoted line from somebody's reply", () => {
    const text = `> ${LINE}\nWe sell an AI assistant for schools, sent by post.`;
    expect(endsWithAiLine(text)).toBe(false);
    expect(placeAiLine(text, LINE)).toBe(`${text}\n\n${LINE}`);
  });
});

describe("the gate", () => {
  it("passes only partner-approved or partner-typed mail without the line", () => {
    for (const approval of ["partner", "typed"]) expect(aiLineProblem({ text: "Hi", approval: approval as "partner" | "typed" })).toBeNull();
    for (const approval of [undefined, null, "", "yes", "approved"]) {
      expect(aiLineProblem({ text: `Hi\n\n${LINE}`, approval: approval as "none" | undefined }), String(approval)).toContain("HELD (APPROVAL_UNREADABLE)");
    }
    expect(aiLineProblem({ text: "Hi", approval: "none" })).toContain("REFUSED (NO_AI_LINE)");
    expect(aiLineProblem({ text: `Hi\n\n${LINE}`, approval: "none" })).toBeNull();
  });

  it("refuses the line above a footer, in the text or in the HTML", () => {
    expect(aiLineProblem({ text: `Hi\n${LINE}\n--\n1 Example Street`, approval: "none" })).toContain("NO_AI_LINE");
    const above = `<html><body><p>${LINE}</p><p>1 Example Street</p></body></html>`;
    expect(aiLineProblem({ text: `Hi\n\n${LINE}`, html: above, approval: "none" })).toContain("HTML part");
    const below = htmlWithAiLine("<html><body><p>Hi</p><p>1 Example Street</p></body></html>", LINE);
    expect(aiLineProblem({ text: `Hi\n\n${LINE}`, html: below, approval: "none" })).toBeNull();
    expect(last(htmlLines(below))).toBe(LINE);
    expect(below).toMatch(/<p style="[^"]*font-size:12px[^"]*">Sent by an AI assistant for Example Co\.<\/p><\/body>/);
  });
});

const compose = (b: (typeof BUSINESSES)[number]) => composeEmail({
  business: b, step: 0, to: "a@example.invalid", org: "Acme", metro: "Houston", unsubToken: "tok123",
  postalAddress: "PO Box 1, Houston, TX 77002", firstSubject: "Hello", groupCode: "ACME15K7Q", contactFirst: "Alex", angle: "brand", pageUrl: "https://example.invalid/p",
});

describe("outreach: sequence mail says it, a one-off in her name does not", () => {
  it("puts the line under the footer of every sequence business, in both parts", () => {
    const sequences = BUSINESSES.filter((b) => !b.oneOff);
    expect(sequences.length).toBeGreaterThan(3);
    for (const b of sequences) {
      const m = compose(b);
      expect(last(m.body), b.key).toBe(aiLineFor(b.brand));
      expect(count(m.body, "Sent by an AI assistant"), b.key).toBe(1); // the product words say "AI assistants" too
      expect(last(htmlLines(m.html)), b.key).toBe(aiLineFor(b.brand));
      expect(aiLineProblem({ text: m.body, html: m.html, approval: "none" }), b.key).toBeNull();
    }
  });

  it("adds nothing to a one-off list she approved", () => {
    const oneOffs = BUSINESSES.filter((b) => b.oneOff);
    expect(oneOffs.length).toBeGreaterThan(0);
    for (const b of oneOffs) {
      const m = compose(b);
      expect(m.body + m.html, b.key).not.toContain("Sent by an AI assistant");
    }
  });
});

describe("the Mac's lanes", () => {
  it("ends an errand with Simone's line, under the unsubscribe link, once", () => {
    const p = errandMail({ to: "res@club.example.invalid", subject: "s", text: "Hello\n\nSimone", unsubscribe: "https://example.invalid/u/1" });
    const line = aiLineFor("Sequoia Taylor", "Simone");
    expect(last(p.text)).toBe(line);
    expect(count(p.text, "AI assistant")).toBe(1);
    expect(last(htmlLines(p.html!))).toBe(line);
    expect(errandPayloadProblems(p, { owner: "owner@example.invalid" })).toEqual([]);
  });

  it("keeps the line a queued email already carries, moved to the bottom", () => {
    const p = errandMail({ to: "res@club.example.invalid", subject: "s", text: `Hi\n\n${LINE}\n\nSimone` });
    expect(last(p.text)).toBe(LINE);
    expect(count(p.text, "AI assistant")).toBe(1);
  });

  it("refuses an errand payload whose line was taken off", () => {
    const p = errandMail({ to: "res@club.example.invalid", subject: "s", text: "Hello" });
    expect(errandPayloadProblems({ ...p, text: "Hello" }, { owner: "owner@example.invalid" }).join(" ")).toContain("NO_AI_LINE");
  });

  it("ends the monthly photo ask with Noelle's line, in both parts", () => {
    const m = photoAskEmail({ days: 45, now: Date.parse("2026-12-08T20:00:00Z") });
    const line = aiLineFor("Porch & Party", "Noelle");
    expect(last(m.text)).toBe(line);
    expect(last(htmlLines(m.html))).toBe(line);
    expect(count(m.text, "AI assistant")).toBe(1);
  });

  it("never posts a corporate email that has no line, and gives the claim back", async () => {
    const calls: string[] = [];
    const client = senderClient({ origin: "https://example.invalid", token: "t" }, (async (u: URL) => { calls.push(u.pathname); return Response.json({ ok: true }); }) as never);
    const held: unknown = await client.send({ to: "a@example.invalid", subject: "s", text: "Hello" });
    expect(held).toMatchObject({ ok: false, unsent: true, reason: expect.stringContaining("NO_AI_LINE") });
    expect(calls).toEqual([]);
    await client.send({ to: "a@example.invalid", subject: "s", text: `Hello\n\n${aiLineFor("Porch & Party")}` });
    expect(calls).toEqual(["/api/outreach/send"]);
  });

  it("never posts a gov email to another person when its line is not a line, and posts it when it is", async () => {
    const posted: string[] = [];
    const run = (layout: Record<string, unknown>) => govOutbox(
      { get: async () => ({ rows: [{ id: "g1", lane: "valerie", kind: "digest", subject: "s", to: "v@example.invalid", body: JSON.stringify({ happened: "Two bids close soon.", decide: [], sections: [], ...layout }) }], held: [] }), post: async () => ({}) },
      (async (url: unknown, init?: { method?: string; body?: string }) => { if (init?.method === "POST" && String(url) === "https://api.resend.com/emails") posted.push(String(init.body)); return Response.json({ id: "m1" }); }) as never,
      () => [{ name: "Camille", from: "Camille <camille@example.invalid>", key: "test", reply_to: "camille@example.invalid" }],
    );
    const held = await run({ aiLine: "TEST not a disclosure" });
    expect(held.failed.join()).toContain("NO_AI_LINE");
    expect(posted).toEqual([]);
    const sent = await run({});
    expect(sent.failed).toEqual([]);
    expect(posted).toHaveLength(1);
    expect(last(JSON.parse(posted[0]!).text)).toBe(aiLineFor("Sequoia Taylor", "Camille"));
  });
});
