/**
 * PHASE 1 OF THE VETERAN QUALITY BAR (owner, 19 Nov 2026: "ALL PHASES GO, incl. phase 1"): the billing
 * watch in Toni's risk watch, and the scorecard's outcome alarms between Mondays. Synthetic data only.
 *
 * The incident behind the billing watch: GitHub mailed "We had a problem billing your account" (payment
 * attempts failing) while its metered use was covered by included discounts, and nothing told her.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASKED } from "../src/shared/boss/mail/maskNames.mjs";
import {
  billingProblemReadings, cloudflareUsageReading, workersAiReading, githubUsageReading, monthProgress, noticeReadings, planRisk, BILLING_MAIL, stripeReading, unreadKeys,
} from "../scripts/ops/risk-watch.mjs";
import { boundThread, classifyToniPreviews, classifyToniThread, PREVIEW_CHARS, mailboxReading, MESSAGE_CHARS, readGmailJson, reconcileToniReadings, scanToniMailbox, THREAD_CHARS, toniHeaders, triageToniMessages, HEADER_READS_PER_SECOND, TONI_GMAIL_TRIES } from "../scripts/ops/lib/toni-mail.mjs";
import { headersFrom, isTriage, openAll } from "./helpers/toniTriage";
import { planLocks } from "../scripts/ops/outside-locks.mjs";
import { lineProblems } from "../src/shared/boss/mail/plain.mjs";
import { morningSectionProblems } from "../src/shared/boss/mail/morning.mjs";
import { alarmReading, alarmTargets } from "../src/shared/boss/scorecard/scorecard.mjs";
import { ALARM_MIN_ROWS, outcomeAlarms } from "../scripts/ops/scorecard-monday.mjs";

/** The full-thread reader, still used by other mail jobs; the billing rule itself now reads previews on a free lane (18 Dec 2026). */
const THREAD_RULE = { ...BILLING_MAIL, preview: false };

const NOW = Date.parse("2026-11-20T14:00:00Z");
const GH_FAIL = (id: string, date: string) => ({ id, from_domain: "github.com", subject: "[GitHub] We had a problem billing your account", date, kind: "payment_failed", vendor: "GitHub", detail: "The card was declined for the seq23 account, attempt 3 of 3." });

