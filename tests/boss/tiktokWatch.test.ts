/**
 * The TikTok watch (growth/tiktokWatch.ts) against a fake Buffer: a post that silently did not go out is said once,
 * a platform warning pauses posting, and a read that failed is never "sent" and never "missed". Invented data only.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { load, readSwitch, turnOn } from "../../src/worker/boss/growth/tiktokLoader";
import { takeSnapshot } from "../../src/worker/boss/routes/vault";
import { judgeRefusal, recordWarning, watchTiktok, type Judge } from "../../src/worker/boss/growth/tiktokWatch";
import { runKendraChecks } from "../../src/worker/boss/alarms/kendra";
import { live } from "../../src/worker/boss/growth/tiktokBuffer";
import MAP from "../../src/shared/boss/growth/tiktokAccounts.json";
import { all, api, apiJson, stubFetch, uid } from "./helpers";

const model = vi.hoisted(() => ({ answer: "RULES" as string | Error, asked: [] as string[] }));
vi.mock("../../src/worker/boss/router", async (orig) => ({
  ...(await orig<object>()),
  routeCompletion: async (_env: unknown, o: { messages: { content: string }[] }) => {
    model.asked.push(o.messages.at(-1)!.content);
    if (model.answer instanceof Error) throw model.answer;
    return { text: model.answer };
  },
}));

const E = env as any;
const accounts = MAP.accounts as any[];
const dw = accounts.filter((a) => a.business === "dream-wedding")[0]!;
const dw2 = accounts.filter((a) => a.business === "dream-wedding")[1]!;
const pbs = accounts.find((a) => a.code === "B1")!;
const saved = [dw, dw2, pbs].map((a) => structuredClone(a));
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T = Date.now();

const rules: Judge = async () => "RULES";
const other: Judge = async () => "OTHER";
const noAnswer: Judge = async () => null;

type Fake = { down: boolean; posts: Map<string, { status: string; error?: string }>; disconnected: Set<string>; refuse: string | null; calls: number };
let fake: Fake;
let restore = () => {};

async function buffer(req: Request): Promise<Response> {
  if (req.url.startsWith("https://uploads.buffer.com/")) return Response.json({ id: "asset1", status: "ready" }, { status: 201 });
  fake.calls++;
  if (fake.down) return new Response("down", { status: 503 });
  const { query, variables } = (await req.json()) as { query: string; variables: any };
  const data = (d: unknown) => Response.json({ data: d });
  if (query.includes("account {")) return data({ account: { organizations: [{ id: "org1" }] } });
  if (query.includes("channels(")) return data({ channels: ["ch-1", "ch-2", "ch-3"].map((id) => ({ id, service: "tiktok", name: id, isDisconnected: fake.disconnected.has(id) })) });
  if (query.includes("createPost(")) {
    if (fake.refuse) return data({ createPost: { __typename: "InvalidInputError", message: fake.refuse } });
    return data({ createPost: { __typename: "PostActionSuccess", post: { id: "p-new" } } });
  }
  if (query.includes("posts(")) return data({ posts: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } });
  if (query.includes("deletePost(")) return data({ deletePost: { __typename: "DeletePostSuccess", id: variables.input.id } });
  const p = fake.posts.get(variables.input.id);
  return data({ post: p ? { id: variables.input.id, status: p.status, error: p.error ? { message: p.error } : null } : null });
}

const put = (key: string, value: string) => E.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,?)").bind(key, value, Date.now()).run();
const noelle = (state: string) => put("noelle_control", JSON.stringify({ state }));
const on = (business = "dream-wedding", since = T - 10 * DAY) => turnOn(E, business, since);
const want = async (business = "dream-wedding") => (await readSwitch(E.DB, business))?.want;

/** A load as the loader leaves it: Buffer has `post` for it, or nothing at all. */
async function owed(over: { due: number; state?: string; note?: string; business?: string; account?: string; post?: string | null; error?: string }) {
  const id = uid("tkl");
  const bufferId = over.post === null ? null : `p-${id}`;
  await E.DB.prepare(`INSERT INTO tiktok_loads (id, account, business, script, video_sha, format, caption, made_with_ai, due_at, state, buffer_id, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'hand-and-chat', 'c', 1, ?, ?, ?, ?, ?, ?)`)
    .bind(id, over.account ?? dw.code, over.business ?? "dream-wedding", `DW-${id}`, id, over.due, over.state ?? "scheduled", bufferId, over.note ?? null, over.due - DAY, over.due - DAY).run();
  if (bufferId) fake.posts.set(bufferId, { status: over.post ?? "scheduled", error: over.error });
  return { id, bufferId };
}

