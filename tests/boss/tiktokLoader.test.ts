/**
 * The TikTok loader and switch (growth/tiktokLoader.ts) through the real routes, against a fake Buffer.
 * Each case is a way a video could go out twice, go out while off, or an "off" could be a lie.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import { tiktokTick } from "../../src/worker/boss/growth/tiktokLoader";
import { takeSnapshot } from "../../src/worker/boss/routes/vault";
import MAP from "../../src/shared/boss/growth/tiktokAccounts.json";
import { all, apiJson, row, stubFetch, uid } from "./helpers";
import { askToBrowse } from "../../scripts/ops/lib/tiktok-browse.mjs";

const E = env as any;
const accounts = MAP.accounts as any[];
const dw = accounts.find((a) => a.business === "dream-wedding")!;
const dw2 = accounts.filter((a) => a.business === "dream-wedding")[1]!;
const saved = [structuredClone(dw), structuredClone(dw2)];
const HOUR = 3600_000;

interface Post { id: string; channelId: string; text: string; status: string; dueAt: string; createdAt: string; tiktok: any }
let posts: Post[] = [];
let calls: string[] = [];
let fake = { loseCreate: false, listDown: false, deleteFails: false, onCreate: async () => {} };
let restore = () => {};

async function buffer(req: Request): Promise<Response> {
  if (req.url.startsWith("https://uploads.buffer.com/")) { calls.push("upload"); return Response.json({ id: "asset1", status: "ready" }, { status: 201 }); }
  if (req.url !== "https://api.buffer.com/" && req.url !== "https://api.buffer.com") return new Response("unexpected", { status: 599 });
  const { query, variables } = (await req.json()) as { query: string; variables: any };
  const data = (d: unknown) => Response.json({ data: d });
  if (query.includes("account {")) return data({ account: { organizations: [{ id: "org1" }] } });
  if (query.includes("channels(")) return data({ channels: [{ id: "ch-1", service: "tiktok", name: "one" }, { id: "ch-2", service: "tiktok", name: "two" }] });
  if (query.includes("createPost(")) {
    calls.push("create");
    const i = variables.input;
    const post = { id: `p${posts.length + 1}`, channelId: i.channelId, text: i.text, status: "scheduled", dueAt: i.dueAt, createdAt: new Date().toISOString(), tiktok: i.metadata.tiktok };
    posts.push(post);
    await fake.onCreate();
    if (fake.loseCreate) throw new Error("the connection dropped");
    return data({ createPost: { __typename: "PostActionSuccess", post: { id: post.id } } });
  }
  if (query.includes("deletePost(")) {
    calls.push("delete");
    if (fake.deleteFails) return data({ deletePost: { __typename: "VoidMutationError", message: "no" } });
    posts = posts.filter((p) => p.id !== variables.input.id);
    return data({ deletePost: { __typename: "DeletePostSuccess", id: variables.input.id } });
  }
  if (query.includes("posts(")) {
    calls.push("list");
    if (fake.listDown) return new Response("down", { status: 503 });
    const f = variables.input.filter;
    return data({ posts: { edges: posts.filter((p) => f.channelIds.includes(p.channelId) && f.status.includes(p.status)).map((node) => ({ node })), pageInfo: { hasNextPage: false, endCursor: null } } });
  }
  return data({ post: posts.find((p) => p.id === variables.input.id) ?? null });
}

const record = (over: Record<string, unknown> = {}) => ({
  account: dw.code, script: "DW-001", format: "hand-and-chat", madeWithAi: true,
  dueAt: new Date(Date.now() + 5 * HOUR).toISOString(), caption: "We make Dream Wedding.\nA calmer seating chart.\nMade with AI", ...over,
});

async function send(rec: unknown, video = "video-one", by: "passcode" | "job_key" = "job_key") {
  const token = uid("ses");
  await env.SESSIONS.put(`session:${token}`, JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(E), by }));
  const form = new FormData();
  form.set("file", new File([video], "v.mp4", { type: "video/mp4" }));
  form.set("record", JSON.stringify(rec));
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request("https://boss.test/api/growth/tiktok/load", { method: "POST", headers: { cookie: `boss_session=${token}` }, body: form }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as any };
}

const flip = (want: "on" | "off", by: "passcode" | "job_key" = "passcode", business = "dream-wedding") =>
  apiJson("/api/growth/tiktok/switch", { method: "POST", body: { business, want }, by });
const put = (key: string, value: string) => E.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,?)").bind(key, value, Date.now()).run();
const ledger = () => all<any>("SELECT account, state, buffer_id FROM tiktok_loads");

beforeEach(async () => {
  posts = []; calls = []; fake = { loseCreate: false, listDown: false, deleteFails: false, onCreate: async () => {} };
  E.BUFFER_TIKTOK_KEYS = JSON.stringify({ "tt-buffer-test": "key" });
  Object.assign(dw, { state: "live", posting: "no posts", bufferAccount: "tt-buffer-test", channelId: "ch-1", hold: null });
  Object.assign(dw2, { state: "live", posting: "no posts", bufferAccount: "tt-buffer-test", channelId: "ch-2", hold: null });
  await put(`tiktok_browsed:${dw.code}`, "1");
  await put(`tiktok_browsed:${dw2.code}`, "1");
  restore = stubFetch(buffer);
});
afterEach(() => { restore(); Object.assign(dw, saved[0]); Object.assign(dw2, saved[1]); delete E.BUFFER_TIKTOK_KEYS; });

describe("a video goes to one account, once", () => {
  beforeEach(async () => { await flip("on"); });

  it("schedules it with TikTok's own labels and records it", async () => {
    const r = await send(record());
    expect(r.body.data).toMatchObject({ result: "scheduled", bufferId: "p1" });
    expect(posts[0]!.tiktok).toEqual({ isBrandOrganic: true, isAiGenerated: true });
    expect(await ledger()).toEqual([{ account: dw.code, state: "scheduled", buffer_id: "p1" }]);
  });

  it("loads nothing for an account whose Buffer key is not set", async () => {
    delete E.BUFFER_TIKTOK_KEYS;
    const r = await send(record());
    expect(r.body.error).toContain("no Buffer key");
    expect(posts).toHaveLength(0);
  });

  it("does not post the same video twice, and never to a second account", async () => {
    await send(record());
    expect((await send(record())).body.data.result).toBe("already");
    const other = await send(record({ account: dw2.code, script: "DW-002" }));
    expect(other.status).toBe(409);
    expect(other.body.error).toContain(dw.code);
    expect(posts).toHaveLength(1);
  });

  it("keeps the ledger through a restore of a copy taken before the load", async () => {
    const snap = await takeSnapshot(env as any, "before-load");
    await send(record());
    const done = await apiJson<any>("/api/vault/restore", { method: "POST", body: { snapshot_id: snap.id, mode: "replace", confirm: "REPLACE" } });
    expect(done.body.data.status).toBe("applied");
    expect(await ledger()).toEqual([expect.objectContaining({ account: dw.code, state: "scheduled" })]);
  });

  it("looks in Buffer after a lost answer instead of sending again", async () => {
    fake.loseCreate = true;
    expect((await send(record())).status).toBe(503);
    expect((await ledger())[0].state).toBe("unknown");
    fake.loseCreate = false;
    expect((await send(record())).body.data).toMatchObject({ result: "already", bufferId: "p1" });
    expect(posts).toHaveLength(1);
  });

  it("does the same after a crash that left the row only reserved", async () => {
    await send(record());
    await E.DB.prepare("UPDATE tiktok_loads SET state = 'reserved', buffer_id = NULL, updated_at = ?").bind(Date.now() - HOUR).run();
    expect((await send(record())).body.data).toMatchObject({ result: "already", bufferId: "p1" });
    expect(posts).toHaveLength(1);
  });

  it("stays unknown, and sends nothing, when Buffer cannot be read back", async () => {
    fake.loseCreate = true;
    await send(record());
    fake.loseCreate = false;
    fake.listDown = true;
    expect((await send(record())).status).toBe(503);
    expect(posts).toHaveLength(1);
  });

  it("takes the post back when the switch goes off while Buffer is taking it", async () => {
    fake.onCreate = async () => { await put("tiktok_switch:dream-wedding", JSON.stringify({ want: "off", since: Date.now(), state: "off" })); };
    const r = await send(record());
    expect(r.status).toBe(409);
    expect(posts).toHaveLength(0);
    expect((await ledger())[0].state).toBe("deleted");
  });
});

describe("what is refused before Buffer is touched", () => {
  it("refuses when the switch row is missing, unreadable or off", async () => {
    expect((await send(record())).body.error).toContain("off");
    await put("tiktok_switch:dream-wedding", "not json");
    expect((await send(record())).status).toBe(409);
    await flip("off");
    calls = [];
    expect((await send(record())).status).toBe(409);
    expect(calls).toEqual([]);
  });

  it.each([
    ["no ownership line", { caption: "A calmer seating chart.\nMade with AI" }, "must start with"],
    ["no AI line", { caption: "We make Dream Wedding.\nA calmer seating chart." }, "Made with AI"],
    ["no AI answer", { madeWithAi: undefined }, "made with AI"],
    ["a new format", { format: "talking-head" }, "not approved"],
    ["too far ahead", { dueAt: new Date(Date.now() + 72 * HOUR).toISOString() }, "48 hours"],
    ["an account that is not on the map", { account: "NOPE" }, "not on the account map"],
  ])("refuses %s", async (_name, over, says) => {
    await flip("on");
    const r = await send(record(over));
    expect(r.status).toBe(409);
    expect(r.body.error).toContain(says);
    expect(calls).toEqual([]);
  });

  it("records the ask for a new format and refuses a held or unbrowsed account", async () => {
    await flip("on");
    await send(record({ format: "talking-head" }));
    expect(await row("SELECT 1 AS n FROM settings WHERE key = 'tiktok_ask:dream-wedding:talking-head'")).toBeTruthy();
    dw.hold = "waiting on TikTok";
    expect((await send(record())).body.error).toContain("held");
    dw.hold = null;
    await E.DB.prepare("DELETE FROM settings WHERE key = ?").bind(`tiktok_browsed:${dw.code}`).run();
    expect((await send(record())).body.error).toContain("browsing");
    expect(calls).toEqual([]);
  });

  it("reserves a hand-posted video so it can never be scheduled elsewhere", async () => {
    await flip("on");
    expect((await send(record({ manual: true, dueAt: undefined }))).body.data.result).toBe("manual");
    expect((await send(record({ account: dw2.code, script: "DW-009" }))).status).toBe(409);
    expect(calls).toEqual([]);
  });
});

describe("off means nothing leaves", () => {
  beforeEach(async () => { await flip("on"); await send(record()); });

  it("empties the queue and reads it back before saying off", async () => {
    const r = await flip("off", "job_key");
    expect(r.body.data["dream-wedding"]).toMatchObject({ want: "off", state: "off", left: 0 });
    expect(posts).toHaveLength(0);
    expect((await ledger())[0].state).toBe("deleted");
    // The same video may go again to the same account once it is on.
    await flip("on");
    expect((await send(record())).body.data.result).toBe("scheduled");
  });

  it("does not say off when a delete fails, alerts once, and finishes on a later tick", async () => {
    fake.deleteFails = true;
    expect((await flip("off")).body.data["dream-wedding"]).toMatchObject({ state: "turning_off", left: 1 });
    const cards = () => all("SELECT id FROM alert_cards WHERE kind = 'tiktok-queue'");
    await tiktokTick(E, Date.now() + 11 * 60_000);
    await E.DB.prepare("UPDATE alert_cards SET closed_at = ? WHERE kind = 'tiktok-queue'").bind(Date.now()).run(); // she closed the card: the same switch never rings again
    await tiktokTick(E, Date.now() + 12 * 60_000);
    expect(await cards()).toHaveLength(1);
    fake.deleteFails = false;
    await tiktokTick(E, Date.now() + 13 * 60_000);
    expect(JSON.parse((await row<any>("SELECT value FROM settings WHERE key = 'tiktok_switch:dream-wedding'"))!.value).state).toBe("off");
  });

  it("says it could not check when Buffer cannot be read or the key is gone", async () => {
    fake.listDown = true;
    expect((await flip("off")).body.data["dream-wedding"].state).toBe("could_not_check");
    fake.listDown = false;
    delete E.BUFFER_TIKTOK_KEYS;
    expect((await flip("off")).body.data["dream-wedding"].state).toBe("could_not_check");
  });

  it("turns a business off and empties it when everything is stopped", async () => {
    await put("owner_operating_stop", "stopped");
    await tiktokTick(E);
    expect(posts).toHaveLength(0);
    expect(JSON.parse((await row<any>("SELECT value FROM settings WHERE key = 'tiktok_switch:dream-wedding'"))!.value).want).toBe("off");
  });
});

describe("only her sign-in turns on, approves or marks browsed", () => {
  it("refuses a job on all three, and the settings door on any tiktok key", async () => {
    expect((await flip("on", "job_key")).status).toBe(403);
    for (const [path, body] of [["yes", { business: "dream-wedding", format: "talking-head" }], ["browsed", { account: dw.code }]] as const) {
      expect((await apiJson(`/api/growth/tiktok/${path}`, { method: "POST", body, by: "job_key" })).status).toBe(403);
    }
    const viaSettings = await apiJson("/api/system/settings/tiktok_switch:dream-wedding", { method: "PUT", body: { value: '{"want":"on"}' } });
    expect(viaSettings.status).toBe(400);
    expect(await row("SELECT 1 AS n FROM settings WHERE key = 'tiktok_switch:dream-wedding'")).toBeFalsy();
  });

  it("touches nothing on a tick while no switch was ever set", async () => {
    for (const a of [dw, dw2]) a.channelId = null;
    await tiktokTick(E);
    expect(calls).toEqual([]);
  });
});

describe("the browsing ask for a new account", () => {
  it("is asked for until one email was accepted, then never again", async () => {
    await flip("on");
    await E.DB.prepare("DELETE FROM settings WHERE key = ?").bind(`tiktok_browsed:${dw.code}`).run();
    const ask = async () => (await send(record())).body.ask;
    const mark = (account: string) => apiJson("/api/growth/tiktok/browse-asked", { method: "POST", body: { account }, by: "job_key" });
    const sent: string[] = [];
    let down = true;
    const mail = async (who: string, msg: any) => {
      sent.push(`${who}: ${msg.owner.act}`);
      return down ? { ok: false, error: "503" } : { ok: true };
    };
    const first = await ask();
    expect(first).toMatchObject({ account: dw.code, business: "dream-wedding" });
    await askToBrowse(first, { mark, send: mail, to: "owner@example.com" });
    expect(await ask()).toEqual(first);
    down = false;
    await askToBrowse(first, { mark, send: mail, to: "owner@example.com" });
    expect(await ask()).toBeUndefined();
    expect(sent.at(-1)).toContain(`Noelle: Open ${dw.code}'s profile in Multilogin`);
    expect(calls).toEqual([]);
  });

  it("says to browse in Spanish for a Spanish account, and names no internal business key", async () => {
    const said: string[] = [];
    const mail = async (_who: string, msg: any) => {
      said.push(`${msg.text} ${msg.owner.act}`);
      return { ok: false };
    };
    for (const language of ["en", "es"]) {
      await askToBrowse({ account: "X1", business: "dream-wedding", language, topic: "wedding planning" }, { mark: () => {}, send: mail, to: "owner@example.com" });
    }
    expect(said[0]).not.toContain("in Spanish");
    expect(said[1]).toContain("browse wedding planning in Spanish for 2 to 3 minutes");
    expect(said.join(" ")).not.toContain("dream-wedding");
  });
});