describe("Toni's charge read: metadata triage first, full threads only for the candidates (29 Nov 2026)", () => {
  // 29 Nov 2026: 2,776 personal messages were each opened in full and the free reader refused; the whole
  // mailbox read "couldn't check". These pin the rebuild: the model sorts sender domain, date and subject,
  // and only what it marks worth reading is opened, bounded.
  type Msg = { id: string; internalDate: number; headers: { from: string; subject: string }; body: string };
  const msg = (id: string, i: number, subject = `Weekly digest ${i}`, from = `news@list${i}.example`, body = "Hello"): Msg =>
    ({ id, internalDate: NOW - 1000 * (i + 1), headers: { from, subject }, body });
  const mailbox = (n: number) => Array.from({ length: n }, (_, i) => msg(`m${i}`, i));
  const triageWith = (worthy: (line: { id: string; subject: string }) => boolean) => (input: { source: string }) => {
    const lines = JSON.parse(input.source).messages as { id: string; subject: string; sender_domain: string }[];
    return { status: "ok", provider: "workers-ai", text: JSON.stringify({ messages: lines.map((l) => ({ id: l.id, worth: worthy(l) })) }), inTokens: 1, outTokens: 1 } as const;
  };
  const verdict = (input: { source: string }) => {
    const { targets } = JSON.parse(input.source);
    return { status: "ok", provider: "workers-ai", text: JSON.stringify({ notices: targets.map((id: string) => ({ id, kind: "payment_failed", vendor: "Host", detail: "Card declined." })) }), inTokens: 1, outTokens: 1 } as const;
  };

  it("picks the one charge mail out of sixty: only its thread is opened, the rest are recorded as other", async () => {
    const all = mailbox(60);
    all[37] = msg("m37", 37, "We could not charge your card", "billing@host.example", "Your payment failed.");
    const list = async (): Promise<[string, Set<string>][]> => all.map((m) => [`t-${m.id}`, new Set([m.id])]);
    const load = vi.fn(async (threadId: string) => [all.find((m) => `t-${m.id}` === threadId)!]);
    const read = vi.fn(async (input: { source: string; instruction: string }) => (isTriage(input) ? triageWith((l) => /charge/.test(l.subject))(input) : verdict(input)));
    const out = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list, load, read, headers: headersFrom(all) });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("t-m37", "fixture");
    // 60 messages are three triage calls of at most 25, then one full read.
    expect(read.mock.calls.filter(([input]) => isTriage(input)).length).toBe(3);
    expect(read).toHaveBeenCalledTimes(4);
    // The triage line is sender domain, date and subject only: never the sender's name or a body.
    const first = JSON.parse(read.mock.calls[0]![0].source).messages[0];
    expect(Object.keys(first).sort()).toEqual(["date", "id", "sender_domain", "subject"]);
    expect(read.mock.calls[0]![0].instruction).toContain(BILLING_MAIL.triage);
    expect(out).toMatchObject({ why: null, count: 60, handled: 60 });
    expect(out.notices.filter((n) => n.kind === "payment_failed").map((n) => n.id)).toEqual(["m37"]);
    expect(Object.values(out.checkpoint.receipts ?? {}).filter((r) => r.kind === "other")).toHaveLength(59);
    // The next run opens nothing and asks the model nothing: every message already holds a verdict.
    read.mockClear(); load.mockClear();
    const again = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW + 1000, list, load, read, headers: headersFrom(all), previous: out.checkpoint });
    expect(read).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(again).toMatchObject({ why: null, handled: 60 });
  });

  it("the size case: a body far over the bound is cut, the cut is visible to the reader, and the read completes", async () => {
    const huge = msg("big", 0, "Your invoice", "billing@host.example", "x".repeat(250_000));
    const cut = boundThread([huge], ["big"]);
    expect(cut[0]!.body.length).toBe(MESSAGE_CHARS);
    expect(cut[0]!.body.endsWith("…[cut]")).toBe(true);
    expect(huge.body.length).toBe(250_000);
    // A long thread stays under the thread bound, and the target's own body is served first.
    const long = [...Array.from({ length: 12 }, (_, i) => msg(`old${i}`, i + 1, "Re: invoice", "a@b.example", "y".repeat(9_000))), huge];
    const bounded = boundThread(long, ["big"]);
    expect(bounded.reduce((n: number, m: Msg) => n + m.body.length, 0)).toBeLessThanOrEqual(THREAD_CHARS);
    expect(bounded.at(-1)!.body.length).toBe(MESSAGE_CHARS);
    expect(boundThread([msg("s", 0)], ["s"])[0]!.body).toBe("Hello");
    const read = vi.fn(async (input: { source: string; instruction: string }) => (isTriage(input) ? triageWith(() => true)(input) : verdict(input)));
    const out = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list: async () => [["t", new Set(["big"])]],
      load: async () => long, read, headers: headersFrom([huge]) });
    const sent = read.mock.calls.map(([input]) => input).find((input) => !isTriage(input))!;
    expect(sent.source.length).toBeLessThan(THREAD_CHARS + 10_000);
    expect(sent.source).toContain("…[cut]");
    expect(out).toMatchObject({ why: null, handled: 1, notices: [{ id: "big", kind: "payment_failed" }] });
  });

  it("the data-loss case: a triage batch the reader cannot answer keeps no verdict, keeps the verdicts won, and the mailbox reads unread", async () => {
    const all = mailbox(30);
    const list = async (): Promise<[string, Set<string>][]> => all.map((m) => [`t-${m.id}`, new Set([m.id])]);
    let calls = 0;
    const flaky = async (input: { source: string }) => (++calls === 1 ? triageWith(() => false)(input) : { status: "unavailable", provider: "workers-ai" } as never);
    const r1 = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list, load: async () => [], read: flaky, headers: headersFrom(all) });
    expect(r1.why).toMatch(/could not sort/);
    expect(r1.checkpoint.through).toBeUndefined();
    expect(r1.handled).toBe(25);
    const kept = Object.keys(r1.checkpoint.receipts ?? {});
    expect(kept).toHaveLength(25);
    // The five the reader never answered are never filed as "other".
    for (const m of all.slice(25)) expect(kept).not.toContain(m.id);
    const asked: string[] = [];
    const r2 = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW + 1000, list, load: async () => [], previous: r1.checkpoint, headers: headersFrom(all),
      read: async (input) => { asked.push(...JSON.parse(input.source).messages.map((m: { id: string }) => m.id)); return triageWith(() => false)(input); } });
    expect(asked).toEqual(all.slice(25).map((m) => m.id));
    expect(r2).toMatchObject({ why: null, handled: 30 });
  });

  it("the outage case: the reader down from the start marks nothing done, and the next run resumes the same window", async () => {
    const all = mailbox(3);
    const list = vi.fn(async (_t: string, _q: string): Promise<[string, Set<string>][]> => all.map((m) => [`t-${m.id}`, new Set([m.id])]));
    const load = vi.fn(async () => []);
    const down = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list, load, headers: headersFrom(all),
      read: async () => ({ status: "unavailable", provider: "workers-ai" }) as never });
    expect(down).toMatchObject({ count: 3, handled: 0, notices: [], checkpoint: { receipts: {} } });
    expect(down.why).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    const later = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW + 86_400_000, list, load, headers: headersFrom(all), previous: down.checkpoint, read: triageWith(() => false) as never });
    expect(list.mock.calls[0]![1].split(" ")[0]).toBe(list.mock.calls[1]![1].split(" ")[0]);
    expect(later).toMatchObject({ why: null, handled: 3 });
    // A spent allowance in triage is a named stop too, never "other".
    await expect(triageToniMessages({ headers: [{ id: "a", from: "x@y.example", subject: "s", at: NOW }], rule: BILLING_MAIL, read: async () => ({ status: "allowance-exhausted", provider: "workers-ai" }) as never }))
      .rejects.toThrow("FREE_ALLOWANCE_EXHAUSTED");
  });

  it("an answer in the wrong shape opens the batch (the safe direction), and the brake stops a run that would grind", async () => {
    const all = mailbox(3);
    const worth = await triageToniMessages({ headers: all.map((m) => ({ id: m.id, from: m.headers.from, subject: m.headers.subject, at: m.internalDate })), rule: BILLING_MAIL,
      read: async () => ({ status: "ok", provider: "workers-ai", text: JSON.stringify({ messages: [{ id: "m0", worth: false }] }), inTokens: 1, outTokens: 1 }) as never });
    expect([...worth.values()]).toEqual([true, true, true]);
    const load = vi.fn(async (threadId: string) => [all.find((m) => `t-${m.id}` === threadId)!]);
    const out = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, fullReads: 2, list: async () => all.map((m) => [`t-${m.id}`, new Set([m.id])]),
      load, headers: headersFrom(all), read: (async (input: { source: string }) => (isTriage(input) ? triageWith(() => true)(input) : verdict(input))) as never });
    expect(load).toHaveBeenCalledTimes(2);
    // The brake is progress, not a failure (#617): no stop, the window held open, the one left named.
    expect(out).toMatchObject({ why: null, capped: true, handled: 2, remaining: 1, checkpoint: { remaining: 1 } });
    expect(out.checkpoint.through).toBeUndefined();
  });

  it("Gmail omitting a message's metadata reads the mailbox as unread, never as all clear", async () => {
    const all = mailbox(2);
    const out = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list: async () => all.map((m) => [`t-${m.id}`, new Set([m.id])]),
      load: async () => [], headers: async (ids: string[]) => (await headersFrom(all)(ids)).slice(1), read: triageWith(() => false) as never });
    expect(out.why).toMatch(/omitted/);
    expect(out.handled).toBe(0);
  });

  it("the triage read asks Gmail for metadata with exactly From, Subject and Date, never a body", async () => {
    const asked: string[] = [];
    const readJson = async (url: string) => {
      asked.push(url);
      // Gmail returns its own short snippet with every metadata read; the row keeps at most PREVIEW_CHARS of it.
      return { internalDate: String(NOW), snippet: "x".repeat(500), payload: { headers: [{ name: "From", value: "billing@vendor.example" }, { name: "Subject", value: "Your receipt" }] } };
    };
    const rows = await toniHeaders(["a1", "b2"], "fixture", readJson);
    expect(rows).toEqual([
      { id: "a1", from: "billing@vendor.example", subject: "Your receipt", at: NOW, snippet: "x".repeat(PREVIEW_CHARS) },
      { id: "b2", from: "billing@vendor.example", subject: "Your receipt", at: NOW, snippet: "x".repeat(PREVIEW_CHARS) },
    ]);
    expect(asked).toHaveLength(2);
    for (const url of asked) {
      const u = new URL(url);
      expect(u.origin + u.pathname).toMatch(/^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/[a-z0-9]+$/);
      expect(u.searchParams.get("format")).toBe("metadata");
      expect(u.searchParams.getAll("metadataHeaders")).toEqual(["From", "Subject", "Date"]);
    }
    await expect(toniHeaders(["../threads/x"], "fixture", readJson)).rejects.toThrow(/id refused/);
  });

  it("4 Dec 2026: the header gets are paced under Gmail's per-user quota, never a burst", async () => {
    vi.useFakeTimers();
    const t0 = Date.now();
    const starts: number[] = [];
    const readJson = async () => { starts.push(Date.now() - t0); return { internalDate: String(NOW), payload: { headers: [] } }; };
    const ids = Array.from({ length: 60 }, (_, i) => `p${i}`);
    try {
      const done = toniHeaders(ids, "fixture", readJson); // the real sleep and clock, on vitest's fake timers
      await vi.runAllTimersAsync();
      await done;
    } finally { vi.useRealTimers(); }
    expect(starts).toHaveLength(60);
    // No one-second window ever holds more than HEADER_READS_PER_SECOND (5) gets: 25 units a second, 1,500 a minute,
    // the rate measured on her mailbox with none refused (4 Dec 2026).
    expect(HEADER_READS_PER_SECOND).toBe(5);
    for (const t of starts) expect(starts.filter((x) => x >= t && x < t + 1000).length).toBeLessThanOrEqual(5);
    expect(starts.at(-1)).toBeGreaterThanOrEqual(11_800);
  });

  it("4 Dec 2026: a quota refusal keeps the headers already read (in order) and the run triages them", async () => {
    const all = mailbox(5);
    let calls = 0;
    const quota = new Error("Gmail API read failed (403): PERMISSION_DENIED, rateLimitExceeded — Quota exceeded");
    const readJson = async (url: string) => {
      calls += 1;
      const id = new URL(url).pathname.split("/").at(-1)!;
      if (id === "m3") throw quota;
      const m = all.find((x) => x.id === id)!;
      return { internalDate: String(m.internalDate), payload: { headers: [{ name: "From", value: m.headers.from }, { name: "Subject", value: m.headers.subject }] } };
    };
    const err = await toniHeaders(all.map((m) => m.id), "fixture", readJson, { parallel: 1, sleep: async () => {} }).catch((e) => e);
    expect(err).toBe(quota);
    expect(err.read.map((r: { id: string }) => r.id)).toEqual(["m0", "m1", "m2"]);
    expect(calls).toBe(4);
    const out = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list: async () => all.map((m) => [`t-${m.id}`, new Set([m.id])]),
      load: async () => { throw new Error("no thread is opened when triage says not worth it"); },
      headers: (ids: string[]) => toniHeaders(ids, "fixture", readJson, { parallel: 1, sleep: async () => {} }),
      read: (async (input: { source: string }) => triageWith(() => false)(input)) as never });
    // Three of five handled and kept for the next run. Google's "slow down" after progress is a backlog (5 Dec
    // 2026): no stop, no team chore, the window held open, the refusal kept on its own line.
    expect(out).toMatchObject({ handled: 3, count: 5, remaining: 2, why: null, slowed: true, capped: true });
    expect(out.checkpoint.through).toBeUndefined();
    expect(Object.keys(out.checkpoint.receipts ?? {}).sort()).toEqual(["m0", "m1", "m2"]);
    const line = mailboxReading("mailbox:personal", { label: "personal Gmail", ...out });
    expect(line).toEqual({ key: "mailbox:personal", state: "ok", line: "personal Gmail: checked 3 of 5 listed messages; Google asked us to slow down, so the other 2 are read on the next runs." });
    expect(planLocks([{ ...line, was: "stop" }]).fixes).toEqual([]);
  });

  it("5 Dec 2026: a slow-down that read nothing, or a slowed backlog that stopped shrinking, is still a stop", async () => {
    const all = mailbox(4);
    const quota = new Error("Gmail API read failed (403): PERMISSION_DENIED, rateLimitExceeded — Quota exceeded");
    const list = async () => all.map((m) => [`t-${m.id}`, new Set([m.id])]) as [string, Set<string>][];
    const read = (async (input: { source: string }) => triageWith(() => false)(input)) as never;
    // Refused on the very first get: no verdict gained, so this is not progress.
    const nothing = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list, load: async () => [], read,
      headers: async () => { throw Object.assign(quota, { read: [] }); } });
    expect(nothing).toMatchObject({ handled: 0, slowed: false });
    expect(nothing.why).toMatch(/rateLimitExceeded.*nothing was read/);
    expect(mailboxReading("mailbox:personal", { label: "personal Gmail", ...nothing }).state).toBe("stop");
    // A slowed run that still kept a verdict, against a previous run that already had fewer left: the backlog grew.
    const base = headersFrom(all);
    const grew = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list, load: async () => [], read,
      previous: { remaining: 1 }, headers: async (ids: string[]) => { throw Object.assign(new Error(quota.message), { read: await base(ids.slice(0, 1)) }); } });
    expect(grew.handled).toBe(1);
    expect(grew.slowed).toBe(false);
    expect(grew.why).toMatch(/did not shrink/);
    // An outright refusal that is not a rate limit is never "slowed".
    const denied = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list, load: async () => [], read,
      headers: async (ids: string[]) => { throw Object.assign(new Error("Gmail API read failed (403): PERMISSION_DENIED, insufficientPermissions"), { read: await base(ids.slice(0, 2)) }); } });
    expect(denied).toMatchObject({ handled: 2, slowed: false });
    expect(denied.why).toMatch(/insufficientPermissions/);
  });

  it("4 Dec 2026: at most headerReads metadata gets a run; the rest drain on the next runs, never a stop", async () => {
    const all = mailbox(5);
    const asked: string[][] = [];
    const base = headersFrom(all);
    const run = (previous = {}) => scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, previous, headerReads: 2,
      list: async () => all.map((m) => [`t-${m.id}`, new Set([m.id])]), load: async () => [],
      headers: (async (ids: string[]) => { asked.push(ids); return base(ids); }) as never,
      read: (async (input: { source: string }) => triageWith(() => false)(input)) as never });
    const first = await run();
    expect(asked[0]).toHaveLength(2);
    expect(first).toMatchObject({ why: null, capped: true, handled: 2, remaining: 3 });
    const second = await run(first.checkpoint);
    expect(second).toMatchObject({ why: null, capped: true, handled: 4, remaining: 1 });
    const third = await run(second.checkpoint);
    expect(third).toMatchObject({ why: null, capped: false, handled: 5, remaining: 0 });
  });

  it("4 Dec 2026: a thread read refused for Gmail's quota stops the run's thread reads, named, never one refusal per thread", async () => {
    const all = mailbox(6);
    const quota = new Error("Gmail API read failed (403): PERMISSION_DENIED, rateLimitExceeded — Quota exceeded for quota metric 'Total Query Cost'");
    const load = vi.fn(async (threadId: string) => { if (threadId === "t-m1") throw quota; return [all.find((m) => `t-${m.id}` === threadId)!]; });
    const out = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list: async () => all.map((m) => [`t-${m.id}`, new Set([m.id])]),
      load, headers: headersFrom(all), read: openAll(async (input) => verdict(input)) as never });
    // m0 read, m1 refused, m2..m5 never asked for: the quota is not spent again this run.
    expect(load.mock.calls.map(([id]) => id)).toEqual(["t-m0", "t-m1"]);
    // Progress was made (m0), so it is a slowed backlog, never a stop (5 Dec 2026).
    expect(out).toMatchObject({ handled: 1, count: 6, remaining: 5, why: null, slowed: true });
    expect(out.checkpoint.through).toBeUndefined();
    // Any other thread failure still skips only its own thread.
    const broken = vi.fn(async (threadId: string) => { if (threadId === "t-m1") throw new Error("Gmail did not return the LP thread"); return [all.find((m) => `t-${m.id}` === threadId)!]; });
    const other = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list: async () => all.map((m) => [`t-${m.id}`, new Set([m.id])]),
      load: broken, headers: headersFrom(all), read: openAll(async (input) => verdict(input)) as never });
    expect(broken).toHaveBeenCalledTimes(6);
    expect(other).toMatchObject({ handled: 5, why: "Thread read: Gmail did not return the LP thread" });
  });

  it("4 Dec 2026: Toni's real reads (list, headers, thread) outlast a whole quota minute before they fail", async () => {
    // The real default list, headers and load, through a stubbed fetch (the process boundary): every Gmail URL is
    // refused 8 times for the per-user quota, then answers. The shared reader's 5 tries (~15 s) would fail here.
    const refusals = new Map<string, number>();
    const waits: number[] = [];
    const limited = () => new Response(JSON.stringify({ error: { code: 403, errors: [{ reason: "rateLimitExceeded" }] } }), { status: 403 });
    const b64 = (t: string) => Buffer.from(t).toString("base64url");
    const message = { id: "m0", threadId: "t0", internalDate: String(NOW - 1000),
      payload: { mimeType: "text/plain", headers: [{ name: "From", value: "billing@host.example" }, { name: "Subject", value: "Your payment failed" }, { name: "Date", value: "Fri, 20 Nov 2026 13:00:00 +0000" }], body: { data: b64("We could not charge your card.") } } };
    const fetchMock = vi.fn(async (endpoint: URL) => {
      const key = endpoint.pathname;
      const n = refusals.get(key) ?? 0;
      if (n < TONI_GMAIL_TRIES - 1) { refusals.set(key, n + 1); return limited(); }
      if (key.endsWith("/messages")) return new Response(JSON.stringify({ messages: [{ id: "m0", threadId: "t0" }] }), { status: 200 });
      if (key.endsWith("/messages/m0")) return new Response(JSON.stringify(message), { status: 200 });
      if (key.endsWith("/threads/t0")) return new Response(JSON.stringify({ id: "t0", messages: [message] }), { status: 200 });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    const realSet = globalThis.setTimeout;
    try {
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => { if ((ms ?? 0) >= 1000) waits.push(ms!); return realSet(fn, ms); }) as never);
      const run = scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, read: openAll(async (input) => verdict(input)) as never });
      await vi.runAllTimersAsync();
      const out = await run;
      expect(out).toMatchObject({ why: null, count: 1, handled: 1 });
      expect(out.notices.map((n) => n.id)).toEqual(["m0"]);
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
    // The stub took effect: list, header and thread each refused 8 times, then read.
    expect([...refusals.values()]).toEqual([8, 8, 8]);
    expect(TONI_GMAIL_TRIES).toBe(9);
    // One URL's 8 waits add up to more than a quota minute.
    const perUrl = waits.reduce((a, b) => a + b, 0) / 3;
    expect(perUrl).toBeGreaterThan(60_000);
  });

  it("the full-thread exception stays narrow: one load, only for triaged candidates, bounded first", () => {
    // The validate:gmail content exception was granted for charge notices, never for opening every message in
    // a mailbox (29 Nov 2026: 2,776 full threads in one run). This pins the narrowing at the source.
    const src = readFileSync(new URL("../scripts/ops/lib/toni-mail.mjs", import.meta.url), "utf8");
    expect((src.match(/await load\(/g) ?? []).length).toBe(1);
    expect(src).toMatch(/worth = await triageToniMessages\(\{ headers: meta, rule, read \}\)/);
    expect(src).toMatch(/headers = \(ids, access\) => toniHeaders\(ids, access\)/);
    expect(src).toMatch(/filter\(\(id\) => !done\(id\) && worth\.get\(id\) === true\)/);
    // 4 Dec 2026: the load sits in its own try (so a quota refusal is named and stops the thread reads); the one
    // loaded thread still reaches the reader only through boundThread, and nothing else is ever passed to it.
    expect(src).toMatch(/thread = await load\(threadId, access\);/);
    expect(src).toMatch(/classifyToniThread\(boundThread\(thread, targets\), targets, rule, read\)/);
    expect((src.match(/classifyToniThread\(/g) ?? []).length).toBe(2); // its definition and this one call
    expect(src).toContain('export const TRIAGE_FIELDS = "format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date";');
    // 18 Dec 2026: Gmail's short snippet (a preview, never the body) is read in one place only, capped at PREVIEW_CHARS.
    expect(src).not.toMatch(/format=raw/);
    expect(src.match(/msg\.snippet/g)).toHaveLength(1);
    expect(src).toMatch(/String\(msg\.snippet \?\? ""\)[^\n]*\.slice\(0, PREVIEW_CHARS\)/);
  });
});

