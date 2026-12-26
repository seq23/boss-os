/** Simone's publish_post in the Worker. Every name, id and word here is invented. */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { claimSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { publishHash } from "../../src/worker/boss/agents/gatedPublish";
import { apiJson } from "./helpers";

const BIZ = "keepmyproof";
const TEXT = "A short invented note about keeping your receipts where you can find them again.";
let call: { id: string; lease: number };

const KEY = "invented-value-9f3b2c7a1d";

async function publish(args: Record<string, unknown> = {}, gate?: unknown) {
  await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_tool_steps', 0) WHERE id = ?`).bind(call.id).run();
  return simoneTool({ ...env, INVENTED_API_KEY: KEY } as typeof env, { id: call.id, lease: call.lease, tool: "publish_post",
    task: JSON.stringify({ business: BIZ, channel: "linkedin", text: TEXT, ...args }), gate }) as Promise<any>;
}

/** What the Mac broker sends back after the gates, about exactly these words. */
async function passed(over: Record<string, unknown> = {}, text = TEXT) {
  return { sha256: await publishHash("linkedin", BIZ, text), verdict: "PASS", first: false, ...over };
}

const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
const approvals = () => count(`SELECT COUNT(*) n FROM approvals WHERE kind = 'social_post'`);
const postedRows = () => count(`SELECT COUNT(*) n FROM audit_log WHERE entity_type = 'social_post' AND action = 'posted'`);
const decide = (status: string) => env.DB.prepare(`UPDATE approvals SET status = ? WHERE kind = 'social_post'`).bind(status).run();

describe("Simone's publish_post", () => {
  beforeEach(async () => {
    await apiJson("/api/intake/simone", { method: "POST", body: { text: "post the new note on LinkedIn" } });
    call = (await claimSimone(env))!;
  });

  it("posts nothing without the Mac's gate answer, and hands the broker the exact words to check", async () => {
    const out = await publish();
    expect(out).toMatchObject({ ok: false, code: "GATES_NEEDED", check: { business: { key: BIZ, brain: BIZ }, channel: "linkedin", text: TEXT } });
    expect(out.check.sha256).toBe(await publishHash("linkedin", BIZ, TEXT));
    expect(out.check.business.buyer).toBeTruthy();
    expect(await postedRows()).toBe(0);
  });

  it("refuses Reddit, a channel with no sender, and a business that is not on the map, not live or not judgeable", async () => {
    expect((await publish({ channel: "reddit" })).code).toBe("REDDIT_IS_HERS");
    expect((await publish({ channel: "pinterest" })).code).toBe("NO_SENDER");
    expect((await publish({ business: "nobody-here" })).code).toBe("BUSINESS_NOT_ON_MAP");
    expect((await publish({ business: "brokerage" })).code).toBe("BUSINESS_NOT_LIVE");
    // West Peek: the map names no buyer, so no post for it can be judged or sent today.
    expect((await publish({ business: "west-peek" })).code).toBe("GATES_CANNOT_RUN");
    expect((await publish({ business: "west-peek-ventures" })).code).toBe("GATES_CANNOT_RUN");
  });

  it("refuses words that are too short, too long, unfinished or hold a key, even with a PASS", async () => {
    for (const [text, code] of [
      ["x".repeat(39), "BAD_POST"],
      ["x".repeat(3001), "BAD_POST"],
      ["Here is a note about your receipts, sent after [[task:abcd1234]] was closed.", "HAS_PLACEHOLDER"],
      [`Here is the key for the account, keep it safe: ${KEY}`, "HAS_SECRET"],
    ]) {
      expect((await publish({ text }, await passed({}, text))).code, code).toBe(code);
    }
    for (const text of ["y".repeat(40), "y".repeat(3000)]) expect((await publish({ text })).code).toBe("GATES_NEEDED");
  });

  it("stays unposted on a failed, unknown or mismatched gate answer", async () => {
    for (const over of [{ verdict: "FAIL", why: "buyer gate" }, { verdict: "UNKNOWN" }, { verdict: undefined }, { sha256: "0".repeat(64) }]) {
      const out = await publish({}, await passed({ urn: "urn:li:share:1", ...over }));
      expect(out.code, JSON.stringify(over)).toBe("GATES_NOT_PASSED");
    }
    expect(await postedRows()).toBe(0);
  });

  it("holds the first post of a kind for her yes, raising it once; an unknown history counts as first", async () => {
    const out = await publish({}, await passed({ first: true, urn: "urn:li:share:1" }));
    expect(out).toMatchObject({ ok: false, code: "FIRST_POST_WAITS", raised: true, preview: { text: TEXT } });
    const again = await publish({}, await passed({ first: undefined }));
    expect(again).toMatchObject({ code: "FIRST_POST_WAITS", raised: false, approval_id: out.approval_id });
    expect(await approvals()).toBe(1);
    expect(await postedRows()).toBe(0);

    await decide("rejected");
    expect((await publish({}, await passed({ first: true }))).code).toBe("SHE_SAID_NO");
  });

  it("after her yes posts the approved words once, records it, and no longer offers them", async () => {
    await publish({}, await passed({ first: true }));
    await decide("approved");

    const asked = await publish({ text: "" });
    expect(asked).toMatchObject({ code: "GATES_NEEDED", check: { text: TEXT } });
    expect(await publish({ text: "" }, await passed({ first: true }))).toMatchObject({ ok: false, code: "POST_NOW", business: BIZ });
    expect(await postedRows()).toBe(0);

    const done = await publish({ text: "" }, await passed({ first: true, urn: "urn:li:share:7" }));
    expect(done).toMatchObject({ ok: true, code: "POSTED", url: "https://www.linkedin.com/feed/update/urn:li:share:7/" });
    expect(await postedRows()).toBe(1);
    expect((await publish({ text: "" })).code).toBe("NOTHING_APPROVED");
  });

  it("goes without her once one of its kind has posted", async () => {
    expect((await publish({}, await passed())).code).toBe("POST_NOW");
    expect(await approvals()).toBe(0);
  });

  it("refuses a run that no message of hers asked for", async () => {
    await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.source', 'schedule') WHERE id = ?`).bind(call.id).run();
    expect((await publish({}, await passed({ urn: "urn:li:share:1" }))).code).toBe("SEND_NOT_AUTHORIZED");
    expect(await postedRows()).toBe(0);
  });
});
