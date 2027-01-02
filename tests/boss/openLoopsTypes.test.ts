import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiJson } from "./helpers";
import { boardCounts, boardOf, boardWords, canPickForFriday, comingFriday, fridayOf, groupOf, rowType } from "../../src/shared/boss/openLoops/openLoops.mjs";

/**
 * ROW TYPES AND FRIDAY'S BIG THING (owner, 31 Dec 2026, FEATURE_RULES Open Loops): a row is a Decide or a
 * Project (hers), or a Check. An older row with no type is still shown. Each Friday she picks one project.
 * Every row here is invented.
 */
const TODAY = "2026-12-31"; // a Thursday
const row = (over: Record<string, unknown> = {}): any => ({
  id: "r", title: "an invented row", finish_line: "Live", next_step: null, owner: "claude", next_date: "2027-01-02", business: "personal",
  section: "not_finished", status: "open", proof_pr: null, is_check: 0, check_result: null, blocked_by: null, row_type: null, friday_pick: null, created_at: 1, updated_at: 1, ...over,
});
const group = (over: Record<string, unknown>, others: any[] = []) => {
  const l = row(over);
  return groupOf(l, new Map([l, ...others].map((x) => [x.id, x])), TODAY);
};

describe("Open Loops types: where a row shows", () => {
  it("puts each type where she reads it", () => {
    expect(group({ row_type: "decide", owner: "sequoia", next_date: null })).toBe("needs");
    expect(group({ row_type: "project", owner: "sequoia" })).toBe("projects");
    expect(group({ row_type: "check" })).toBe("checks");
    expect(group({ row_type: "check", check_result: "failed" })).toBe("broken");
    expect(group({ row_type: "project", owner: "sequoia", section: "parked" })).toBe("parked");
    expect(group({ row_type: "project", owner: "sequoia", status: "closed" })).toBe("closed");
  });

  it("a project waiting on a decision rides the decision; a row in the decide section is a decision whatever its type", () => {
    const step = row({ id: "step" });
    expect(group({ id: "p", row_type: "project", owner: "sequoia", blocked_by: "step" }, [step])).toBe("waiting");
    expect(group({ id: "p", row_type: "project", owner: "sequoia", section: "decide", next_date: null })).toBe("needs");
  });

  it("a row with no type is still shown: hers asks to be decided, a dated team row is not sorted yet", () => {
    expect(group({ owner: "sequoia", next_date: null })).toBe("needs");
    expect(group({})).toBe("work");
    const board = boardOf([row({ id: "a", owner: "sequoia" }), row({ id: "b" })], TODAY);
    const c = boardCounts(board);
    expect([c.needs, c.work, c.workHers]).toEqual([1, 1, 0]);
    expect(boardWords(c)).toBe("1 to decide · 0 projects · checks: 0, 0 failed");
    // The top line counts only the unsorted rows in her view (a long build is one), never the agents' others.
    const long = boardCounts(boardOf([row({ id: "b" }), row({ id: "l", long_build: 1 }), row({ id: "f", long_build: 1, next_date: "2027-03-01" })], TODAY));
    expect([long.work, long.workHers]).toEqual([3, 2]);
    expect(boardWords(long)).toBe("0 to decide · 0 projects · checks: 0, 0 failed · 2 not sorted");
    expect(rowType({ row_type: "errand" as never })).toBe(null); // a stored value this build does not know
  });

  it("counts projects and checks, failed ones inside the checks", () => {
    const board = boardOf([row({ id: "p", row_type: "project", owner: "sequoia" }), row({ id: "c", row_type: "check" }), row({ id: "f", row_type: "check", check_result: "failed" })], TODAY);
    expect(boardWords(boardCounts(board))).toBe("0 to decide · 1 project · checks: 2, 1 failed");
  });
});

