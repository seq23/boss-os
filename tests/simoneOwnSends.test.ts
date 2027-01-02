import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errandMail, errandPayloadProblems } from "../scripts/ops/notify.mjs";
import { simonePrompt } from "../scripts/ops/simone.mjs";
import { canSpamFooter } from "../src/worker/boss/outreach/compose.ts";
import { runOwnSends } from "../scripts/ops/simone-commands.mjs";

/** The Mac job's send loop for Simone's own mail. Nothing leaves this machine: the mail host and Boss OS are fakes. */
const LINK = "https://boss.example.test/api/boss/outreach/u/token123";
const SEND = { id: "cmd_1", to: "venue@example.invalid", subject: "Following up", text: "Hi there,\n\nStop emails: " + LINK, unsubscribe: LINK };

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "own-sends-"));
  vi.stubEnv("BOSS_OS_SENT_MAIL_DIR", dir);
  vi.stubEnv("BOSS_PASSCODE", "");
  vi.stubEnv("BOSS_OS_MAIL_KEY", "test-key-not-real");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function boss(states: string[] = ["outbox"]) {
  const posts: { path: string; body: any }[] = [];
  let reads = 0;
  return {
    posts,
    api: {
      get: async () => ({ state: states[Math.min(reads++, states.length - 1)] }),
      post: async (path: string, body: any) => { posts.push({ path, body }); return {}; },
    },
  };
}

