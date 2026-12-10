import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleBossInboundMail, FIRST_READ_HELD_LINE } from "../../src/worker/boss/intake/inboundMail";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { setOperatingStopReader } from "../../src/worker/boss/lib/operatingStop";
import { simoneRole } from "../../src/shared/boss/intake/simoneRouting.mjs";
import { stubFetch, row, all, insertTask } from "./helpers";

/**
 * EVERY BOSS OS EMAIL IS READ BY CLAUDE FIRST, AS SIMONE, BEFORE ANYTHING ACTS (her rulings 9 Dec 2026).
 * Replays through the real door (`handleBossInboundMail`) and the real ladder (chains.json `first_read` → the
 * Anthropic adapter → the API, stubbed at fetch). Each case asserts: the read came before any job or action, the only
 * model host asked was api.anthropic.com, no Workers AI or free model was called, and the record names Simone and the
 * first_read kind. Every email here is synthetic.
 */

const AUTH = "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=gmail.com";
function mail(o: { subject: string; body: string; messageId: string }) {
  const raw = `From: seq.taylor@gmail.com\r\nSubject: ${o.subject}\r\n\r\n${o.body}`;
  return {
    from: "seq.taylor@gmail.com", to: "boss@sequoiataylor.com",
    headers: new Headers({ from: "Sequoia <seq.taylor@gmail.com>", subject: o.subject, "authentication-results": AUTH, "message-id": o.messageId }),
    raw: new Response(raw).body!, rawSize: new TextEncoder().encode(raw).length,
  };
}

type Seen = { hosts: string[]; prompts: string[]; jobsAtRead: number[]; freeCalls: number };
/** An env whose only model is Claude on the API; Workers AI counts any call made to it. */
function claudeEnv(seen: Seen) {
  const e = Object.create(env);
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
});
