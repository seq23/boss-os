import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import { doorFor, updateRow } from "../../src/shared/boss/mail/noticeGate.mjs";
import { storeOperatingReport } from "../../src/worker/boss/agents/simoneOperations";
import { apiJson, insertTask, row } from "./helpers";

const MONDAY = Date.parse("2027-03-15T13:00:00Z"); // 8am Central, the day after the clocks moved
const DAY = 86_400_000;
const report = (now: number) => ({ day: dayIdInZone(now), issues: [], proposal: null, rows: [{ id: "worker-check:x", name: "A check",
  kind: "schedule", aim: "Do it", state: "verified", coverage: "listed", evidence: "It did." }] });
const used = (tool: string, outcome: string, at: number) => env.DB.prepare(`INSERT INTO agent_actions
  (agent, run_id, call_id, phase, tool, kind, decision, outcome, cost_source, day, at)
  VALUES ('simone', 'run-1', ?, 'result', ?, 'read', 'allowed', ?, 'none', ?, ?)`)
  .bind(`${tool}-${outcome}-${at}`, tool, outcome, dayIdInZone(at), at).run();
const notices = async () => (await env.DB.prepare(
  "SELECT id, body, kind, needs_her FROM boss_task_notices WHERE id LIKE 'simone-powers-%' ORDER BY id").all<{ id: string; body: string; kind: string; needs_her: number }>()).results;

it("puts one powers check a week on the Updates page, from real successful calls only", async () => {
  await used("WebSearch", "ok", MONDAY - 2 * 86_400_000);
  await used("github", "failed", MONDAY - 3 * 86_400_000);
  await storeOperatingReport(env, report(MONDAY), MONDAY);
  const [first, ...rest] = await notices();
  expect(rest).toEqual([]);
  expect(first).toMatchObject({ id: "simone-powers-2027-03-15", kind: "update", needs_her: 0 });
  expect(doorFor(first)).toBe("page");
  // The page shows every line of it, not the first 140 characters: nowhere else holds them.
  expect(updateRow(first).line).toContain("Noelle is off");
  // A failed call is not a use: GitHub is still unused.
  expect(first!.body).toMatch(/Simone has not used these since [^:]+: [^\n]*GitHub/);
  expect(first!.body).not.toMatch(/has not used[^\n]*web search/);
  expect(first!.body).toContain("Noelle is off");
  // Said on Updates only: the operating note in her morning email stays as it was.
  expect((await row<{ body: string }>("SELECT body FROM morning_sections WHERE section = 'operations'"))!.body).not.toContain("has not used these");
  // Tuesday of the same week: the week is already checked, so not even an unread log posts again.
  await env.DB.prepare("ALTER TABLE agent_actions RENAME TO agent_actions_away").run();
  try {
    await storeOperatingReport(env, report(MONDAY + DAY), MONDAY + DAY);
  } finally {
    await env.DB.prepare("ALTER TABLE agent_actions_away RENAME TO agent_actions").run();
  }
  expect((await notices()).length).toBe(1);
});

it("says it couldn't check when the action log cannot be read, and checks again the next day", async () => {
  // Its own week: the database is shared across this file, and 15 March is already checked.
  const LATER = MONDAY + 7 * DAY;
  const mine = async () => (await notices()).filter((n) => n.id.startsWith("simone-powers-2027-03-22"));
  await env.DB.prepare("ALTER TABLE agent_actions RENAME TO agent_actions_away").run();
  try {
    await storeOperatingReport(env, report(LATER), LATER);
  } finally {
    await env.DB.prepare("ALTER TABLE agent_actions_away RENAME TO agent_actions").run();
  }
  const [unread] = await mine();
  expect(unread!.id).toBe("simone-powers-2027-03-22-unread");
  expect(unread!.body).toContain("COULDN'T CHECK: which powers Simone used, because the action log could not be read.");
  // Nothing the log would have shown is called used or unused. Scheduled runs come from the job records, which were read.
  expect(unread!.body).not.toMatch(/has not used[^\n]*(web search|GitHub)|Simone used every/);
  await used("WebSearch", "ok", LATER);
  await storeOperatingReport(env, report(LATER + DAY), LATER + DAY);
  expect((await mine()).map((n) => n.id)).toEqual(["simone-powers-2027-03-22", "simone-powers-2027-03-22-unread"]);
});

it("answers the week-ahead facts, and null (never empty) for a list it could not read", async () => {
  const due = (days: number) => ({ input: JSON.stringify({ due: dayIdInZone(Date.now() + days * 86_400_000) }) });
  const soon = await insertTask({ title: "Due inside the week", ...due(2) });
  await insertTask({ title: "Due past the week", ...due(9) });
  await insertTask({ title: "Already done", status: "completed", ...due(2) });
  expect((await apiJson("/api/morning/week-ahead")).body.data.tasks.map((t: { id: string }) => t.id)).toEqual([soon]);
  const shown = (await apiJson("/api/morning/week-ahead")).body.data;
  expect(shown).toEqual({ tasks: expect.any(Array), loops: expect.any(Array) });
  await env.DB.prepare("ALTER TABLE owner_open_loops RENAME TO open_loops_away").run();
  try {
    expect((await apiJson("/api/morning/week-ahead")).body.data).toEqual({ tasks: expect.any(Array), loops: null });
  } finally {
    await env.DB.prepare("ALTER TABLE open_loops_away RENAME TO owner_open_loops").run();
  }
});
