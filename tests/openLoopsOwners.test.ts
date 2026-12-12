/**
 * Open Loops owners (overhaul task 14): every open row owned by a tool, or by a seat that no longer works, is given
 * the seat whose job it is (scripts/ops/open-loops-owners.mjs, Zora's duty_open_loops_owners). Fakes only.
 */
import { describe, expect, it } from "vitest";
import { checkOwners, nameOwners, rowsNeedingSeat, seatChoices } from "../scripts/ops/open-loops-owners.mjs";

const SEATS = [
  { id: "emp_repo", name: "Danielle", role: "Technical Program Manager", charter: "Engineering fixes." },
  { id: "emp_knowledge", name: "Zora", role: "Knowledge Keeper", charter: "Keep what the system knows true." },
  { id: "emp_gm_wkys", name: "Celeste", role: "General Manager", lifecycle: "merged", charter: "Retired." },
];
const row = (id: string, owner: string, extra: Record<string, unknown> = {}) => ({ id, owner, status: "open", title: `Row ${id}`, finish_line: "done", next_step: "do it", business: "personal", section: "not_finished", ...extra });
const PRIVATE = { private: true, lanes: "plan-only" };

/** A reader that answers each batch with the given owners, and records every input it was handed. */
function reader(answer: (input: any) => any) {
  const seen: any[] = [];
  return { seen, read: async (input: any) => { seen.push(input); const a = answer(input); return a === null ? { status: "unavailable", why: "down" } : { status: "ok", provider: "fake", text: JSON.stringify(a) }; } };
}
const parse = (t: string) => { try { return JSON.parse(t); } catch { return null; } };

describe("Open Loops owners", () => {
  it("only rows owned by a tool or a seat that does not work need a seat; her rows and closed rows never", () => {
    const loops = [row("a", "claude"), row("b", "codex"), row("c", "emp_repo"), row("d", "sequoia"), row("e", "emp_gm_wkys"), row("f", "claude", { status: "closed" })];
    expect(rowsNeedingSeat(loops, ["emp_repo", "emp_knowledge"]).map((r: any) => r.id)).toEqual(["a", "b", "e"]);
  });

  it("a retired or merged seat is never offered", () => {
    expect(seatChoices(SEATS).map((s: any) => s.id)).toEqual(["emp_repo", "emp_knowledge"]);
  });

  it("the answer is held to the rows asked and the seats given: a made-up seat, a row not asked, her own id are dropped", () => {
    const got = checkOwners({ owners: [
      { id: "a", seat: "emp_repo", why: "code" }, { id: "a", seat: "emp_knowledge", why: "second answer" },
      { id: "b", seat: "sequoia", why: "hers" }, { id: "zz", seat: "emp_repo", why: "not asked" }, { id: "c", seat: "emp_ghost", why: "no such seat" },
    ] }, ["a", "b", "c"], ["emp_repo", "emp_knowledge"]);
    expect([...got.entries()]).toEqual([["a", { seat: "emp_repo", why: "code" }]]);
    expect(checkOwners(null, ["a"], ["emp_repo"]).size).toBe(0);
  });

  it("names each row through the one writer, only its owner, and counts every open row checked", async () => {
    const puts: any[] = [];
    const r0 = reader((input) => ({ owners: JSON.parse(input.source).rows.map((x: any) => ({ id: x.id, seat: x.id === "a" ? "emp_repo" : "emp_knowledge", why: "fits" })) }));
    const r = await nameOwners({ loops: [row("a", "claude"), row("b", "codex"), row("c", "emp_repo"), row("d", "sequoia")], employees: SEATS, read: r0.read, parse, put: async (id: string, body: any) => { puts.push([id, body]); }, privateRead: PRIVATE });
    expect(puts).toEqual([["a", { owner: "emp_repo" }], ["b", { owner: "emp_knowledge" }]]);
    expect(r.checked).toBe(4);
    expect(r.needing).toBe(2);
    expect(r.named.length).toBe(2);
    // The reader saw the seats' jobs and the rows' meaning, never a retired seat.
    const src = JSON.parse(r0.seen[0].source);
    expect(src.seats.map((s: any) => s.id)).toEqual(["emp_repo", "emp_knowledge"]);
    expect(src.rows[0]).toMatchObject({ title: "Row a", finish_line: "done" });
  });

  it("a private row is read only on the private lanes, never with the plain rows", async () => {
    const r0 = reader(() => ({ owners: [] }));
    await nameOwners({ loops: [row("p", "claude", { business: "brokerage" }), row("q", "claude")], employees: SEATS, read: r0.read, parse, put: async () => {}, privateRead: PRIVATE });
    const plain = r0.seen.find((i) => !i.private), priv = r0.seen.find((i) => i.private);
    expect(JSON.parse(plain.source).rows.map((x: any) => x.id)).toEqual(["q"]);
    expect(JSON.parse(priv.source).rows.map((x: any) => x.id)).toEqual(["p"]);
    expect(priv).toMatchObject(PRIVATE);
  });

  it("no reader answering changes nothing and is counted unread, never named (outage)", async () => {
    const puts: any[] = [];
    const r = await nameOwners({ loops: [row("a", "claude")], employees: SEATS, read: reader(() => null).read, parse, put: async (id: string) => { puts.push(id); }, privateRead: PRIVATE });
    expect(puts).toEqual([]);
    expect(r.unread).toBe(1);
    expect(r.named).toEqual([]);
  });

  it("a row the reader leaves out keeps its owner and is counted as no seat fits", async () => {
    const puts: any[] = [];
    const r = await nameOwners({ loops: [row("a", "claude")], employees: SEATS, read: reader(() => ({ owners: [] })).read, parse, put: async (id: string) => { puts.push(id); }, privateRead: PRIVATE });
    expect(puts).toEqual([]);
    expect(r.unplaced).toBe(1);
  });

  it("no working seat is a stop, never a pass that names nobody", async () => {
    const r = await nameOwners({ loops: [row("a", "claude")], employees: [], read: reader(() => ({ owners: [] })).read, parse, put: async () => {}, privateRead: PRIVATE });
    expect(r.stop).toBe("SEATS_UNREAD");
  });
});
