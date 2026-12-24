import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleBossInboundMail, FIRST_READ_HELD_LINE, FIRST_READ_EMPTY_LINE } from "../../src/worker/boss/intake/inboundMail";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { setOperatingStopReader } from "../../src/worker/boss/lib/operatingStop";
import { claudeInviteReader } from "../../src/worker/boss/invitations/run";
import { claudeReplyChecker } from "../../src/worker/boss/growth/replies";
import { simoneRole } from "../../src/shared/boss/intake/simoneRouting.mjs";
import { stubFetch, row, all, insertTask } from "./helpers";

/**
 * EVERY BOSS OS EMAIL IS READ BY CLAUDE FIRST, AS SIMONE, BEFORE ANYTHING ACTS (her rulings 9 Dec 2026).
 * Replays through the real door (`handleBossInboundMail`) and the real ladder (chains.json `first_read` → the
 * Anthropic adapter → the API, stubbed at fetch). Each case asserts: the read came before any job or action, the only
 * model host asked was api.anthropic.com, no Workers AI or free model was called, and the record names Simone and the
 * first_read kind. Every email here is synthetic.
 */

const AUTH = "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=example.com";
function mail(o: { subject: string; body: string; messageId: string }) {
  const raw = `From: owner@example.com\r\nSubject: ${o.subject}\r\n\r\n${o.body}`;
  return {
    from: "owner@example.com", to: "boss@sequoiataylor.com",
    headers: new Headers({ from: "Sequoia <owner@example.com>", subject: o.subject, "authentication-results": AUTH, "message-id": o.messageId }),
    raw: new Response(raw).body!, rawSize: new TextEncoder().encode(raw).length,
  };
}

