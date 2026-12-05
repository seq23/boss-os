/**
 * THE CHANNEL LOCK ON THE BRAINS' ONE SAVE PATH (her ask 5 Dec 2026: channels "ONLY CHANGE BASED ON DATA AND MY
 * OVERRIDE"). The real PUT /api/brains/:slug: a first lock saves; a locked channel dropped with no backed change line
 * is refused by name and the stored brain stays; the same drop with its kill rule quoted saves. TEST brain only.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { apiJson } from "./helpers";

const KILL = "under 20 saves a week by week 8 TEST";
const LOCKED = `search-pages [guide] (buyers ask Google first; locked 2026-12-05, expert; kill: under 50 impressions a week by week 8) · pinterest [pin] (planners save ideas; locked 2026-12-05, expert; kill: ${KILL})`;
const ONLY_SEARCH = LOCKED.split(" · ")[0]!;
const brain = (channels: string, learned = "none yet") => [
  "# KeepMyProof TEST", "", "## Company", "TEST", "", "## Growth", "",
  "### KeepMyProof", "- key: keepmyproof", "- strategy: TEST", "- customer: TEST renters", "- offer: TEST", `- channels: ${channels}`,
  "- current bet: TEST", "- good looks like: TEST", "- kill rule: TEST", "- limits: R-ADV-05", "- season: TEST", `- learned: ${learned}`,
  "- sequoia's notes: none yet", "- languages: en", "", "## Settled decisions", "", "- 2026-12-01 — TEST — TEST", "",
].join("\n");
const put = (body_md: string) => apiJson<any>("/api/brains/keepmyproof", { method: "PUT", body: { body_md } });

describe("PUT /api/brains: the channel lock", () => {
  it("saves a first lock, refuses an unbacked drop by name, and saves a drop backed by the kill rule", async () => {
    expect((await put(brain(LOCKED))).status).toBe(200);
    const refused = await put(brain(ONLY_SEARCH));
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/NAMED STOP \[CHANNEL_CHANGE_UNBACKED\].*drop pinterest/);
    const kept = await env.DB.prepare("SELECT body_md FROM brains WHERE slug = 'keepmyproof'").first<{ body_md: string }>();
    expect(kept?.body_md).toContain("pinterest [pin]");
    const backed = await put(brain(ONLY_SEARCH, `\n  - 2026-12-12 channel change: drop pinterest — data: "${KILL}"`));
    expect(backed.status).toBe(200);
  });
});
