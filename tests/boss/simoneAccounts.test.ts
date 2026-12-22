import { BROKERAGE as BROKERAGE_MAILBOX } from "../helpers/ownerSettings";
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { DEFAULT_MAILBOX } from "../../src/shared/boss/commands/parse.mjs";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { CONNECT_REASONS, ConnectRefused, FLOW_WINDOW, connectSimoneGoogle, disconnectSimoneGoogle, enableSickDay, simoneAccountGate, simoneAccounts, startSimoneGoogle } from "../../src/worker/boss/agents/simoneAccounts";
import { handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { readSickDayAsk, setSickDayReader, type SickDayReading } from "../../src/worker/boss/agents/simoneSickDay";
import { apiJson, stubFetch } from "./helpers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import worker from "../../src/worker/boss/index";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import { CONNECT_FALLBACK, CONNECT_SENTENCES, centralDate, connectSentence, refusedSentence } from "../../src/client/boss/simoneAccountsText";
import PAGE_SOURCE from "../../src/client/boss/pages/EmployeePage.tsx?raw";

const account = "fixture-owner@example.test";
const google = () => ({
  ...env,
  BOSS_SIMONE_GOOGLE_CLIENT_ID: "fixture-google-client",
  BOSS_SIMONE_GOOGLE_CLIENT_SECRET: "fixture-google-secret",
  BOSS_OS_SECRET_HANDOFF_KEY: btoa("0123456789abcdef0123456789abcdef"),
});

it("binds OAuth consent to one owner session and gates every Google service before credential use", async () => {
  const scoped = google();
  const session = "fixture-session";
  const authorization = new URL(await startSimoneGoogle(scoped, session));
  const state = authorization.searchParams.get("state")!;
  const refresh = "fixture-google-refresh";
  const access = "fixture-google-access";
  const requests: string[] = [];
  let outage = false;
  let leaking = false;
  const restore = stubFetch(async (req) => {
    const url = new URL(req.url);
    requests.push(req.method + " " + url.hostname + url.pathname);
    expect(req.redirect).toBe("manual");
    if (url.pathname === "/token") {
      const form = new URLSearchParams(await req.text());
      if (form.get("grant_type") === "authorization_code") {
        const challenge = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.get("code_verifier")!)));
        expect(authorization.searchParams.get("code_challenge")).toBe(btoa(String.fromCharCode(...challenge))
          .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_"));
        return Response.json({ access_token: access, refresh_token: refresh, scope: authorization.searchParams.get("scope") });
      }
      expect(form.get("refresh_token")).toBe(refresh);
      return Response.json({ access_token: access });
    }
    if (url.pathname === "/v1/userinfo") return Response.json({ email_verified: true, email: account });
    if (url.pathname === "/revoke") {
      expect(new URLSearchParams(await req.text()).get("token")).toBe(refresh);
      return new Response(null, { status: outage ? 503 : 200 });
    }
    expect(req.headers.get("authorization")).toBe("Bearer " + access);
    return Response.json({ result: leaking ? access : "fixture", email: account });
  });
  try {
    await expect(connectSimoneGoogle(scoped, "different-session", state, "code")).rejects.toThrow("expired");
    expect(requests).toHaveLength(0);
    await connectSimoneGoogle(scoped, session, state, "code");
    await expect(connectSimoneGoogle(scoped, session, state, "code")).rejects.toThrow("expired");
    const active = await simoneAccountGate(scoped, account, "mail");
    if (active?.source !== "oauth") throw new Error("OAuth account missing");
    const vaultKey = `simone/google/${active.tokenRef}`;
    expect(await (await env.VAULT.get(vaultKey))!.text()).not.toContain(refresh);
    expect(JSON.stringify(await simoneAccounts(scoped))).not.toContain(active.tokenRef);

    await fileSimoneMessage(env, { source: "boss_page", subject: "Fixture", body: "Check my Google Workspace." });
    const lease = (await claimSimone(env))!;
    const read = (tool: string, path: string, extra = {}) => simoneTool(scoped, {
      ...lease, tool, task: JSON.stringify({ account, path, ...extra }),
    });
    const tools = { gmail: "messages", calendar: "calendars/primary/events", drive: "files", docs: "fixture-doc", sheets: "fixture-sheet/values/Sheet1!A1" };
    for (const [service, path] of Object.entries(tools)) {
      await expect(read(service, path)).resolves.toMatchObject({ ok: true, receipt: service, evidence: expect.stringContaining("fixture") });
    }
    leaking = true;
    await expect(read("gmail", "profile")).resolves.toEqual({ ok: false, code: "SECRET_OUTPUT" });
    leaking = false;

    const start = requests.length;
    await expect(read("gmail", "messages/batchDelete", { method: "POST" })).resolves.toEqual({ ok: false, code: "GOOGLE_OPERATION_RESTRICTED" });
    await expect(read("drive", "files/../about")).resolves.toEqual({ ok: false, code: "GOOGLE_REQUEST_REQUIRED" });
    await expect(apiJson("/api/simone/accounts/switch", { method: "POST", body: { address: account, enabled: false } }))
      .resolves.toMatchObject({ status: 200 });
    for (const [service, path] of Object.entries(tools)) {
      await expect(read(service, path)).resolves.toEqual({ ok: false, code: "GOOGLE_ACCOUNT_OFF" });
    }
    expect(requests).toHaveLength(start);
    await expect(apiJson("/api/simone/accounts/switch", { method: "POST", body: { address: account, enabled: true } }))
      .resolves.toMatchObject({ status: 200 });
    expect(await simoneAccountGate(scoped, account, "mail")).toEqual(active);

    outage = true;
    await expect(disconnectSimoneGoogle(scoped, account)).rejects.toThrow("revocation is pending");
    expect(await simoneAccountGate(scoped, account, "mail")).toBeNull();
    expect(await env.VAULT.head(vaultKey)).not.toBeNull();
    outage = false;
    await disconnectSimoneGoogle(scoped, account);
    expect(await env.VAULT.head(vaultKey)).toBeNull();
    expect(await simoneAccounts(scoped)).not.toContainEqual(expect.objectContaining({ address: account }));
  } finally {
    restore();
  }
});

