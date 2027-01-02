/**
 * THE AI LINE (owner, 1 Jan 2027: at the bottom and not in the way). HOW IT BREAKS:
 *   - the line doubled, or an old lane's line not recognised and a second one added;
 *   - the line placed above a footer or an unsubscribe link, in the text or the HTML;
 *   - approval left unsaid and read as approved;
 *   - a partner's approved or typed mail given the line;
 *   - an agent lane (outreach sequence, errand, photo ask, corporate outreach) going without it.
 * Every name and address here is invented.
 */
import { describe, expect, it, vi } from "vitest";
import { aiLineFor, aiLineProblem, endsWithAiLine, htmlLines, htmlWithAiLine, placeAiLine } from "../src/shared/boss/mail/aiLine.mjs";
import { photoAskEmail } from "../src/shared/boss/pnp/photoAsk.mjs";
import { NOTHING_TO_DECIDE } from "../src/shared/boss/mail/plain.mjs";
import { BUSINESSES } from "../src/worker/boss/outreach/catalog";
import { composeEmail } from "../src/worker/boss/outreach/compose";
import { govOutbox } from "../scripts/ops/errand-reminders.mjs";
import { employeeMail, errandMail, errandPayloadProblems, ownerTo, postEmployeeMail } from "../scripts/ops/notify.mjs";
import { sendPhotoAsk } from "../scripts/ops/pnp-photo-ask.mjs";
// @ts-expect-error -- plain ESM Mac runner with no type file
import { heldMailArgs } from "../scripts/ops/noelle-weekly.mjs";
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
    expect(below).toMatch(/<p style="[^"]*font-size:10px[^"]*">Sent by an AI assistant for Example Co\.<\/p><\/body>/);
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
    const bodies: Array<{ ai_line?: string }> = [];
    const client = senderClient({ origin: "https://example.invalid", token: "t" }, (async (u: URL, init: { body: string }) => { calls.push(u.pathname); bodies.push(JSON.parse(init.body)); return Response.json({ ok: true }); }) as never);
    const held: unknown = await client.send({ to: "a@example.invalid", subject: "s", text: "Hello" });
    expect(held).toMatchObject({ ok: false, unsent: true, reason: expect.stringContaining("NO_AI_LINE") });
    expect(calls).toEqual([]);
    await client.send({ to: "a@example.invalid", subject: "s", text: `Hello\n\n${aiLineFor("Porch & Party")}` });
    expect(calls).toEqual(["/api/outreach/send"]);
    // The site is told which line is the AI line, so its footer goes above it.
    expect(bodies[0]?.ai_line).toBe(aiLineFor("Porch & Party"));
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