const watch = (now = T, judge: Judge = rules) => watchTiktok(E, now, live, judge);
const alarms = (status = "open") => all<{ alarm_key: string; text: string; hers: number; status: string }>(
  "SELECT alarm_key, text, hers, status FROM system_alarms WHERE alarm_key LIKE 'output:tiktok%' AND status = ? ORDER BY alarm_key", status);
const lines = async () => {
  const r = await all<{ body: string }>("SELECT body FROM morning_sections WHERE section = 'notices'");
  return r.flatMap((row) => (JSON.parse(row.body).lines as { text: string }[]).map((l) => l.text)).filter((t) => /TikTok/.test(t));
};
const warnings = () => all<{ business: string; source: string; verdict: string; all_pause: number; restarted_at: number | null; ended_at: number | null }>(
  "SELECT business, source, verdict, all_pause, restarted_at, ended_at FROM tiktok_warnings ORDER BY at, id");

beforeEach(async () => {
  fake = { down: false, posts: new Map(), disconnected: new Set(), refuse: null, calls: 0 };
  model.answer = "RULES"; model.asked = [];
  E.BUFFER_TIKTOK_KEYS = JSON.stringify({ "tt-buffer-test": "key" });
  [dw, dw2, pbs].forEach((a, i) => Object.assign(a, { state: "live", posting: "no posts", bufferAccount: "tt-buffer-test", channelId: `ch-${i + 1}`, hold: null }));
  await put(`tiktok_browsed:${dw.code}`, "1");
  await noelle("run");
  restore = stubFetch(buffer);
});
afterEach(() => { restore(); [dw, dw2, pbs].forEach((a, i) => Object.assign(a, saved[i])); delete E.BUFFER_TIKTOK_KEYS; });

describe("off means silent", () => {
  it.each(["paused", "stopped", "nonsense"])("reads nothing and says nothing while Noelle is %s", async (state) => {
    await on(); await owed({ due: T - 3 * HOUR }); fake.disconnected.add("ch-1");
    await noelle(state);
    expect(await watch()).toEqual({ ran: false, missed: [], unread: [] });
    expect([fake.calls, await alarms(), await lines(), await want()]).toEqual([0, [], [], "on"]);
  });

  it("says nothing about an app that is off, or a post that was due before it was turned on", async () => {
    await owed({ due: T - 3 * HOUR });
    expect((await watch()).missed).toEqual([]);
    await on("dream-wedding", T - 2.5 * HOUR);
    expect((await watch()).missed).toEqual([]);
    expect(await alarms()).toEqual([]);
  });
});