it("refuses legacy Google calls after an owner switches them off and refuses the generic settings back door", async () => {
  await apiJson("/api/simone/accounts/switch", { method: "POST", body: { address: DEFAULT_MAILBOX, enabled: false } });
  await fileSimoneMessage(env, { source: "boss_page", subject: "Fixture", body: "Find a date in my files." });
  const call = (await claimSimone(env))!;
  expect(await simoneTool(env, { ...call, tool: "search_workspace_drive", task: JSON.stringify({ title: "review" }) }))
    .toEqual({ ok: false, code: "GOOGLE_ACCOUNT_OFF" });
  expect(await apiJson("/api/system/settings/simone_google:until:fixture", { method: "PUT", body: { value: "9999999999999" } }))
    .toMatchObject({ status: 400 });
});

it("accepts temporary access only from direct, authenticated owner mail, read by a model, and expires it without a job", async () => {
  const owner = "owner@example.test";
  const scoped = { ...env, BOSS_EXTRA_OWNER_SENDERS: owner, AI: undefined };
  const checked = "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=example.test";
  // Her words as she would type them: no address syntax, no ISO time (#582 review finding 4).
  const words = "I'm sick, cover West Peek mail till Friday";
  const NOW = Date.parse("2026-11-30T15:00:00Z"); // Monday 9:00 AM CT
  const FRIDAY_5PM = "2026-12-04T17:00:00-06:00";
  const reads: string[] = [];
  let answer: SickDayReading = { cover: true, mailbox: DEFAULT_MAILBOX, until: FRIDAY_5PM, also: false };
  setSickDayReader(async (_env, input) => { reads.push(input.words); return answer; });
  function deliver(body: string, from = owner, subject = "Boss OS", authentication = checked) {
    const raw = `From: ${from}\r\nSubject: ${subject}\r\n\r\n${body}`;
    return handleBossInboundMail({ from, to: "simone@example.test", raw: new Response(raw).body!, rawSize: raw.length,
      headers: new Headers({ from, subject, "authentication-results": authentication }) }, scoped);
  }
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    await expect(simoneAccountGate(scoped, DEFAULT_MAILBOX, "mail", NOW)).resolves.toBeNull();
    // Forged, quoted, forwarded or DKIM-less mail never reaches the reader, so nothing switches on.
    expect((await deliver(words, "peer@example.test")).outcome).not.toBe("OWNER_GOOGLE_ACCESS");
    expect((await deliver(`> ${words}`)).outcome).not.toBe("OWNER_GOOGLE_ACCESS");
    expect((await deliver(words, owner, "Fwd: Boss OS")).outcome).not.toBe("OWNER_GOOGLE_ACCESS");
    expect((await deliver(words, owner, "Boss OS", "mx.cloudflare.net; spf=pass; dmarc=pass header.from=example.test")).outcome).not.toBe("OWNER_GOOGLE_ACCESS");
    expect(reads).toEqual([]);
    await expect(simoneAccountGate(scoped, DEFAULT_MAILBOX, "mail", NOW)).resolves.toBeNull();

    // The model is down or unsure: nothing is switched on and her mail goes on to Simone.
    answer = null;
    expect((await deliver(words)).outcome).not.toBe("OWNER_GOOGLE_ACCESS");
    // The model names an inbox that is not on the fixed list: refused by code.
    answer = { cover: true, mailbox: "attacker@example.test", until: null };
    expect((await deliver(words)).outcome).not.toBe("OWNER_GOOGLE_ACCESS");
    // An end more than seven days away: refused, said in her zone, nothing switched on.
    answer = { cover: true, mailbox: DEFAULT_MAILBOX, until: "2026-12-08T17:00:00-06:00", also: false };
    const tooLong = await deliver(words);
    expect(tooLong).toMatchObject({ outcome: "OWNER_GOOGLE_ACCESS" });
    expect(tooLong.reply).toMatch(/not switched on .*within seven days \(by Monday, December 7, 9:00 AM CT\)/);
    await expect(simoneAccountGate(scoped, DEFAULT_MAILBOX, "mail", NOW)).resolves.toBeNull();
    expect(reads.length).toBe(3);
    reads.length = 0;

    // A cover ask with another request in it is switched on and still goes on to Simone, never swallowed.
    answer = { cover: true, mailbox: DEFAULT_MAILBOX, until: FRIDAY_5PM };
    const withTask = await deliver(`${words}, and find the Acme reply in there`);
    expect(withTask.outcome).toBe("SIMONE_QUEUED");
    expect(await simoneAccountGate(scoped, DEFAULT_MAILBOX, "mail", NOW)).not.toBeNull();
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind("simone_google:until:" + DEFAULT_MAILBOX).run();
    await expect(simoneAccountGate(scoped, DEFAULT_MAILBOX, "mail", NOW)).resolves.toBeNull();

    answer = { cover: true, mailbox: DEFAULT_MAILBOX, until: FRIDAY_5PM, also: false };
    const granted = await deliver(words);
    expect(granted).toMatchObject({ outcome: "OWNER_GOOGLE_ACCESS" });
    expect(granted.reply).toBe(`Simone can read ${DEFAULT_MAILBOX} until Friday, December 4, 5:00 PM CT. It switches off by itself then.`);
    expect(granted.reply).not.toMatch(/\d{4}-\d\d-\d\dT|Z\b|UTC/);
    const temporary = (await simoneAccounts(scoped, NOW)).find(({ address }) => address === DEFAULT_MAILBOX)!;
    expect(temporary).toMatchObject({ enabled: true, until: Date.parse(FRIDAY_5PM), restricted: "mail" });
    expect(await simoneAccountGate(scoped, DEFAULT_MAILBOX, "mail", NOW)).not.toBeNull();
    await expect(simoneAccountGate(scoped, DEFAULT_MAILBOX, "mail", temporary.until!)).resolves.toBeNull();
  } finally {
    Date.now = realNow;
    setSickDayReader(null);
  }
});

