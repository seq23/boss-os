/**
 * NOELLE'S REPLIES, THE RULES AND THE MAC SIDE (29 Nov 2026, the owner's approved plan step 9; spry brain 29 Nov).
 * The sitting's order (per-account caps, spacing, one sub per account, never two of our accounts in a thread), the
 * Sunday 10:00 Central time across the clock change, what an unposted reply becomes, the draft shape, and the
 * Threads post through Meta's API: only the checked text Boss OS holds, caps held there, a missing token a named stop.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planSitting, centralAt, nextSunday, closeOut, draftProblem, PER_ACCOUNT, GAP_MIN, MIN_ROWS, SITTING } from "../src/shared/boss/growth/replies.mjs";
// @ts-expect-error plain .mjs
import { cmdThreadsPost } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs
import { VERBS, shapeProblem } from "../scripts/ops/noelle-broker.mjs";
// @ts-expect-error plain .mjs
import { FILE_ARGS } from "../scripts/ops/noelle-broker-client.mjs";

const row = (i: number, o: Record<string, unknown> = {}) => ({ id: `r${i}`, platform: "reddit", account: "founder", business: "approvalprep", place: `r/sub${i}`,
  thread_url: `https://www.reddit.com/r/sub${i}/comments/${i}/x`, why_seen: "Google #2", draft_text: "x", status: "checked", created_at: i, ...o });

describe("the sitting's order", () => {
  it("caps each account (3 while warming up, 5 after), never one sub twice, at least 10 minutes apart, accounts interleaved", () => {
    const rows = [
      ...Array.from({ length: 8 }, (_, i) => row(i)),
      row(20, { place: "r/sub0" }), // a second reply in r/sub0 from the founder: never
      ...Array.from({ length: 4 }, (_, i) => row(30 + i, { account: "approvalprep" })),
    ];
    const warm = new Set(["reddit:approvalprep"]);
    const { rows: out, minutes } = planSitting(rows, warm);
    const by = (a: string) => out.filter((r: any) => r.account === a);
    expect(by("founder")).toHaveLength(PER_ACCOUNT.after);
    expect(by("approvalprep")).toHaveLength(PER_ACCOUNT.warmup);
    expect(new Set(by("founder").map((r: any) => r.place)).size).toBe(by("founder").length);
    for (const a of ["founder", "approvalprep"]) {
      const slots = by(a).map((r: any) => r.slot);
      for (let i = 1; i < slots.length; i++) expect(slots[i] - slots[i - 1]).toBeGreaterThanOrEqual(GAP_MIN);
    }
    expect(out[0]!.account).not.toBe(out[1]!.account); // interleaved
    expect(minutes).toBeGreaterThan(out[out.length - 1]!.slot);
  });
  it("never two of our accounts in one thread; a Threads draft with a post id goes by the API, not the sitting", () => {
    const same = "https://www.reddit.com/r/a/comments/1/x";
    const { rows: out } = planSitting([row(1, { thread_url: same }), row(2, { thread_url: same, account: "keepmyproof" }),
      row(3, { platform: "threads", account: "seq23", thread_url: "https://www.threads.net/@x/post/1", reply_to_id: "123456" })]);
    expect(out.filter((r: any) => r.thread_url === same)).toHaveLength(1);
    expect(out.some((r: any) => r.platform === "threads")).toBe(false);
  });
  it("carried rows go first", () => {
    const { rows: out } = planSitting([row(1), row(2, { carried_count: 1, account: "keepmyproof" })]);
    expect(out[0]!.id).toBe("r2");
  });
  it("books at 4; the plan's numbers are what the shared rules say", () => {
    expect(MIN_ROWS).toBe(4);
    expect(SITTING).toMatchObject({ weekday: 0, hour: 10, minute: 0, zone: "America/Chicago", bookOn: 3 });
  });
});

describe("Sunday 10:00 Central", () => {
  it("is 16:00 UTC in winter and 15:00 UTC in summer, and Wednesday books the coming Sunday", () => {
    expect(new Date(centralAt("2026-12-06", 10)).toISOString()).toBe("2026-12-06T16:00:00.000Z");
    expect(new Date(centralAt("2026-07-05", 10)).toISOString()).toBe("2026-07-05T15:00:00.000Z");
    expect(new Date(centralAt("2027-03-14", 10)).toISOString()).toBe("2027-03-14T15:00:00.000Z"); // the day the clocks change
    expect(nextSunday("2026-12-02")).toBe("2026-12-06");
    expect(nextSunday("2026-12-06")).toBe("2026-12-13");
  });
});

describe("after the sitting", () => {
  it("not posted: carried once, then dropped; skipped or too old: dropped; posted: left alone", () => {
    expect(closeOut(row(1, { status: "booked" }), "2026-12-06")).toMatchObject({ status: "checked", carried_count: 1 });
    expect(closeOut(row(1, { status: "booked", carried_count: 1 }), "2026-12-06")).toMatchObject({ status: "dropped" });
    expect(closeOut(row(1, { status: "skipped" }), "2026-12-06")).toMatchObject({ status: "dropped", reason: "skipped at the sitting" });
    expect(closeOut(row(1, { status: "booked", thread_age_days: 140 }), "2026-12-06", 20)).toMatchObject({ status: "dropped" });
    expect(closeOut(row(1, { status: "posted" }), "2026-12-06")).toBe(null);
  });
});

describe("a draft's shape", () => {
  const good = { platform: "reddit", account: "founder", business: "approvalprep", place: "r/CRedit", thread_url: "https://www.reddit.com/r/CRedit/comments/abc/how_to", why_seen: "Google #2 for 'dispute letter'", draft_text: "An answer." };
  it("a good draft passes; each lie is refused", () => {
    expect(draftProblem(good)).toBe(null);
    for (const [k, v] of [["platform", "x"], ["account", "evilbot"], ["business", "west-peek"], ["thread_url", "https://reddit.com.evil.example/x"],
      ["thread_url", "http://www.reddit.com/r/x"], ["thread_url", "https://www.quora.com/x"], ["why_seen", ""], ["draft_text", ""], ["thread_age_days", 151], ["reply_to_id", "abc"]] as const) {
      expect(draftProblem({ ...good, [k]: v }), `${k}=${v}`).not.toBe(null);
    }
    expect(draftProblem({ ...good, platform: "threads", account: "seq23", thread_url: "https://www.threads.net/@x/post/1", reply_to_id: "18012345678" })).toBe(null);
  });
});

describe("her broker's reply verbs", () => {
  it("reply-draft sends its file as bytes; threads-post takes no argument", () => {
    expect(VERBS["reply-draft"]).toMatchObject({ n: [1], files: [0] });
    expect(FILE_ARGS["reply-draft"]).toEqual([0]);
    expect(shapeProblem({ argv: ["threads-post", "--text", "hi"] })).toMatch(/BROKER_ARGS/); // she can never hand it text to post
    expect(shapeProblem({ argv: ["threads-post"] })).toBe(null);
  });
  it("her playbook reaches her (appended to her persona), and says she never submits on Reddit or Quora", () => {
    const src = readFileSync(join(__dirname, "../scripts/ops/noelle.mjs"), "utf8");
    expect(src).toMatch(/read\(CHARTER_FILE\)\}\\n\\n\$\{read\(STANDING_FILE\)\}\\n\\n\$\{read\(REPLIES_FILE\)\}/); // charter, her standing duties (5 Dec 2026), then her replies playbook
    const p = readFileSync(join(__dirname, "../scripts/ops/noelle/replies.md"), "utf8");
    expect(p).toMatch(/never submit a Reddit or Quora reply/);
    expect(p).toMatch(/disclosure goes inside the reply/i);
    expect(p).toMatch(/never promise a score increase/);
  });
});

describe("threads-post: Meta's API, the checked text only", () => {
  const env = { BOSS_OPEN_LOOPS_TOKEN: "t", THREADS_TOKEN_PBS: "tok-pbs" };
  const draft = { id: "rpl_1", platform: "threads", account: "peacebestill", reply_to_id: "18012345678", draft_text: "The checked words." };
  const fake = (over: Record<string, any> = {}) => {
    const calls: Array<{ url: string; body?: string; method?: string }> = [];
    const f = (async (url: string, init: any = {}) => {
      calls.push({ url: String(url), body: init.body ? String(init.body) : undefined, method: init.method });
      const u = String(url);
      const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s });
      if (u.endsWith("/replies/next")) return j({ data: { draft: over.draft === undefined ? draft : over.draft } });
      if (u.endsWith("/replies/posted")) return j({ data: { posted: true } });
      if (u.endsWith("/replies/release")) return j({ data: { released: true } });
      if (u.endsWith("/control")) return j({ data: { state: "run", reason: "" } }); // her switch says run
      if (u.endsWith("/me/threads"))return over.refuse ? j({ error: {} }, 400) : j({ id: "c1" });
      if (u.endsWith("/me/threads_publish")) return j({ id: "p1" });
      if (u.includes("/p1?fields=permalink")) return j({ permalink: "https://www.threads.net/@peacebestill/post/abc" });
      return j({}, 404);
    }) as typeof fetch;
    return { f, calls };
  };
  const quiet = async (fn: () => Promise<unknown>) => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };
  it("posts the checked draft as a reply to its post, then records the permalink", async () => {
    const { f, calls } = fake();
    await quiet(() => cmdThreadsPost(f, env));
    const create = calls.find((c) => c.url.endsWith("/me/threads"))!;
    const body = new URLSearchParams(create.body);
    expect(body.get("text")).toBe("The checked words.");
    expect(body.get("reply_to_id")).toBe("18012345678");
    expect(body.get("access_token")).toBe("tok-pbs");
    expect(JSON.parse(calls.find((c) => c.url.endsWith("/replies/posted"))!.body!)).toEqual({ id: "rpl_1", permalink: "https://www.threads.net/@peacebestill/post/abc" });
  });
  it("no draft: posts nothing; no token: a named stop and nothing sent; Threads refusing: a named stop, never recorded as posted", async () => {
    const none = fake({ draft: null });
    await quiet(() => cmdThreadsPost(none.f, env));
    expect(none.calls.some((c) => c.url.includes("graph.threads.net"))).toBe(false);
    const notok = fake();
    await expect(cmdThreadsPost(notok.f, { BOSS_OPEN_LOOPS_TOKEN: "t" })).rejects.toThrow(/NAMED STOP \[THREADS_TOKEN_PEACEBESTILL\]/);
    expect(notok.calls.some((c) => c.url.includes("graph.threads.net"))).toBe(false);
    const refused = fake({ refuse: true });
    await expect(cmdThreadsPost(refused.f, env)).rejects.toThrow(/THREADS_REFUSED/);
    expect(refused.calls.some((c) => c.url.endsWith("/replies/posted"))).toBe(false);
    expect(refused.calls.some((c) => c.url.endsWith("/replies/release"))).toBe(true); // nothing made: the claim is freed
  });
});
