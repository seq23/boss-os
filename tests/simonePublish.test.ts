// Simone's publish_post on the Mac: the gates, the one post, the record and her email. Every name and word is invented.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishLinkedIn, TOKEN_KEY } from "../scripts/ops/noelle-linkedin.mjs";
import { mailOwner, publishGate, publishWithGates, readPostLedger } from "../scripts/ops/lib/simone-publish.mjs";
import { listenForSimoneTools } from "../scripts/ops/lib/simone-tools.mjs";

const TEXT = "A short invented note about keeping your receipts where you can find them again.";
const BRAIN = "## Voice\nPlain.\n\n## Settled decisions\nNone.\n\n## Growth\nOne post a week.\n";
const URN = "urn:li:share:42";
const check = { sha256: "a".repeat(64), business: { key: "keepmyproof", label: "KeepMyProof", brain: "keepmyproof", buyer: "invented" }, channel: "linkedin", text: TEXT };

let dir: string;
let ledger: string;
const book = (posted: unknown[]) => writeFileSync(ledger, JSON.stringify({ posted, held: [] }));
const rows = () => readPostLedger(ledger).posted;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "simone-post-")); ledger = join(dir, "ledger.json"); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the gates on her Mac", () => {
  const pass = async () => ({ verdict: "PASS" });
  const gate = (over: Record<string, unknown> = {}, on: object = check) =>
    publishGate(on, { gates: pass, brain: async () => BRAIN, ledger, bank: join(dir, "bank.json"), ...over });

  it("says PASS and first until one of this business's posts has an id", async () => {
    expect(await gate()).toMatchObject({ sha256: check.sha256, verdict: "PASS", first: true });
    book([{ id: "x", business: "keepmyproof", urn: null }, { id: "y", business: "a-player-mode", urn: URN }]);
    expect((await gate()).first).toBe(true);
    book([{ id: "x", business: "keepmyproof", urn: URN }]);
    expect((await gate()).first).toBe(false);
    // An older entry names no business; the post bank says whose it was.
    writeFileSync(join(dir, "bank.json"), JSON.stringify({ posts: [{ id: "old", business: "keepmyproof" }] }));
    book([{ id: "old", urn: URN }]);
    expect((await gate()).first).toBe(false);
  });

  it("never passes on a brain, record or gate that cannot be read, or a gate that did not pass", async () => {
    expect((await gate({ brain: async () => null })).verdict).toBe("UNKNOWN");
    expect((await gate({ brain: async () => "## Voice\nPlain.\n" })).verdict).toBe("UNKNOWN");
    expect((await gate({ gates: async () => { throw new Error("gates down"); } })).verdict).toBe("UNKNOWN");
    expect((await gate({ gates: async () => ({}) })).verdict).toBe("UNKNOWN");
    expect((await gate({ gates: async () => ({ verdict: "HELD", why: "the buyer would scroll past" }) }))).toMatchObject({ verdict: "HELD", why: "the buyer would scroll past" });
    expect((await gate({}, { ...check, channel: "pinterest" })).verdict).toBe("HELD");
    writeFileSync(ledger, "{ not json");
    expect((await gate()).verdict).toBe("UNKNOWN");
    writeFileSync(ledger, "{}");
    expect((await gate()).verdict).toBe("UNKNOWN");
  });
});

