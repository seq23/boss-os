import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

// These suites test what happens to a row once it is a loop; what earns a row is tests/boss/openLoopsScope.test.ts.
import worker from "../../src/worker/boss/index";
import { apiJson } from "./helpers";
import { runOpenLoopsDaily } from "../../src/worker/boss/routes/openLoops";

/**
 * OPEN LOOPS (owner ruling, 1 Nov 2026). Three behaviours, each where it lives:
 *   1. a repo's named stop upserts ONE row by source_key and a later "cleared" post closes it
 *      ("outcome reached"); only the machine token or a session gets through the intake's door;
 *   2. her row waiting on an open step is hidden from the main list (counted as waiting), and shows
 *      once that step is closed;
 *   3. the safety net (owner, 31 Dec 2026): a team row a day past its day goes to Simone, three days reads
 *      FAILED, an unanswered wait becomes her decision; her own overdue row writes ONE reminder per slot
 *      (owner, 2 Nov 2026), a row on the Updates page since 7 Nov 2026.
 */
const raw = async (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, {
    method: init.method ?? "GET", headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as any };
};
const create = async (b: Record<string, unknown>) => (await apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Live and selling", owner: "claude", ...b } })).body.data.loop;
const list = async () => (await apiJson("/api/open-loops")).body.data;
// 2026-11-10 13:00 Central (19:00Z), a Tuesday.
const NOW = Date.parse("2026-11-10T19:00:00Z");

describe("Open Loops", () => {
  beforeEach(async () => {
    await env.DB.prepare(`DELETE FROM owner_open_loops`).run();
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    await env.DB.prepare(`DELETE FROM tasks WHERE title LIKE 'Open loop overdue:%'`).run();
  });

  it("the intake upserts one row per repo + named stop, and a cleared post closes it with the outcome", async () => {
    const token = (await apiJson("/api/open-loops/intake-token", { method: "POST" })).body.data.token as string;
    const auth = { authorization: `Bearer ${token}` };
    const stop = { repo: "seq23/keepmyproof", stop: "STORE_ACCOUNTS_MISSING", finish_line: "Live in both stores, selling", business: "spry" };
    expect((await raw("/api/open-loops/intake", { method: "POST", body: stop })).status).toBe(401);
    expect((await raw("/api/open-loops/intake", { method: "POST", body: stop, headers: { authorization: `Bearer olt_${"0".repeat(64)}` } })).status).toBe(401);
    expect((await raw("/api/open-loops/intake", { method: "POST", body: stop, headers: auth })).body.data.action).toBe("opened");
    expect((await raw("/api/open-loops/intake", { method: "POST", body: stop, headers: auth })).body.data.action).toBe("kept");
    let rows = (await list()).loops;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "named_stop", source_key: "seq23/keepmyproof#STORE_ACCOUNTS_MISSING", status: "open", section: "not_finished" });
    expect((await raw("/api/open-loops/intake", { method: "POST", body: { ...stop, cleared: true }, headers: auth })).body.data.action).toBe("closed");
    rows = (await list()).loops;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "closed", closed_reason: "outcome reached" });
  });

  it("a new row saves at once as open: no model read at the door, no waiting queue (her words 18 Dec 2026)", async () => {
    const r = await apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Pinned", owner: "claude", title: "Set and pin the synthetic session goals", next_date: "2026-11-12" } });
    expect(r.status).toBe(201);
    expect(r.body.data.loop.status).toBe("open");
  });

  it("the same title is one row: a second post keeps the open row; her section lists it once, hers only (13 Nov 2026)", async () => {
    const { morningSection } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    const first = await create({ title: "Sign the synthetic store papers", owner: "sequoia", next_date: "2026-11-05", next_step: "Look at it" });
    const again = await apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Live and selling", owner: "sequoia", title: "  sign the SYNTHETIC store   papers ", next_date: "2026-11-09", next_step: "Look at it again" } });
    expect(again.status).toBe(200);
    expect(again.body.data.deduped).toBe(true);
    expect(again.body.data.loop.id).toBe(first.id);
    expect(again.body.data.loop.next_step).toBe("Look at it again");
    expect(again.body.data.loop.next_date).toBe("2026-11-05"); // her date stands
    expect((await list()).loops.filter((l: any) => l.status === "open")).toHaveLength(1);
    // A closed row is history: the same title opens a new one.
    await apiJson(`/api/open-loops/${first.id}/close`, { method: "POST", body: { reason: "It ran" } });
    const fresh = await apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Live and selling", owner: "sequoia", title: "Sign the synthetic store papers", next_date: "2026-11-06" } });
    expect(fresh.status).toBe(201);
    expect(fresh.body.data.loop.id).not.toBe(first.id);
    // Rows that slipped in before the rule (same title, several ids) are still one line in her section.
    const row = (id: string, over: Record<string, unknown> = {}): any => ({ id, title: "Sign the synthetic store papers", owner: "sequoia", status: "open", section: "not_finished", next_date: "2026-11-05", due_date: "2026-11-05", ...over });
    const sec = morningSection([row("olp_a"), row("olp_b", { next_date: "2026-11-04", due_date: "2026-11-04" }), row("olp_c"), row("olp_team", { title: "A team row", owner: "claude" }),
      ...Array.from({ length: 7 }, (_, i) => row(`olp_h${i}`, { title: `Her synthetic row ${i}` }))], "2026-11-10", { origin: "https://boss.test" });
    expect(sec.lines.filter((l: any) => /Sign the synthetic store papers/.test(l.text))).toHaveLength(1);
    expect(sec.lines[0]!.links[0]!.url).toContain("loop=olp_b"); // the oldest date
    // Five of hers; the team row five days past its date follows as FAILED (31 Dec 2026), never among hers.
    const [hers, failed] = [sec.lines.slice(0, 5), sec.lines.slice(5)];
    expect(JSON.stringify(hers)).not.toMatch(/A team row|The team has|more of yours|FAILED/);
    expect(failed.map((l: any) => l.text)).toEqual(["Failed: A team row (due Thu Nov 5). Nobody finished it."]);
    expect(sec.title).toBe("Your open loops: 8, 8 overdue, 1 failed");
  });

  it("a row about the system's own work is never hers: not filed under her name, and never in her section (13 Nov 2026)", async () => {
    const { morningSection, trulyHers } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    // At source: posted in her name, it is saved as the team's.
    const posted = await create({ title: "Codex stopped (Stopped:) on a synthetic queue job: 06-example", owner: "sequoia", next_date: "2026-11-05", next_step: "The queue retries hourly by itself." });
    expect(posted.owner).toBe("codex");
    expect((await create({ title: "The nightly synthetic build failed", owner: "sequoia", next_date: "2026-11-05" })).owner).toBe("claude");
    expect((await create({ title: "Sign the synthetic lease", owner: "sequoia", next_date: "2026-11-05" })).owner).toBe("sequoia");
    // In her section: rows already filed under her name before the rule are still kept out.
    const row = (id: string, title: string, over: Record<string, unknown> = {}): any => ({ id, title, owner: "sequoia", status: "open", section: "not_finished", next_date: "2026-11-05", due_date: "2026-11-05", ...over });
    const system = [
      row("olp_s1", "Codex stopped (Stopped:) on a synthetic queue job: 06-example"),
      row("olp_s2", "Claude's run of the synthetic audit did not finish [RUN_HUNG]"),
      row("olp_s3", "The synthetic agent is stuck"),
      row("olp_s4", "Retry the synthetic import"),
      row("olp_s5", "a-repo: a step is stopped", { source_key: "owner/a-repo#BUILD_BROKEN" }),
    ];
    const hers = [
      row("olp_h1", "Sign the synthetic lease"),
      row("olp_h2", "Pick the canonical synthetic domain", { next_step: "Claude brings the numbers to one sitting; you decide." }),
      row("olp_h3", "a-repo: the store account is missing", { source_key: "owner/a-repo#PLAY_ACCOUNT_MISSING" }),
    ];
    for (const l of system) expect(trulyHers(l), l.title).toBe(false);
    for (const l of hers) expect(trulyHers(l), l.title).toBe(true);
    const sec = morningSection([...system, ...hers], "2026-11-10", { origin: "https://boss.test" });
    expect(sec.lines.map((l: any) => l.links[0].url.split("loop=")[1]).sort()).toEqual(["olp_h1", "olp_h2", "olp_h3"]);
    expect(sec.title).toBe("Your open loops: 3, 3 overdue");
  });

  it("her row waiting on an open step is hidden and counted, then shows once the step is closed", async () => {
    const step = await create({ title: "Real-phone test", owner: "claude", next_date: "2026-11-20" });
    const hers = await create({ title: "Store accounts", owner: "sequoia", next_date: "2026-11-21", blocked_by: step.id });
    const team = await create({ title: "Store products", owner: "claude", next_date: "2026-11-22", blocked_by: hers.id });
    const { visibleLoops } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    let d = await list();
    expect(d.waiting).toBe(1);
    expect(visibleLoops(d.loops).shown.map((l: any) => l.id).sort()).toEqual([step.id, team.id].sort());
    expect((await apiJson(`/api/open-loops/${step.id}/close`, { method: "POST", body: { reason: "" } })).status).toBe(400);
    expect((await apiJson(`/api/open-loops/${step.id}/close`, { method: "POST", body: { reason: "Passed on a real phone" } })).status).toBe(200);
    d = await list();
    expect(d.waiting).toBe(0);
    expect(visibleLoops(d.loops).shown.map((l: any) => l.id)).toContain(hers.id);
  });

  it("a late team row goes to Simone, never a repair task; a row that needs her is a reminder on the Updates page", async () => {
    // A team row with a written step, four days late.
    const team = await create({ title: "Fix the sitemap build", next_step: "Fix the sitemap script and run it again.", owner: "claude", next_date: "2026-11-06", due_date: "2026-11-06" });
    // Needs her: a named-stop row about her Play account, one day late (team-owned, still hers).
    const play = await create({ title: "KeepMyProof on Google Play", next_step: "Finish the Google Play ID check.", owner: "codex", next_date: "2026-11-09", due_date: "2026-11-09" });
    // Her own row, one day late; and a team row with no step written (fail closed: hers).
    const mine = await create({ title: "Pay for the accounts", owner: "sequoia", next_date: "2026-11-09", due_date: "2026-11-09" });
    const blank = await create({ title: "Something unclear", owner: "claude", next_date: "2026-11-09", due_date: "2026-11-09" });
    await create({ title: "An idea", owner: "sequoia", section: "parked", next_date: "2026-01-01", due_date: "2026-01-01" });
    await env.DB.prepare(`DELETE FROM boss_task_notices WHERE kind = 'open_loop_reminder'`).run();

    const first = await runOpenLoopsDaily(env as any, NOW);
    // Only the four-day row is handed: the one-day rows were edited after NOW, so they are not "untouched" yet.
    expect(first).toMatchObject({ ran: true, handed: [team.id], failed: 1 });
    expect([...(first.reminders ?? [])].sort()).toEqual([play.id, mine.id, blank.id].sort());
    const sec = await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'open_loops'`).first<{ body: string }>();
    expect(JSON.parse(sec!.body).lines.map((l: any) => l.text).join("\n")).toContain("Pay for the accounts");

    // The reminder is three plain parts on the Updates page (needs_her 0: never emailed, 7 Nov 2026).
    const notes = await env.DB.prepare(`SELECT task_id, subject, body, needs_her FROM boss_task_notices WHERE kind = 'open_loop_reminder'`).all<any>();
    expect(notes.results.length).toBeGreaterThan(0);
    expect(notes.results.every((n: any) => n.needs_her === 0)).toBe(true);
    const playNote = notes.results.find((n: any) => n.task_id === play.id);
    expect(playNote.subject).toBe("Reminder: KeepMyProof on Google Play");
    expect(playNote.body).toMatch(/What is waiting: .*\nWhy it is yours: .*\nWhat clears it: Finish the Google Play ID check\./);
    expect(notes.results.map((n: any) => n.task_id)).not.toContain(team.id);
    const tasks = await env.DB.prepare(`SELECT title FROM tasks WHERE title LIKE 'Open loop overdue:%'`).all<{ title: string }>();
    expect(tasks.results).toEqual([]);

    // The next day: no second reminder. Three days on: reminder 2.
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    expect(await runOpenLoopsDaily(env as any, NOW + 86_400_000)).toMatchObject({ reminders: [] });
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    expect((await runOpenLoopsDaily(env as any, NOW + 3 * 86_400_000)).reminders).toHaveLength(3);
  });
  /*
   * THE SAFETY NET (owner, 31 Dec 2026: "there needs to be a safety net for these thins in case u didn get ot it hat day").
   */
  const DAY = 86_400_000;
  const dated = async (title: string, day: string, more: Record<string, unknown> = {}) => {
    const row = await create({ title, next_step: "Run the script again.", next_date: day, due_date: day, ...more });
    await touched(row.id, NOW - 5 * DAY);
    return row;
  };
  const touched = (id: string, at: number) => env.DB.prepare(`UPDATE owner_open_loops SET updated_at = ? WHERE id = ?`).bind(at, id).run();
  const row = (id: string) => env.DB.prepare(`SELECT * FROM owner_open_loops WHERE id = ?`).bind(id).first<any>();
  const netTasks = async () => (await env.DB.prepare(`SELECT title, input FROM tasks WHERE title LIKE 'Open Loops safety net:%' ORDER BY created_at`).all<any>()).results;
  const runOn = async (days: number) => {
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    return runOpenLoopsDaily(env as any, NOW + days * DAY);
  };

  it("one day past and untouched goes to Simone's work list; three days reads FAILED and the morning email names it", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE title LIKE 'Open Loops safety net:%'`).run();
    const today = await dated("Due today", "2026-11-10");
    const one = await dated("One day late", "2026-11-09");
    const edited = await dated("One day late, edited today", "2026-11-09");
    await touched(edited.id, NOW - 3_600_000);
    const two = await dated("Two days late", "2026-11-08");
    const three = await dated("Three days late", "2026-11-07");
    // A work row with only a suggested day: never FAILED (14 Dec), but Simone still gets it.
    const suggested = await dated("Suggested day only", "2026-11-01", { due_date: null });

    const ran = await runOn(0);
    expect(ran).toMatchObject({ ran: true, failed: 1 });
    expect([...ran.handed!].sort()).toEqual([one.id, two.id, three.id, suggested.id].sort());
    const filed = await netTasks();
    expect(filed).toHaveLength(1);
    const input = JSON.parse(filed[0].input);
    expect(input).toMatchObject({ source: "simone_booked", unit: "follow-up", agent: "simone" });
    expect(input.body).toContain(three.id);
    expect(input.body).not.toContain(today.id);
    expect((await row(one.id)).repair_for).toBe("net:2026-11-10");

    const { groupOf, todayLoopCounts } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    const loops = (await env.DB.prepare(`SELECT * FROM owner_open_loops`).all<any>()).results;
    const byId = new Map(loops.map((l: any) => [l.id, l]));
    const groups = Object.fromEntries(loops.map((l: any) => [l.title, groupOf(l, byId, "2026-11-10")]));
    expect(groups).toMatchObject({ "Two days late": "work", "Three days late": "broken", "Suggested day only": "work" });
    expect(todayLoopCounts(loops.filter((l: any) => l.id === three.id), "2026-11-10")).toEqual({ open: 1, yours: 0 });

    const sec = JSON.parse((await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'open_loops'`).first<{ body: string }>())!.body);
    expect(sec.title).toBe("Your open loops: 0, none overdue, 1 failed");
    expect(sec.lines.map((l: any) => l.text)).toEqual(["Failed: Three days late (due Sat Nov 7). Nobody finished it."]);
  });

  it("a check that never ran reads FAILED too; her own row and a parked one never do", async () => {
    const { lapsed } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    const base = { status: "open", owner: "claude", business: "spry", next_date: "2026-11-01", due_date: null } as const;
    expect(lapsed({ ...base, section: "proving" }, "2026-11-10")).toBe(true);
    expect(lapsed({ ...base, section: "not_finished", is_check: 1 }, "2026-11-10")).toBe(true);
    expect(lapsed({ ...base, section: "parked" }, "2026-11-10")).toBe(false);
    expect(lapsed({ ...base, section: "proving", owner: "sequoia" }, "2026-11-10")).toBe(false);
    expect(lapsed({ ...base, section: "not_finished" }, "2026-11-10")).toBe(false);
  });

  it("a wait is nudged twice and then becomes her decision; a moved day starts over", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE title LIKE 'Open Loops safety net:%'`).run();
    const wait = await dated("Scooter to send the list", "2026-11-09", { section: "parked" });
    const moved = await dated("The vendor to reply", "2026-11-09", { section: "parked" });

    expect([...(await runOn(0)).nudged!].sort()).toEqual([wait.id, moved.id].sort());
    expect(JSON.parse((await netTasks())[0].input).body).toContain("nudge 1, was waiting until 2026-11-09");
    // Nothing for three days, then the second nudge.
    expect((await runOn(2)).nudged).toEqual([]);
    // An answer: the day moved on, so the next miss starts at nudge 1 again.
    // Saved the way the message tells Simone to (`loop move --due`), through the real route.
    expect((await apiJson(`/api/open-loops/${moved.id}`, { method: "PUT", body: { due_date: "2026-11-12" } })).status).toBe(200);
    expect(JSON.parse((await netTasks())[0].input).body).toContain("`loop move <id> --due <day>");
    const second = await runOn(3);
    expect([...second.nudged!].sort()).toEqual([wait.id, moved.id].sort());
    expect((await row(wait.id)).repair_for).toBe("nudge:2026-11-13#2");
    expect((await row(moved.id)).repair_for).toBe("nudge:2026-11-13#1");
    expect((await runOn(5)).decided).toEqual([]);

    const third = await runOn(6);
    expect(third.decided).toEqual([wait.id]);
    const now = await row(wait.id);
    expect(now).toMatchObject({ section: "decide", owner: "sequoia", status: "open" });
    expect(now.next_step).toMatch(/^Simone was asked to nudge twice and no answer was recorded: chase it, drop it, or decide without them\. Was: Run the script again\./);
    const sec = JSON.parse((await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'open_loops'`).first<{ body: string }>())!.body);
    expect(sec.title).toContain("Your open loops: 1");
  });

  it("when Simone's list cannot be written, nothing is marked as handed and the section still goes out", async () => {
    const late = await dated("Late and unfiled", "2026-11-07");
    const db = new Proxy(env.DB, { get: (d, k) => k === "prepare"
      ? (sql: string) => { if (sql.includes("INSERT INTO tasks")) throw new Error("tasks is down"); return d.prepare(sql); }
      : typeof (d as any)[k] === "function" ? (d as any)[k].bind(d) : (d as any)[k] });
    await env.DB.prepare(`DELETE FROM tasks WHERE title LIKE 'Open Loops safety net:%'`).run();
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    const ran = await runOpenLoopsDaily({ ...(env as any), DB: db }, NOW);
    expect(ran).toMatchObject({ ran: true, handed: [], not_handed: "tasks is down", failed: 1 });
    expect((await row(late.id)).repair_for).toBeNull();
    expect((await runOn(1)).handed).toEqual([late.id]);
  });

  it("a late row re-planned with both days stops reading FAILED, and a check with a later hard day is not late", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE title LIKE 'Open Loops safety net:%'`).run();
    const late = await dated("Late, then re-planned", "2026-11-05");
    await apiJson(`/api/open-loops/${late.id}`, { method: "PUT", body: { next_date: "2026-11-20", due_date: "2026-11-20" } });
    await touched(late.id, NOW - 5 * DAY);
    const check = await dated("Check, hard day ahead", "2026-11-05", { due_date: "2026-11-20", is_check: true });
    const ran = await runOn(0);
    expect(ran.handed).not.toContain(late.id);
    expect(ran.handed).not.toContain(check.id);
    expect(ran.failed).toBe(0);
  });

  it("a second run the same day hands nothing more, so no row is marked that Simone never got", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE title LIKE 'Open Loops safety net:%'`).run();
    const first = await dated("Late and handed", "2026-11-08");
    expect((await runOn(0)).handed).toEqual([first.id]);
    const second = await dated("Late, seen on the second run", "2026-11-08");
    expect((await runOn(0)).handed).toEqual([]);
    expect((await row(second.id)).repair_for).toBeNull();
  });

  it("ten rows a day, the never-handed first", async () => {
    const { netDue } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    const { dayIdInZone } = await import("../../src/shared/boss/timezone");
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: "olp_" + String(i).padStart(2, "0"), status: "open" as const, section: "not_finished" as const, owner: "claude", business: "spry",
      due_date: "2026-11-01", next_date: "2026-11-01", updated_at: 0, repair_for: i < 10 ? "net:2026-11-09" : null,
    }));
    const { hand } = netDue(rows, "2026-11-10", { dayOf: dayIdInZone });
    expect(hand).toHaveLength(10);
    expect(hand.slice(0, 2).map((h) => h.loop.id)).toEqual(["olp_10", "olp_11"]);
  });
  it("landed, waiting on proof: a proving row needs its PR, is never open, overdue or chased, and comes back on request (27 Nov 2026)", async () => {
    const { isOverdue, visibleLoops, morningSection } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    // No PR, or a PR that is not "owner/repo#123": refused, on create and on edit.
    expect((await apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Keeps every entry", owner: "sequoia", title: "TEST proving no PR", section: "proving" } })).status).toBe(400);
    expect((await apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Keeps every entry", owner: "sequoia", title: "TEST proving bad PR", section: "proving", proof_pr: "seq-bin 198" } })).status).toBe(400);
    const row = await create({ title: "TEST synthetic form keeps nothing", owner: "sequoia", next_date: "2026-11-05", next_step: "Check it kept the entry." });
    expect((await apiJson(`/api/open-loops/${row.id}`, { method: "PUT", body: { section: "proving" } })).status).toBe(400);
    expect((await apiJson(`/api/open-loops/${row.id}`, { method: "PUT", body: { section: "proving", proof_pr: "seq23/seq-bin#x" } })).status).toBe(400);
    const moved = await apiJson(`/api/open-loops/${row.id}`, { method: "PUT", body: { section: "proving", proof_pr: "seq23/seq-bin#198" } });
    expect(moved.status).toBe(200);
    expect(moved.body.data.loop).toMatchObject({ section: "proving", proof_pr: "seq23/seq-bin#198", status: "open" });
    // Her row, its date long past: still not on the main list, not late, not in her email, no reminder.
    const loops = (await list()).loops;
    expect(visibleLoops(loops).shown.map((l: any) => l.id)).not.toContain(row.id);
    expect(isOverdue(loops.find((l: any) => l.id === row.id), "2026-11-10")).toBe(false);
    expect(morningSection(loops, "2026-11-10", { origin: "https://boss.test" }).title).toBe("Your open loops: 0, none overdue");
    await env.DB.prepare(`DELETE FROM boss_task_notices WHERE kind = 'open_loop_reminder'`).run();
    const ran = await runOpenLoopsDaily(env as any, NOW);
    expect(ran).toMatchObject({ ran: true, shown: 0, overdue: 0, handed: [], reminders: [] });
    // "Bring back": it is on the main list again (and late), its PR kept for the record.
    const back = await apiJson(`/api/open-loops/${row.id}`, { method: "PUT", body: { section: "not_finished" } });
    expect(back.body.data.loop).toMatchObject({ section: "not_finished", proof_pr: "seq23/seq-bin#198" });
    expect(visibleLoops((await list()).loops).shown.map((l: any) => l.id)).toContain(row.id);
  });
  it("growth, parked until Noelle's plan: no date, never open, overdue or chased, and comes back on request (2 Dec 2026)", async () => {
    const { isOverdue, visibleLoops, morningSection } = await import("../../src/shared/boss/openLoops/openLoops.mjs");
    const row = await create({ title: "TEST growth row", owner: "sequoia", next_date: "2026-11-05", next_step: "Post the first Short." });
    const moved = await apiJson(`/api/open-loops/${row.id}`, { method: "PUT", body: { section: "growth" } });
    expect(moved.status).toBe(200);
    expect(moved.body.data.loop).toMatchObject({ section: "growth", next_date: null, status: "open" });
    const made = await apiJson("/api/open-loops", { method: "POST", body: { business: "spry", finish_line: "Shorts live", owner: "claude", title: "TEST growth new", section: "growth", next_date: "2026-11-01" } });
    expect(made.status).toBe(201);
    const loops = (await list()).loops;
    for (const id of [row.id, made.body.data.loop.id]) {
      expect(loops.find((l: any) => l.id === id)).toMatchObject({ section: "growth", next_date: null });
      expect(visibleLoops(loops).shown.map((l: any) => l.id)).not.toContain(id);
      expect(isOverdue(loops.find((l: any) => l.id === id), "2026-11-10")).toBe(false);
    }
    expect(morningSection(loops, "2026-11-10", { origin: "https://boss.test" }).title).toBe("Your open loops: 0, none overdue");
    await env.DB.prepare(`DELETE FROM boss_task_notices WHERE kind = 'open_loop_reminder'`).run();
    expect(await runOpenLoopsDaily(env as any, NOW)).toMatchObject({ ran: true, shown: 0, overdue: 0, handed: [], reminders: [] });
    const back = await apiJson(`/api/open-loops/${row.id}`, { method: "PUT", body: { section: "not_finished" } });
    expect(back.body.data.loop).toMatchObject({ section: "not_finished" });
    expect(visibleLoops((await list()).loops).shown.map((l: any) => l.id)).toContain(row.id);
  });
});
