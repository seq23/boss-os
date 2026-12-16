/**
 * HER MAC HAS GONE QUIET: ONE EMAIL (owner, 16 Dec 2026). The rule (src/shared/boss/backends/macQuiet.mjs)
 * counts only the hours her Mac's poll runs, says it once per quiet spell, and the cloud errand-reminders
 * tick sends it from Kendra to her only, then reports the spell sent. Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import { MAC_QUIET_POLLING_MS, macQuietVerdict, macQuietNotice } from "../src/shared/boss/backends/macQuiet.mjs";
import { macQuietReminder } from "../scripts/ops/errand-reminders.mjs";
import { ownerTo } from "../scripts/ops/notify.mjs";

const SEEN = Date.parse("2026-12-16T18:00:00Z"); // noon Central, inside the poll's hours
const H = 3_600_000;

describe("the quiet-Mac rule", () => {
  it("three of the poll's hours with no check-in is due; a minute less is not", () => {
    expect(MAC_QUIET_POLLING_MS).toBe(3 * H);
    expect(macQuietVerdict({ lastSeenAt: SEEN, now: SEEN + 3 * H })).toMatchObject({ due: true, spell: String(SEEN) });
    expect(macQuietVerdict({ lastSeenAt: SEEN, now: SEEN + 3 * H - 60_000 })).toMatchObject({ due: false, reason: "mac_checked_in" });
  });
  it("the Mac's 07:00 to 10:00 Central rest is not quiet time", () => {
    // Last seen 06:30 Central; at 10:00 Central only half an hour of polling has gone by.
    expect(macQuietVerdict({ lastSeenAt: Date.parse("2026-12-16T12:30:00Z"), now: Date.parse("2026-12-16T16:00:00Z") })).toMatchObject({ due: false, reason: "mac_checked_in" });
    // By 12:31 Central, three polling hours have gone by.
    expect(macQuietVerdict({ lastSeenAt: Date.parse("2026-12-16T12:30:00Z"), now: Date.parse("2026-12-16T18:31:00Z") })).toMatchObject({ due: true });
  });
  it("once per quiet spell: the spell already emailed is not due again, a new spell is", () => {
    expect(macQuietVerdict({ lastSeenAt: SEEN, now: SEEN + 9 * H, mailedFor: String(SEEN) })).toMatchObject({ due: false, reason: "already_emailed_this_spell" });
    expect(macQuietVerdict({ lastSeenAt: SEEN + H, now: SEEN + 9 * H, mailedFor: String(SEEN) })).toMatchObject({ due: true, spell: String(SEEN + H) });
  });
  it("no Mac on record says nothing", () => {
    expect(macQuietVerdict({ lastSeenAt: null, now: SEEN })).toMatchObject({ due: false, reason: "no_mac_on_record" });
  });
  it("the words say when, how long, what is waiting and the one thing to do", () => {
    const n = macQuietNotice({ lastSeenAt: SEEN, now: SEEN + 3 * H + 600_000, waiting: 2 });
    expect(n.subject).toBe("Your Mac has not checked in for 3 hours");
    expect(n.why).toContain("12:00 PM Central");
    expect(n.broke).toContain("2 jobs are waiting");
    expect(n.decide).toHaveLength(1);
    expect(macQuietNotice({ lastSeenAt: SEEN, now: SEEN + 4 * H, waiting: 0 }).lost).toBe("Nothing yet.");
  });
});

const notice = macQuietNotice({ lastSeenAt: SEEN, now: SEEN + 3 * H, waiting: 1 });
const fakeApi = (answer: any) => {
  const posts: string[] = [];
  return { posts, post: async (p: string) => { posts.push(p); return p.endsWith("/notice") ? answer : { recorded: true }; } };
};
const senders = (who: string) => [{ name: who, from: `${who} <${who.toLowerCase()}@sequoiataylor.com>`, key: "test" }];

describe("the quiet-Mac email on the cloud errand tick", () => {
  it("due: one email to her only, from Kendra, then the spell reported sent", async () => {
    const api = fakeApi({ due: true, spell: String(SEEN), notice });
    const sent: any[] = [];
    const r = await macQuietReminder(api, (async (u: string, init: any) => { if (u === "https://api.resend.com/emails") sent.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); }) as any, senders);
    expect(r.sent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].from).toContain("kendra@sequoiataylor.com");
    expect([sent[0].to].flat()).toEqual([ownerTo()]);
    expect(sent[0].cc ?? sent[0].bcc ?? null).toBeNull();
    expect(sent[0].subject).toContain("Your Mac has not checked in");
    expect(api.posts).toEqual(["/backends/mac-quiet/notice", `/backends/mac-quiet/${SEEN}/sent`]);
  });
  it("a lost sent-mark: the retry carries the same key and the same words, so the provider sends it once", async () => {
    const reqs: { key: string | null; body: string }[] = [];
    const send = (async (u: string, init: any) => { if (u === "https://api.resend.com/emails") reqs.push({ key: init.headers?.["Idempotency-Key"] ?? null, body: init.body }); return new Response("{}", { status: 200 }); }) as any;
    const lost = { posts: [] as string[], post: async (p: string) => { if (p.endsWith("/sent")) throw new Error("POST /sent → 503"); return { due: true, spell: String(SEEN), notice }; } };
    const first: any = await macQuietReminder(lost, send, senders);
    expect(first.sent).toBe(true);
    expect(first.failed).toContain("sent-mark");
    await macQuietReminder(fakeApi({ due: true, spell: String(SEEN), notice }), send, senders);
    expect(reqs.length).toBeGreaterThanOrEqual(1);
    expect(new Set(reqs.map((r) => r.key))).toEqual(new Set([`mac-quiet-${SEEN}`]));
    expect(new Set(reqs.map((r) => r.body)).size).toBe(1);
  });
  it("not due: nothing sent, the reason said", async () => {
    let calls = 0;
    const r = await macQuietReminder(fakeApi({ due: false, reason: "mac_checked_in" }), (async () => { calls++; return new Response("{}"); }) as any, senders);
    expect(calls).toBe(0);
    expect(r.line).toContain("mac_checked_in");
  });
  it("a refused send is not reported sent, and is named", async () => {
    const api = fakeApi({ due: true, spell: String(SEEN), notice });
    const r: any = await macQuietReminder(api, (async () => new Response("no", { status: 403 })) as any, senders);
    expect(r.failed).toContain("403");
    expect(api.posts).toEqual(["/backends/mac-quiet/notice"]);
  });
  it("a route production does not serve yet is a named note, not a failed tick", async () => {
    const throwing = { post: async () => { throw new Error('POST /backends/mac-quiet/notice → 404 "No such endpoint"'); } };
    const r: any = await macQuietReminder(throwing, (async () => { throw new Error("no send"); }) as any, senders);
    expect(r.failed).toBeUndefined();
    expect(r.line).toMatch(/NAMED STOP \[MAC_QUIET_ROUTE_NOT_LIVE\]/);
  });
});