it("with no end named, the switch lasts 72 hours", async () => {
  const NOW = Date.parse("2026-11-30T15:00:00Z");
  setSickDayReader(async () => ({ cover: true, mailbox: BROKERAGE_MAILBOX, until: null }));
  try {
    await expect(readSickDayAsk(env, "cover spry for me", NOW)).resolves.toMatchObject({
      kind: "grant", address: BROKERAGE_MAILBOX, until: NOW + 3 * 86_400_000,
      reply: expect.stringContaining("Thursday, December 3, 9:00 AM CT"),
    });
    setSickDayReader(async () => ({ cover: false }));
    await expect(readSickDayAsk(env, "how is the spry inbox?", NOW)).resolves.toEqual({ kind: "none" });
    setSickDayReader(async () => { throw new Error("model down"); });
    await expect(readSickDayAsk(env, "cover spry for me", NOW)).resolves.toEqual({ kind: "none" });
  } finally {
    setSickDayReader(null);
  }
});

it("an end with no time zone is refused, never read as UTC (27 Nov 2026 recheck)", async () => {
  const NOW = Date.parse("2026-11-30T15:00:00Z");
  setSickDayReader(async () => ({ cover: true, mailbox: BROKERAGE_MAILBOX, until: "2026-12-02T17:00:00" }));
  try {
    await expect(readSickDayAsk(env, "cover spry until wednesday 5pm", NOW)).resolves.toMatchObject({ kind: "refuse", address: BROKERAGE_MAILBOX });
    setSickDayReader(async () => ({ cover: true, mailbox: BROKERAGE_MAILBOX, until: "2026-12-02T17:00:00-06:00" }));
    await expect(readSickDayAsk(env, "cover spry until wednesday 5pm", NOW)).resolves.toMatchObject({ kind: "grant", until: Date.parse("2026-12-02T23:00:00Z") });
  } finally {
    setSickDayReader(null);
  }
});