describe("billing watch: a failed payment surfaces as one plain Decide item", () => {
  const message = (id: string, body: string) => ({
    id, internalDate: NOW - 1000, headers: { from: "alerts@vendor.example", subject: "Action required on your account" }, body,
  });
  const reply = (notices: unknown) => ({ status: "ok", provider: "workers-ai", text: JSON.stringify({ notices }), inTokens: 1, outTokens: 1 } as const);

  it("reads opaque billing subjects with the whole thread, names masked on any free lane, and sorts on headers alone", async () => {
    const thread = [message("prior", "Invoice context without a short excerpt"), message("m1", "This will be our last attempt to charge the card.")];
    const read = vi.fn(openAll(async () => reply([{ id: "m1", kind: "payment_failed", vendor: "Vendor", detail: "Final attempt" }])));
    const list = vi.fn(async (_token: string, _query: string): Promise<[string, Set<string>][]> => [["thread", new Set(["m1"])]]);
    const out = await scanToniMailbox({ token: async () => "fixture", rule: THREAD_RULE, now: NOW, list, load: async () => thread, read, headers: headersFrom(thread) });
    // Every message of the window is listed: no subject keyword gate, and her own sent mail is left out.
    expect(list).toHaveBeenCalledWith("fixture", expect.stringMatching(/^after:\d+ before:\d+ -in:drafts -in:chats -in:sent$/));
    expect(list.mock.calls[0]![1]).not.toMatch(/subject:/);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ worker: "toni", private: MASKED, source: JSON.stringify({ targets: ["m1"], thread }) }), expect.anything());
    // The triage read is sender domain, date and subject only: a preview, so it may sort on a free lane (16 Dec 2026),
    // but only in her personal Gmail: brokerage mail stays on paid models (17 Dec 2026), so an unnamed mailbox is private.
    const triage = read.mock.calls.map(([input]) => input as { private?: boolean; source: string }).filter((input) => !input.source.includes("\"thread\""));
    expect(triage.length).toBeGreaterThan(0);
    expect(triage.every((input) => (input.private as unknown) === MASKED)).toBe(true);
    read.mockClear();
    await scanToniMailbox({ token: async () => "fixture", rule: { ...THREAD_RULE, freeLanes: true }, now: NOW, list, load: async () => thread, read, headers: headersFrom(thread) });
    expect(read.mock.calls.map(([input]) => (input as { private?: boolean }).private)).toEqual([false, MASKED]); // the thread itself is always private: masked on any free lane
    expect(out).toMatchObject({ why: null, count: 1, handled: 1, checkpoint: { through: NOW } });
    expect(planRisk(noticeReadings(out.notices, "fixture Gmail", "charges:fixture", NOW)).decide[0]?.title).toBe("Vendor could not take a payment");
  });

  it("holds the window and prior alerts on incomplete, foreign-ID, and capped reads and retries the same item", async () => {
    const thread = [message("m1", "The card was declined.")];
    // An answer that skips or swaps the target is never a verdict: the target counts as uncertain (held for her
    // after three runs, #584 recheck R2), never "other" or a notice; a reader outage still throws and is retried.
    for (const answer of [[], [{ id: "wrong", kind: "other", vendor: "", detail: "" }]]) {
      expect(await classifyToniThread(thread, ["m1"], THREAD_RULE, async () => reply(answer))).toEqual([{ id: "m1", at: thread[0]!.internalDate, kind: "uncertain" }]);
    }
    // An outage names the reader's own cause (provider and status), never one fixed sentence (28 Nov 2026).
    await expect(classifyToniThread(thread, ["m1"], THREAD_RULE, async () => ({ status: "unavailable", why: "workers-ai 503: Workers Free inference failed (503)" }) as never))
      .rejects.toThrow("The free reader could not read this thread (unavailable: workers-ai 503: Workers Free inference failed (503))");
    await expect(classifyToniThread(thread, ["m1"], THREAD_RULE, async () => ({ status: "unavailable" }) as never)).rejects.toThrow(/^The free reader could not read this thread \(unavailable\)$/);
    const list = vi.fn(async (_token: string, _query: string): Promise<[string, Set<string>][]> => [["thread", new Set(["m1"])]]);
    const load = async () => thread;
    const token = async () => "fixture";
    const headers = headersFrom(thread);
    const held = await scanToniMailbox({ token, rule: THREAD_RULE, now: NOW, list, load, headers, read: async () => ({ status: "allowance-exhausted", provider: "workers-ai" }) });
    expect(held).toMatchObject({ count: 1, handled: 0, notices: [], checkpoint: { receipts: {} }, why: expect.stringContaining("FREE_ALLOWANCE_EXHAUSTED") });
    expect(held.checkpoint.through).toBeUndefined();
    const prior = { "billing-problem:vendor.example:prior": "alert" };
    expect(reconcileToniReadings([], prior, ["billing-problem:"])).toEqual({ states: prior, moved: [] });
    const recovered = await scanToniMailbox({ token, rule: THREAD_RULE, now: NOW + 86_400_000, list, load, headers, previous: held.checkpoint,
      read: openAll(async () => reply([{ id: "m1", kind: "payment_failed", vendor: "Vendor", detail: "" }])) });
    expect(list.mock.calls[0]?.[1]?.split(" ")[0]).toBe(list.mock.calls[1]?.[1]?.split(" ")[0]);
    expect(recovered).toMatchObject({ why: null, handled: 1, notices: [{ id: "m1" }], checkpoint: { through: NOW + 86_400_000 } });
  });

  it("a per-run read budget drains a backlog over the next runs; a stuck backlog is loud; a capped box holds prior alerts", async () => {
    // 28 Nov 2026: 310 listed spry.vc messages, one full-thread read each, against a free allowance of about a hundred.
    const ids = Array.from({ length: 7 }, (_, i) => `t${i}`);
    const messages = ids.map((id) => message(`${id}-m`, "A receipt."));
    const rows: [string, Set<string>][] = ids.map((id) => [id, new Set([`${id}-m`])]);
    const list = vi.fn(async (_token: string, _query: string) => rows);
    const load = vi.fn(async (id: string) => [message(`${id}-m`, "A receipt.")]);
    const full = vi.fn(async (input: { source: string }) => reply(JSON.parse(input.source).targets.map((id: string) => ({ id, kind: "other", vendor: "", detail: "" }))));
    const read = openAll(full);
    const headers = headersFrom(messages);
    const token = async () => "fixture";
    const scan = (opts: { now: number; budget: number; previous?: object }) => scanToniMailbox({ token, rule: THREAD_RULE, now: opts.now, list, load, headers, read: read as never, fullReads: opts.budget, previous: opts.previous });
    const first = await scan({ now: NOW, budget: 3 });
    expect(full).toHaveBeenCalledTimes(3);
    expect(first).toMatchObject({ why: null, capped: true, count: 7, handled: 3, remaining: 4, checkpoint: { remaining: 4 } });
    expect(first.checkpoint.through).toBeUndefined();
    expect(first.checkpoint.pendingSince).toBe(NOW - 14 * 86_400_000);
    // The line she would read: ok, the rest named; never a stop, never the old sentence.
    const line = mailboxReading("charges:spry", { label: "spry.vc mailbox", ...first }, "through the full-thread reader");
    expect(line).toEqual({ key: "charges:spry", state: "ok", line: "spry.vc mailbox: checked 3 of 7 listed messages; the other 4 are read on the next runs." });
    // An incompletely read mailbox still cannot clear a prior alert.
    const prior = { "billing-problem:vendor.example:prior": "alert" };
    expect(unreadKeys(prior, { "billing-problem:vendor.example:prior": "spry" }, new Set(["spry"]))).toEqual(["billing-problem:vendor.example:prior"]);
    // The next run reads the next three; the one after reads the last and closes the window.
    const second = await scan({ now: NOW + 1000, budget: 3, previous: first.checkpoint });
    expect(second).toMatchObject({ why: null, capped: true, handled: 6, remaining: 1 });
    const third = await scan({ now: NOW + 2000, budget: 3, previous: second.checkpoint });
    expect(third).toMatchObject({ why: null, capped: false, handled: 7, remaining: 0, checkpoint: { through: NOW + 2000 } });
    expect(full).toHaveBeenCalledTimes(7);
    // #617 review P2: messages already read on an earlier run that sit AFTER the point a capped run stops are
    // still counted, so a draining backlog never reads as stuck. Here t0 and t1 are new, t2..t6 cached.
    const cached = { ...third.checkpoint, receipts: Object.fromEntries(Object.entries(third.checkpoint.receipts ?? {}).filter(([id]) => !/^t[01]-m$/.test(id))), remaining: 6 };
    const late = await scan({ now: NOW + 2500, budget: 1, previous: { ...cached, through: undefined, pendingSince: NOW - 14 * 86_400_000 } });
    expect(late).toMatchObject({ why: null, capped: true, count: 7, handled: 6, remaining: 1 });
    // A backlog that did not shrink since the last run is a stop, with the counts.
    const stuck = await scan({ now: NOW + 3000, budget: 3, previous: { ...first.checkpoint, receipts: {}, remaining: 4 } });
    expect(stuck.why).toBe("The backlog did not shrink since the last run (4 left, 4 before)");
    expect(mailboxReading("charges:spry", { label: "spry.vc mailbox", ...stuck }).state).toBe("stop");
    // An unfinished window never reaches back past twice the rule's days.
    await scan({ now: NOW, budget: 0, previous: { pendingSince: NOW - 90 * 86_400_000 } });
    const after = Number(/^after:(\d+)/.exec(String((list.mock.calls.at(-1) as unknown as [string, string])[1]))?.[1]);
    expect(after).toBe(Math.floor((NOW - 28 * 86_400_000) / 1000) - 1);
  });

  it("the fix job for an unread mailbox names the mailbox, never the raw key", () => {
    const plan = planRisk([{ key: "charges:spry", state: "stop", was: "ok", line: "spry.vc mailbox: checked 97 of 310 listed messages." }]);
    expect(plan.fixes[0]?.title).toBe("Toni cannot check the spry.vc mailbox for charges");
    expect(planRisk([{ key: "charges:spry", state: "ok", was: "alert", line: "ok" }]).lines).toEqual(["The spry.vc mailbox for charges is back to normal."]);
  });

  const github = githubUsageReading({ usageItems: [{ grossAmount: 600, discountAmount: 600, netAmount: 0 }, { grossAmount: 41.75, discountAmount: 41.75, netAmount: 0 }] });

  it("GitHub's metered use covered by discounts reads ok, with the amounts", () => {
    expect(github.state).toBe("ok");
    expect(github.line).toBe("GitHub this month: $641.75 of metered use, all covered by included discounts, so $0.00 is due from it.");
    const due = githubUsageReading({ usageItems: [{ grossAmount: 641.75, discountAmount: 600, netAmount: 41.75 }] });
    expect(due.state).toBe("alert");
    expect(due.line).toContain("$41.75 due");
    expect(githubUsageReading({}).state).toBe("stop");
  });

  it("two failure mails from one vendor are one alert; personal bills, receipts past 2 days and other mail are not", () => {
    const r = noticeReadings([
      GH_FAIL("m1", "2026-11-17"), GH_FAIL("m2", "2026-11-17"),
      { id: "p1", from_domain: "carrier-example.com", subject: "Payment past due", date: "2026-11-16", kind: "personal" },
      { id: "r1", from_domain: "vendor-example.com", subject: "Your receipt", date: "2026-11-10", kind: "receipt" },
      { id: "r2", from_domain: "vendor-example.com", subject: "Your receipt", date: "2026-11-19", kind: "receipt" },
      { id: "o1", from_domain: "jobs-example.com", subject: "Billing clerk and 12 more jobs", date: "2026-11-19", kind: "other" },
    ], "personal Gmail", "charges:personal", NOW);
    const alerts = r.filter((x) => x.state === "alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.line).toBe("Your payment to GitHub did not go through on 17 Nov (2 notices): The card was declined for the seq23 account, attempt 3 of 3.");
    expect(r.filter((x) => x.state === "notice").map((x) => x.key)).toEqual(["charge:r2"]);
    expect(r.some((x) => /carrier-example/.test(x.line))).toBe(false);
  });

  it("the failure is a Decide item with GitHub's usage beside it, a billing page and the email; every word plain", () => {
    const [alert] = billingProblemReadings([GH_FAIL("m2", "2026-11-17")]);
    const plan = planRisk([{ ...alert!, was: null }], { github });
    expect(plan.fixes).toEqual([]);
    expect(plan.decide).toHaveLength(1);
    const d = plan.decide[0]!;
    expect(d.title).toBe("GitHub could not take a payment");
    expect(d.body).toContain("$641.75 of metered use, all covered by included discounts");
    expect(d.buttons.map((b) => b.url)).toEqual(["https://github.com/settings/billing", expect.stringMatching(/^https:\/\/mail\.google\.com\//)]);
    expect(lineProblems(`${d.title} ${d.body}`)).toEqual([]);
    expect(morningSectionProblems({ section: "risk", at: new Date(NOW).toISOString(), decide: plan.decide, lines: [] })).toEqual([]);
  });

  it("the same mail ageing out of the search is not 'back to normal'; a later failure is news again", () => {
    expect(planRisk([{ key: "billing-problem:github.com:m2", state: "cleared", was: "alert", line: "gone" }]).lines).toEqual([]);
    const a = billingProblemReadings([GH_FAIL("m2", "2026-11-17")])[0]!.key;
    const b = billingProblemReadings([GH_FAIL("m9", "2026-11-24")])[0]!.key;
    expect(a).not.toBe(b);
  });

  it("a read only she can unlock (a sign-in) is a Decide item with the command, never a team chore", () => {
    const plan = planRisk([{ key: "github", state: "stop", needsHer: true, was: null, line: "GitHub's bill cannot be read yet. gh auth refresh -h github.com -s user" }]);
    expect(plan.fixes).toEqual([]);
    expect(plan.decide[0]!.body).toContain("gh auth refresh -h github.com -s user");
    expect(planRisk([{ key: "github", state: "stop", was: null, line: "GitHub's bill could not be read (500)." }]).fixes).toHaveLength(1);
  });

  it("Workers AI: both accounts counted; under $25 of usage in a month is fine, at $25 it alerts (ruling 1 Jan 2027)", () => {
    // 29,072 neurons on 20 Nov was an alert under the old $0.99 aim; under $25 a month it is fine.
    const fine = workersAiReading({ main: { "2026-11-19": 34, "2026-11-20": 29_072 }, cf2: { "2026-11-20": 9_000 } });
    expect(fine.state).toBe("ok");
    expect(fine.line).toContain("$0.21");
    expect(fine.line).toContain("second account 9,000 neurons, $0.00 over");
    // $25.00 exactly: 10,000 + 2,272,728 neurons in one day is 2500.0008 cents of overage.
    const at = workersAiReading({ main: { "2026-11-15": 2_282_728 }, cf2: null });
    expect(at.state).toBe("alert");
    expect(at.line).toContain("$25.00");
    expect(at.line).toContain("second account not read");
    // The two accounts add up: neither alone is over, together they are.
    const split = workersAiReading({ main: { "2026-11-15": 1_200_000 }, cf2: { "2026-11-15": 1_200_000 } });
    expect(split.state).toBe("alert");
    expect(workersAiReading({ main: { "2026-11-15": 1_200_000 }, cf2: {} }).state).toBe("ok");
    expect(workersAiReading({ main: null, cf2: null }).state).toBe("stop");
    expect(workersAiReading(null).state).toBe("stop");
  });

  it("Cloudflare use is projected to the month's end and named when near what the plan includes", () => {
    const ok = cloudflareUsageReading({ requests: 1_500_000, rowsRead: 1e9, rowsWritten: 1e6, storageBytes: 4e8 }, { daysDone: 19, daysInMonth: 30 });
    expect(ok.state).toBe("ok");
    const near = cloudflareUsageReading({ requests: 6_000_000, rowsRead: 1e9, rowsWritten: 1e6, storageBytes: 4e8 }, { daysDone: 15, daysInMonth: 30 });
    expect(near.state).toBe("alert");
    expect(near.line).toContain("Workers requests at 120% of what the plan includes");
    expect(cloudflareUsageReading({ requests: 1 }, { daysDone: 1, daysInMonth: 30 }).state).toBe("stop");
    expect(monthProgress(Date.parse("2026-12-01T12:00:00Z"))).toMatchObject({ first: "2026-12-01", yesterday: "2026-11-30", daysDone: 1, daysInMonth: 31 });
  });

  it("a failed Stripe payout or payouts switched off is an alert; payouts that went through are not", () => {
    expect(stripeReading("shop", { payouts: [{ status: "paid", amount: 100 }], account: { payouts_enabled: true } }).state).toBe("ok");
    const f = stripeReading("shop", { payouts: [{ status: "failed", amount: 4200, failure_message: "The bank account has been closed." }], account: null });
    expect(f.state).toBe("alert");
    expect(f.line).toBe("Stripe (shop) could not pay out $42.00 to the bank: The bank account has been closed.");
    expect(stripeReading("shop", { payouts: [], account: { payouts_enabled: false } }).state).toBe("alert");
    expect(stripeReading("shop", { payouts: null, account: null }).state).toBe("stop");
  });
});

describe("outcome alarms: a live result past its floor is said the same morning, once", () => {
  const row = {
    id: "demo-leads", initiative: "Demo leads", business: "spry", start: "2026-09-01",
    first: { label: "lead requests a week", by: 30, floor: { op: ">=", value: 5 }, reader: "d1", params: {} },
    real: { label: "lead requests a week", by: 60, floor: { op: ">=", value: 5 }, reader: "d1", params: {} },
    versionB: { text: "B" },
  };
  const other = { ...row, id: "other-row", initiative: "Other" };
  const sc = { rows: [row, other], businesses: [{ key: "spry", label: "Spry Labs" }] };
  const record = { start: "2026-09-01", history: [], bOn: null, missed: null, pausedOn: null };
  const state = { rows: { "demo-leads": { state: "On track", record }, "other-row": { state: "Trying version B", record: { ...record, bOn: "2026-11-16", missed: "real" } } } };
  let dir = "";
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "alarms-")); process.env.BOSS_OS_STATE_DIR = dir; });
  afterEach(() => { delete process.env.BOSS_OS_STATE_DIR; });

  it("only rows last judged On track are read, on the floor judged today", () => {
    expect(alarmTargets(sc.rows, state, "2026-11-20").map((t) => [t.row.id, t.key])).toEqual([["demo-leads", "real"]]);
    expect(alarmReading(alarmTargets(sc.rows, state, "2026-11-20")[0]!, { raw: 2 }, "2026-11-20", "Spry Labs")).toMatchObject({ state: "alert" });
    expect(alarmReading(alarmTargets(sc.rows, state, "2026-11-20")[0]!, { error: "NAMED STOP [X] no key" }, "2026-11-20").state).toBe("stop");
  });

  it("a drop writes one line into the morning email; the same drop the next day writes nothing; a recovery is said", async () => {
    const written: any[] = [];
    const write = (section: string, data: any) => { written.push({ section, ...data }); return data; };
    let raw = 2;
    const read = async () => ({ raw });
    expect(await outcomeAlarms({ sc, state, ctx: {}, today: "2026-11-20", dry: false, read, write })).toBe(0);
    expect(written).toHaveLength(1);
    expect(written[0].section).toBe("scorecard");
    expect(written[0].lines).toEqual(["Demo leads (Spry Labs) dropped below its floor: 2 lead requests a week (floor 5). It was on track at the last Monday check; if it is still down next Monday, version B starts."]);
    expect(lineProblems(written[0].lines[0])).toEqual([]);
    await outcomeAlarms({ sc, state, ctx: {}, today: "2026-11-21", dry: false, read, write });
    expect(written).toHaveLength(1);
    raw = 7;
    await outcomeAlarms({ sc, state, ctx: {}, today: "2026-11-22", dry: false, read, write });
    expect(written[1].lines[0]).toMatch(/^Demo leads \(Spry Labs\) is back at its floor: 7/);
  });

  it("every row is read each morning, not only On track ones; an unread row is named with its reason, never skipped (5 Dec 2026)", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((s: string) => { logs.push(s); });
    const third = { ...row, id: "third-row", initiative: "Third", real: { ...row.real } };
    const sc3 = { ...sc, rows: [row, other, third] };
    const mixed = { rows: { "demo-leads": { state: "Too early", record }, "other-row": { state: "No number", note: "lead requests a week has not changed in 3 weeks", record }, "third-row": { state: "Too early", record } } };
    const read = async (m: any) => (m === third.real ? { error: "NAMED STOP [SOURCE_STALE] keepmyproof's report is older than 9 days." } : { raw: 9 });
    try {
      expect(await outcomeAlarms({ sc: sc3, state: mixed, ctx: {}, today: "2026-11-20", dry: true, read, write: () => { throw new Error("must not write"); } })).toBe(0);
    } finally { spy.mockRestore(); }
    const out = logs.join("\n");
    expect(out).toMatch(/^OUTPUT 1 scorecard rows read by the outcome alarms \(of 3; 0 on track; 2 not read\)$/m);
    expect(out).toContain("[not read] Other (Spry Labs): not read: lead requests a week has not changed in 3 weeks (Monday's check)");
    expect(out).toContain("[not read] Third (Spry Labs): not read: lead requests a week: keepmyproof's report is older than 9 days.");
  });

  it("a row newly not read is one email line, said once; read again is said; nothing read is a named stop with the reasons", async () => {
    const written: any[] = [];
    const write = (section: string, data: any) => { written.push({ section, ...data }); return data; };
    const other2 = { ...other, first: { ...other.first } };
    const sc2 = { ...sc, rows: [row, other2] };
    const early = { rows: { "demo-leads": { state: "Too early", record }, "other-row": { state: "Too early", record } } };
    let broken = true;
    const read = async (m: any) => (broken && m === other2.first ? { error: "NAMED STOP [NO_KEY] no GitHub token on this Mac" } : { raw: 9 });
    expect(await outcomeAlarms({ sc: sc2, state: early, ctx: {}, today: "2026-11-20", dry: false, read, write })).toBe(0);
    expect(written).toEqual([{ section: "scorecard", title: "🚨 Scorecard alarm: 1 not read", lines: ["Other (Spry Labs): not read: lead requests a week: no GitHub token on this Mac"] }]);
    await outcomeAlarms({ sc: sc2, state: early, ctx: {}, today: "2026-11-21", dry: false, read, write });
    expect(written).toHaveLength(1);
    broken = false;
    await outcomeAlarms({ sc: sc2, state: early, ctx: {}, today: "2026-11-22", dry: false, read, write });
    expect(written[1]).toMatchObject({ title: "🚨 Scorecard alarm: 1 back", lines: ["Other (Spry Labs): read again."] });
    const errs: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((s: string) => { errs.push(s); });
    try {
      expect(await outcomeAlarms({ sc: sc2, state: early, ctx: {}, today: "2026-11-23", dry: false, read: async () => ({ error: "NAMED STOP [NO_KEY] x" }), write: () => { throw new Error("must not write"); } })).toBe(2);
      expect(await outcomeAlarms({ sc: sc2, state: null, ctx: {}, today: "2026-11-23", dry: true, read: async () => ({ error: "NAMED STOP [NO_KEY] x" }), write: () => { throw new Error("must not write"); } })).toBe(2);
    } finally { spy.mockRestore(); }
    expect(errs[0]).toMatch(/^NAMED STOP \[ALARMS_READ_NOTHING\] the outcome alarms read 0 of 2 scorecard rows \(fewer than 1\).*Demo leads \(Spry Labs\): not read: lead requests a week: x/);
    expect(ALARM_MIN_ROWS).toBe(1);
  });

  it("rows on track but none readable is a named stop, never a quiet green", async () => {
    const code = await outcomeAlarms({ sc, state, ctx: {}, today: "2026-11-20", dry: false, read: async () => ({ error: "NAMED STOP [NO_KEY] x" }), write: () => { throw new Error("must not write"); } });
    expect(code).toBe(2);
  });
});