describe("Open Loops types: Friday's big thing", () => {
  it("the coming Friday is today on a Friday, and rolls over the year and the week", () => {
    expect(comingFriday("2026-12-31")).toBe("2027-01-01");
    expect(comingFriday("2027-01-01")).toBe("2027-01-01");
    expect(comingFriday("2027-01-02")).toBe("2027-01-08");
    expect(comingFriday("2027-03-13")).toBe("2027-03-19"); // the clock changes on the 14th
  });

  it("offers her open projects only, and keeps the picked one after it closes", () => {
    const project = (id: string, over: Record<string, unknown> = {}) => row({ id, row_type: "project", owner: "sequoia", ...over });
    const loops = [project("a"), project("parked", { section: "parked" }), project("later", { section: "growth" }), project("shut", { status: "closed" }),
      row({ id: "check", row_type: "check" }), row({ id: "untyped", owner: "sequoia" })];
    expect(fridayOf(loops, TODAY).choices.map((l: any) => l.id)).toEqual(["a"]);
    expect(fridayOf(loops, TODAY).picked).toBe(null);
    expect(fridayOf([project("shut", { status: "closed", friday_pick: "2027-01-01" })], TODAY).picked?.id).toBe("shut");
    expect(fridayOf([project("old", { friday_pick: "2026-12-25" })], TODAY).picked).toBe(null);
    // One that had its Friday is not offered again until every project has had a turn.
    expect(fridayOf([project("old", { friday_pick: "2026-12-25" }), project("a")], TODAY).choices.map((l: any) => l.id)).toEqual(["a"]);
    expect(fridayOf([project("old", { friday_pick: "2026-12-25" })], TODAY).choices.map((l: any) => l.id)).toEqual(["old"]);
    expect(canPickForFriday(row({ owner: "sequoia" }))).toBe(false);
  });

  it("never offers a project that waits on an open step, and offers it once the step closes", () => {
    const blocked = row({ id: "b", row_type: "project", owner: "sequoia", blocked_by: "step" });
    const open = row({ id: "step" });
    const closed = row({ id: "step", status: "closed" });
    expect(fridayOf([blocked, open], TODAY).choices.map((l: any) => l.id)).toEqual([]);
    expect(fridayOf([blocked, closed], TODAY).choices.map((l: any) => l.id)).toEqual(["b"]);
    expect(canPickForFriday(blocked, new Map([["step", open]]))).toBe(false);
  });
});