/*
 * #582 review finding 1 (27 Nov 2026): THE DEFAULT PRODUCTION STATE, no sick-day email and nothing
 * switched. Only MAIL in the two restricted inboxes waits for her email; her West Peek calendar and Drive
 * (her only Workspace calendar, #577's calendar tools and Drive reads) are on; the brokerage account is
 * off whole (read on the Mac only).
 */
it("by default her West Peek calendar and Drive are on, and only its mail waits for her sick-day email", async () => {
  for (const use of ["calendar", "drive", "docs", "sheets"] as const) {
    await expect(simoneAccountGate(env, DEFAULT_MAILBOX, use)).resolves.toEqual({ source: "delegation" });
    await expect(simoneAccountGate(env, BROKERAGE_MAILBOX, use)).resolves.toBeNull();
  }
  await expect(simoneAccountGate(env, DEFAULT_MAILBOX, "mail")).resolves.toBeNull();
  await expect(simoneAccountGate(env, BROKERAGE_MAILBOX, "mail")).resolves.toBeNull();
  // The deleted Time-2-Read mailbox is no longer a Workspace mailbox she can switch on (her words 21 Dec 2026).
  await expect(simoneAccountGate(env, "st@time-2-read.com", "mail")).resolves.toBeNull();
  const rows = await simoneAccounts(env);
  expect(rows.find(({ address }) => address === DEFAULT_MAILBOX)).toMatchObject({ enabled: true, restricted: "mail", until: null });
  expect(rows.find(({ address }) => address === BROKERAGE_MAILBOX)).toMatchObject({ enabled: false, restricted: "all" });
  // The page can switch her West Peek calendar and Drive off and on again; never the brokerage account on.
  await expect(apiJson("/api/simone/accounts/switch", { method: "POST", body: { address: DEFAULT_MAILBOX, enabled: false } }))
    .resolves.toMatchObject({ status: 200 });
  await expect(simoneAccountGate(env, DEFAULT_MAILBOX, "calendar")).resolves.toBeNull();
  await expect(apiJson("/api/simone/accounts/switch", { method: "POST", body: { address: DEFAULT_MAILBOX, enabled: true } }))
    .resolves.toMatchObject({ status: 200 });
  await expect(simoneAccountGate(env, DEFAULT_MAILBOX, "calendar")).resolves.toEqual({ source: "delegation" });
  await expect(simoneAccountGate(env, DEFAULT_MAILBOX, "mail")).resolves.toBeNull();
  await expect(apiJson("/api/simone/accounts/switch", { method: "POST", body: { address: BROKERAGE_MAILBOX, enabled: true } }))
    .resolves.toMatchObject({ status: 403 });
});

