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
 *   3. an overdue row Danielle can do opens ONE silent repair (never a second on the next tick); one
 *      that needs her (her row, her account, a step only she holds, or nothing written) opens no job
 *      and writes ONE reminder per slot (owner, 2 Nov 2026), a row on the Updates page since 7 Nov 2026.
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
    expect(sec.lines).toHaveLength(5);
    expect(JSON.stringify(sec.lines)).not.toMatch(/A team row|The team has|more of yours/);
    expect(sec.title).toBe("Your open loops: 8, 8 overdue");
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

  it("an overdue row Danielle can do is one silent repair; one that needs her is a reminder (on the Updates page) and no job (2 Nov 2026)", async () => {
    // Doable: a team row with a written step and nothing only she holds, four days late.
    const team = await create({ title: "Fix the sitemap build", next_step: "Fix the sitemap script and run it again.", owner: "claude", next_date: "2026-11-06", due_date: "2026-11-06" });
    // Needs her: a named-stop row about her Play account, one day late (team-owned, still hers).
    const play = await create({ title: "KeepMyProof on Google Play", next_step: "Finish the Google Play ID check.", owner: "codex", next_date: "2026-11-09", due_date: "2026-11-09" });
    // Her own row, one day late; and a team row with no step written (fail closed: hers).
    const mine = await create({ title: "Pay for the accounts", owner: "sequoia", next_date: "2026-11-09", due_date: "2026-11-09" });
    const blank = await create({ title: "Something unclear", owner: "claude", next_date: "2026-11-09", due_date: "2026-11-09" });
    await create({ title: "An idea", owner: "sequoia", section: "parked", next_date: "2026-01-01", due_date: "2026-01-01" });
    await env.DB.prepare(`DELETE FROM boss_task_notices WHERE kind = 'open_loop_reminder'`).run();

    const first = await runOpenLoopsDaily(env as any, NOW);
    expect(first).toMatchObject({ ran: true, repairs: [team.id] });
    expect([...(first.reminders ?? [])].sort()).toEqual([play.id, mine.id, blank.id].sort());
    const sec = await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'open_loops'`).first<{ body: string }>();
    expect(JSON.parse(sec!.body).lines.map((l: any) => l.text).join("\n")).toContain("Pay for the accounts");

    // The reminder is three plain parts on the Updates page (needs_her 0: never emailed, 7 Nov 2026); no job was opened for it.
    const notes = await env.DB.prepare(`SELECT task_id, subject, body, needs_her FROM boss_task_notices WHERE kind = 'open_loop_reminder'`).all<any>();
    expect(notes.results.length).toBeGreaterThan(0);
    expect(notes.results.every((n: any) => n.needs_her === 0)).toBe(true);
    const playNote = notes.results.find((n: any) => n.task_id === play.id);
    expect(playNote.subject).toBe("Reminder: KeepMyProof on Google Play");
    expect(playNote.body).toMatch(/What is waiting: .*\nWhy it is yours: .*\nWhat clears it: Finish the Google Play ID check\./);
    expect(notes.results.map((n: any) => n.task_id)).not.toContain(team.id);
    const tasks = await env.DB.prepare(`SELECT title FROM tasks WHERE title LIKE 'Open loop overdue:%'`).all<{ title: string }>();
    expect(tasks.results.map((t) => t.title)).toEqual([`Open loop overdue: Fix the sitemap build [${team.id}]`]);

    // The next day: no second repair, no second reminder. Three days on: reminder 2.
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    expect(await runOpenLoopsDaily(env as any, NOW + 86_400_000)).toMatchObject({ repairs: [], reminders: [] });
    await env.DB.prepare(`DELETE FROM morning_sections`).run();
    expect((await runOpenLoopsDaily(env as any, NOW + 3 * 86_400_000)).reminders).toHaveLength(3);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE title LIKE 'Open loop overdue:%'`).first<{ n: number }>())!.n).toBe(1);
  });
  /*
   * 17 Nov 2026: the real row ("Unsaved edits in ~/GitHub/boss-os") failed at the cloud router on every
   * model; and a row naming an excluded repo threw out of the pass, losing every later repair and reminder.
   */
  it("the unsaved-edits repair is parked for her Mac as a boss-os repo change; an excluded repo never loses the rest of the pass (17 Nov 2026)", async () => {
    const step = (dir: string) => `1 changed file in ${dir}, the oldest from 2026-11-01. Look at them, then save them to GitHub in a pull request or discard them on purpose. The nightly check never touches them itself.`;
    const excluded = await create({ title: "Unsaved edits in ~/GitHub/founder-dilution-dashboard (1 file, oldest 2026-11-01)", next_step: step("~/GitHub/founder-dilution-dashboard"), finish_line: "saved to GitHub or discarded on purpose", owner: "claude", next_date: "2026-11-05", due_date: "2026-11-05" });
    const boss = await create({ title: "Unsaved edits in ~/GitHub/boss-os (1 file, oldest 2026-11-01)", next_step: step("~/GitHub/boss-os"), finish_line: "saved to GitHub or discarded on purpose", owner: "claude", next_date: "2026-11-06", due_date: "2026-11-06" });
    const mine = await create({ title: "Pay for the accounts", owner: "sequoia", next_date: "2026-11-09", due_date: "2026-11-09" });
    await env.DB.prepare(`DELETE FROM boss_task_notices WHERE kind = 'open_loop_reminder'`).run();

    const res = await runOpenLoopsDaily(env as any, NOW);
    expect(res).toMatchObject({ ran: true, repairs: [boss.id], not_admitted: [excluded.id], reminders: [mine.id] });
    const t = await env.DB.prepare(`SELECT id FROM tasks WHERE title = ?`).bind(`Open loop overdue: ${boss.title} [${boss.id}]`).first<{ id: string }>();
    const rc = await env.DB.prepare(`SELECT repo, github_repo, origin, repair_kind FROM repo_changes WHERE task_id = ?`).bind(t!.id).first<any>();
    expect(rc).toMatchObject({ repo: "boss-os", github_repo: "seq23/boss-os", origin: "repair", repair_kind: "open_loop_overdue" });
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
    expect(ran).toMatchObject({ ran: true, shown: 0, overdue: 0, repairs: [], reminders: [] });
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
    expect(await runOpenLoopsDaily(env as any, NOW)).toMatchObject({ ran: true, shown: 0, overdue: 0, repairs: [], reminders: [] });
    const back = await apiJson(`/api/open-loops/${row.id}`, { method: "PUT", body: { section: "not_finished" } });
    expect(back.body.data.loop).toMatchObject({ section: "not_finished" });
    expect(visibleLoops((await list()).loops).shown.map((l: any) => l.id)).toContain(row.id);
  });
});