describe("posting once, recording it and telling her", () => {
  const answer = { sha256: check.sha256, verdict: "PASS", first: false };
  function setup(replies: Record<string, unknown>[] = [{ ok: false, code: "POST_NOW" }, { ok: true, code: "POSTED" }], post: any = async () => ({ urn: URN })) {
    const asked: any[] = [];
    const request = vi.fn(async (input: any) => { asked.push(input); return replies[asked.length - 1] as any; });
    const posted = vi.fn(post);
    const mail = vi.fn(async (_note: { subject: string; text: string }) => true);
    const go = () => publishWithGates(check, { request, ledger, gate: async () => answer, post: posted, mail });
    return { go, asked, posted, mail };
  }

  it("claims the words before posting, then records the id and emails her the link and the pull-back", async () => {
    let claimed: unknown[] = [];
    const s = setup(undefined, async () => { claimed = rows(); return { urn: URN }; });
    const out = await s.go();
    expect(claimed).toEqual([expect.objectContaining({ id: `simone:${check.sha256}`, business: "keepmyproof", urn: null })]);
    expect(out).toMatchObject({ ok: true, url: `https://www.linkedin.com/feed/update/${URN}/`, recorded: true, emailed: true });
    expect(rows()).toEqual([expect.objectContaining({ urn: URN })]);
    expect(s.asked[1]).toEqual({ gate: { ...answer, urn: URN } });
    expect(s.mail.mock.calls[0]![0].text).toContain(URN);
    expect(s.mail.mock.calls[0]![0].text).toContain("Delete post");
    expect(await setup().go()).toMatchObject({ ok: false, code: "ALREADY_POSTED" });
  });

  it("posts nothing unless Boss OS says POST_NOW, and emails a first post only when it is newly raised", async () => {
    const no = setup([{ ok: false, code: "GATES_NOT_PASSED" }]);
    expect(await no.go()).toEqual({ ok: false, code: "GATES_NOT_PASSED" });
    expect(no.posted).not.toHaveBeenCalled();
    expect(no.mail).not.toHaveBeenCalled();
    const held = setup([{ ok: false, code: "FIRST_POST_WAITS", raised: true }]);
    expect(await held.go()).toMatchObject({ code: "FIRST_POST_WAITS", emailed: true });
    expect(held.mail.mock.calls[0]![0].text).toContain(TEXT);
    expect(held.posted).not.toHaveBeenCalled();
    const again = setup([{ ok: false, code: "FIRST_POST_WAITS", raised: false }]);
    await again.go();
    expect(again.mail).not.toHaveBeenCalled();
  });

  it("lets Boss OS's receipt go only when nothing can have left", async () => {
    const released = (s: ReturnType<typeof setup>) => s.asked.filter((a) => a.gate.not_sent === true).length;
    const clear = setup(undefined, async () => ({ code: "LINKEDIN_KEY_REFUSED", why: "401", clear: true }));
    await clear.go();
    expect(released(clear)).toBe(1);

    book([]);
    const unclear = setup(undefined, async () => ({ code: "LINKEDIN_POST_REFUSED", why: "502", clear: false }));
    await unclear.go();
    expect(released(unclear)).toBe(0);

    book([]);
    const lost = setup(undefined, async () => { throw new Error("socket hang up"); });
    await lost.go();
    expect(released(lost)).toBe(0);

    writeFileSync(ledger, "{ not json");
    const broken = setup();
    await broken.go();
    expect(released(broken)).toBe(1);
  });

  it("keeps the claim when the post may have left, drops it when nothing can have, and posts nothing over a broken record", async () => {
    const lost = setup(undefined, async () => { throw new Error("socket hang up"); });
    expect(await lost.go()).toMatchObject({ ok: false, code: "POST_UNCLEAR" });
    expect(rows()).toHaveLength(1);
    expect((await setup().go()).code).toBe("ALREADY_POSTED");

    book([]);
    expect(await setup(undefined, async () => ({ code: "LINKEDIN_POST_REFUSED", why: "500", clear: false })).go()).toMatchObject({ ok: false, code: "LINKEDIN_POST_REFUSED" });
    expect(rows()).toHaveLength(1);

    book([]);
    expect(await setup(undefined, async () => ({ code: "LINKEDIN_KEY_REFUSED", why: "401", clear: true })).go()).toMatchObject({ ok: false, code: "LINKEDIN_KEY_REFUSED" });
    expect(rows()).toHaveLength(0);

    writeFileSync(ledger, "{ not json");
    const broken = setup();
    expect((await broken.go()).code).toBe("LEDGER_UNREADABLE");
    expect(broken.posted).not.toHaveBeenCalled();
    expect(readFileSync(ledger, "utf8")).toBe("{ not json");
  });

  it("emails as Noelle, and says Noelle posted it, when the post is hers", async () => {
    const mail = vi.fn(async (_note: any, _deps: any) => true);
    const run = (replies: Record<string, unknown>[]) => {
      let i = 0;
      return publishWithGates(check, { request: async () => replies[i++] as any, ledger, gate: async () => answer, post: async () => ({ urn: URN }), mail, who: "Noelle" });
    };
    await run([{ ok: false, code: "FIRST_POST_WAITS", raised: true }]);
    await run([{ ok: false, code: "POST_NOW" }, { ok: true, code: "POSTED" }]);
    expect(mail.mock.calls[0]![0].act).toContain("then ask Noelle to post it");
    expect(mail.mock.calls[1]![0].why).toContain("Noelle posted this");
    expect(mail.mock.calls.map((c) => c[1].who)).toEqual(["Noelle", "Noelle"]);
    const send = vi.fn(async (_who: string, _message: any) => ({ ok: true }));
    await mailOwner({ subject: "s", text: "t", why: "w" }, { env: { VITEST: "1" }, send, who: "Noelle" });
    expect(send.mock.calls[0]![0]).toBe("Noelle");
  });

  it("says an email left only when the mail service took it", async () => {
    const note = { subject: "s", text: "t", why: "w" };
    vi.stubEnv("BOSS_OS_MAIL_KEY", "invented");
    expect(await mailOwner(note, { env: { VITEST: "1" }, send: async () => ({ ok: true }) })).toBe(true);
    expect(await mailOwner(note, { env: { VITEST: "1" }, send: async () => ({ ok: false }) })).toBe(false);
    expect(await mailOwner(note, { env: { VITEST: "1" }, send: async () => { throw new Error("mail down"); } })).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("the one LinkedIn call", () => {
  const env = { [TOKEN_KEY]: "invented-token" };
  const res = (status: number, urn: string | null = null) => ({ status, ok: status < 300, headers: { get: () => urn }, json: async () => ({ sub: "abc" }) });
  const call = (me: any, post?: any) => publishLinkedIn(TEXT, { env, fetchImpl: (async (url: string) => (url.includes("userinfo") ? me : post)) as any });

  it("calls a refusal clear only when nothing can have been posted", async () => {
    expect(await publishLinkedIn(TEXT, { env: {} })).toMatchObject({ code: "LINKEDIN_KEY_MISSING", clear: true });
    expect(await call(res(401))).toMatchObject({ code: "LINKEDIN_KEY_REFUSED", clear: true });
    expect(await call(res(200), res(422))).toMatchObject({ code: "LINKEDIN_POST_REFUSED", clear: true });
    expect(await call(res(200), res(502))).toMatchObject({ code: "LINKEDIN_POST_REFUSED", clear: false });
    expect(await call(res(200), res(201))).toMatchObject({ code: "LINKEDIN_POST_REFUSED", clear: false });
    expect(await call(res(200), res(201, URN))).toEqual({ urn: URN });
  });
});

describe("the broker", () => {
  it("runs the Mac half for publish_post and never hands Simone the check", async () => {
    const socket = join(dir, "tool.sock");
    const call = { id: "run-post", lease: 1, constraints: [], message: { body: "post it", context: "" } };
    const publish = vi.fn(async () => ({ ok: true, url: "u", check }));
    let reply: any = { ok: false, code: "GATES_NEEDED", check };
    const broker = await listenForSimoneTools(socket, call, async () => ({ ...reply }), () => false, undefined, { publish });
    const tool = () => new Promise<any>((resolve, reject) => {
      const client = connect(socket);
      let out = "";
      client.setEncoding("utf8");
      client.on("data", (chunk) => { out += chunk; });
      client.on("end", () => resolve(JSON.parse(out)));
      client.on("error", reject);
      client.end(JSON.stringify({ tool: "publish_post", task: "{}" }));
    });
    try {
      expect(await tool()).toEqual({ ok: true, url: "u" });
      expect(publish).toHaveBeenCalledWith(check, expect.objectContaining({ request: expect.any(Function) }));
      reply = { ok: false, code: "REDDIT_IS_HERS", check };
      expect(await tool()).toEqual({ ok: false, code: "REDDIT_IS_HERS" });
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      await broker.close();
    }
  });
});