it("delegates an enabled brokerage Gmail read to the Mac without a Worker provider call", async () => {
  await fileSimoneMessage(env, { source: "boss_page", subject: "Fixture", body: "Check the brokerage inbox." });
  const call = (await claimSimone(env))!;
  const request = { ...call, tool: "gmail", task: JSON.stringify({ account: BROKERAGE_MAILBOX, path: "messages", query: { q: "newer_than:1d" } }) };
  const attempts: string[] = [];
  const restore = stubFetch((req) => { attempts.push(req.url); throw new Error("Worker provider call"); });
  try {
    await expect(simoneTool(env, request)).resolves.toEqual({ ok: false, code: "GOOGLE_ACCOUNT_OFF" });
    const now = Date.now();
    await enableSickDay(env, { address: BROKERAGE_MAILBOX, until: now + 3_600_000 }, now);
    await expect(simoneTool(env, request)).resolves.toEqual({
      ok: true, brokerageRead: "/gmail/v1/users/me/messages?q=newer_than%3A1d",
    });
    expect(attempts).toEqual([]);
  } finally {
    restore();
  }
});

// ── Why a connect failed, and the refused state on the page (21 Dec 2026) ─────────────────────────────────────

/** Google answers like a consumer account; `scope` and `email_verified` can be bent to make each refusal. */
function googleAnswers(over: { token?: Response; verified?: boolean; email?: string; scope?: (asked: string) => string } = {}, asked = "") {
  return stubFetch(async (req) => {
    const u = new URL(req.url);
    if (u.pathname === "/token") return over.token ?? Response.json({ access_token: "a", refresh_token: "r-" + Math.random(), scope: over.scope ? over.scope(asked) : asked });
    if (u.pathname === "/v1/userinfo") return Response.json({ email_verified: over.verified ?? true, email: over.email ?? "invented.reason@gmail.com" });
    return new Response("unexpected", { status: 599 });
  });
}
async function reasonOf(over: Parameters<typeof googleAnswers>[0], tweak: { state?: string; at?: number; scoped?: ReturnType<typeof google> } = {}) {
  const scoped = google();
  const session = "reason-session-" + Math.random();
  const t0 = 1_800_000_000_000;
  const url = new URL(await startSimoneGoogle(scoped, session, t0));
  const restore = googleAnswers(over, url.searchParams.get("scope")!);
  try {
    await connectSimoneGoogle(tweak.scoped ?? scoped, session, tweak.state ?? url.searchParams.get("state")!, "code", tweak.at ?? t0 + 1000);
    return "connected";
  } catch (err) {
    return err instanceof ConnectRefused ? err.reason : `NOT A ConnectRefused: ${String(err)}`;
  } finally { restore(); }
}

