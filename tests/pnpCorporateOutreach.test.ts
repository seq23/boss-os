// @ts-nocheck -- Mac ESM runner: injected effects never reach live services.
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SEASON, blocked, contactRules, parseContract, renderEmail, planSends, stopReason, validProspect, chicagoDay, assertStatus } from "../src/shared/boss/pnp/outreach.mjs";
import { runOutreach, localConfig, pauseCommand, publishedProspect, publishedCheck, research, senderClient, writeProgress } from "../scripts/ops/pnp-corporate-outreach.mjs";
import { renderPlist } from "../scripts/ops/render-pnp-outreach-plist.mjs";
import { readMorningSections, clearToldSections } from "../src/shared/boss/mail/morning.mjs";
import { buildDay } from "../scripts/ops/your-day.mjs";

const NOW = Date.parse("2027-01-14T16:20:00Z");
const status = (extra = {}) => ({ sent_today: 0, followups_today: 0, suppressed: [], taken_over: [], replies: [], corporate_booked: 0, stopped: null, first_cap: 12, do_not_contact: [], ...extra });
const prospect = (i = 1, extra = {}) => ({ id: `test_${i}`, company: `Example Office ${i}`, domain: `office${i}.example.test`, contact_first: "Jordan", contact_email: `office@office${i}.example.test`, role: "office manager", kind: "party", line: "Your office serves the local community.", source_url: "https://example.test/contact", line_source_url: "https://example.test/about", state: "verified", nb_verdict: "valid", ...extra });
const template = parseContract(fs.readFileSync("tests/fixtures/pnp/contract.txt", "utf8"));
const firstText = "Hi Jordan,\n\nI run Example Decor, a test decorating team. Your office serves the local community.\n\nEach spring we refresh entrances and reception areas. We set everything up before anyone arrives.\n\nIf Example Office 1 has anything planned, send your date here:\nexample.test/request\n\nAlex\nExample Decor";
const words = fs.readFileSync("tests/fixtures/pnp/contract.txt", "utf8");

function harness(rows = [prospect()], extra = {}) {
  const sender = { status: vi.fn(async () => status()), settings: vi.fn(async () => ({ do_not_contact: [] })), send: vi.fn(async () => ({ ok: true, message_id: "<synthetic-message>" })) };
  const desk = { get: vi.fn(async () => ({ rows })), post: vi.fn(async () => ({ claimed: true })) };
  return { now: NOW, live: true, sender, desk, template, discover: vi.fn(async () => []), published: vi.fn(async () => true), verify: vi.fn(async () => ({ verdicts: [] })), preview: vi.fn(), report: vi.fn(), recordStop: vi.fn(), ...extra };
}