describe("Gmail's rate limit is waited out, never read as an unread mailbox (29 Nov 2026)", () => {
  const URL_ = "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1";
  const limited = () => new Response(JSON.stringify({ error: { code: 403, errors: [{ reason: "rateLimitExceeded" }] } }), { status: 403 });
  afterEach(() => vi.unstubAllGlobals());

  it("retries a 403 rateLimitExceeded and a 429 with backoff, then reads", async () => {
    const replies = [limited(), new Response("{}", { status: 429, headers: { "retry-after": "2" } }), new Response(JSON.stringify({ messages: [] }), { status: 200 })];
    const fetchMock = vi.fn(async () => replies.shift());
    vi.stubGlobal("fetch", fetchMock);
    const waits: number[] = [];
    await expect(readGmailJson(URL_, "t", { sleep: async (ms) => { waits.push(ms); } })).resolves.toEqual({ messages: [] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(waits[0]).toBeGreaterThanOrEqual(1000);
    expect(waits[1]).toBe(2000);
  });

  it("a 403 that is not a rate limit fails at once, and a limit that never lifts stops after the bounded tries", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { errors: [{ reason: "insufficientPermissions" }] } }), { status: 403 })));
    const sleep = vi.fn(async () => {});
    await expect(readGmailJson(URL_, "t", { sleep })).rejects.toThrow("Gmail API read failed (403)");
    expect(sleep).not.toHaveBeenCalled();
    const always = vi.fn(async () => limited());
    vi.stubGlobal("fetch", always);
    await expect(readGmailJson(URL_, "t", { sleep, tries: 3 })).rejects.toThrow("(403)");
    expect(always).toHaveBeenCalledTimes(3);
  });
});

