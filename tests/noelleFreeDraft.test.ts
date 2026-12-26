// Noelle's free draft (her ask 14 Dec 2026: every job gets a free fallback). When every lane that can act is out, one
// free read writes the session's drafts and plan as text, pointed at from her handoff; nothing is done or sent, and a
// WKYS session never reaches a free model.
import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore plain .mjs
import { writeFreeDraft, privateSession, handoffWithPointer, FREE_DRAFT_MARK } from "../scripts/ops/lib/noelle-free-draft.mjs";
// @ts-ignore plain .mjs
import { cmdData, CALENDAR_STAMP } from "../scripts/ops/noelle.mjs";

function setup(sess: string, handoff = "TEST handoff: next do pins for keepmyproof") {
  const root = mkdtempSync(join(tmpdir(), "nfd-"));
  const sessDir = join(root, sess); mkdirSync(sessDir);
  writeFileSync(join(sessDir, "persona-full.md"), "TEST charter (names WKYS as a rule)\n## THIS SESSION: growth for KeepMyProof");
  const handoffPath = join(root, "HANDOFF.md"); writeFileSync(handoffPath, handoff);
  return { sessDir, handoffPath };
}

describe("Noelle's free draft", () => {
  it("writes the draft beside the session and one pointer at the top of her handoff, saying nothing was done", async () => {
    const { sessDir, handoffPath } = setup("s2-growth-keepmyproof");
    const asked: any[] = [];
    const read = async (a: any) => { asked.push(a); return { code: 0, out: "TEST drafts\nFREE DRAFT ONLY — nothing was done.", err: "free reader: openrouter_free" }; };
    const r = await writeFreeDraft({ sessDir, handoffPath, day: "2026-12-14", read });
    expect(r.code).toBe(0);
    expect(r.line).toMatch(/nothing was done/);
    expect(asked[0].worker).toBe("noelle");
    expect(asked[0].instruction).toMatch(/NO tools/);
    expect(asked[0].source).toMatch(/THIS SESSION/);
    expect(asked[0].source).toMatch(/pins for keepmyproof/);
    expect(readFileSync(join(sessDir, "free-draft.md"), "utf8")).toMatch(/TEST drafts/);
    const h = readFileSync(handoffPath, "utf8").split("\n");
    expect(h[0]!.startsWith(FREE_DRAFT_MARK)).toBe(true);
    expect(h.slice(1).join("\n")).toBe("TEST handoff: next do pins for keepmyproof");
  });
  it("a second draft replaces the pointer, never stacks it", () => {
    const once = handoffWithPointer("TEST body", "/a/free-draft.md", "2026-12-14");
    const twice = handoffWithPointer(once, "/b/free-draft.md", "2026-12-15");
    expect(twice.split("\n").filter((l: string) => l.startsWith(FREE_DRAFT_MARK))).toHaveLength(1);
    expect(twice).toMatch(/\/b\/free-draft.md/);
  });
  it("a WKYS session, or a handoff naming WKYS, asks no free model (fail closed)", async () => {
    expect(privateSession("s3-growth-wkys", "")).toBe(true);
    expect(privateSession("s3-growth-we-keep-you-spry", "")).toBe(true);
    expect(privateSession("s1-triage", "TEST: We Keep You Spry client note")).toBe(true);
    expect(privateSession("s2-growth-keepmyproof", "TEST")).toBe(false);
    const { sessDir, handoffPath } = setup("s3-growth-wkys");
    let asked = 0;
    const r = await writeFreeDraft({ sessDir, handoffPath, day: "2026-12-14", read: async () => { asked++; return { code: 0, out: "x", err: "" }; } });
    expect(r.code).toBe(4); expect(r.line).toMatch(/FREE_DRAFT_PRIVATE/); expect(asked).toBe(0);
    expect(existsSync(join(sessDir, "free-draft.md"))).toBe(false);
  });
  it("no free lane answered: a named stop and her handoff untouched", async () => {
    const { sessDir, handoffPath } = setup("s2-growth-keepmyproof");
    const r = await writeFreeDraft({ sessDir, handoffPath, day: "2026-12-14", read: async () => ({ code: 3, out: "", err: "every free lane refused" }) });
    expect(r.code).toBe(3); expect(r.line).toMatch(/FREE_DRAFT_NONE/);
    expect(readFileSync(handoffPath, "utf8")).toBe("TEST handoff: next do pins for keepmyproof");
  });
  it("after she reads the calendar, the free lane gets no handoff text for 14 days", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nfd-guard-"));
    const stamp = join(dir, CALENDAR_STAMP);
    const task = join(dir, "a.json"); writeFileSync(task, '{"from":"2026-12-28T00:00:00-06:00","to":"2026-12-29T00:00:00-06:00"}');
    // The real stamp: her calendar read writes it even when the answer is refused.
    await expect(cmdData("calendar_agenda", task, { env: { NOELLE_GUARD_DIR: dir }, call: async () => ({ ok: false, code: "PAUSED" }) })).rejects.toThrow(/NAMED STOP \[PAUSED\]/);
    const source = async () => {
      const { sessDir, handoffPath } = setup("s2-growth-keepmyproof"); let sent = "";
      await writeFreeDraft({ sessDir, handoffPath, day: "2026-12-26", calendarStamp: stamp, read: async (a: any) => { sent = a.source; return { code: 0, out: "TEST", err: "" }; } });
      return sent;
    };
    expect(await source()).not.toMatch(/pins for keepmyproof/);
    writeFileSync(stamp, new Date(Date.now() - 13 * 86_400_000).toISOString());
    expect(await source()).not.toMatch(/pins for keepmyproof/);
    writeFileSync(stamp, "not a date");
    expect(await source()).not.toMatch(/pins for keepmyproof/);
    writeFileSync(stamp, new Date(Date.now() - 15 * 86_400_000).toISOString());
    expect(await source()).toMatch(/pins for keepmyproof/);
  });
  it("the runner calls it only when every lane is out, then still stops the day", () => {
    const sh = readFileSync("scripts/ops/noelle.sh", "utf8");
    expect(sh).toMatch(/75\|76\)[^\n]*step free-draft "\$WORK" "\$SESS"[^\n]*break/);
  });
});