describe("approved campaign text", () => {
  it("template exactness: the first email and only follow-up are verbatim, line breaks as written", () => {
    expect(renderEmail(template, prospect())).toEqual({ subject: "Spring refresh for Example Office 1?", text: firstText });
    expect(renderEmail(template, prospect(1, { kind: "lobby" })).text).toBe(firstText);
    expect(renderEmail(template, prospect(), true)).toEqual({ subject: "Re: Spring refresh for Example Office 1?", text: "Hi Jordan, bringing this back up in case spring is still on your list.\n\nIf it is not for this year, no worries at all.\n\nAlex\nExample Decor" });
    // Notes above the subject and after the follow-up's signature are never words.
    expect(words).toMatch(/\nFooter note/);
    expect(JSON.stringify(template)).not.toMatch(/Footer note|Invented words|Approved/);
  });
  it("words with a missing part, an unknown placeholder or the old Christmas shape are refused", () => {
    for (const bad of ["no approved copy", words.replace("Subject:", "Title:"), words.replace("Follow-up:", "Later:"), words.replace("{line}", "{Line}"),
      words.replace("{line}", "Hello."), words.replace("{Company}?", "{Company?"), words.replace("Hi {First}, bringing", "Hello, bringing"),
      words.replace("no worries at all.\n\nAlex", "no worries at all.\n\nSam"),
      'Subject: Christmas decor for {Company}?\nHi {First},\\n\\nEach December {line}\n  Follow-up (the only one):\n  Hi {First}, again.']) expect(() => parseContract(bad), bad.slice(0, 60)).toThrow(/missing or unreadable/);
  });
  it("approval is one real dated line; anything else is not approved", () => {
    expect(template.approved).toBe("2026-12-30");
    const stamp = "Approved: 2026-12-30";
    for (const change of ["", "Approved: yes", "Approved: 2027-02-30", "Not yet Approved: 2026-12-30", "  Approved: 2026-12-30", `${stamp}\n${stamp}`]) expect(parseContract(words.replace(stamp, change)).approved, change).toBeNull();
  });
  it("a live run sends nothing and spends nothing until the words carry an approval dated today or earlier", async () => {
    for (const approved of [null, "2027-01-15"]) {
      const h = harness([prospect()], { template: { ...template, approved } });
      const r = await runOutreach(h);
      expect(r.noWork).toMatch(/^NAMED STOP \[WORDS_NOT_APPROVED\]/);
      for (const spy of [h.sender.send, h.desk.get, h.desk.post, h.discover, h.verify, h.report]) expect(spy).not.toHaveBeenCalled();
    }
    const today = harness([prospect()], { template: { ...template, approved: "2027-01-14" } });
    expect((await runOutreach(today)).sent).toBe(1);
    // The dry run is the preview she approves from: it needs no approval.
    const dry = harness([prospect()], { live: false, template: { ...template, approved: null } });
    expect((await runOutreach(dry)).planned).toBe(1);
  });
  it("a sender with no mailbox is a named stop live, and still previews dry", async () => {
    const live = harness(); live.sender.status.mockResolvedValue(status({ first_cap: 0 }));
    expect((await runOutreach(live)).noWork).toMatch(/^NAMED STOP \[SENDER_NOT_READY\]/);
    expect(live.sender.send).not.toHaveBeenCalled(); expect(live.discover).not.toHaveBeenCalled();
    const dry = harness([prospect()], { live: false }); dry.sender.status.mockResolvedValue(status({ first_cap: 0 }));
    expect((await runOutreach(dry)).planned).toBe(1);
  });
  it("reads the site from the words file, and the default file is the spring one", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "pnp-home-"));
    const spy = vi.spyOn(os, "homedir").mockReturnValue(home);
    try {
      const dir = path.join(home, "Work", "noelle", "pnp-spring-2027");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "first-email-draft.md"), words);
      expect(localConfig({ PNP_OUTREACH_TOKEN: "t" })).toEqual({ contract: words, origin: "https://example.test", token: "t" });
    } finally { spy.mockRestore(); fs.rmSync(home, { recursive: true, force: true }); }
  });
});