describe("the risk section reports in every run, whatever the run found (repair, 30 Nov 2026)", () => {
  // 29 Nov 2026: both mailboxes hit Gmail's limits, the one reading that moved was a stop on personal
  // charges (a fix job: no lines, no Decide cards), and the "!unreadBoxes.size" clause #584 added to the
  // all-clear skipped the post. The morning email reads a missing copy as "its producer did not run"
  // (rule 0, 1 Nov 2026), so her email said Toni's check never reported in while 53 of 58 readings were fine.
  const SOURCE = readFileSync(join(__dirname, "../scripts/ops/risk-watch.mjs"), "utf8");
  const STOP = { key: "charges:personal", state: "stop", was: "ok", line: "Personal Gmail could not be read: Gmail's rate limit (429) held through every retry." };

  it("posts the risk section exactly once, inside no conditional block", () => {
    const posts = SOURCE.split("\n").filter((l) => /toMorning\(\s*"risk"/.test(l));
    expect(posts).toHaveLength(1);
    // Two spaces is main()'s own body: the post sits under no if, else or loop, and nothing is ANDed before it.
    expect(posts[0]).toMatch(/^ {2}if \(!toMorning\("risk", /);
    expect(SOURCE).not.toMatch(/\breported\b\s*=/);
  });

  it("the 29 Nov reading plans one \"couldn't check\" line, no cards, one fix job and no urgent email", () => {
    const plan = planRisk([STOP]);
    expect(plan.lines).toHaveLength(1);
    expect(String(plan.lines[0])).toMatch(/^Couldn't check .*personal.* today/i);
    expect(plan.decide).toEqual([]);
    expect(plan.fixes).toHaveLength(1);
    expect(plan.urgent).toBeNull();
    // A run where nothing moved plans the same empty copy.
    expect(planRisk([])).toEqual({ urgent: null, decide: [], lines: [], fixes: [] });
  });

  it("two unreadable sources are ONE line, and several new receipts are ONE line", () => {
    const stops = [STOP, { ...STOP, key: "charges:spry" }];
    const plan = planRisk(stops);
    expect(plan.lines).toHaveLength(1);
    const rec = (n: number) => ({ key: `charge:r${n}`, state: "alert", was: "ok", line: `New receipt: vendor${n}.com — "Receipt ${n}"` });
    const many = planRisk([rec(1), rec(2), rec(3)]);
    expect(many.lines).toHaveLength(1);
    expect((many.lines[0] as any).text).toMatch(/^3 new receipts/);
    expect(many.decide).toEqual([]);
    const one = planRisk([rec(1)]);
    expect((one.lines[0] as any).text).toMatch(/^New receipt from vendor1\.com/);
  });

  it("the mailbox line tells the truth about what was read: previews, never threads", () => {
    expect(SOURCE).toContain('"from sender, subject and a short preview"');
    expect(SOURCE).not.toMatch(/through the full-thread reader/);
  });

  it("an unread mailbox is a note and exit 0, never a failed run", () => {
    expect(SOURCE).toContain("NOTE [COULDNT_CHECK]");
    expect(SOURCE).not.toContain("NAMED STOP [BILLING_MAIL_UNREAD]");
    expect(SOURCE).toContain('readNothingStop(readings, "RISK_WATCH_READ_NOTHING")');
  });

  it("the copy that run now posts is one the store and the email accept", () => {
    const plan = planRisk([STOP]);
    expect(morningSectionProblems({ section: "risk", at: new Date(NOW).toISOString(), lines: plan.lines, decide: plan.decide })).toEqual([]);
  });
});
