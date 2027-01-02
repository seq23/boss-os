/** Noelle's social post through the same gated publish as Simone's. Every name, id and word here is invented. */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { noellePublishTool } from "../../src/worker/boss/agents/noellePublish";
import { publishHash, publishPost } from "../../src/worker/boss/agents/gatedPublish";
import { handleRequest } from "../../src/worker/index";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";

const BIZ = "keepmyproof";
const TEXT = "A short invented note about keeping your receipts where you can find them again.";
const WORDS = { business: BIZ, channel: "linkedin", text: TEXT };
const RUN = "noelle-test-1";
const TOKEN = `olt_${"e7".repeat(32)}`;

/** What noelle.mjs sends back after the gates, about exactly these words. */
async function passed(over: Record<string, unknown> = {}) {
  return { sha256: await publishHash("linkedin", BIZ, TEXT), verdict: "PASS", first: false, ...over };
}

const publish = (args: Record<string, unknown> = {}, gate?: unknown, run: unknown = RUN) =>
  noellePublishTool(env, { run, task: { ...WORDS, ...args }, gate }, Date.now()) as Promise<any>;

const control = (state: string) => setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state }));
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
const approvals = () => count(`SELECT COUNT(*) n FROM approvals WHERE kind = 'social_post'`);
const audited = (actor: string, action: string) =>
  count(`SELECT COUNT(*) n FROM audit_log WHERE entity_type = 'social_post' AND actor = '${actor}' AND action = '${action}'`);
const anyRows = () => count(`SELECT COUNT(*) n FROM audit_log WHERE entity_type = 'social_post'`);
const decide = (status: string) => env.DB.prepare(`UPDATE approvals SET status = ? WHERE kind = 'social_post'`).bind(status).run();

beforeEach(async () => {
  await env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(NOELLE_CONTROL_KEY).run();
});

describe("Noelle's publish", () => {
  it("is refused while she is paused, stopped or her control cannot be read, posting and raising nothing", async () => {
    for (const value of [JSON.stringify({ state: "paused" }), JSON.stringify({ state: "stopped" }), "not json"]) {
      await setSetting(env.DB, NOELLE_CONTROL_KEY, value);
      for (const over of [{ urn: "urn:li:share:1" }, { first: true }]) {
        expect(await publish({}, await passed(over)), value).toEqual({ ok: false, code: "NOELLE_NOT_RUNNING", why: value.includes("paused") ? "NOELLE_PAUSED" : value.includes("stopped") ? "NOELLE_STOPPED" : "NOELLE_SWITCH_MALFORMED" });
      }
    }
    expect(await anyRows()).toBe(0);
    expect(await approvals()).toBe(0);
  });

  it("refuses a request with no run of hers, no arguments or an argument she does not have", async () => {
    await control("run");
    const gate = await passed({ urn: "urn:li:share:1" });
    expect((await publish({}, gate, "simone-1")).code).toBe("NOELLE_RUN_REQUIRED");
    expect((await publish({}, gate, null)).code).toBe("NOELLE_RUN_REQUIRED"); // undefined would take the helper's default
    expect(await noellePublishTool(env, { run: RUN, gate }, Date.now())).toEqual({ ok: false, code: "NOELLE_ARGUMENTS_REQUIRED" });
    expect((await publish({ urn: "urn:li:share:9" }, gate)).code).toBe("NOELLE_ARGUMENTS_UNKNOWN");
    expect(await anyRows()).toBe(0);
  });

  it("posts nothing without a PASS, and holds the first of a kind for her yes under Noelle's name", async () => {
    await control("run");
    expect((await publish()).code).toBe("GATES_NEEDED");
    expect((await publish({}, await passed({ verdict: "UNKNOWN", urn: "urn:li:share:1" }))).code).toBe("GATES_NOT_PASSED");
    const held = await publish({}, await passed({ first: true }));
    expect(held).toMatchObject({ ok: false, code: "FIRST_POST_WAITS", raised: true });
    expect(await approvals()).toBe(1);
    expect(await audited("noelle", "held")).toBe(1);
    expect(await audited("simone", "held")).toBe(0);
  });

  it("after her yes posts the approved words and records them as Noelle's", async () => {
    await control("run");
    await publish({}, await passed({ first: true }));
    await decide("approved");
    const done = await publish({ text: "" }, await passed({ first: true, urn: "urn:li:share:7" }));
    expect(done).toMatchObject({ ok: true, code: "POSTED" });
    expect(await audited("noelle", "posted")).toBe(1);
    expect((await publish({ text: "" })).code).toBe("NOTHING_APPROVED");
  });

  it("shares one ledger with Simone: words Simone posted are not offered to Noelle again", async () => {
    await control("run");
    await publish({}, await passed({ first: true }));
    await decide("approved");
    const gate = await passed({ first: true, urn: "urn:li:share:8" });
    expect((await publishPost(env, { args: { ...WORDS, text: "" }, gate }, Date.now())).code).toBe("POSTED");
    expect(await audited("simone", "posted")).toBe(1);
    expect((await publish({ text: "" })).code).toBe("NOTHING_APPROVED");
  });

  it("is reached only with the machine token", async () => {
    await control("run");
    await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
    const post = async (auth: string | null) => handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/growth/noelle/publish", {
      method: "POST", headers: { ...(auth ? { authorization: auth } : {}), "content-type": "application/json" },
      body: JSON.stringify({ run: RUN, task: WORDS, gate: await passed({ urn: "urn:li:share:2" }) }),
    }), { WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
      BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET, ASSETS: { fetch: async () => new Response("spa") } } as any);
    expect((await post(null)).status).toBe(401);
    expect((await post(`Bearer olt_${"00".repeat(32)}`)).status).toBe(401);
    expect(await anyRows()).toBe(0);
    expect((await post(`Bearer ${TOKEN}`)).status).toBe(200);
    expect(await audited("noelle", "posted")).toBe(1);
  });
});
