/**
 * HER REWRITE REASONS (overhaul task 23, 11 Dec 2026: "save her rewrite reasons"). One store
 * (owner_rewrite_reasons, migration 0412), written where her corrections arrive and read by the agent's next prompt
 * for that business. Private lines (LP, deal, children's, WKYS client, or an unknown business) reach only her Claude
 * seat, inside a confidential span. Synthetic data only.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson } from "./helpers";
import { buildPromptParts } from "../../src/worker/boss/queue/consumer";
import { saveRewriteReason, recentRewriteReasons } from "../../src/worker/boss/rewriteReasons/store";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { stripConfidential } from "../../src/shared/boss/brains/brain.mjs";

const rows = async (sql: string, ...b: unknown[]) => ((await env.DB.prepare(sql).bind(...b).all<any>()).results ?? []);
const AGENT = "emp_research";
const save = (over: Record<string, unknown> = {}) => saveRewriteReason(env.DB, {
  agent: AGENT, business: "porch-and-party", surface: "approval:outbound_email", itemId: "apr_1", kind: "hold",
  note: "Never open with a question; say the date first.", ...over,
} as never);

beforeEach(async () => {
  await env.DB.exec(`DELETE FROM owner_rewrite_reasons; DELETE FROM decision; DELETE FROM owner_open_loops;`);
});

describe("the store", () => {
  it("keeps each reason once, with private set by where it came from, never by its words", async () => {
    expect(await save()).toBe(true);
    expect(await save()).toBe(true); // the same note on the same item is one row
    await save({ business: "wkys", itemId: "apr_2", note: "Shorter." });
    await save({ business: null, itemId: "apr_3", note: "Warmer." });
    await save({ business: "porch-and-party", surface: "lp_reply", itemId: "apr_4", note: "Plainer." });
    const stored = await rows(`SELECT business, note, private FROM owner_rewrite_reasons ORDER BY item_id`);
    expect(stored).toEqual([
      { business: "porch-and-party", note: "Never open with a question; say the date first.", private: 0 },
      { business: "wkys", note: "Shorter.", private: 1 },
      { business: null, note: "Warmer.", private: 1 },
      { business: "porch-and-party", note: "Plainer.", private: 1 },
    ]);
  });

  it("an empty note, no agent or no item saves nothing; a failed write is false, never a throw", async () => {
    expect(await save({ note: "   " })).toBe(false);
    expect(await save({ agent: null })).toBe(false);
    expect(await save({ itemId: "" })).toBe(false);
    expect(await save({ kind: "vibes" })).toBe(false); // the table's CHECK refuses it; the caller's decision goes on
    expect(await rows(`SELECT id FROM owner_rewrite_reasons`)).toEqual([]);
  });

  it("reads only that agent, that business (or none named) and the last 90 days", async () => {
    const now = Date.now();
    await save();
    await save({ business: "time-2-read", itemId: "apr_t", note: "Other business." });
    await save({ agent: "emp_chief", itemId: "apr_c", note: "Other agent." });
    await saveRewriteReason(env.DB, { agent: AGENT, business: "porch-and-party", surface: "s", itemId: "old", kind: "note", note: "Too old." }, now - 91 * 86_400_000);
    const notes = (await recentRewriteReasons(env.DB, AGENT, "porch-and-party", now)).map((r) => r.note);
    expect(notes).toEqual(["Never open with a question; say the date first."]);
  });
});

describe("the next prompt reads them (a run that never reads the store fails here)", () => {
  const task = { id: "t_rr", title: "Draft the Friday email", employee_id: AGENT };

  it("the agent's prompt carries her reason for that business, and not another business's", async () => {
    await save();
    await save({ business: "spry", itemId: "apr_s", note: "Spry-only note." });
    const parts = await buildPromptParts(env as any, task, { prompt: "go", business: "porch-and-party" }, { backendId: "bk_codex" });
    expect(parts.firmContext).toContain("HER RECENT CORRECTIONS OF YOUR WORK");
    expect(parts.firmContext).toContain("Never open with a question; say the date first.");
    expect(parts.firmContext).not.toContain("Spry-only note.");
  });

  it("a private reason reaches her Claude seat inside a confidential span, and no other seat at all", async () => {
    await save({ business: null, itemId: "apr_p", note: "An invented private correction." });
    const claude = await buildPromptParts(env as any, task, { prompt: "go" }, { backendId: "bk_claude_code" });
    const codex = await buildPromptParts(env as any, task, { prompt: "go" }, { backendId: "bk_codex" });
    expect(claude.firmContext).toContain("An invented private correction.");
    expect(stripConfidential(claude.firmContext)).not.toContain("An invented private correction.");
    expect(codex.firmContext).not.toContain("An invented private correction.");
  });

  it("Simone's claim carries her corrections of Simone's work", async () => {
    await save({ agent: "emp_chief", business: "keepmyproof", itemId: "cmd_1", note: "Sign it Sequoia, not S." });
    await fileSimoneMessage(env, { source: "boss_page", subject: "x", body: "Check my calendar." } as never);
    const call = await claimSimone(env);
    expect(call?.rewriteReasons).toContain("Sign it Sequoia, not S.");
  });
});

describe("where her corrections arrive", () => {
  it("her Change on a decision made for her is saved for that agent and business (the pull-back)", async () => {
    const made = await apiJson("/api/decisions", { method: "POST", body: {
      by: "coordinator", what: "Moved the reels to 7 PM", why: "Views peak then", undo: "Set it back to noon", kind: "her-taste",
      source: "cli", source_ref: "test:rr-reels", business: "porch-and-party", alternatives: "Keep noon", link: "https://github.com/seq23/p-n-p/pull/1",
    } });
    const id = made.body.data.decision.id as string;
    expect((await apiJson(`/api/decisions/${id}/answer`, { method: "POST", body: { answer: "change", text: "Post them at 6 PM instead" } })).status).toBe(200);
    expect(await rows(`SELECT agent, business, surface, item_id, kind, note FROM owner_rewrite_reasons`)).toEqual([{
      agent: "coordinator", business: "porch-and-party", surface: "decided_for_you", item_id: id, kind: "change",
      note: 'Changed your decision "Moved the reels to 7 PM": Post them at 6 PM instead',
    }]);
  });
});