describe("a post that did not go out is said once", () => {
  beforeEach(async () => { await on(); });

  it("waits two hours, then one alarm of hers and one morning line, however often it is read", async () => {
    await owed({ due: T - 2 * HOUR + MIN });
    expect((await watch()).missed).toEqual([]);
    expect((await watch(T + MIN)).missed).toHaveLength(1);
    await watch(T + HOUR); await watch(T + 2 * HOUR);
    // the morning email goes out: what it told is never put back in the next one
    await all("UPDATE morning_sections SET status = 'told' WHERE section = 'notices'");
    await watch(T + DAY);
    expect(await all("SELECT status FROM morning_sections WHERE section = 'notices'")).toEqual([{ status: "told" }]);
    const open = await alarms();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ hers: 1 });
    expect(open[0]!.text).toMatch(/was due .* Central and did not go out \(Buffer says scheduled\)/);
    expect(await lines()).toHaveLength(1);
  });

  it("is silent for a sent post, and closes the alarm of one that went out late", async () => {
    await owed({ due: T - 3 * HOUR, post: "sent" });
    const late = await owed({ due: T - 3 * HOUR });
    expect((await watch()).missed).toEqual([late.id]);
    fake.posts.set(late.bufferId!, { status: "sent" });
    await watch(T + HOUR);
    expect(await alarms()).toEqual([]);
    const before = fake.calls;
    fake.posts.set(late.bufferId!, { status: "error", error: "later" });
    expect((await watch(T + 2 * HOUR)).missed).toEqual([]);
    expect(fake.calls - before).toBeLessThanOrEqual(2); // the channel read only: a sent post is not asked about again
  });

  it("names a post Buffer no longer has, and a load that failed", async () => {
    const gone = await owed({ due: T - 3 * HOUR });
    fake.posts.delete(gone.bufferId!);
    await owed({ due: T - 3 * HOUR, state: "failed", post: null, note: "the upload did not finish" });
    await watch();
    const text = (await alarms()).map((a) => a.text).join(" ");
    expect(text).toContain("Buffer no longer has the post");
    expect(text).toContain("the upload did not finish");
  });

  it("is silent on a day with nothing planned, a deleted or hand-posted row, and a video a gate refused", async () => {
    await owed({ due: T - 3 * HOUR, state: "deleted" });
    await owed({ due: T - 3 * HOUR, state: "manual", post: null });
    const held = await load(E, { account: dw.code, script: "DW-HELD", format: "hand-and-chat", madeWithAi: true, dueAt: new Date(T - DAY).toISOString(), caption: "no disclosure" } as any, new TextEncoder().encode("v").buffer as ArrayBuffer, T, live);
    expect(held.result).toBe("refused");
    expect(await watch(T + 5 * HOUR)).toMatchObject({ missed: [], unread: [] });
    expect(await alarms()).toEqual([]);
  });

  it("does not dig up a miss older than two days, and closes one after seven", async () => {
    await owed({ due: T - 2 * DAY - MIN });
    expect((await watch()).missed).toEqual([]);
    const m = await owed({ due: T - 3 * HOUR });
    expect((await watch()).missed).toEqual([m.id]);
    await watch(T + 7 * DAY - 3 * HOUR);
    expect(await alarms()).toHaveLength(1);
    await watch(T + 7 * DAY - 3 * HOUR + MIN);
    expect(await alarms()).toEqual([]);
  });

  it("keeps to real hours across the spring clock change", async () => {
    const due = Date.parse("2027-03-14T07:30:00Z"); // 1:30 AM Central, half an hour before the clocks jump
    await on("dream-wedding", due - DAY);
    await owed({ due });
    expect((await watch(due + 2 * HOUR - MIN)).missed).toEqual([]);
    expect((await watch(due + 2 * HOUR)).missed).toHaveLength(1);
    expect((await alarms())[0]!.text).toContain("Sun, Mar 14, 1:30 AM Central");
  });
});