type Seen = { hosts: string[]; prompts: string[]; jobsAtRead: number[]; freeCalls: number };
/** An env whose only model is Claude on the API; Workers AI counts any call made to it. */
function claudeEnv(seen: Seen) {
  const e = ({ ...env } as any);
  e.ANTHROPIC_API_KEY = "sk-test-not-real";
  e.AI = { run: async () => { seen.freeCalls += 1; return { response: "{}" }; } };
  return e;
}
/** The Anthropic Messages API, answering with the brief tool. `answer` picks the brief from the prompt. */
function anthropicStub(seen: Seen, answer: (prompt: string) => Record<string, unknown> | number) {
  return stubFetch(async (req) => {
    const url = new URL(req.url);
    seen.hosts.push(url.host);
    if (url.host !== "api.anthropic.com") { seen.freeCalls += 1; return new Response("not stubbed", { status: 500 }); }
    const body = await req.json() as { messages: Array<{ content: string }>; tool_choice?: { name: string } };
    const prompt = body.messages.map((m) => m.content).join("\n");
    seen.prompts.push(prompt);
    // What exists at the moment the read happens: no job may exist for this mail yet.
    seen.jobsAtRead.push(Number((await row<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks`))?.n ?? 0));
    const a = answer(prompt);
    if (typeof a === "number") return new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: a });
    return new Response(JSON.stringify({
      id: `msg_test_${seen.prompts.length}_${Date.now()}`, type: "message", role: "assistant",
      content: [{ type: "tool_use", id: "toolu_test", name: body.tool_choice?.name ?? "brief", input: a }],
      usage: { input_tokens: 1200, output_tokens: 200 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
}
const brief = (asks: string[], route: { to: string; business: string } | null = { to: "simone", business: "none" }) => ({
  asks: asks.map((words) => ({ words, from: "her" })), holds: [], questions: [], unclear: [],
  decision: { reply: "none", answers: [], commands: [] }, outside: "", ...(route ? { route } : {}),
});

let restore: (() => void) | null = null;
let seen: Seen;
beforeEach(async () => {
  setFirstReadRungs(null);
  // The real stop reader (tests/boss/setup.ts fakes it for every other file): it must read on Claude too.
  setOperatingStopReader(null);
  seen = { hosts: [], prompts: [], jobsAtRead: [], freeCalls: 0 };
  await env.DB.exec("DELETE FROM boss_inbound_mail");
  await env.DB.exec("DELETE FROM tasks");
  await env.DB.exec("DELETE FROM system_events");
  await env.DB.exec("DELETE FROM claude_api_ledger");
  await env.DB.exec("DELETE FROM settings WHERE key = 'first_read_outage'");
});
afterEach(() => { restore?.(); restore = null; });

async function firstReadEvent(mailId: string) {
  const ev = await row<{ detail: string }>(`SELECT detail FROM system_events WHERE event = 'boss_mail_first_read' AND entity_id = ?`, mailId);
  return ev ? JSON.parse(ev.detail) : null;
}

function claudeOnly(s: Seen) {
  expect(s.hosts.length, "Claude was asked").toBeGreaterThan(0);
  expect([...new Set(s.hosts)], "the only model host is Anthropic").toEqual(["api.anthropic.com"]);
  expect(s.freeCalls, "no free model or Workers AI was called").toBe(0);
  expect(s.jobsAtRead[0], "the read came before any job existed").toBe(0);
}

describe("replays through the real door: Claude reads first, as Simone, before anything acts", () => {
  it("a Porch & Party ask", async () => {
    const ask = "Send Valerie the invoice for the Saturday porch party.";
    restore = anthropicStub(seen, () => brief([ask], { to: "simone", business: "porch-and-party" }));
    const r = await handleBossInboundMail(mail({ subject: "invoice", body: ask, messageId: "<pnp-1@mail.gmail.com>" }), claudeEnv(seen));
    claudeOnly(seen);
    expect(seen.prompts[0]).toContain(simoneRole);
    // Her direct mail's stop and inbox-cover checks are Claude reads too, after the first read, never a free model.
    expect(seen.prompts.slice(1).some((p) => p.includes("pauses EVERY agent")), "the operating-stop check went to Claude").toBe(true);
    expect(seen.prompts.slice(1).some((p) => p.includes("look after (read and handle)")), "the inbox-cover check went to Claude").toBe(true);
    const ev = await firstReadEvent(r.mailId);
    expect(ev).toMatchObject({ chief: "simone", kind: "first_read", reader: "claude_api:claude-sonnet-5-5", fell_back: null });
    expect(ev.route).toEqual({ to: "simone", business: "porch-and-party" });
    expect(r.outcome).toBe("SIMONE_QUEUED");
    const ledger = await row<{ caller: string; source: string }>(`SELECT caller, source FROM claude_api_ledger LIMIT 1`);
    expect(ledger, "the read is on the Claude API ledger").toMatchObject({ caller: "simone_first_read", source: "worker" });
    // One read per email: Simone's work-list door reuses it, never reads it again.
    expect(seen.prompts.filter((p) => p.includes("A task was just filed")).length).toBe(0);
  });

  it("a West Peek ask carrying her westpeek.ventures signature: the business is the read's, never the signature's", async () => {
    const ask = "Book a table for six at the usual spot on Friday for the porch party crew.";
    const body = `${ask}\n\n--\nSequoia Taylor\nWest Peek Ventures | sequoia@westpeek.ventures`;
    restore = anthropicStub(seen, () => brief([ask], { to: "simone", business: "porch-and-party" }));
    const r = await handleBossInboundMail(mail({ subject: "dinner", body, messageId: "<wp-1@mail.gmail.com>" }), claudeEnv(seen));
    claudeOnly(seen);
    expect(seen.prompts[0]).toMatch(/signature, the sender address and the address it was sent to never decide/);
    expect((await firstReadEvent(r.mailId)).route).toEqual({ to: "simone", business: "porch-and-party" });
  });

  it("a fund / LP ask", async () => {
    const ask = "Draft the quarterly note to Investor A about the Fund I close.";
    restore = anthropicStub(seen, () => brief([ask], { to: "simone", business: "west-peek-ventures" }));
    const r = await handleBossInboundMail(mail({ subject: "LP note", body: ask, messageId: "<lp-1@mail.gmail.com>" }), claudeEnv(seen));
    claudeOnly(seen);
    expect((await firstReadEvent(r.mailId))).toMatchObject({ chief: "simone", kind: "first_read" });
  });

  it("a forward: her line above it is read, the forwarded text is material", async () => {
    const ask = "Can you handle this one?";
    const body = `${ask}\n\n---------- Forwarded message ---------\nFrom: Sample Venue <events@venue.example>\nSubject: Your booking\n\nPlease confirm the deposit by Monday.`;
    restore = anthropicStub(seen, () => brief([ask]));
    const r = await handleBossInboundMail(mail({ subject: "Fwd: Your booking", body, messageId: "<fwd-1@mail.gmail.com>" }), claudeEnv(seen));
    claudeOnly(seen);
    expect(seen.prompts[0]).toContain("Please confirm the deposit by Monday.");
    expect((await firstReadEvent(r.mailId))).toMatchObject({ chief: "simone", kind: "first_read" });
  });

  it("OUTAGE: Claude down — nothing acts on keywords, no free model is called, Simone's own seat gets it, one plain note", async () => {
    restore = anthropicStub(seen, () => 529);
    const r = await handleBossInboundMail(mail({ subject: "stop the outreach", body: "Approved. Send the prospect emails today.", messageId: "<down-1@mail.gmail.com>" }), claudeEnv(seen));
    expect(seen.freeCalls, "no free model or Workers AI was called").toBe(0);
    expect([...new Set(seen.hosts)]).toEqual(["api.anthropic.com"]);
    expect(r.outcome).toBe("SIMONE_QUEUED");
    expect(r.reply, "one reply: the held note (and, on her direct mail, how to stop if she meant to)").toContain(FIRST_READ_HELD_LINE);
    const ev = await firstReadEvent(r.mailId);
    expect(ev.stop).toContain("NAMED STOP [FIRST_READ_CHAIN_OUT]");
    const fell = await row<{ detail: string }>(`SELECT detail FROM system_events WHERE event = 'chief_read_fell_back' AND entity_id = ?`, r.mailId);
    expect(JSON.parse(fell!.detail).code).toBe("CHIEF_READ_FELL_BACK");
    const task = await row<{ input: string }>(`SELECT input FROM tasks WHERE id = ?`, r.taskId);
    expect(JSON.parse(task!.input).context).toContain("nothing was done with it");
  });

  describe("ONE NOTE PER OUTAGE: every held email queues with Simone, she is told once", () => {
    const held = (n: number) => mail({ subject: `ask ${n}`, body: `Please look at thing number ${n}.`, messageId: `<outage-${n}@mail.gmail.com>` });

    it("three emails while Claude is down: three queued tasks, ONE note; a read in between ends the outage so the next one is told again", async () => {
      restore = anthropicStub(seen, () => 529);
      const a = await handleBossInboundMail(held(1), claudeEnv(seen));
      const b = await handleBossInboundMail(held(2), claudeEnv(seen));
      const c = await handleBossInboundMail(held(3), claudeEnv(seen));
      expect([a, b, c].map((r) => r.outcome), "every email is still filed with Simone").toEqual(["SIMONE_QUEUED", "SIMONE_QUEUED", "SIMONE_QUEUED"]);
      expect(new Set([a.taskId, b.taskId, c.taskId]).size, "three separate tasks").toBe(3);
      expect(a.reply).toContain(FIRST_READ_HELD_LINE);
      expect(b.reply, "no second note").toBeNull();
      expect(c.reply, "no third note").toBeNull();
      expect(FIRST_READ_HELD_LINE, "the one note says what happens to the rest").toContain("Anything else you send while this lasts waits with her");
      restore();
      restore = anthropicStub(seen, () => brief(["Please look at thing number 4."]));
      const ok = await handleBossInboundMail(held(4), claudeEnv(seen));
      expect((await firstReadEvent(ok.mailId)).stop ?? null, "mail 4 really was read").toBeNull();
      expect(ok.reply, "a read mail carries no outage note").toBeNull();
      restore();
      restore = anthropicStub(seen, () => 529);
      const again = await handleBossInboundMail(held(5), claudeEnv(seen));
      expect(again.reply, "a second outage is a new note").toContain(FIRST_READ_HELD_LINE);
    });

    it("a note older than a day is told again, so a long outage is never silent", async () => {
      restore = anthropicStub(seen, () => 529);
      await handleBossInboundMail(held(1), claudeEnv(seen));
      await env.DB.prepare(`UPDATE settings SET updated_at = ? WHERE key = 'first_read_outage'`).bind(Date.now() - 25 * 3_600_000).run();
      const r = await handleBossInboundMail(held(2), claudeEnv(seen));
      expect(r.reply).toContain(FIRST_READ_HELD_LINE);
    });

    it("HOSTILE: if the outage row cannot be written, the note is sent, never swallowed", async () => {
      restore = anthropicStub(seen, () => 529);
      const e = claudeEnv(seen);
      const real = env.DB;
      e.DB = new Proxy(real, { get: (t, k) => k === "prepare" ? (q: string) => { if (q.includes("first_read_outage") || q.includes("INTO settings (key, value, updated_at) VALUES (?, 'held'")) throw new Error("D1 down"); return t.prepare(q); } : (t as never)[k] });
      await handleBossInboundMail(held(1), claudeEnv(seen));
      const r = await handleBossInboundMail(held(2), e);
      expect(r.reply).toContain(FIRST_READ_HELD_LINE);
    });
  });

  describe("ROUTING: the first read's decision is what routes new mail; no keyword list decides it", () => {
    const plain = "Can you look into the Memphis venue list for the spring event?";
    it("on Simone's own seat the route reaches her run as the first read's decision, with the business", async () => {
      restore = anthropicStub(seen, () => brief([plain], { to: "emp_relationship", business: "brokerage" }));
      const r = await handleBossInboundMail(mail({ subject: "venues", body: plain, messageId: "<route-5@mail.gmail.com>" }), claudeEnv(seen));
      expect(r.outcome).toBe("SIMONE_QUEUED");
      expect(await simoneContext(r.taskId)).toContain("Your first read routed it to emp_relationship, about brokerage.");
      expect((await firstReadEvent(r.mailId)).route, "the same decision is logged").toEqual({ to: "emp_relationship", business: "brokerage" });
    });

    it("HOSTILE: her 12 Sept OpenAI-shares words (which the old keyword rule moved to Monique) are NOT moved by keywords on new mail: the read says simone, Simone's seat gets it", async () => {
      const hers = "please help me find a seller of $1B+ of OpenAI shares. Route this to whomever should handle this.";
      restore = anthropicStub(seen, () => brief([hers], { to: "simone", business: "brokerage" }));
      const r = await handleBossInboundMail(mail({ subject: "shares", body: hers, messageId: "<route-6@mail.gmail.com>" }), claudeEnv(seen));
      expect(r.outcome).toBe("SIMONE_QUEUED");
      expect(await row<{ employee_id: string }>(`SELECT employee_id FROM tasks WHERE id = ?`, r.taskId)).toEqual({ employee_id: "emp_chief" });
      expect(await row(`SELECT 1 AS x FROM audit_log WHERE entity_id = ? AND action = 'handed_off'`, r.mailId)).toBeNull();
    });
  });

  describe("PERSONA + BRAIN: the owner of the business reads it again with that business's whole brain", () => {
    const ask = "Send Valerie the invoice for the Saturday porch party.";
    const second = (prompt: string) => prompt.includes("A first pass already decided");
    const FULL = "MARKER-WHOLE-BRAIN-LINE-ONLY-IN-A-FULL-READ";
    const SECRET = "MARKER-CONFIDENTIAL-SPAN";
    const setBrain = (slug: string, body: string) => env.DB.prepare(`INSERT INTO brains (slug, title, body_md, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET body_md = excluded.body_md`).bind(slug, slug, body, Date.now()).run();
    beforeEach(() => setBrain("porch-and-party", `## Company\nPorch parties.\n\n## Notes\n${FULL}\n<!-- confidential -->${SECRET}<!-- /confidential -->\n`));

    it("a Porch & Party mail is read a second time as Camille (who keeps that brain) with the whole brain, private span cut, on Claude only", async () => {
      restore = anthropicStub(seen, (prompt) => brief([ask], { to: "emp_research", business: "porch-and-party" }));
      const r = await handleBossInboundMail(mail({ subject: "invoice", body: ask, messageId: "<persona-1@mail.gmail.com>" }), claudeEnv(seen));
      claudeOnly(seen);
      const firstPass = seen.prompts.find((p) => !second(p) && p.includes(simoneRole))!;
      const pass2 = seen.prompts.find(second)!;
      expect(firstPass, "pass 1 is Simone's with summaries only").not.toContain(FULL);
      expect(pass2).toContain("You are Camille, Director of Research.");
      expect(pass2, "the whole brain, not the summary").toContain(FULL);
      expect(pass2, "private spans never leave").not.toContain(SECRET);
      expect(pass2, "the route question is the same one: signature, sender and address never decide").toMatch(/signature, the sender address and the address it was sent to never decide/);
      expect(pass2).toContain(ask);
      expect(await firstReadEvent(r.mailId)).toMatchObject({ chief: "simone", persona: { seat: "emp_research", business: "porch-and-party" } });
      expect(r.outcome).toBe("SIMONE_QUEUED");
    });

    it("a seat that does not keep that business's brain is not the persona: Simone reads it, with the same whole brain", async () => {
      await setBrain("brokerage", `## Notes\n${FULL}`);
      restore = anthropicStub(seen, () => brief([ask], { to: "emp_research", business: "brokerage" }));
      const r = await handleBossInboundMail(mail({ subject: "invoice", body: ask, messageId: "<persona-2@mail.gmail.com>" }), claudeEnv(seen));
      const pass2 = seen.prompts.find(second)!;
      expect(pass2).toContain(simoneRole);
      expect(pass2).not.toContain("You are Camille");
      expect(pass2).toContain(FULL);
      expect((await firstReadEvent(r.mailId)).persona).toEqual({ seat: "simone", business: "brokerage" });
    });

    it("no business named: one read, no second pass", async () => {
      restore = anthropicStub(seen, () => brief([ask], { to: "simone", business: "none" }));
      const r = await handleBossInboundMail(mail({ subject: "invoice", body: ask, messageId: "<persona-3@mail.gmail.com>" }), claudeEnv(seen));
      expect(seen.prompts.some(second)).toBe(false);
      expect((await firstReadEvent(r.mailId)).persona).toBeNull();
    });

    it("OUTAGE of the second pass: the first pass's brief stands, and the fall-back is logged by name", async () => {
      restore = anthropicStub(seen, (prompt) => (second(prompt) ? 529 : brief([ask], { to: "emp_research", business: "porch-and-party" })));
      const r = await handleBossInboundMail(mail({ subject: "invoice", body: ask, messageId: "<persona-4@mail.gmail.com>" }), claudeEnv(seen));
      expect(seen.prompts.some(second)).toBe(true);
      expect(r.outcome).toBe("SIMONE_QUEUED");
      expect(r.reply, "the mail was read, so no outage note").toBeNull();
      const ev = await firstReadEvent(r.mailId);
      expect(ev).toMatchObject({ persona: null, route: { to: "emp_research", business: "porch-and-party" } });
      const fell = await row<{ detail: string }>(`SELECT detail FROM system_events WHERE event = 'persona_read_fell_back' AND entity_id = ?`, r.mailId);
      expect(JSON.parse(fell!.detail).why).toContain("the first pass stands");
    });

    it("HOSTILE: a brain that cannot be read leaves the first pass standing, never a refused or approved mail", async () => {
      await env.DB.prepare(`DELETE FROM brains WHERE slug = 'porch-and-party'`).run();
      restore = anthropicStub(seen, () => brief([ask], { to: "emp_research", business: "porch-and-party" }));
      const r = await handleBossInboundMail(mail({ subject: "invoice", body: ask, messageId: "<persona-5@mail.gmail.com>" }), claudeEnv(seen));
      expect(seen.prompts.some(second)).toBe(false);
      expect((await firstReadEvent(r.mailId)).persona).toBeNull();
      const fell = await row<{ detail: string }>(`SELECT detail FROM system_events WHERE event = 'persona_read_fell_back' AND entity_id = ?`, r.mailId);
      expect(JSON.parse(fell!.detail).why).toContain("could not be read");
    });
  });

  it("OUTAGE on a reply to a job: the job's door never acts on keywords; the email goes to Simone's seat unread", async () => {
    const job = await insertTask({ title: "Draft the porch party flyer", status: "awaiting_approval", employee_id: "emp_chief" });
    restore = anthropicStub(seen, () => 529);
    const r = await handleBossInboundMail(mail({ subject: `Re: flyer ${job}`, body: `Approved, send it. ${job}`, messageId: "<down-2@mail.gmail.com>" }), claudeEnv(seen));
    expect(seen.freeCalls).toBe(0);
    expect(r.outcome, "no approval, reply door or job acted").toBe("SIMONE_QUEUED");
    expect(r.reply).toContain(FIRST_READ_HELD_LINE);
    expect((await row<{ status: string }>(`SELECT status FROM tasks WHERE id = ?`, job))!.status).toBe("awaiting_approval");
  });

  it("FALLBACK: Simone's read gives a bad answer, so the same email gets a plain Claude read; CHIEF_READ_FELL_BACK names why", async () => {
    const ask = "Find three caterers in Memphis for forty people.";
    restore = anthropicStub(seen, (prompt) => prompt.includes(simoneRole) ? brief(["Plan a wedding in Paris."]) : brief([ask], null));
    const r = await handleBossInboundMail(mail({ subject: "caterers", body: ask, messageId: "<fb-1@mail.gmail.com>" }), claudeEnv(seen));
    claudeOnly(seen);
    const reads = seen.prompts.filter((p) => p.includes("Sequoia, the owner, just emailed"));
    expect(reads.length, "Simone's read, then one plain read").toBe(2);
    expect(reads[0]).toContain(simoneRole);
    expect(reads[1]).not.toContain(simoneRole);
    const fell = await row<{ detail: string }>(`SELECT detail FROM system_events WHERE event = 'chief_read_fell_back' AND entity_id = ?`, r.mailId);
    expect(JSON.parse(fell!.detail)).toMatchObject({ code: "CHIEF_READ_FELL_BACK", plain_read: "claude_api:claude-sonnet-5-5" });
    expect(JSON.parse(fell!.detail).why).toMatch(/her read gave nothing usable/);
    expect(await firstReadEvent(r.mailId)).toMatchObject({ chief: null, kind: "first_read", reader: "claude_api:claude-sonnet-5-5" });
  });

  it("a boss@ mail of the shape she sends from her phone: the first-read record names Simone and the first_read kind", async () => {
    const ask = "Simone can you look at why the morning email was late today and fix it";
    restore = anthropicStub(seen, () => brief([ask]));
    const r = await handleBossInboundMail(mail({ subject: "morning email", body: `${ask}\n\nSent from my iPhone`, messageId: "<phone-1@mail.gmail.com>" }), claudeEnv(seen));
    claudeOnly(seen);
    expect(await firstReadEvent(r.mailId)).toMatchObject({ chief: "simone", kind: "first_read" });
    expect((await all(`SELECT id FROM tasks`)).length).toBe(1);
  });

  /*
   * HOSTILE: HER WORDS ONLY IN A VOICE NOTE (#806 review, finding 2). A reply on a job awaiting approval whose only words
   * are a recording that says "Approved, send it." No Worker model (Whisper) hears her mail before Claude, so the door
   * never hears it and never acts on it: the email goes to Simone, whose seat hears it and reads it whole.
   */
  const SPOKEN = "Approved, send it.";
  function voiceReply(subject: string, messageId: string, typed = "") {
    const audio = btoa(String.fromCharCode(...new Uint8Array(4096).fill(3)));
    const raw = [
      "From: Sequoia <owner@example.com>", "To: boss@sequoiataylor.com", `Subject: ${subject}`, "MIME-Version: 1.0",
      'Content-Type: multipart/mixed;\r\n boundary="VOICE"', "",
      "--VOICE", "Content-Type: text/plain; charset=utf-8", "", typed, "",
      "--VOICE", 'Content-Type: audio/mp4; name="New Recording 9.m4a"', 'Content-Disposition: attachment; filename="New Recording 9.m4a"', "Content-Transfer-Encoding: base64", "", audio,
      "--VOICE--", "",
    ].join("\r\n");
    return {
      from: "owner@example.com", to: "boss@sequoiataylor.com",
      headers: new Headers({ from: "Sequoia <owner@example.com>", subject, "authentication-results": AUTH, "message-id": messageId }),
      raw: new Response(raw).body!, rawSize: new TextEncoder().encode(raw).length,
    };
  }
  /** Claude on the API; Whisper on the Worker's binding hears "Approved, send it." and is counted apart. */
  function hearingEnv(s: Seen, heard: { n: number }) {
    const e = claudeEnv(s);
    e.AI = { run: async (model: string) => {
      if (/whisper/.test(model)) { heard.n += 1; return { text: SPOKEN }; }
      s.freeCalls += 1; return { response: "{}" };
    } };
    return e;
  }
  async function simoneContext(taskId: string | null) {
    return JSON.parse((await row<{ input: string }>(`SELECT input FROM tasks WHERE id = ?`, taskId))!.input).context as string;
  }

  for (const [name, answer] of [
    ["Claude down", () => 529],
    ["Claude reads the typed line and decides nothing", () => ({ ...brief(["Here you go"]), decision: { reply: "none", quote: "", answers: [], commands: [] } })],
    ["Claude reads the typed line as approved", () => ({ ...brief(["Here you go"]), decision: { reply: "approved", quote: "Here you go", answers: [], commands: [] } })],
  ] as const) {
    it(`HOSTILE: a spoken 'approved, send it' on a job awaiting approval never approves at the door (${name})`, async () => {
      const job = await insertTask({ title: "Draft the porch party flyer", status: "awaiting_approval", employee_id: "emp_chief" });
      const heard = { n: 0 };
      restore = anthropicStub(seen, answer as never);
      const r = await handleBossInboundMail(voiceReply(`Re: flyer ${job}`, `<voice-${name.length}@mail.gmail.com>`, "Here you go"), hearingEnv(seen, heard));
      expect(heard.n, "no Worker model heard the recording before Claude").toBe(0);
      expect(seen.freeCalls).toBe(0);
      expect(seen.prompts.join("\n")).not.toContain(SPOKEN);
      expect(r.outcome, "no reply door acted").toBe("SIMONE_QUEUED");
      expect((await row<{ status: string }>(`SELECT status FROM tasks WHERE id = ?`, job))!.status).toBe("awaiting_approval");
      expect(await simoneContext(r.taskId), "Simone is told to hear it first").toMatch(/New Recording 9\.m4a[\s\S]*read_mail_material/);
      expect(r.reply, "Simone replies herself once she has heard it").toBeNull();
    });
  }

  it("EDGE: a reply whose only words are its subject is read by Claude, and unread goes to Simone, never to keywords", async () => {
    const job = await insertTask({ title: "Draft the porch party flyer", status: "awaiting_approval", employee_id: "emp_chief" });
    restore = anthropicStub(seen, () => 529);
    const r = await handleBossInboundMail(mail({ subject: `Re: approved, send it ${job}`, body: "", messageId: "<subj-1@mail.gmail.com>" }), claudeEnv(seen));
    expect(seen.prompts[0], "the subject was the read's words").toMatch(/Email:\napproved, send it/);
    expect(r.outcome).toBe("SIMONE_QUEUED");
    expect((await row<{ status: string }>(`SELECT status FROM tasks WHERE id = ?`, job))!.status).toBe("awaiting_approval");
  });

  it("an email Claude read and found nothing in: the note says it was read, never that Claude could not read it", async () => {
    restore = anthropicStub(seen, () => ({ asks: [], holds: [], questions: [], unclear: [], outside: "" }));
    const r = await handleBossInboundMail(mail({ subject: "hi", body: "Thanks!", messageId: "<empty-1@mail.gmail.com>" }), claudeEnv(seen));
    claudeOnly(seen);
    expect(r.outcome).toBe("SIMONE_QUEUED");
    expect(r.reply).toContain(FIRST_READ_EMPTY_LINE);
    expect(r.reply).not.toContain(FIRST_READ_HELD_LINE);
  });
});


/*
 * HER INBOX AND NOELLE'S DRAFTS ARE READ BY CLAUDE TOO (#806 review, finding 3): the invitations sorter reads the subject and
 * first lines of mail in her own inboxes, and the reply checker reads drafts posted in her name. Both walk the Claude chain
 * through the cap's ledger; Claude down is "not read", never a free model.
 */
describe("the invitations sorter and the reply checker read on Claude, never a free model", () => {
  const draft = { business: "keepmyproof", platform: "reddit", account: "u/test", place: "r/test", thread_title: "TEST thread", draft_text: "TEST reply text." } as never;

  it("the invitations sorter asks only Anthropic, on the first_read kind, through the ledger", async () => {
    restore = anthropicStub(seen, () => ({ invitation: true, title: "TEST dinner", date: "2026-12-20", time: "19:00", where: null, asks_answer: true }));
    const got = await claudeInviteReader(claudeEnv(seen), { subject: "TEST dinner at ours", excerpt: "Come to dinner on the 20th?", today: "2026-12-10" });
    expect(got).toMatchObject({ invitation: true, title: "TEST dinner" });
    expect([...new Set(seen.hosts)]).toEqual(["api.anthropic.com"]);
    expect(seen.freeCalls).toBe(0);
    expect(await row(`SELECT kind FROM claude_api_ledger WHERE caller = 'invitations_read'`)).toMatchObject({ kind: "first_read" });
  });

  it("the reply checker asks only Anthropic, on the hard_internal kind, through the ledger", async () => {
    restore = anthropicStub(seen, () => ({ verdict: "fail", reasons: ["no disclosure"] }));
    const got = await claudeReplyChecker(claudeEnv(seen), { draft, others: [] });
    expect(got).toEqual({ verdict: "fail", reasons: ["no disclosure"] });
    expect([...new Set(seen.hosts)]).toEqual(["api.anthropic.com"]);
    expect(seen.freeCalls).toBe(0);
    expect(await row(`SELECT kind FROM claude_api_ledger WHERE caller = 'noelle_reply_check'`)).toMatchObject({ kind: "hard_internal" });
  });

  it("OUTAGE: Claude down leaves both unread (null), and no free model is asked", async () => {
    restore = anthropicStub(seen, () => 529);
    expect(await claudeInviteReader(claudeEnv(seen), { subject: "TEST", excerpt: "TEST", today: "2026-12-10" })).toBeNull();
    expect(await claudeReplyChecker(claudeEnv(seen), { draft, others: [] })).toBeNull();
    expect(seen.freeCalls).toBe(0);
    expect([...new Set(seen.hosts)]).toEqual(["api.anthropic.com"]);
  });
});
