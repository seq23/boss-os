import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activeHours, isTypedMessage, perDay, readTypedMessages } from "../scripts/ops/lib/typed-messages.mjs";

const typed = (text: string, ts: string, extra: Record<string, unknown> = {}) => ({
  type: "user", isSidechain: false, entrypoint: "cli", promptSource: "typed", origin: { kind: "human" },
  uuid: `${ts}-${text.length}`, timestamp: ts, message: { role: "user", content: text }, ...extra,
});

describe("her typed messages (Claude Code logs)", () => {
  it("counts only what she typed: never agent prompts, tool results, wrappers or compaction summaries", () => {
    expect(isTypedMessage(typed("ok do it", "2026-12-01T15:00:00Z"))).toBe(true);
    expect(isTypedMessage(typed("brief text", "2026-12-01T15:00:00Z", { entrypoint: "sdk-cli", promptSource: "sdk", origin: undefined }))).toBe(false);
    expect(isTypedMessage(typed("sub", "2026-12-01T15:00:00Z", { isSidechain: true }))).toBe(false);
    expect(isTypedMessage(typed("<task-notification>done", "2026-12-01T15:00:00Z", { promptSource: "system", origin: { kind: "task-notification" } }))).toBe(false);
    expect(isTypedMessage({ ...typed("x", "2026-12-01T15:00:00Z"), message: { content: [{ type: "tool_result", content: "y" }] } })).toBe(false);
    // Older logs without promptSource: structure only.
    const old = { type: "user", entrypoint: "cli", timestamp: "2026-11-21T15:00:00Z", message: { content: "why is this red" } };
    expect(isTypedMessage(old)).toBe(true);
    expect(isTypedMessage({ ...old, message: { content: "<system-reminder>x" } })).toBe(false);
    expect(isTypedMessage({ ...old, message: { content: "This session is being continued from a previous conversation that ran out" } })).toBe(false);
    expect(isTypedMessage({ ...old, isMeta: true })).toBe(false);
  });

  it("reads the logs folder, drops repeats from resumed sessions, and says null (unknown) when the folder is missing", async () => {
    const root = mkdtempSync(join(tmpdir(), "typed-"));
    mkdirSync(join(root, "proj"));
    const a = typed("first", "2026-12-01T15:00:00Z");
    const lines = [a, a, typed("second", "2026-12-01T16:30:00Z"), typed("agent", "2026-12-01T16:31:00Z", { entrypoint: "sdk-cli", promptSource: "sdk" })];
    writeFileSync(join(root, "proj", "s.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n");
    const got = await readTypedMessages({ root, sinceMs: Date.parse("2026-12-01T00:00:00Z"), untilMs: Date.parse("2026-12-02T00:00:00Z") });
    expect(got?.map((m) => m.text)).toEqual(["first", "second"]);
    expect(await readTypedMessages({ root: join(root, "nope"), sinceMs: 0 })).toBeNull();
  });

  it("active hours are distinct Central clock hours of that day (boundaries: 11 vs 12, midnight)", () => {
    // 1 Dec 2026, Central = UTC-6. Hours 07..17 Central = 11 hours.
    const msgs = Array.from({ length: 11 }, (_, i) => ({ at: Date.parse(`2026-12-01T${String(13 + i).padStart(2, "0")}:10:00Z`), text: "x" }));
    expect(activeHours(msgs, "2026-12-01")).toBe(11);
    msgs.push({ at: Date.parse("2026-12-01T14:50:00Z"), text: "same hour" });
    expect(activeHours(msgs, "2026-12-01")).toBe(11);
    msgs.push({ at: Date.parse("2026-12-02T01:05:00Z"), text: "19:05 Central" });
    expect(activeHours(msgs, "2026-12-01")).toBe(12);
    // 00:30 Central on 2 Dec belongs to 2 Dec, not 1 Dec.
    msgs.push({ at: Date.parse("2026-12-02T06:30:00Z"), text: "after midnight" });
    expect(activeHours(msgs, "2026-12-01")).toBe(12);
    expect(perDay(msgs)["2026-12-02"]).toBe(1);
  });
});