describe("Open Loops types: the door", () => {
  const post = (b: Record<string, unknown>) => apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Live and selling", owner: "claude", next_date: "2027-01-04", ...b } });
  const put = (id: string, b: Record<string, unknown>) => apiJson(`/api/open-loops/${id}`, { method: "PUT", body: b });
  const pick = (id: string, on: boolean) => apiJson(`/api/open-loops/${id}/friday`, { method: "POST", body: { pick: on } });
  const made = async (b: Record<string, unknown>) => (await post(b)).body.data.loop;
  const stored = (id: string) => env.DB.prepare(`SELECT owner, is_check, row_type, friday_pick FROM owner_open_loops WHERE id = ?`).bind(id).first<any>();

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-31T19:00:00Z")); // Thursday, 13:00 Central
    await env.DB.prepare(`DELETE FROM owner_open_loops`).run();
  });
  afterEach(() => vi.useRealTimers());

  it("a row added without a type is stored as before", async () => {
    const loop = await made({ title: "An invented plain row" });
    expect(await stored(loop.id)).toEqual({ owner: "claude", is_check: 0, row_type: null, friday_pick: null });
  });

  it("stores the type and refuses one that disagrees with the owner or is not a type", async () => {
    const project = await made({ title: "An invented project", row_type: "project", owner: "sequoia" });
    expect(await stored(project.id)).toMatchObject({ owner: "sequoia", is_check: 0, row_type: "project" });
    const check = await made({ title: "An invented check", row_type: "check" });
    expect(await stored(check.id)).toMatchObject({ owner: "claude", is_check: 1, row_type: "check" });
    expect((await post({ title: "Invented wrong owner", row_type: "decide" })).status).toBe(400);
    expect((await post({ title: "Invented check of hers", row_type: "check", owner: "sequoia" })).status).toBe(400);
    expect((await post({ title: "Invented bad type", row_type: "errand" })).status).toBe(400);
  });

  it("changing the type moves the owner and the check flag with it", async () => {
    const loop = await made({ title: "An invented row to retype", row_type: "check" });
    await put(loop.id, { row_type: "decide" });
    expect(await stored(loop.id)).toMatchObject({ owner: "sequoia", is_check: 0, row_type: "decide" });
    await put(loop.id, { row_type: "check" });
    expect(await stored(loop.id)).toMatchObject({ owner: "claude", is_check: 1, row_type: "check" });
    await put(loop.id, { row_type: "" });
    expect(await stored(loop.id)).toMatchObject({ is_check: 0, row_type: null });
  });

  it("an older caller's is_check and owner edits never leave a type that disagrees", async () => {
    const loop = await made({ title: "An invented project to hand over", row_type: "project", owner: "sequoia" });
    await put(loop.id, { owner: "codex" });
    expect(await stored(loop.id)).toMatchObject({ owner: "codex", row_type: null });
    await put(loop.id, { row_type: "check" });
    await put(loop.id, { is_check: 0 });
    expect(await stored(loop.id)).toMatchObject({ is_check: 0, row_type: null });
  });

  it("a Check handed to her by a Who edit is no longer a Check, so it shows on her list", async () => {
    const loop = await made({ title: "An invented check handed back to her", row_type: "check" });
    await put(loop.id, { owner: "sequoia" });
    expect(await stored(loop.id)).toMatchObject({ owner: "sequoia", is_check: 0, row_type: null });
  });

  it("the same title again fills a missing type, and a check never takes a row off her list", async () => {
    const plain = await made({ title: "An invented repeated row" });
    await post({ title: "An invented repeated row", row_type: "project", owner: "sequoia" });
    expect(await stored(plain.id)).toMatchObject({ owner: "sequoia", row_type: "project" });
    await post({ title: "An invented repeated row" });
    expect(await stored(plain.id)).toMatchObject({ owner: "sequoia", row_type: "project" });
    const hers = await made({ title: "An invented untyped row of hers", owner: "sequoia" });
    await post({ title: "An invented untyped row of hers", row_type: "check" });
    expect(await stored(hers.id)).toMatchObject({ owner: "sequoia", is_check: 0, row_type: null });
  });

  it("picks one project for the coming Friday, replaces it, keeps past weeks and takes it back", async () => {
    const a = await made({ title: "An invented project A", row_type: "project", owner: "sequoia" });
    const b = await made({ title: "An invented project B", row_type: "project", owner: "sequoia" });
    const c = await made({ title: "An invented past project", row_type: "project", owner: "sequoia" });
    await env.DB.prepare(`UPDATE owner_open_loops SET friday_pick = '2026-12-25' WHERE id = ?`).bind(c.id).run();
    expect((await pick(a.id, true)).status).toBe(200);
    expect((await stored(a.id)).friday_pick).toBe("2027-01-01");
    await pick(b.id, true);
    expect([(await stored(a.id)).friday_pick, (await stored(b.id)).friday_pick, (await stored(c.id)).friday_pick]).toEqual([null, "2027-01-01", "2026-12-25"]);
    await pick(b.id, false);
    expect((await stored(b.id)).friday_pick).toBe(null);
  });

  it("refuses a pick that is not an open project of hers, and leaves the week's pick alone", async () => {
    const a = await made({ title: "An invented chosen project", row_type: "project", owner: "sequoia" });
    await pick(a.id, true);
    const decide = await made({ title: "An invented decision", row_type: "decide", owner: "sequoia" });
    const plain = await made({ title: "An invented untyped row" });
    expect((await pick(decide.id, true)).status).toBe(400);
    expect((await pick(plain.id, true)).status).toBe(400);
    expect((await pick("olp_missing", true)).status).toBe(404);
    expect((await apiJson(`/api/open-loops/${a.id}/friday`, { method: "POST", body: {} })).status).toBe(400);
    expect((await stored(a.id)).friday_pick).toBe("2027-01-01");
  });

  it("refuses a pick that waits on an earlier step", async () => {
    const step = await made({ title: "An invented earlier step" });
    const blocked = await made({ title: "An invented blocked project", row_type: "project", owner: "sequoia", blocked_by: step.id });
    const refused = await pick(blocked.id, true);
    expect(refused.status).toBe(400);
    expect((await stored(blocked.id)).friday_pick).toBe(null);
  });
});