describe("a read that failed is 'could not check'", () => {
  beforeEach(async () => { await on(); });

  it("is never a miss or a send, is said after three hours, once, and closes when Buffer answers", async () => {
    await owed({ due: T - 3 * HOUR, post: "sent" });
    fake.down = true;
    expect(await watch()).toEqual({ ran: true, missed: [], unread: [] });
    expect((await watch(T + 3 * HOUR - MIN)).unread).toEqual([]);
    expect(await alarms()).toEqual([]);
    expect((await watch(T + 3 * HOUR)).unread).toEqual(["dream-wedding"]);
    await watch(T + 4 * HOUR);
    expect((await alarms()).map((a) => a.alarm_key)).toEqual(["output:tiktok-unread:dream-wedding"]);
    expect(await lines()).toHaveLength(1);
    expect((await lines())[0]).toContain("not counted as missed or as sent");
    fake.down = false;
    expect((await watch(T + 5 * HOUR)).missed).toEqual([]);
    expect(await alarms()).toEqual([]);
  });

  it("still judges a post that could not be read in its first two days", async () => {
    const m = await owed({ due: T - 3 * HOUR });
    fake.down = true;
    await watch();
    fake.down = false;
    expect((await watch(T + 3 * DAY)).missed).toEqual([m.id]);
  });

  it("a missing key is 'could not check', and an app that is off is not alarmed about", async () => {
    await owed({ due: T - 3 * HOUR });
    delete E.BUFFER_TIKTOK_KEYS;
    await watch();
    expect((await watch(T + 3 * HOUR)).unread).toEqual(["dream-wedding"]);
    expect((await lines()).join()).toContain("no Buffer key");
  });

  it("does not alarm about an app that a warning turned off on the same pass", async () => {
    await owed({ due: T - 3 * HOUR });
    fake.down = true;
    await watch();
    await owed({ due: T, state: "failed", post: null, note: "Buffer refused the post: community guidelines" });
    expect((await watch(T + 3 * HOUR)).unread).toEqual([]);
    expect(await want()).toBe("off");
    expect((await alarms()).filter((a) => a.alarm_key.startsWith("output:tiktok-unread:"))).toEqual([]);
  });

  it("says 'not read' on Kendra's run when its own records cannot be written", async () => {
    await owed({ due: T - 3 * HOUR });
    await E.DB.prepare("CREATE TRIGGER tk_no_watch BEFORE INSERT ON tiktok_watch BEGIN SELECT RAISE(ABORT, 'database down'); END").run();
    try {
      expect((await runKendraChecks(E, T)).tiktok).toBe("not read");
    } finally {
      await E.DB.prepare("DROP TRIGGER tk_no_watch").run();
    }
    expect((await runKendraChecks(E, T)).tiktok).toMatchObject({ ran: true });
  });
});