/* THE LETTER AS IT LEAVES: each lane's real path into the send door, with only the mail provider faked. */
describe("the finished letter at the send door", () => {
  type Posted = { to: string[]; subject: string; text: string; html: string };
  const mailbox = () => {
    const posted: Posted[] = [];
    const fetchImpl = (async (url: unknown, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST" && String(url) === "https://api.resend.com/emails") posted.push(JSON.parse(String(init.body)));
      return Response.json({ id: "m1" });
    }) as typeof fetch;
    return { posted, fetchImpl };
  };
  const sender = { name: "Noelle", from: "Noelle <noelle@example.invalid>", key: "test", reply_to: "noelle@example.invalid", tag: "#noelle" };
  const line = aiLineFor("Porch & Party", "Noelle");
  // A finished letter the plain gate passes, so what is judged here is the AI line alone.
  const letter = (subject: string, words: string, page?: string) => {
    const [first, ...rest] = words.split("\n");
    const text = [first, "", NOTHING_TO_DECIDE, ...rest].join("\n");
    const html = `<p>${NOTHING_TO_DECIDE}</p>${page ?? `<p>${words.split("\n").join("</p><p>")}</p>`}`;
    return employeeMail(sender, { to: "vendor@example.invalid", subject, prelaid: { subject, text, html, refs: [], layout: "note" } });
  };

  it("sends the photo ask with the AI line last in both parts, under the sign-off", async () => {
    vi.stubEnv("BOSS_OS_MAIL_KEY", "test-key");
    const { posted, fetchImpl } = mailbox();
    const email = photoAskEmail({ days: 45, now: Date.parse("2026-12-08T20:00:00Z") });
    const sent = await sendPhotoAsk(email, fetchImpl);
    vi.unstubAllEnvs();
    expect(sent).toMatchObject({ ok: true });
    expect(posted).toHaveLength(1);
    // Nothing of her own door reaches it, it does not call a request for photos nothing to decide,
    // and it is signed once with the line directly under the name.
    expect(posted[0]!.text.split("\n")[0]).toBe("Hi Valerie, could you send 5 to 10 recent setup photos by Tue, Dec 15? How to send them is below.");
    expect(posted[0]!.text).not.toContain("Nothing to do");
    expect(posted[0]!.text).not.toContain("Nothing to decide");
    expect(posted[0]!.html).not.toContain("Nothing to decide");    expect(posted[0]!.html).toContain("https://pnpstudio.spryexecutiveos.com");
    const lines = posted[0]!.text.split("\n").filter((l) => l.trim());
    expect(lines.slice(-2)).toEqual(["— Noelle", line]);
    expect(lines.filter((l) => l.includes("Noelle"))).toHaveLength(2);
    expect(count(posted[0]!.text, "AI assistant")).toBe(1);
    expect(last(htmlLines(posted[0]!.html))).toBe(line);
  });

  it("holds a letter to somebody else when nothing says who approved it", async () => {
    const { posted, fetchImpl } = mailbox();
    const res = await postEmployeeMail(sender, letter("TEST unsaid approval", `Hello there.\n\n${line}`), fetchImpl);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("APPROVAL_UNREADABLE");
    expect(posted).toEqual([]);
  });

  it("still puts a partner-approved letter through the plain door, as before", async () => {
    const { posted, fetchImpl } = mailbox();
    const subject = "TEST approved letter";
    const payload = employeeMail(sender, { to: "vendor@example.invalid", subject, prelaid: { subject, text: "Hello there.\n\nThe porch is booked.", html: "<p>Hello there.</p><p>The porch is booked.</p>", refs: [], layout: "note" } });
    await postEmployeeMail(sender, payload, fetchImpl, { approval: "partner" });
    // The door repairs line 1 of this letter on main too; a partner's yes changes nothing about that.
    expect(posted[0]!.text.split("\n")[0]).toBe("Hello there. Nothing to do.");
  });

  it("refuses an agent letter when anything lands under the AI line, in either part", async () => {
    const { posted, fetchImpl } = mailbox();
    const footer = await postEmployeeMail(sender, letter("TEST footer under the line", `Hello there.\n\n${line}\n\nExample Co, 1 Example Street`), fetchImpl, { approval: "none" });
    expect(await footer.text()).toContain("NO_AI_LINE");
    const html = await postEmployeeMail(sender, letter("TEST footer under the line in HTML", `Hello there.\n\n${line}`, `<p>Hello there.</p><p>${line}</p><p>Example Co</p>`), fetchImpl, { approval: "none" });
    expect(await html.text()).toContain("NO_AI_LINE");
    expect(posted).toEqual([]);
    const ok = await postEmployeeMail(sender, letter("TEST line last", `Hello there.\n\n${line}`), fetchImpl, { approval: "none" });
    expect(ok.status).toBe(200);
    expect(posted).toHaveLength(1);
  });

  it("never copies an outsider on mail to her, and checks a copy on a letter", async () => {
    const { posted, fetchImpl } = mailbox();
    const hers = { ...letter("TEST copied outsider", "Hello."), to: [ownerTo()], cc: ["vendor@example.invalid"] };
    expect((await postEmployeeMail(sender, hers, fetchImpl)).status).toBe(200);
    expect(posted).toHaveLength(1);
    expect(JSON.stringify(posted[0])).not.toContain("vendor@example.invalid");
    const copied = { ...letter("TEST copied letter", "Hello."), cc: ["second@example.invalid"] };
    const res = await postEmployeeMail(sender, copied, fetchImpl, { approval: "none" });
    expect(await res.text()).toContain("NO_AI_LINE");
    expect(posted).toHaveLength(1);
  });

  it("leaves mail to her alone, both inboxes, with no line and no approval", async () => {
    const { posted, fetchImpl } = mailbox();
    for (const to of [ownerTo(), "sequoia@westpeek.ventures"]) {
      const res = await postEmployeeMail(sender, employeeMail(sender, { to, subject: `TEST note for ${to.split("@")[1]}`, text: "The weekly count is in.", owner: { layout: "note", why: "The weekly count is in." } }), fetchImpl);
      expect(res.status).toBe(200);
    }
    expect(posted).toHaveLength(2);
    for (const p of posted) expect(p.text).not.toContain("AI assistant");
  });

  it("sends Scooter's held ideas with Noelle's line last, as the weekly run builds them", async () => {
    const { posted, fetchImpl } = mailbox();
    const items = [{ id: "o1", what: "TEST open-mic recap", channel: "instagram", format: "post", count: 1 }];
    const args = heldMailArgs({ label: "Top Barz", week: "2026-12-07", items, address: "scooter-test@example.invalid" });
    const res = await postEmployeeMail(sender, employeeMail(sender, args), fetchImpl, { approval: "none" });
    expect(res.status).toBe(200);
    const theirs = aiLineFor("Sequoia Taylor", "Noelle");
    expect(last(posted[0]!.text)).toBe(theirs);
    expect(last(htmlLines(posted[0]!.html))).toBe(theirs);
    const { aiLine: _, ...bare } = args.layout;
    const without = await postEmployeeMail(sender, employeeMail(sender, { ...args, subject: "TEST without the line", layout: bare }), fetchImpl, { approval: "none" });
    expect(await without.text()).toContain("NO_AI_LINE");
    expect(posted).toHaveLength(1);
  });

  it("writes nothing of her door on a letter to somebody else: the gov digest opens with its own words", async () => {
    const { posted, fetchImpl } = mailbox();
    const rows = [{ id: "g2", lane: "valerie", kind: "digest", subject: "TEST bids closing", to: "vendor@example.invalid", body: JSON.stringify({ happened: "Two bids close soon.", decide: [], sections: [] }) }];
    const ran = await govOutbox({ get: async () => ({ rows, held: [] }), post: async () => ({}) }, fetchImpl as never, () => [{ name: "Camille", from: "Camille <camille@example.invalid>", key: "test", reply_to: "camille@example.invalid" }]);
    expect(ran.failed).toEqual([]);
    expect(posted[0]!.text.split("\n")[0]).toBe("Two bids close soon.");
    expect(posted[0]!.text).not.toContain("Nothing to do");
    expect(last(htmlLines(posted[0]!.html))).toBe(aiLineFor("Sequoia Taylor", "Camille"));
  });
});
