import { describe, expect, it } from "vitest";
import { readInput, readPending } from "../scripts/ops/open-loops-pending.mjs";

/**
 * The Mac reads Open Loops rows waiting at the door (her ruling 11 Dec 2026: the Claude API is the last resort). A plain
 * row walks kind 3; a brokerage / west-peek-ventures / wkys row walks only the private plan lanes, the API last; a row no
 * lane read stays waiting, never let in.
 */
const PRIVATE = { kind: "first_read", private: true, onlyLanes: ["claude_seat", "agy_claude", "codex_seat", "claude_api"] };
const row = (id: string, business: string) => ({ id, business, title: `Wait on ${id}`, finish_line: "Answered", owner: "claude" });

describe("the Mac's read of waiting Open Loops rows", () => {
  it("a private row is read on the private plan lanes only; a plain row on kind 3", () => {
    expect(readInput(row("a", "brokerage"), PRIVATE)).toMatchObject(PRIVATE);
    const plain = readInput(row("b", "spry"), PRIVATE) as Record<string, unknown>;
    expect(plain.kind).toBe(3);
    expect(plain.onlyLanes).toBeUndefined();
    expect(plain.private).toBeUndefined();
  });

  it("each read verdict is posted; a row no lane read (or read as garbage) stays waiting and is not posted", async () => {
    const posted: [string, unknown][] = [];
    const answers: Record<string, unknown> = {
      a: { status: "ok", provider: "claude-seat", text: '{"kind":"loop","reason":"a wait on the buyer"}' },
      b: { status: "unavailable", why: "NO_MODEL: every lane failed" },
      c: { status: "ok", provider: "agy-claude", text: "not json" },
    };
    const r = await readPending({
      privateRead: PRIVATE,
      read: async (input: { source: string }) => answers[["a", "b", "c"].find((id) => input.source.includes(`Wait on ${id}`))!],
      api: { list: async () => [row("a", "brokerage"), row("b", "spry"), row("c", "spry")], verdict: async (id: string, v: unknown) => { posted.push([id, v]); } },
    });
    expect(r).toMatchObject({ read: 1, waiting: 3 });
    expect(r.failed.map((f: { id: string }) => f.id)).toEqual(["b", "c"]);
    expect(posted).toEqual([["a", { kind: "loop", reason: "a wait on the buyer", reader: "claude-seat" }]]);
  });
});