describe("a platform warning pauses posting", () => {
  beforeEach(async () => { await on(); await on("peace-be-still"); });

  it("through the real loader: a rules refusal turns that app off and no other", async () => {
    fake.refuse = "This account broke the community guidelines";
    const r = await load(E, { account: dw.code, script: "DW-001", format: "hand-and-chat", madeWithAi: true, dueAt: new Date(Date.now() + 5 * HOUR).toISOString(), caption: "We make Dream Wedding.\nA calmer seating chart.\nMade with AI" } as any, new TextEncoder().encode("video").buffer as ArrayBuffer, Date.now(), live);
    expect(r.result).toBe("refused");
    await watchTiktok(E, Date.now(), live);
    expect(model.asked).toEqual(["This account broke the community guidelines"]);
    expect([await want(), await want("peace-be-still")]).toEqual(["off", "on"]);
    const said = (await alarms()).find((a) => a.alarm_key.startsWith("output:tiktok-warning:"))!;
    expect(said.text).toContain("Posting is off for dream-wedding until you turn it back on");
    await watchTiktok(E, Date.now() + HOUR, live);
    expect(await warnings()).toHaveLength(1);
    expect(model.asked).toHaveLength(1);
    expect((await lines()).filter((l) => l.includes("TikTok warning"))).toHaveLength(1);
  });

  it("a second warning within seven days turns every app off; a day later than that does not", async () => {
    await recordWarning(E, "dream-wedding", "first notice", T - 7 * DAY - MIN, live);
    await recordWarning(E, "peace-be-still", "second notice", T, live);
    expect(await want("peace-be-still")).toBe("off");
    await on("dream-wedding", T + MIN);
    await on("peace-be-still", T + MIN);
    await recordWarning(E, "peace-be-still", "third notice", T + 7 * DAY, live);
    expect([await want(), await want("peace-be-still")]).toEqual(["off", "off"]);
    expect((await warnings()).map((w) => w.all_pause)).toEqual([0, 0, 1]);
  });

  it("a restore of a copy taken before a warning forgets neither the warning nor the miss already told", async () => {
    const snap = await takeSnapshot(E, "before-warning");
    await on(); await owed({ due: T - 3 * HOUR });
    await watch();
    await recordWarning(E, "dream-wedding", "first notice", T, live);
    const seen = () => all<{ key: string; told_at: number | null }>("SELECT key, told_at FROM tiktok_watch ORDER BY key");
    const before = [await warnings(), await seen()];
    expect(before[0]).toHaveLength(1);
    expect((before[1] as { told_at: number | null }[]).filter((r) => r.told_at)).not.toEqual([]);
    const done = await apiJson<any>("/api/vault/restore", { method: "POST", body: { snapshot_id: snap.id, mode: "replace", confirm: "REPLACE" } });
    expect(done.body.data.status).toBe("applied");
    expect([await warnings(), await seen()]).toEqual(before);
  });

  it("two apps with one warning each, more than seven days apart, stay separate", async () => {
    await recordWarning(E, "dream-wedding", "first notice", T - 7 * DAY - MIN, live);
    await on("dream-wedding", T - DAY);
    await recordWarning(E, "peace-be-still", "second notice", T, live);
    expect([await want(), await want("peace-be-still")]).toEqual(["on", "off"]);
  });

  it("a refusal no model can read pauses to be safe, does not count twice, and is judged later", async () => {
    const m = await owed({ due: T + 5 * HOUR, state: "failed", post: null, note: "Buffer refused the post: unclear words" });
    await E.DB.prepare("UPDATE tiktok_loads SET updated_at = ? WHERE id = ?").bind(T, m.id).run();
    await watch(T, noAnswer);
    expect([await want(), await want("peace-be-still")]).toEqual(["off", "on"]);
    expect((await warnings())[0]).toMatchObject({ verdict: "pending", all_pause: 0 });
    expect((await lines()).join()).toContain("No model could read it yet");
    // Judged late, after a second warning on another app: together they are two in a week.
    await on("dream-wedding", T + HOUR);
    await on("peace-be-still", T + HOUR);
    await E.DB.prepare("UPDATE tiktok_warnings SET verdict = 'pending'").run();
    await recordWarning(E, "peace-be-still", "a notice", T + 2 * HOUR, live);
    expect(await want()).toBe("on");
    await on("peace-be-still", T + 2.5 * HOUR);
    await watch(T + 3 * HOUR, rules);
    expect([await want(), await want("peace-be-still")]).toEqual(["off", "off"]);
  });

  it("a technical refusal pauses nothing", async () => {
    const m = await owed({ due: T + 5 * HOUR, state: "failed", post: null, note: "Buffer refused the post: video too long" });
    await E.DB.prepare("UPDATE tiktok_loads SET updated_at = ? WHERE id = ?").bind(T, m.id).run();
    await watch(T, other);
    expect(await want()).toBe("on");
    expect((await alarms()).filter((a) => a.alarm_key.includes("warning"))).toEqual([]);
  });

  it("reads the refusal of a post Buffer already held, before it is due", async () => {
    await owed({ due: T + 5 * HOUR, state: "unknown", post: "error", error: "removed for spam" });
    await watch();
    expect(await want()).toBe("off");
  });

  it("asks a model what the message means, and takes only the one word", async () => {
    model.answer = " rules. ";
    expect(await judgeRefusal(E, "m")).toBe("RULES");
    model.answer = "OTHER";
    expect(await judgeRefusal(E, "m")).toBe("OTHER");
    model.answer = "It is probably RULES";
    expect(await judgeRefusal(E, "m")).toBeNull();
    model.answer = new Error("no lane");
    expect(await judgeRefusal(E, "m")).toBeNull();
  });

  it("a disconnected channel is one warning for its app, and only she restarts it", async () => {
    fake.disconnected.add("ch-1"); fake.disconnected.add("ch-2");
    await watch(); await watch(T + HOUR);
    expect([await want(), await want("peace-be-still")]).toEqual(["off", "on"]);
    expect(await warnings()).toHaveLength(1);
    // Turned on while Buffer still shows it disconnected: off again.
    await on("dream-wedding", T + 2 * HOUR);
    await watch(T + 2 * HOUR + MIN);
    expect(await want()).toBe("off");
    // Reconnected: the watch turns nothing on by itself.
    fake.disconnected.clear();
    await watch(T + 3 * HOUR);
    expect(await want()).toBe("off");
    expect((await warnings())[0]!.restarted_at).toBeNull();
    const flipped = await apiJson("/api/growth/tiktok/switch", { method: "POST", body: { business: "dream-wedding", want: "on" }, by: "passcode" });
    expect(flipped.status).toBe(200);
    await watch(Date.now() + MIN);
    expect(await want()).toBe("on");
    expect((await warnings())[0]!.restarted_at).not.toBeNull();
    expect(await alarms()).toEqual([]);
  });

  it("a switch that cannot be read is turned off and said", async () => {
    await put("tiktok_switch:dream-wedding", "{not json");
    await watch();
    expect([await want(), await want("peace-be-still")]).toEqual(["off", "on"]);
    expect((await alarms()).map((a) => a.alarm_key)).toContain("output:tiktok-switch:dream-wedding");
  });

  it("pauses even when the morning line cannot be written, and says it on the next pass", async () => {
    await E.DB.prepare("CREATE TRIGGER tk_no_mail BEFORE INSERT ON morning_sections BEGIN SELECT RAISE(ABORT, 'no'); END").run();
    try {
      await owed({ due: T - 3 * HOUR, state: "failed", post: null, note: "no video" });
      const m = await owed({ due: T + 5 * HOUR, state: "failed", post: null, note: "Buffer refused the post: against the rules" });
      await E.DB.prepare("UPDATE tiktok_loads SET updated_at = ? WHERE id = ?").bind(T, m.id).run();
      await watch();
      expect(await want()).toBe("off");
    } finally {
      await E.DB.prepare("DROP TRIGGER tk_no_mail").run();
    }
    await watch(T + HOUR);
    expect((await lines()).filter((l) => l.includes("TikTok warning"))).toHaveLength(1);
  });

  it("the warning door pauses even while Noelle is off, says nothing until she is on, and counts one notice once", async () => {
    await noelle("paused");
    const send = (body: unknown) => apiJson("/api/alarms/tiktok-warning", { method: "POST", body });
    expect((await send({ business: "dream-wedding", note: "TikTok sent a notice" })).status).toBe(201);
    expect((await send({ business: "dream-wedding", note: "TikTok sent a notice" })).status).toBe(201);
    expect([await want(), await want("peace-be-still")]).toEqual(["off", "on"]);
    expect([await warnings().then((w) => w.length), await alarms(), await lines()]).toEqual([1, [], []]);
    await noelle("run");
    await watch(Date.now() + MIN);
    expect(await lines()).toHaveLength(1);
    expect((await send({ business: "no-such-app", note: "x" })).status).toBe(400);
    expect((await send({ business: "dream-wedding", note: "  " })).status).toBe(400);
    const open = await api("/api/alarms/tiktok-warning", { method: "POST", body: { business: "peace-be-still", note: "x" }, headers: { cookie: "boss_session=forged" } });
    expect(open.status).toBe(401);
    expect(await want("peace-be-still")).toBe("on");
  });
});