it("every way a connect can fail carries one reason code, and the list of codes is exactly the ones proven here", async () => {
  const seen: Record<string, string> = {
    expired: await reasonOf({}, { state: crypto.randomUUID() }),
    google: await reasonOf({ token: Response.json({ error: "invalid_grant" }, { status: 400 }) }),
    address: await reasonOf({ verified: false }),
    brokerage: await reasonOf({ email: BROKERAGE_MAILBOX }),
    scopes: await reasonOf({ scope: (asked) => asked.split(" ").filter((x) => !x.includes("calendar") ).join(" ") }),
    vault: await reasonOf({}, { scoped: { ...google(), BOSS_SIMONE_GOOGLE_CLIENT_SECRET: undefined } as any }),
  };
  // Connected twice without a Disconnect: the second is refused as "already".
  const first = await reasonOf({ email: "invented.twice@gmail.com" });
  expect(first).toBe("connected");
  seen.already = await reasonOf({ email: "invented.twice@gmail.com" });
  for (const [reason, got] of Object.entries(seen)) expect(got, reason).toBe(reason);
  expect(Object.keys(seen).sort()).toEqual([...CONNECT_REASONS].sort());
});

it("the connect window is 30 minutes: a sign-in finished at 29 minutes is taken, at 31 it is expired, and it stays single-use", async () => {
  expect(FLOW_WINDOW).toBe(30 * 60_000);
  const scoped = google();
  const t0 = 1_800_000_000_000;
  const open = async (session: string) => new URL(await startSimoneGoogle(scoped, session, t0));
  const late = await open("late-session");
  const early = await open("early-session");
  const restore = googleAnswers({ email: "invented.window@gmail.com" }, early.searchParams.get("scope")!);
  try {
    await expect(connectSimoneGoogle(scoped, "late-session", late.searchParams.get("state")!, "code", t0 + 31 * 60_000)).rejects.toMatchObject({ reason: "expired" });
    await connectSimoneGoogle(scoped, "early-session", early.searchParams.get("state")!, "code", t0 + 29 * 60_000);
    await expect(connectSimoneGoogle(scoped, "early-session", early.searchParams.get("state")!, "code", t0 + 29 * 60_000)).rejects.toMatchObject({ reason: "expired" });
  } finally { restore(); }
  await disconnectSimoneGoogle(scoped, "invented.window@gmail.com").catch(() => {});
});

it("the real callback route sends the reason code and nothing of Google's words back to the page", async () => {
  Object.assign(env as any, { BOSS_SIMONE_GOOGLE_CLIENT_ID: "fixture-google-client", BOSS_SIMONE_GOOGLE_CLIENT_SECRET: "fixture-google-secret", BOSS_OS_SECRET_HANDOFF_KEY: btoa("0123456789abcdef0123456789abcdef") });
  const token = "ses_callbackfixture";
  await env.SESSIONS.put(`session:${token}`, JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(env as any) }));
  const callback = async (query: string) => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request(`https://boss.test/api/simone/accounts/callback?${query}`, { headers: { cookie: `boss_session=${token}` }, redirect: "manual" }), env as any, ctx);
    await waitOnExecutionContext(ctx);
    return { status: res.status, to: res.headers.get("location") };
  };
  try {
    const url = new URL(await startSimoneGoogle(env as any, token));
    const restore = googleAnswers({ scope: (asked) => asked.split(" ").filter((x) => !x.includes("drive")).join(" "), email: "invented.route@gmail.com" }, url.searchParams.get("scope")!);
    try {
      expect(await callback(`state=${url.searchParams.get("state")}&code=abc`)).toEqual({ status: 302, to: "/?employee=emp_chief&google=error&reason=scopes" });
    } finally { restore(); }
    expect(await callback(`state=${crypto.randomUUID()}&code=abc`)).toEqual({ status: 302, to: "/?employee=emp_chief&google=error&reason=expired" });
    expect(await callback("error=access_denied%3Cscript%3E&state=x")).toEqual({ status: 302, to: "/?employee=emp_chief&google=error&reason=google" });
    const ok = new URL(await startSimoneGoogle(env as any, token));
    const restoreOk = googleAnswers({ email: "invented.route@gmail.com" }, ok.searchParams.get("scope")!);
    try {
      expect(await callback(`state=${ok.searchParams.get("state")}&code=abc`)).toEqual({ status: 302, to: "/?employee=emp_chief&google=connected" });
    } finally { restoreOk(); }
    await disconnectSimoneGoogle(env as any, "invented.route@gmail.com").catch(() => {});
  } finally {
    delete (env as any).BOSS_SIMONE_GOOGLE_CLIENT_ID; delete (env as any).BOSS_SIMONE_GOOGLE_CLIENT_SECRET; delete (env as any).BOSS_OS_SECRET_HANDOFF_KEY;
  }
});

