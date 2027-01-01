/** One outside send, once: the receipt lives in Boss OS, so a lost container cannot send again. Invented words only. */
import { env as testEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { claimReceipt, closeReceipt, dropReceipt } from "../../src/worker/boss/agents/cloud/receipts";
import { publishHash } from "../../src/worker/boss/agents/gatedPublish";
import { claimSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import type { Env } from "../../src/worker/boss/env";
import { apiJson, uid } from "./helpers";

const env = testEnv as unknown as Env;
const BIZ = "keepmyproof";

describe("a receipt", () => {
  it("goes to one of two callers at once, and an unfinished one is never handed out again", async () => {
    const item = uid("item");
    const both = await Promise.all([claimReceipt(env.DB, item, "post", 1), claimReceipt(env.DB, item, "post", 1)]);
    expect([...both].sort()).toEqual(["unconfirmed", "yours"]);
    expect(await claimReceipt(env.DB, item, "post", 2)).toBe("unconfirmed");
    await closeReceipt(env.DB, item, "post", 3);
    await dropReceipt(env.DB, item, "post");
    expect(await claimReceipt(env.DB, item, "post", 4)).toBe("sent");
  });

  it("is the item and the action together", async () => {
    const item = uid("item");
    expect(await claimReceipt(env.DB, item, "post", 1)).toBe("yours");
    expect(await claimReceipt(env.DB, item, "email", 1)).toBe("yours");
    await dropReceipt(env.DB, item, "post");
    expect(await claimReceipt(env.DB, item, "post", 2)).toBe("yours");
  });
});

describe("a post asked for again", () => {
  let call: { id: string; lease: number };
  let text = "";
  beforeEach(async () => {
    text = `A short invented note about keeping your receipts where you can find them. ${uid("n")}`;
    await apiJson("/api/intake/simone", { method: "POST", body: { text: "post the new note on LinkedIn" } });
    call = (await claimSimone(env))!;
  });

  const ask = async (over: Record<string, unknown> = {}, on: Env = env) => {
    await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_tool_steps', 0) WHERE id = ?`).bind(call.id).run();
    const gate = { sha256: await publishHash("linkedin", BIZ, text), verdict: "PASS", first: false, ...over };
    return simoneTool(on, { id: call.id, lease: call.lease, tool: "publish_post",
      task: JSON.stringify({ business: BIZ, channel: "linkedin", text }), gate }) as Promise<any>;
  };

  it("is not cleared twice when the first clearing never reported back", async () => {
    expect((await ask()).code).toBe("POST_NOW");
    expect((await ask()).code).toBe("ALREADY_POSTED");
  });

  it("is cleared again once the machine says nothing left", async () => {
    expect((await ask()).code).toBe("POST_NOW");
    expect((await ask({ not_sent: true })).code).toBe("NOT_POSTED");
    expect((await ask()).code).toBe("POST_NOW");
  });

  it("stays posted whatever is said after", async () => {
    await ask();
    expect((await ask({ urn: "urn:li:share:9" })).code).toBe("POSTED");
    await ask({ not_sent: true });
    expect((await ask()).code).toBe("ALREADY_POSTED");
  });

  it("is not cleared when the receipt cannot be written", async () => {
    const DB = new Proxy(env.DB, { get(target, key) {
      if (key === "prepare") return (sql: string) => {
        if (sql.startsWith("INSERT INTO settings") && sql.includes("'sending'")) throw new Error("no store");
        return target.prepare(sql);
      };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    const out = await ask({}, { ...env, DB } as unknown as Env).catch((error: Error) => ({ code: error.message }));
    expect(out.code).not.toBe("POST_NOW");
  });
});
