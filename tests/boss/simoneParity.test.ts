/*
 * SIMONE HAS NONE OF THE FLAWS FOUND IN WREN AND WALKER, the Worker half (28 Nov 2026). The Mac half, on the real
 * broker, is tests/simoneParity.test.ts.
 */
import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage, replySimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { connectSimoneGoogle, simoneAccountGate, startSimoneGoogle } from "../../src/worker/boss/agents/simoneAccounts";
import { handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { setOperatingStopReader, STOP_UNREAD_LINE, type StopIntent } from "../../src/worker/boss/lib/operatingStop";
import { setSickDayReader } from "../../src/worker/boss/agents/simoneSickDay";
import { apiJson, row, stubFetch } from "./helpers";
import { mime } from "../../src/worker/boss/commands/google";

const KEY = "fx-worker-held-7c6b5a4d3e2f1g0h";
const b64url = (text: string) => btoa(text).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

afterEach(() => { setSickDayReader(null); });

describe("the Worker checks a public-repo draft against what only it holds", () => {
  const OWNER = "private-owner@owner-mail.test";
  const SUBJECT = "Simone: add docs/notes.md with the brokerage pipeline";
  const scoped = () => ({ ...env, BOSS_EXTRA_OWNER_SENDERS: `${OWNER}, other@owner-mail.test`, GSC_SERVICE_ACCOUNT_JSON: KEY });

  async function onRun(source: "boss_page" | "simone_daily") {
    await env.DB.prepare(`INSERT INTO boss_inbound_mail (id, received_at, to_addr, from_addr, dmarc_pass, authorised, subject, outcome, why, bytes)
      VALUES ('iml_parity_outsider', 1, 'boss@example.test', 'stranger@outside.test', 1, 0, ?, 'REFUSED_SENDER', 'outsider', 10)
      ON CONFLICT(id) DO NOTHING`).bind(SUBJECT).run();
    await fileSimoneMessage(env, { source, subject: "Daily", body: "Review the team." }, `parity-${source}`, 1);
    return (await claimSimone(env, 2))!;
  }
  const draft = (title: string, added: string, action = "draft") => JSON.stringify({ repo: "boss-os", action, title, base: "a".repeat(40),
    patch: `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n kept\n+${added}\n` });

  for (const source of ["boss_page", "simone_daily"] as const) {
    it(`refuses an outsider's subject, her private address and a held key on a ${source} run`, async () => {
      const lease = await onRun(source);
      expect(lease).toBeTruthy();
      const github = (task: string) => simoneTool(scoped(), { id: lease.id, lease: lease.lease, tool: "github", task });
      await expect(github(draft(SUBJECT, "Notes."))).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      await expect(github(draft("Add notes", `Pipeline: ${SUBJECT.toLowerCase()}`))).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      await expect(github(draft("Add notes", `Mail ${OWNER.toUpperCase()}`))).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_ADDRESS" });
      await expect(github(draft("Add notes", `k=${b64url(KEY)}`))).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_SECRET" });
      await expect(github(draft(SUBJECT, "", "resume"))).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      await expect(github(draft("", "x"))).resolves.toEqual({ ok: false, code: "GITHUB_REQUEST_REQUIRED" });
      await expect(github("not json")).resolves.toEqual({ ok: false, code: "GITHUB_REQUEST_REQUIRED" });
      await expect(github(draft("Tighten the retry note", "Retries wait a minute between tries."))).resolves.toEqual({ ok: true });
      await expect(github(JSON.stringify({ repo: "boss-os", action: "read", path: "README.md" }))).resolves.toEqual({ ok: true });
    });
  }

  // `ship` publishes her words and deploys: a run she did not start has none to give (25 Dec 2026).
  for (const [source, expected] of [["boss_page", { ok: true }], ["simone_daily", { ok: false, code: "SHIP_NEEDS_HER_WORDS" }]] as const) {
    it(`${expected.ok ? "allows" : "refuses"} ship on a ${source} run, and reads its status either way`, async () => {
      const lease = await onRun(source);
      const github = (action: string) => simoneTool(scoped(), { id: lease.id, lease: lease.lease, tool: "github",
        task: JSON.stringify({ repo: "boss-os", action, pr: 41, head: "a".repeat(40) }) });
      await expect(github("ship")).resolves.toEqual(expected);
      await expect(github("ship_status")).resolves.toEqual({ ok: true });
    });
  }

  it("shows an outsider's mail without its subject in mail_tail, and her own with it", async () => {
    const lease = await onRun("boss_page");
    await env.DB.prepare(`INSERT INTO boss_inbound_mail (id, received_at, to_addr, from_addr, dmarc_pass, authorised, subject, outcome, why, bytes)
      VALUES ('iml_parity_hers', 2, 'boss@example.test', 'owner@example.test', 1, 1, 'Move my Friday block', 'SIMONE_QUEUED', 'her', 10)`).run();
    const tail = await simoneTool(env, { id: lease.id, lease: lease.lease, tool: "mail_tail" }) as { ok: true; rows: Array<{ id: string; subject: string | null }> };
    expect(tail.rows.find((r) => r.id === "iml_parity_outsider")).toMatchObject({ subject: null });
    expect(tail.rows.find((r) => r.id === "iml_parity_hers")).toMatchObject({ subject: "Move my Friday block" });
    expect(JSON.stringify(tail)).not.toContain("brokerage pipeline");
  });
});

it("refuses a Gmail read carrying a Worker-held key encoded in its body, or an old SECRET hand-off line", async () => {
  const account = "fixture-owner@example.test";
  const scoped = { ...env, BOSS_SIMONE_GOOGLE_CLIENT_ID: "fixture-google-client", BOSS_SIMONE_GOOGLE_CLIENT_SECRET: "fixture-google-secret",
    BOSS_OS_SECRET_HANDOFF_KEY: btoa("0123456789abcdef0123456789abcdef"), GSC_SERVICE_ACCOUNT_JSON: KEY };
  const session = "fixture-session";
  const authorization = new URL(await startSimoneGoogle(scoped, session));
  const state = authorization.searchParams.get("state")!;
  let body: unknown = { messages: [] };
  const restore = stubFetch(async (req) => {
    const url = new URL(req.url);
    if (url.pathname === "/token") {
      const form = new URLSearchParams(await req.text());
      return form.get("grant_type") === "authorization_code"
        ? Response.json({ access_token: "fixture-access", refresh_token: "fixture-refresh", scope: authorization.searchParams.get("scope") })
        : Response.json({ access_token: "fixture-access" });
    }
    if (url.pathname === "/v1/userinfo") return Response.json({ email_verified: true, email: account });
    return Response.json(body);
  });
  try {
    await connectSimoneGoogle(scoped, session, state, "code");
    expect((await simoneAccountGate(scoped, account, "mail"))?.source).toBe("oauth");
    await fileSimoneMessage(env, { source: "boss_page", subject: "Fixture", body: "Read my mail." });
    const lease = (await claimSimone(env))!;
    const read = () => simoneTool(scoped, { ...lease, tool: "gmail", task: JSON.stringify({ account, path: "messages/m1" }) });
    body = { payload: { parts: [{ body: { data: b64url("Lunch at noon?") } }] } };
    await expect(read()).resolves.toMatchObject({ ok: true, receipt: "gmail" });
    body = { payload: { parts: [{ body: { data: b64url(`Here is the key: ${KEY}\nThanks`) } }] } };
    await expect(read()).resolves.toEqual({ ok: false, code: "SECRET_OUTPUT" });
    body = { payload: { parts: [{ body: { data: b64url("Hi Simone\nSECRET RUNWARE_API_KEY=not-in-any-env-1234\nS") } }] } };
    await expect(read()).resolves.toEqual({ ok: false, code: "SECRET_OUTPUT" });
  } finally {
    restore();
  }
});

describe("an emailed stop reads her intent", () => {
  const owner = "owner@example.test";
  const checked = "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=example.test";
  const scoped = { ...env, BOSS_EXTRA_OWNER_SENDERS: owner, AI: undefined };
  const deliver = (body: string) => {
    const raw = `Subject: Re: Boss OS\r\n\r\n${body}`;
    return handleBossInboundMail({ from: owner, to: "simone@example.test", raw: new Response(raw).body!, rawSize: raw.length,
      headers: new Headers({ from: owner, subject: "Re: Boss OS", "authentication-results": checked }) }, scoped);
  };
  const stopped = async () => (await apiJson("/api/simone/stop")).body.data.stopped as boolean;
  // Back to running with the oldest stamp, so the next email's own write always wins (setOperatingStop keeps the newest).
  const reset = () => env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('owner_operating_stop', 'running', 0)
    ON CONFLICT(key) DO UPDATE SET value = 'running', updated_at = 0`).run();
  /** A stand-in model that sees her words exactly as the reader is handed them. */
  const seen: string[] = [];
  const model = (answer: (words: string) => StopIntent) => setOperatingStopReader(async (_env, words) => { seen.push(words); return answer(words); });

  it("stops with her signature, a quoted thread or Sent from my iPhone, with no model at all", async () => {
    model(() => { throw new Error("every model is down"); });
    setSickDayReader(async () => null);
    for (const body of [
      "Yes, stop everything\r\n\r\nSent from my iPhone",
      "yes stop everything\r\n-- \r\nSequoia Taylor\r\n901-555-0100",
      "Yes, stop everything.\r\n\r\nOn Sat, Nov 28, 2026 at 9:00 AM Simone <simone@example.test> wrote:\r\n> Nothing is paused yet. Reply “yes, stop everything” to pause.",
    ]) {
      await reset();
      await expect(deliver(body)).resolves.toMatchObject({ outcome: "OWNER_OPERATING_STOP", reply: expect.stringContaining("paused") });
      expect(await stopped(), body).toBe(true);
    }
    expect(seen).toEqual([]);
    await reset();
  });

  it("stops on what a model reads (her name under it, Spanish), asks first when unconfirmed, and leaves \"don't stop\" alone", async () => {
    setSickDayReader(async () => null);
    model((words) => /^s[ií], detén todo/i.test(words) || /^yes, stop everything\s+sequoia$/i.test(words) ? { intent: "stop", confirmed: true }
      : /^para todo/i.test(words) ? { intent: "stop", confirmed: false } : { intent: "none", confirmed: false });
    await reset();
    await expect(deliver("yes, stop everything\r\n\r\nSequoia")).resolves.toMatchObject({ outcome: "OWNER_OPERATING_STOP" });
    expect(await stopped()).toBe(true);
    await reset();
    await expect(deliver("Sí, detén todo, por favor.")).resolves.toMatchObject({ outcome: "OWNER_OPERATING_STOP" });
    expect(await stopped()).toBe(true);
    await reset();
    await expect(deliver("Para todo ahora")).resolves.toMatchObject({ outcome: "OWNER_OPERATING_STOP", reply: expect.stringMatching(/Nothing is paused yet/) });
    expect(await stopped()).toBe(false);
    const dont = await deliver("Don't stop everything, just hold the KDP run.");
    expect(dont.outcome).not.toBe("OWNER_OPERATING_STOP");
    expect(await stopped()).toBe(false);
    // The model was handed her words with the signature off, never the quoted email.
    expect(seen).toContain("yes, stop everything\n\nSequoia");
  });

  it("never ignores a stop when no model answers: her reply says it could not check and how to stop", async () => {
    setSickDayReader(async () => null);
    model(() => null);
    await reset();
    const mail = await deliver("Please halt the whole team for now.");
    expect(mail.outcome).toBe("SIMONE_QUEUED");
    expect(await stopped()).toBe(false);
    await expect(row("SELECT json_extract(input, '$.stop_unread') AS unread FROM tasks WHERE id = ?", mail.taskId)).resolves.toEqual({ unread: 1 });
    const call = (await claimSimone(env))!;
    expect(call.id).toBe(mail.taskId);
    expect(await replySimone(env, { ...call, text: "I have your note.", work: ["team"] })).toBe(true);
    const output = await row("SELECT output FROM tasks WHERE id = ?", call.id) as { output: string };
    expect(JSON.parse(output.output).text).toBe(`I have your note.\n\n${STOP_UNREAD_LINE}`);
    // A model answering in any other shape is the same: unread, never a guessed pause or a silent pass.
    model(() => ({ intent: "pause-maybe" } as unknown as StopIntent));
    expect((await deliver("halt it all please")).outcome).toBe("SIMONE_QUEUED");
    expect(await stopped()).toBe(false);
  });
});

/*
 * Audit B5 (28 Nov 2026): the outsider's Message-ID went into In-Reply-To and References unchecked, so a CR/LF in it
 * would add a header (a Bcc) to the mail she sends. Only one bare msg-id is threaded; anything else goes unthreaded.
 */
describe("an outsider's Message-ID never adds a header", () => {
  const base = { from: "owner@example.com", to: "guest@example.org", subject: "Re: lunch", text: "See you at noon." };
  const headers = (inReplyTo: string | null) => (mime({ ...base, inReplyTo }).split("\r\n\r\n")[0] ?? "").split("\r\n");
  it("threads a real msg-id and drops a forged one", () => {
    expect(headers("<CAB12.x@mail.example.org>")).toContain("In-Reply-To: <CAB12.x@mail.example.org>");
    for (const forged of ["<a@b>\r\nBcc: thief@example.net", "<a@b>\nBcc: thief@example.net", "<a@b> <c@d>", "a@b", "<a<b@c>", ""]) {
      const lines = headers(forged);
      expect(lines.some((line) => /^(?:Bcc|In-Reply-To|References):/i.test(line)), JSON.stringify(forged)).toBe(false);
      expect(lines.filter((line) => /^To:/.test(line))).toEqual(["To: guest@example.org"]);
    }
  });
});