describe("sequence limits", () => {
  it("cap 12/day includes earlier and uncertain attempts; building managers first", () => {
    const rows = Array.from({ length: 20 }, (_, i) => prospect(i, { kind: i > 14 ? "lobby" : "party" }));
    expect(planSends(rows, status(), NOW)).toHaveLength(12);
    expect(planSends(rows, status(), NOW).slice(0, 5).every((s) => s.row.kind === "lobby")).toBe(true);
    expect(planSends(rows, status({ sent_today: 11 }), NOW)).toHaveLength(1);
    expect(planSends(rows, status({ sent_today: 12 }), NOW)).toHaveLength(0);
    const attempted = rows.slice(0, 12).map((r) => ({ ...r, first_attempt_at: NOW }));
    expect(planSends([...attempted, ...rows.slice(12)], status(), NOW)).toHaveLength(0);
  });
  it("today's first emails never pass the sender's ramp", () => {
    const rows = Array.from({ length: 20 }, (_, i) => prospect(i));
    expect(planSends(rows, status({ first_cap: 5 }), NOW)).toHaveLength(5);
    expect(planSends(rows, status({ first_cap: 5, sent_today: 4 }), NOW)).toHaveLength(1);
    expect(planSends(rows, status({ first_cap: 500 }), NOW)).toHaveLength(12);
    for (const first_cap of [0, undefined, -1, "5"]) expect(planSends(rows, status({ first_cap }), NOW)).toEqual([]);
    for (const first_cap of [undefined, -1, 1.5]) expect(() => assertStatus(status({ first_cap }))).toThrow();
  });
  it("an office first emailed before this season never gets this season's follow-up, nor a second first", () => {
    const old = prospect(1, { state: "sent1", first_message_id: "<christmas>", first_attempt_at: Date.parse("2026-11-16T16:20:00Z"), first_sent_at: Date.parse("2026-11-16T16:20:00Z") });
    expect(planSends([old], status(), NOW)).toEqual([]);
    expect(planSends([{ ...old, first_sent_at: Date.parse("2026-12-30T16:20:00Z") }], status(), NOW).map((s) => s.touch)).toEqual([2]);
  });
  it("the follow-up on day 3 (owner, 6 Nov 2026), in the first thread, and no email past the approved two", async () => {
    const sent = prospect(1, { state: "sent1", first_message_id: "<first-synthetic>", first_sent_at: NOW - 3 * 86400000 });
    expect(planSends([sent], status(), NOW).map((s) => s.touch)).toEqual([2]);
    for (const change of [{ first_sent_at: NOW - 3 * 86400000 + 1 }, { first_sent_at: NOW - 2 * 86400000 }, { first_message_id: null }, { state: "sent2" }, { followup_attempt_at: NOW }, { followup_sent_at: NOW }]) expect(planSends([{ ...sent, ...change }], status(), NOW)).toEqual([]);
    // After the follow-up nothing more is planned, however long it has been: the contract holds two emails.
    expect(planSends([{ ...sent, state: "sent2", followup_sent_at: NOW - 30 * 86400000, first_sent_at: NOW - 60 * 86400000 }], status(), NOW)).toEqual([]);
    const h = harness([sent]); await runOutreach(h);
    expect(h.sender.send.mock.calls[0][0].in_reply_to).toBe("<first-synthetic>");
    expect(planSends(Array.from({ length: 30 }, (_, i) => ({ ...sent, id: `follow_${i}` })), status(), NOW)).toHaveLength(15);
  });
  it("stop at 4 booked before research, verification or any desk access", async () => {
    const h = harness(); h.sender.status.mockResolvedValue(status({ corporate_booked: 4 }));
    expect((await runOutreach(h)).stopped).toMatch(/4/);
    expect(h.desk.get).not.toHaveBeenCalled(); expect(h.discover).not.toHaveBeenCalled(); expect(h.verify).not.toHaveBeenCalled(); expect(h.sender.send).not.toHaveBeenCalled();
    expect(stopReason(status({ corporate_booked: 3 }), NOW)).toBeNull();
    expect(planSends([prospect()], status({ corporate_booked: 4 }), NOW)).toEqual([]);
  });
  it("sends through 15 May 2027 and stops the day after, in Chicago, across the clock change", async () => {
    expect(SEASON).toMatchObject({ name: "spring 2027", lastSendDay: "2027-05-15", jobsFrom: "2027-03-15", jobsTo: "2027-06-30", goal: 4 });
    expect(chicagoDay(Date.parse("2027-05-16T04:59:59Z"))).toBe("2027-05-15");
    expect(stopReason(status(), Date.parse("2027-05-16T04:59:59Z"))).toBeNull();
    const h = harness([], { now: Date.parse("2027-05-16T05:00:00Z") });
    expect((await runOutreach(h)).stopped).toMatch(/spring 2027 outreach season has finished/);
    expect(h.desk.get).not.toHaveBeenCalled(); expect(h.sender.send).not.toHaveBeenCalled();
    expect(planSends([prospect()], status(), Date.parse("2027-05-14T15:20:00Z"))).toHaveLength(1);
    expect(planSends([prospect()], status(), Date.parse("2027-05-17T15:20:00Z"))).toEqual([]);
  });
  it("weekends and sender stops do no research or sending", async () => {
    for (const extra of [{ now: Date.parse("2027-01-16T16:20:00Z") }, {}]) {
      const h = harness([], extra); if (!extra.now) h.sender.status.mockResolvedValue(status({ stopped: "Season held." }));
      await runOutreach(h); expect(h.desk.get).not.toHaveBeenCalled(); expect(h.sender.send).not.toHaveBeenCalled();
    }
  });
  it("do-not-contact skip covers company, domain and subdomain and never guesses missing settings", () => {
    expect(planSends([prospect()], status({ do_not_contact: ["EXAMPLE OFFICE 1"] }), NOW)).toEqual([]);
    expect(planSends([prospect()], status({ do_not_contact: ["office1.example.test"] }), NOW)).toEqual([]);
    expect(blocked(prospect(), status({ do_not_contact: ["example.test"] }))).toBe("skipped");
    expect(() => contactRules({})).toThrow(); expect(() => assertStatus({ stopped: null })).toThrow();
  });
  it("suppression, takeover and real replies stop the entire domain; OOO does not", () => {
    for (const state of ["suppressed", "taken_over"]) expect(blocked(prospect(), status({ [state]: ["colleague@office1.example.test"] }))).toBe(state);
    expect(blocked(prospect(), status({ replies: [{ email: "colleague@office1.example.test", kind: "question" }] }))).toBe("replied");
    expect(blocked(prospect(), status({ replies: [{ email: prospect().contact_email, kind: "auto_reply" }] }))).toBeNull();
  });
  it("only NeverBounce valid can be sent", () => {
    for (const verdict of [null, "invalid", "catchall", "unknown", "disposable"]) expect(planSends([prospect(1, { nb_verdict: verdict })], status(), NOW)).toEqual([]);
  });
  it("dry run researches and previews but sends nothing and makes no writes or NeverBounce calls", async () => {
    const h = harness([prospect()], { live: false });
    h.discover.mockResolvedValue([prospect(2), prospect(2, { contact_email: "other@office2.example.test" }), { ...prospect(3), source_url: "" }]);
    const r = await runOutreach(h);
    expect(h.discover).toHaveBeenCalledTimes(1); expect(r.candidates).toBe(1);
    expect(h.sender.send).not.toHaveBeenCalled(); expect(h.desk.post).not.toHaveBeenCalled(); expect(h.verify).not.toHaveBeenCalled(); expect(h.report).not.toHaveBeenCalled(); expect(h.recordStop).not.toHaveBeenCalled();
    expect(h.preview.mock.calls[0][0].map((m) => m.to)).toEqual([prospect(1).contact_email, prospect(2).contact_email]);
    expect(h.preview.mock.calls[0][0][1].text).toBe(firstText.replaceAll("Example Office 1", "Example Office 2"));
  });
  it("an unreadable service lets only the dry run continue; live fails closed", async () => {
    const dry = harness([], { live: false }); dry.sender.status.mockRejectedValue(new Error("down")); dry.sender.settings.mockRejectedValue(new Error("down"));
    expect((await runOutreach(dry)).sent).toBe(0); expect(dry.discover).toHaveBeenCalledWith([]); expect(dry.sender.send).not.toHaveBeenCalled();
    const live = harness(); live.sender.status.mockRejectedValue(new Error("down"));
    await expect(runOutreach(live)).rejects.toThrow(); expect(live.desk.get).not.toHaveBeenCalled(); expect(live.sender.send).not.toHaveBeenCalled();
  });
  it("do-not-contact comes from status, then sender settings, then the private Mac copy; none = live stops", async () => {
    const bare = () => { const s = status(); delete s.do_not_contact; return s; };
    const fromLocal = harness([prospect()], { localList: () => ["office1.example.test"] }); fromLocal.sender.status.mockResolvedValue(bare()); fromLocal.sender.settings.mockResolvedValue(null);
    await runOutreach(fromLocal); expect(fromLocal.sender.send).not.toHaveBeenCalled();
    const fromSettings = harness([prospect()]); fromSettings.sender.status.mockResolvedValue(bare()); fromSettings.sender.settings.mockResolvedValue({ do_not_contact: ["Example Office 1"] });
    await runOutreach(fromSettings); expect(fromSettings.sender.send).not.toHaveBeenCalled();
    const none = harness([prospect()]); none.sender.status.mockResolvedValue(bare()); none.sender.settings.mockResolvedValue(null);
    await expect(runOutreach(none)).rejects.toThrow(/do-not-contact/i); expect(none.discover).not.toHaveBeenCalled(); expect(none.sender.send).not.toHaveBeenCalled();
    const f = vi.fn(async () => new Response("missing", { status: 404 }));
    expect(await senderClient({ origin: "https://campaign.example.test", token: "t" }, f).settings()).toBeNull();
    await expect(senderClient({ origin: "https://campaign.example.test", token: "t" }, f).status()).rejects.toThrow();
  });
  it("rechecks status before every send; a new reply or booking blocks the pending touch", async () => {
    for (const update of [{ taken_over: [prospect().contact_email] }, { corporate_booked: 4 }]) {
      const h = harness(); h.sender.status.mockResolvedValueOnce(status()).mockResolvedValue(status(update));
      await runOutreach(h); expect(h.sender.send).not.toHaveBeenCalled();
    }
    const h = harness(); h.desk.post.mockResolvedValue({ claimed: false }); await runOutreach(h); expect(h.sender.send).not.toHaveBeenCalled();
  });
});

