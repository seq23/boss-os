/**
 * The TikTok loader's failures found on review (2 Jan 2027), each a way a video went out twice, went out while
 * "off", or reached the wrong channel. Every case expects the safe behaviour.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { load, tiktokTick, turnOff, turnOn, businesses } from "../../src/worker/boss/growth/tiktokLoader";
import { takeSnapshot } from "../../src/worker/boss/routes/vault";
import MAP from "../../src/shared/boss/growth/tiktokAccounts.json";
import { all, apiJson, row } from "./helpers";

const E = env as any;
const accounts = MAP.accounts as any[];
const dw = accounts.find((a) => a.business === "dream-wedding")!;
const saved = structuredClone(dw);
let posts: any[] = [];
let calls: string[] = [];
let fake: any;

const buffer = async (url: string, init?: any): Promise<Response> => {
  if (url.startsWith("https://uploads.")) { calls.push("upload"); return Response.json({ id: "asset1", status: "ready" }, { status: 201 }); }
  const { query, variables } = JSON.parse(init.body);
  const data = (d: unknown) => Response.json({ data: d });
  if (query.includes("account {")) return data({ account: { organizations: [{ id: "org1" }] } });
  if (query.includes("channels(")) return data({ channels: fake.channels });
  if (query.includes("createPost(")) {
    calls.push("create");
    const hook = fake.beforeCreate; fake.beforeCreate = null;
    if (hook) await hook();
    const i = variables.input;
    const post = { id: `p${posts.length + 1}`, channelId: i.channelId, text: fake.text(i.text), status: "scheduled", dueAt: i.dueAt, createdAt: new Date().toISOString(), hidden: fake.hide };
    posts.push(post);
    if (fake.lose) throw new Error("timeout");
    if (fake.typed) return data({ createPost: { __typename: fake.typed, message: "upstream timed out" } });
    return data({ createPost: { __typename: "PostActionSuccess", post: { id: post.id } } });
  }
  if (query.includes("deletePost(")) { calls.push("delete"); posts = posts.filter((p) => p.id !== variables.input.id); return data({ deletePost: { __typename: "DeletePostSuccess", id: variables.input.id } }); }
  if (query.includes("posts(")) {
    calls.push("list");
    const f = variables.input.filter;
    return data({ posts: { edges: posts.filter((p) => !p.hidden && f.channelIds.includes(p.channelId) && f.status.includes(p.status)).map((node) => ({ node })), pageInfo: { hasNextPage: false, endCursor: null } } });
  }
  return data({ post: posts.find((p) => p.id === variables.input.id) ?? null });
};
const rec = (over: any = {}) => ({ account: dw.code, script: "DW-001", format: "hand-and-chat", madeWithAi: true, dueAt: new Date(Date.now() + 5 * 3600_000).toISOString(), caption: "We make Dream Wedding.\nA calmer seating chart.\nMade with AI", ...over });
const bytes = (s = "video-one") => new TextEncoder().encode(s).buffer as ArrayBuffer;
const put = (key: string, value: string) => E.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,?)").bind(key, value, Date.now()).run();

beforeEach(async () => {
  posts = []; calls = [];
  fake = { lose: false, hide: false, typed: null, text: (t: string) => t, beforeCreate: null, channels: [{ id: "ch-1", service: "tiktok", name: "one" }] };
});
afterEach(() => { Object.assign(dw, saved); delete E.BUFFER_TIKTOK_KEYS; });

describe("findings", () => {
  beforeEach(async () => {
    E.BUFFER_TIKTOK_KEYS = JSON.stringify({ "tt-buffer-test": "key" });
    Object.assign(dw, { state: "live", posting: "no posts", bufferAccount: "tt-buffer-test", channelId: "ch-1", hold: null });
    await put(`tiktok_browsed:${dw.code}`, "1");
    await turnOn(E, "dream-wedding");
  });

  it("A: a timeout retried at once, Buffer not listing the post yet, creates one post", async () => {
    fake.lose = true; fake.hide = true;
    expect((await load(E, rec(), bytes(), Date.now(), buffer)).result).toBe("unknown");
    fake.lose = false;
    const again = await load(E, rec(), bytes(), Date.now(), buffer);
    expect(again.result).toBe("unknown");
    expect(posts).toHaveLength(1);
  });

  it("B: a second run while a slow first run is still creating makes one post", async () => {
    let second: any;
    fake.beforeCreate = async () => {
      second = await load(E, rec(), bytes(), Date.now(), buffer);
      await tiktokTick(E, Date.now(), buffer);
    };
    await load(E, rec(), bytes(), Date.now() - 125_000, buffer);
    // The row is stamped when it is reserved, so a slow upload never makes a running create look abandoned.
    expect(second.why).toContain("being loaded right now");
    expect(await all("SELECT id FROM alert_cards WHERE kind = 'tiktok-lost'")).toEqual([]);
    expect(posts).toHaveLength(1);
  });

  it("B control: a second run during a fast first run is held", async () => {
    let second: any;
    fake.beforeCreate = async () => { second = await load(E, rec(), bytes(), Date.now(), buffer); };
    await load(E, rec(), bytes(), Date.now(), buffer);
    expect(second.result).toBe("unknown");
    expect(posts).toHaveLength(1);
  });

  it("C: off is not said, or is later made true, while a create's answer is unknown", async () => {
    fake.lose = true; fake.hide = true;
    await load(E, rec(), bytes(), Date.now(), buffer);
    const s = await turnOff(E, "dream-wedding", Date.now(), buffer);
    expect(s.says).toBe("turning off, 1 still queued");
    posts[0].hidden = false;
    await tiktokTick(E, Date.now() + 5 * 60_000, buffer);
    await tiktokTick(E, Date.now() + 60 * 60_000, buffer);
    expect(posts).toHaveLength(0);
  });

  it("C2: off during a slow create is not said to be off", async () => {
    let s: any;
    fake.beforeCreate = async () => { s = await turnOff(E, "dream-wedding", Date.now(), buffer); };
    fake.lose = true;
    await load(E, rec(), bytes(), Date.now() - 125_000, buffer);
    expect(s.state).toBe("turning_off");
    await tiktokTick(E, Date.now() + 5 * 60_000, buffer);
    expect(posts).toHaveLength(0);
  });

  it("D: with no channel id on file, another person's or brand's channel is refused", async () => {
    dw.channelId = null;
    fake.channels = [{ id: "ch-9", service: "tiktok", name: "a_completely_different_brand" }];
    const r = await load(E, rec(), bytes(), Date.now(), buffer);
    expect(r.why).toContain("no TikTok channel id on file");
    expect(posts).toHaveLength(0);
  });

  it("E: a lost answer whose text Buffer stored slightly differently is not sent again", async () => {
    fake.lose = true; fake.text = (t: string) => t.replace(/\n/g, "\r\n");
    await load(E, rec(), bytes(), Date.now(), buffer);
    fake.lose = false;
    await load(E, rec(), bytes(), Date.now(), buffer);
    expect(posts).toHaveLength(1);
  });

  it("F: a RestProxyError after Buffer took it is looked up before sending again", async () => {
    fake.typed = "RestProxyError";
    await load(E, rec(), bytes(), Date.now(), buffer);
    fake.typed = null;
    await load(E, rec(), bytes(), Date.now(), buffer);
    expect(posts).toHaveLength(1);
  });

  it("G: the same script number in another case, re-encoded, is the same script", async () => {
    await load(E, rec(), bytes(), Date.now(), buffer);
    await load(E, rec({ script: "dw-001" }), bytes("re-encoded"), Date.now(), buffer);
    expect(posts).toHaveLength(1);
  });

  it("no Buffer call follows a redirect", async () => {
    const seen: unknown[] = [];
    await load(E, rec(), bytes(), Date.now(), (u: string, i?: any) => { seen.push(i?.redirect); return buffer(u, i); });
    expect(seen.length).toBeGreaterThan(4);
    expect(seen.filter((r) => r !== "manual")).toEqual([]);
  });

  it("G control: re-encoded with the same script number is refused", async () => {
    await load(E, rec(), bytes(), Date.now(), buffer);
    expect((await load(E, rec(), bytes("re-encoded"), Date.now(), buffer)).result).toBe("refused");
    expect(posts).toHaveLength(1);
  });

  it("H: a job cannot bring an old 'on' back through a restore", async () => {
    const snap = await takeSnapshot(E, "while-on");
    await turnOff(E, "dream-wedding", Date.now(), buffer);
    const done = await apiJson<any>("/api/vault/restore", { method: "POST", body: { snapshot_id: snap.id, mode: "replace", confirm: "REPLACE" }, by: "job_key" } as any);
    const sw = JSON.parse((await row<any>("SELECT value FROM settings WHERE key = 'tiktok_switch:dream-wedding'"))!.value);
    expect(done.body.data.status).toBe("applied");
    expect(sw.want).toBe("off");
  });
});

describe("check 8: the merge as it is", () => {
  it("touches nothing on a tick and refuses every account with no switch", async () => {
    await tiktokTick(E, Date.now(), buffer);
    for (const a of accounts) expect((await load(E, rec({ account: a.code }), bytes(), Date.now(), buffer)).result).toBe("refused");
    expect(calls).toEqual([]);
    expect(await all("SELECT key FROM settings WHERE key LIKE 'tiktok_switch%' OR key LIKE 'tiktok_browsed%'")).toEqual([]);
    expect(await all("SELECT id FROM tiktok_loads")).toEqual([]);
  });
  it("still refuses every account with every switch on, every yes and browsing mark set, and keys present", async () => {
    E.BUFFER_TIKTOK_KEYS = JSON.stringify(Object.fromEntries(accounts.map((a) => [a.bufferAccount, "k"])));
    for (const b of businesses()) { await turnOn(E, b); await put(`tiktok_yes:${b}:hand-and-chat`, "1"); }
    for (const a of accounts) {
      await put(`tiktok_browsed:${a.code}`, "1");
      const owner = (MAP.ownership as any)[a.business];
      expect((await load(E, rec({ account: a.code, caption: `${owner}\nMade with AI` }), bytes(a.code), Date.now(), buffer)).result).toBe("refused");
    }
    expect(calls).toEqual([]);
    expect(accounts.length).toBeGreaterThan(40);
  });
});