it("the page has one plain sentence for every reason, an unknown code gets the general line, and the refused account says so on her Central clock", () => {
  for (const reason of CONNECT_REASONS) {
    expect(CONNECT_SENTENCES[reason], reason).toMatch(/^[A-Z].{20,}[.]$/);
    expect(connectSentence(reason)).toBe(CONNECT_SENTENCES[reason]);
  }
  expect(Object.keys(CONNECT_SENTENCES).sort()).toEqual([...CONNECT_REASONS].sort());
  expect(CONNECT_SENTENCES.scopes).toContain("Tick all three boxes — mail, calendar and Drive — when Google asks");
  for (const odd of [null, "", "nope", "toString", "__proto__", "<script>"]) expect(connectSentence(odd)).toBe(CONNECT_FALLBACK);
  // 21:30 on 21 Dec in Chicago is already 22 Dec in UTC: the page must say the 21st.
  const refusedAt = Date.parse("2026-12-22T03:30:00Z");
  expect(centralDate(refusedAt)).toBe("Dec 21, 2026");
  expect(refusedSentence(refusedAt)).toBe("Google refused Simone’s saved sign-in on Dec 21, 2026 — Disconnect, then Connect it again.");
});

it("the accounts page shows the refused sentence only for an account that was refused, and reads the reason from the address", () => {
  expect(PAGE_SOURCE).toMatch(/account\.refusedAt !== null && !account\.disconnecting[\s\S]{0,300}refusedSentence\(account\.refusedAt\)/);
  expect(PAGE_SOURCE).toMatch(/connectSentence\(location\.searchParams\.get\("reason"\)\)/);
});

it("a personal account Google refused and she disconnected and connected again is on, and no longer refused", async () => {
  const personal = "invented.personal@gmail.com";
  const scoped = { ...google(), BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT: personal } as any;
  const first = new URL(await startSimoneGoogle(scoped, "p1"));
  let restore = googleAnswers({ email: personal }, first.searchParams.get("scope")!);
  try { await connectSimoneGoogle(scoped, "p1", first.searchParams.get("state")!, "code"); } finally { restore(); }
  const key = (await env.DB.prepare(`SELECT key FROM settings WHERE key LIKE 'simone_google:account:%' AND json_extract(value, '$.address') = ?`).bind(personal).first<{ key: string }>())!.key;
  await env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.refusedAt', 1767000000000, '$.enabled', json('false')) WHERE key = ?`).bind(key).run();
  expect((await simoneAccounts(scoped)).find((a) => a.address === personal)).toMatchObject({ refusedAt: 1767000000000, enabled: false });
  restore = stubFetch(async (req) => new URL(req.url).pathname === "/revoke" ? Response.json({ error: "invalid_token" }, { status: 400 }) : new Response("unexpected", { status: 599 }));
  try { await disconnectSimoneGoogle(scoped, personal); } finally { restore(); }
  expect((await simoneAccounts(scoped)).find((a) => a.address === personal)).toMatchObject({ canDisconnect: false, refusedAt: null });
  // A stale refusal left on a row with no saved sign-in (an older build) must not survive a fresh connect either.
  await env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.refusedAt', 1767000000000) WHERE key = ?`).bind(key).run();
  const again = new URL(await startSimoneGoogle(scoped, "p2"));
  restore = googleAnswers({ email: personal }, again.searchParams.get("scope")!);
  try { await connectSimoneGoogle(scoped, "p2", again.searchParams.get("state")!, "code"); } finally { restore(); }
  expect((await simoneAccounts(scoped)).find((a) => a.address === personal)).toMatchObject({ refusedAt: null, enabled: true, canDisconnect: true });
  await disconnectSimoneGoogle(scoped, personal).catch(() => {});
});