describe("published research", () => {
  it("no guessed email: source_url and actual public evidence are required", async () => {
    expect(validProspect({ ...prospect(), source_url: "" })).toBe(false);
    expect(planSends([{ ...prospect(), source_url: "" }], status(), NOW)).toEqual([]);
    const read = vi.fn(async () => new Response(`<a href="mailto:${prospect().contact_email}">Contact</a><p>${prospect().line}</p>`, { headers: { "content-type": "text/html" } }));
    expect(await publishedProspect(prospect(), read)).toBe(true);
    expect(await publishedProspect({ ...prospect(), contact_email: "guessed@office1.example.test" }, read)).toBe(false);
    expect(await publishedProspect({ ...prospect(), line: "An invented claim." }, read)).toBe(false);
    expect(await publishedProspect({ ...prospect(), source_url: "https://127.0.0.1/page" }, read)).toBe(false);
  });
  it("research dedupes by domain, skips exclusions and verifies before sending", async () => {
    const h = harness([prospect(9, { state: "found", nb_verdict: null })]);
    h.discover.mockResolvedValue([prospect(2), prospect(2), prospect(3), { ...prospect(4), source_url: "" }]);
    h.sender.status.mockResolvedValue(status({ do_not_contact: ["office3.example.test"] }));
    h.verify.mockResolvedValue({ verdicts: [{ email: prospect(9).contact_email, result: "valid" }] });
    await runOutreach(h);
    expect(h.discover).toHaveBeenCalledTimes(1);
    expect(h.desk.post.mock.calls.find(([p, b]) => b.op === "import")[1].rows).toEqual([prospect(2)]);
    expect(h.desk.post.mock.calls.some(([p, b]) => b.op === "verdict" && b.verdict === "valid")).toBe(true);
  });
  it("uses the registered subscription seats in order, with search and no paid fallback", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pnp-seat-"));
    const calls = [];
    const runSpawn = vi.fn();
    const exec = (seat, result) => async () => async (input, opts) => { calls.push(seat); opts.spawnImpl(seat, ["exec"], {}); return result; };
    try {
      const rows = await research([], { scratchRoot: root, usable: () => ({ ok: true }), runSpawn, executors: { bk_codex: exec("codex", { error: "unavailable" }), bk_claude_code: exec("claude", { delivers: { prospects: [] } }) } });
      expect(rows).toEqual([]); expect(calls).toEqual(["codex", "claude"]);
      expect(runSpawn.mock.calls[0][1][0]).toBe("--search"); expect(runSpawn.mock.calls[1][1]).toContain("--max-turns");
      expect(fs.readdirSync(root)).toEqual([]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it("a live run that plans nothing is a NAMED STOP with where the prospects were lost", async () => {
    const h = harness([prospect(1, { state: "skipped", nb_verdict: "unknown" })]);
    h.discover.mockResolvedValue([prospect(1), prospect(2), { ...prospect(3), source_url: "" }]);
    h.published.mockResolvedValue("email_not_on_page");
    h.verify.mockResolvedValue({ verdicts: [] });
    const r = await runOutreach(h);
    expect(r.sent).toBe(0);
    expect(r.noWork).toMatch(/^NAMED STOP \[NO_PROSPECTS\]/);
    expect(r.noWork).toContain("researched 3, valid 2, new 1, allowed 1, published 0 (lost: 1 email_not_on_page)");
    // Known domains are handed to research so it looks for new companies instead of the same ones.
    expect(h.discover.mock.calls[0][0]).toContain("office1.example.test");
    // A full day (cap used) is not a no-work day.
    const full = harness([], { }); full.sender.status.mockResolvedValue(status({ sent_today: 12 }));
    expect((await runOutreach(full)).noWork).toBeUndefined();
    // A day with a valid prospect plans and sends; no stop.
    expect((await runOutreach(harness())).noWork).toBeUndefined();
  });
  it("published pages: redirects followed only over public https, Cloudflare-hidden addresses decoded, line backed by a quote", async () => {
    const email = prospect().contact_email;
    const key = 0x42; const cf = key.toString(16) + [...email].map((c) => (c.charCodeAt(0) ^ key).toString(16).padStart(2, "0")).join("");
    const quote = "The team moved into the new Poplar Avenue tower this spring.";
    const pages = { "https://example.test/contact": () => new Response("", { status: 301, headers: { location: "https://www.example.test/contact/" } }),
      "https://www.example.test/contact/": () => new Response(`<a href="/cdn-cgi/l/email-protection" data-cfemail="${cf}">[email protected]</a><p>${quote}</p>`, { headers: { "content-type": "text/html" } }),
      "https://evil.example.test/": () => new Response("", { status: 302, headers: { location: "http://127.0.0.1/" } }) };
    const f = vi.fn(async (u) => (pages[String(u)] ?? (() => new Response("no", { status: 404 })))());
    const row = { ...prospect(), line: "I saw your team just moved into the Poplar Avenue tower.", line_quote: quote, line_source_url: "https://example.test/contact" };
    expect(await publishedCheck(row, f)).toBe(true);
    expect(f.mock.calls[0][1].redirect).toBe("manual");
    expect(await publishedCheck({ ...row, line_quote: "An invented claim that appears nowhere on the page." }, f)).toBe("line_not_on_page");
    expect(await publishedCheck({ ...row, line: "Something unrelated entirely here." }, f)).toBe("line_unsupported");
    expect(await publishedCheck({ ...row, contact_email: "guessed@office1.example.test" }, f)).toBe("email_not_on_page");
    expect(await publishedCheck({ ...row, source_url: "https://evil.example.test/" }, f)).toBe("email_page_unreadable");
  });
  it("research keeps the findings of a seat stopped on its leash", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pnp-seat-"));
    try {
      const partial = async () => async () => ({ error: "killed on timeout", delivers: { status: "partial", prospects: [prospect(2)] } });
      expect(await research([], { scratchRoot: root, usable: () => ({ ok: false }), executors: { bk_claude_code: partial } })).toEqual([prospect(2)]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it("bearer token is sent only to the outreach service", async () => {
    const f = vi.fn(async () => Response.json(status()));
    const client = senderClient({ origin: "https://campaign.example.test", token: "synthetic-token" }, f);
    await client.status(); expect(String(f.mock.calls[0][0])).toBe("https://campaign.example.test/api/outreach/status?since=2026-10-30");
    expect(f.mock.calls[0][1].headers.authorization).toBe("Bearer synthetic-token"); expect(f.mock.calls[0][1].redirect).toBe("error");
  });
});

describe("morning and schedule", () => {
  it("shows the exact progress line in the real morning email and says finished once", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pnp-morning-"));
    const options = { dir, stateFile: path.join(dir, ".progress.json"), now: NOW };
    try {
      // A system notice in the same inbox is never "an office wrote back" (18 Nov 2026: 4 of 7 were TikTok's own mail).
      writeProgress({ status: status({ sent_today: 3, followups_today: 1, taken_over: [prospect().contact_email, "noreply@account.example-social.com", "bounces+123@em1.account.tiktok.com"], corporate_booked: 2 }), stopped: null }, options);
      const morning = readMorningSections({ dir, now: NOW }).sections;
      const line = morning.pnp_outreach.lines[0];
      expect(morning.pnp_outreach.lines).toHaveLength(1);
      expect(line).toMatch(/\b4 sent today\b/);
      expect(line).toMatch(/\b1 office wrote back\b/);
      expect(line).toContain("Office1");
      expect(line).toMatch(/^Camille, office spring outreach: 4 sent today/);
      expect(line).toMatch(/\b2 of the 4 office bookings Camille is aiming for by 15 May\b/);
      const mail = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], feed: { items: [] }, morning }, NOW);
      expect(mail.text).toContain(morning.pnp_outreach.lines[0]);
      writeProgress({ status: status({ corporate_booked: 4 }), stopped: "Full" }, options);
      expect(readMorningSections({ dir, now: NOW }).sections.pnp_outreach.lines[0]).toContain("finished");
      clearToldSections(["pnp_outreach"], { dir });
      writeProgress({ status: status({ corporate_booked: 4 }), stopped: "Full" }, options);
      expect(readMorningSections({ dir, now: NOW }).sections.pnp_outreach).toBeUndefined();
      // Last season's "finished" never silences this one.
      fs.writeFileSync(options.stateFile, JSON.stringify({ finished: true }));
      writeProgress({ status: status({ corporate_booked: 4 }), stopped: "Full" }, options);
      expect(readMorningSections({ dir, now: NOW }).sections.pnp_outreach.lines[0]).toContain("finished");
      // A pause is never called finished.
      writeProgress({ status: status({ stopped: "Sending is paused: a complaint." }), stopped: "Sending is paused: a complaint." }, options);
      const paused = readMorningSections({ dir, now: NOW }).sections.pnp_outreach.lines[0];
      expect(paused).toContain("paused, nothing sending (Sending is paused: a complaint)");
      expect(paused).not.toContain("finished");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it("only a person at a terminal lifts a pause or records a complaint", async () => {
    const sender = { pause: vi.fn(async () => ({})) };
    expect(await pauseCommand(["node", "job", "--live"], { tty: false, sender })).toBeNull();
    await expect(pauseCommand(["node", "job", "--lift-pause"], { tty: false, sender })).rejects.toThrow(/person/);
    await expect(pauseCommand(["node", "job", "--complaint"], { tty: true, sender })).rejects.toThrow(/address/);
    expect(sender.pause).not.toHaveBeenCalled();
    await pauseCommand(["node", "job", "--lift-pause"], { tty: true, sender });
    await pauseCommand(["node", "job", "--complaint", "office@office1.example.test"], { tty: true, sender });
    expect(sender.pause.mock.calls).toEqual([[{ action: "lift" }], [{ action: "complaint", email: "office@office1.example.test" }]]);
    const f = vi.fn(async () => Response.json({ ok: true }));
    await senderClient({ origin: "https://campaign.example.test", token: "t" }, f).pause({ action: "lift" });
    expect([String(f.mock.calls[0][0]), f.mock.calls[0][1].method]).toEqual(["https://campaign.example.test/api/outreach/pause", "POST"]);
  });
  it("renders weekdays at 10:20 Central, shifted for the coordinator's Mac, without loading", () => {
    const xml = renderPlist({ repo: "/tmp/example-repo", logs: "/tmp/example-logs", offset: 1 });
    expect(xml.match(/<integer>11<\/integer>/g)).toHaveLength(5);
    expect(xml.match(/<integer>20<\/integer>/g)).toHaveLength(5);
    expect(xml).toContain("--live"); expect(xml).toContain("duty-run.sh pnp-corporate-outreach.mjs"); expect(xml).not.toMatch(/__\w+__/);
  });
});
