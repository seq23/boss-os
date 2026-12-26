/**
 * West Peek outward needs a partner's yes, even when one of its kind has already posted. The real map names no
 * buyer for West Peek today, so publish_post refuses it earlier (tests/boss/simonePublish.test.ts); this file
 * gives it one, to prove the hold that applies the day the map does.
 */
import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { claimSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { publishHash } from "../../src/worker/boss/agents/gatedPublish";
import { apiJson } from "./helpers";

vi.mock("../../src/shared/boss/businessMap.mjs", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    findEntry: (name: string) => {
      const entry = real.findEntry(name);
      return entry && name.startsWith("west-peek")
        ? { ...entry, status: "live", brain: name, offers: [{ buyer: "an invented buyer" }] }
        : entry;
    },
  };
});

const TEXT = "A short invented note about a community evening with good questions and no pitching.";

describe("publish_post for a West Peek business", () => {
  it.each(["west-peek", "west-peek-ventures"])("holds %s for a partner's yes even when it is not the first", async (business) => {
    await apiJson("/api/intake/simone", { method: "POST", body: { text: "post the new note on LinkedIn" } });
    const call = (await claimSimone(env))!;
    const gate = { sha256: await publishHash("linkedin", business, TEXT), verdict: "PASS", first: false };
    const out = await simoneTool(env, { id: call.id, lease: call.lease, tool: "publish_post",
      task: JSON.stringify({ business, channel: "linkedin", text: TEXT }), gate }) as any;
    expect(out.code).toBe("FIRST_POST_WAITS");
    expect(JSON.stringify(out)).toContain("A West Peek post needs a partner's yes.");
  });
});