function resend(status = 200, body: unknown = { id: "em_1" }) {
  const calls: { headers: Record<string, string>; body: any }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (init?.method === "POST" && String(url) === "https://api.resend.com/emails") {
      calls.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    }
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("Simone's own mail, sent by the Mac job", () => {
  it("sends once with the one-click List-Unsubscribe headers and an idempotency key, then records it", async () => {
    const b = boss();
    const r = resend();
    expect(await runOwnSends([SEND], b.api, { fetchImpl: r.fetchImpl })).toEqual({ did: 1, failures: [] });
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]!.body.headers).toMatchObject({ "List-Unsubscribe": `<${LINK}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(r.calls[0]!.body.from).toBe("Simone <simone@sequoiataylor.com>");
    expect(r.calls[0]!.headers["Idempotency-Key"]).toContain("cmd_1");
    expect(b.posts).toEqual([{ path: "/commands/cmd_1/own-sent", body: { message_id: "em_1" } }]);
  });

  it("names the business in the inbox and shows the leave link as a word, with the same text underneath", async () => {
    const r = resend();
    await runOwnSends([{ ...SEND, text: 'Hi <there> & "you",\n\nStop emails: ' + LINK, business: "KeepMyProof" }], boss().api, { fetchImpl: r.fetchImpl });
    const sent = r.calls[0]!.body;
    expect(sent.from).toBe("Simone at KeepMyProof <simone@sequoiataylor.com>");
    // Her own send, approved by nobody: the AI line is last, under the leave link.
    const line = "Sent by Simone, an AI assistant for Sequoia Taylor.";
    expect(sent.text).toBe('Hi <there> & "you",\n\nStop emails: ' + LINK + "\n\n" + line);
    expect(sent.html.indexOf(line)).toBeGreaterThan(sent.html.indexOf(">Unsubscribe</a>"));
    expect(sent.html).toContain(`Stop emails: <a href="${LINK}">Unsubscribe</a>`);
    expect(sent.html).toContain("Hi &lt;there&gt; &amp; &quot;you&quot;,");
    expect(sent.html).toContain("white-space:pre-wrap");
  });

  it("links the footer's own unsubscribe phrase, so the word is not said twice", async () => {
    const r = resend();
    await runOwnSends([{ ...SEND, text: canSpamFooter("Sent by Simone.", LINK, ["Example, 1 Invented Way"]) }], boss().api, { fetchImpl: r.fetchImpl });
    expect(r.calls[0]!.body.html).toContain(`<a href="${LINK}">Unsubscribe with one click</a>\n`);
    expect(r.calls[0]!.body.html).not.toContain(">Unsubscribe</a>");
  });

  it("never lets a business name change the address the mail comes from", async () => {
    const r = resend();
    await runOwnSends([{ ...SEND, business: "Evil <boss@example.invalid>\r\nBcc: x" }], boss().api, { fetchImpl: r.fetchImpl });
    expect(r.calls[0]!.body.from).toBe("Simone at Evil bossexample.invalidBcc x <simone@sequoiataylor.com>");
    for (const from of ["Simone at X <other@example.invalid>", "Simone at X <a@example.invalid> <simone@sequoiataylor.com>", "Boss <simone@sequoiataylor.com>"]) {
      const payload = { ...errandMail({ to: SEND.to, subject: "s", text: "t" }), from };
      expect(errandPayloadProblems(payload, { owner: "owner@example.invalid" })).toContain("not from Simone's or Noelle's own address");
    }
  });

  it("brings the answer back to whoever signed it, and refuses a mail whose answer would land elsewhere", () => {
    const guard = (p: Record<string, any>) => errandPayloadProblems(p, { owner: "owner@example.invalid" });
    for (const [sender, mailbox, other] of [
      ["simone", "simone@sequoiataylor.com", "noelle@sequoiataylor.com"],
      ["noelle", "noelle@sequoiataylor.com", "simone@sequoiataylor.com"],
    ]) {
      const payload = errandMail({ to: SEND.to, subject: "s", text: "t", business: "X", sender }) as any;
      expect(payload.reply_to).toBe(mailbox);
      expect(guard(payload)).toEqual([]);
      expect(guard({ ...payload, reply_to: other })).toContain("Reply-To is not the sender's own address, so the answer would reach someone else");
    }
  });

  it("makes the site address a link a reader can tap, leaving punctuation outside and the leave link as words", () => {
    const off = "https://boss.example.test/u/x?a=1&b=2";
    const html = (errandMail({ to: SEND.to, subject: "s", text: `See <https://site.example.test/a>.\nSite: https://site.example.test\n\nUnsubscribe with one click: ${off}`, unsubscribe: off }) as any).html as string;
    expect(html).toContain('<a href="https://site.example.test/a">https://site.example.test/a</a>&gt;.');
    expect(html).toContain('Site: <a href="https://site.example.test">https://site.example.test</a>\n');
    expect(html).toContain('<a href="https://boss.example.test/u/x?a=1&amp;b=2">Unsubscribe with one click</a>');
    expect(html.match(/<a /g)).toHaveLength(3);
  });

  it("tells Simone she is an AI, so her email never claims she met the person", () => {
    const prompt = simonePrompt({ message: { source: "email", to: null }, roster: [] } as any);
    expect(prompt).toContain("never write as if you yourself met, saw, called or spoke with them");
  });

  it("does not send an email that came with no unsubscribe link, and says so", async () => {
    for (const unsubscribe of [null, "", "http://boss.example.test/u/x"]) {
      const b = boss();
      const r = resend();
      expect(await runOwnSends([{ ...SEND, unsubscribe }], b.api, { fetchImpl: r.fetchImpl })).toEqual({ did: 0, failures: ["cmd_1"] });
      expect(r.calls).toHaveLength(0);
      expect(b.posts.map((p) => p.path)).toEqual(["/commands/cmd_1/failed"]);
    }
  });

  it("says each run how many waited and how many went, and claims no count when the Worker sent no list", async () => {
    const said = () => vi.mocked(console.log).mock.calls.flat().join(" ");
    await runOwnSends([], boss().api, { fetchImpl: resend().fetchImpl });
    await runOwnSends([SEND], boss().api, { fetchImpl: resend().fetchImpl });
    expect(said()).toContain("OWN_SENDS 0 waiting, 0 sent.");
    expect(said()).toContain("OWN_SENDS 1 waiting, 1 sent.");
    vi.mocked(console.log).mockClear();
    expect(await runOwnSends(undefined as any, boss().api)).toEqual({ did: 0, failures: [] });
    expect(said()).toBe("OWN_SENDS not offered by the Worker.");
  });

  it("does not send what stopped waiting since the tick read it (they opted out)", async () => {
    const b = boss(["skipped"]);
    const r = resend();
    expect(await runOwnSends([SEND], b.api, { fetchImpl: r.fetchImpl })).toEqual({ did: 0, failures: [] });
    expect(r.calls).toHaveLength(0);
    expect(b.posts).toEqual([]);
  });

  it("records a refused send as failed, never as sent", async () => {
    const b = boss();
    const r = resend(500, { message: "down" });
    expect(await runOwnSends([SEND], b.api, { fetchImpl: r.fetchImpl })).toEqual({ did: 0, failures: ["cmd_1"] });
    expect(b.posts.map((p) => p.path)).toEqual(["/commands/cmd_1/failed"]);
    expect(b.posts[0]!.body.why).toContain("500");
  });

  it("never sends twice: a key Resend already took is left alone, and named if nothing recorded it", async () => {
    const taken = { name: "invalid_idempotent_request" };
    const recorded = boss(["outbox", "done"]);
    expect(await runOwnSends([SEND], recorded.api, { fetchImpl: resend(409, taken).fetchImpl })).toEqual({ did: 0, failures: [] });
    expect(recorded.posts).toEqual([]);

    const unrecorded = boss(["outbox"]);
    expect(await runOwnSends([SEND], unrecorded.api, { fetchImpl: resend(409, taken).fetchImpl })).toEqual({ did: 0, failures: ["cmd_1"] });
    expect(unrecorded.posts).toEqual([]);
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).toContain("OWN_SEND_UNRECORDED");

    const busy = boss();
    expect(await runOwnSends([SEND], busy.api, { fetchImpl: resend(409, { name: "concurrent_idempotent_requests" }).fetchImpl })).toEqual({ did: 0, failures: [] });
    expect(busy.posts).toEqual([]);
  });
});
