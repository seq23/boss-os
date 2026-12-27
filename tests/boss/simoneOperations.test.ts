import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { dayIdInZone } from "../../src/shared/boss/timezone";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { apiJson, row } from "./helpers";

it("keeps one fresh inventory, makes it available to Simone, and publishes a same-day warning and morning note", async () => {
  const day = dayIdInZone(Date.now());
  const token = "olt_" + "a".repeat(64);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
    .bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  const headers = { authorization: `Bearer ${token}` };
  const issues = ["NOT WORKING: Office reply — the owner’s mailbox had no copy."];
  const body = { day, issues, proposal: null, rows: [{ id: "worker-check:pnp-corporate-outreach", name: "Office reply", kind: "schedule",
    aim: "Deliver the reply", state: "missing", coverage: "listed", evidence: "The owner’s mailbox had no copy." }] };
  expect((await apiJson("/api/simone/operations")).status).toBe(503);
  expect((await apiJson("/api/simone/operations/inputs")).status).toBe(401);
  const input = (await apiJson("/api/simone/operations/inputs", { headers })).body.data;
  expect(input.agents.length).toBeGreaterThan(1);
  expect(input.duties.length).toBeGreaterThan(1);
  expect(input.workerEvidence).toMatchObject({ dutyBatches: expect.any(Object), runs: expect.any(Object), workflows: expect.any(Object),
    worker: expect.any(Object), properties: expect.any(Object) });
  expect((await apiJson("/api/simone/operations/report", { method: "POST", headers, body: { ...body, rows: [] } })).status).toBe(400);
  expect((await apiJson("/api/simone/operations/report", { method: "POST", body })).status).toBe(401);
  const oversized = "x".repeat(850_001);
  expect((await apiJson("/api/simone/operations/report", { method: "POST", headers, body: oversized })).status).toBe(413);
  expect((await apiJson("/api/simone/stop", { method: "POST", body: { stopped: true } })).status).toBe(200);
  expect((await apiJson("/api/simone/operations/inputs", { headers })).body.data).toEqual({ day, stopped: true });
  expect((await apiJson("/api/simone/operations/report", { method: "POST", headers, body })).status).toBe(409);
  expect((await apiJson("/api/simone/operations")).status).toBe(503);
  expect((await apiJson("/api/simone/stop", { method: "POST", body: { stopped: false } })).status).toBe(200);
  const relay = () => apiJson("/api/simone/operations/report", { method: "POST", headers, body });
  expect((await relay()).body.data).toEqual({ saved: true, rows: 1, coverage: expect.stringMatching(/^Work owed and done: /) });
  expect((await relay()).body.data).toEqual({ saved: false, rows: 1, coverage: expect.stringMatching(/^Work owed and done: /) });
  expect((await apiJson("/api/simone/operations/inputs", { headers })).body.data).toEqual({ day, checked: true });
  expect((await apiJson("/api/system/settings/simone_operations", { method: "PUT", body: { value: "{}" } })).status).toBe(400);
  const shown = (await apiJson("/api/simone/operations")).body.data;
  expect(shown).toMatchObject({ ...body, issues: expect.arrayContaining(issues) });
  // The day's faults first, then every job that is off with why (24 Dec 2026). A pause is never a warning.
  expect(shown.issues[0]).toBe(issues[0]);
  expect(shown.issues.length).toBeGreaterThan(1);
  expect(shown.issues.slice(1).filter((line: string) => !line.startsWith("PAUSED: "))).toEqual([]);
  expect((await apiJson("/api/scorecard")).body.data.workerChecks).toEqual([
    { id: body.rows[0]!.id, name: body.rows[0]!.name, state: body.rows[0]!.state, evidence: body.rows[0]!.evidence },
  ]);
  expect(await row("SELECT count(*) AS n FROM boss_task_notices WHERE subject LIKE 'NOT WORKING:%'")).toEqual({ n: 1 });
  expect(await row("SELECT json_extract(body, '$.lines[0]') AS evidence FROM morning_sections WHERE section = 'operations'"))
    .toEqual({ evidence: issues[0] });
  // The list of off jobs is on the screen, not in the note she is mailed.
  expect((await row<{ body: string }>("SELECT body FROM morning_sections WHERE section = 'operations'"))!.body).not.toContain("PAUSED:");
  // Her email holds the whole morning on an /api link: the note links a screen (28 Nov 2026).
  expect(await row("SELECT json_extract(body, '$.link.url') AS url FROM morning_sections WHERE section = 'operations'"))
    .toEqual({ url: expect.stringMatching(/^https:\/\/[^/]+\/\?tab=updates$/) });
  await fileSimoneMessage(env, { source: "simone_daily", subject: "Operating check", body: "Read the results." });
  const call = (await claimSimone(env))!;
  await expect(simoneTool(env, { id: call.id, lease: call.lease, tool: "operations" }))
    .resolves.toMatchObject({ ok: true, total: 1, attention: body.rows, attentionCount: 1, issues: shown.issues,
      counts: { state: { missing: 1 }, coverage: { listed: 1 } }, nextPage: 1 });
  await expect(simoneTool(env, { id: call.id, lease: call.lease, tool: "operations", task: 1 }))
    .resolves.toMatchObject({ ok: true, total: 1, rows: body.rows, nextPage: null });
});

/*
 * 28 Nov 2026: "Simone's daily work" failed SIMONE_STEP_CAP. The operations read paged 20 rows a call,
 * so a 727-row inventory cost 37 of her 100 tool calls before she acted. The faults now come in ONE
 * call with their ids, and a full walk of 800 rows costs at most 10 calls, measured on the task row.
 */
it("hands Simone every fault with its id in one call and walks 800 rows in at most ten", async () => {
  const { SIMONE_TOOL_STEPS } = await import("../../src/worker/boss/agents/simoneAuthority");
  const day = dayIdInZone(Date.now());
  const rows = Array.from({ length: 800 }, (_, i) => {
    const fault = i % 26 === 0 && i < 780; // 30 faults spread through the list
    const paused = i === 799; // a paused row is never a fault
    return { id: `row-${i}`, name: `Row ${i}`, kind: "schedule", aim: "Run", evidence: fault ? "No proof." : "Ran today.",
      coverage: paused ? "paused" : (fault && i % 4 === 0 ? "not_running" : "listed"),
      state: paused ? "missing" : (fault ? (i % 4 === 0 ? "verified" : "missing") : "verified") };
  });
  const faults = rows.filter((r) => r.coverage === "not_running" || (r.coverage === "listed" && r.state === "missing")).map((r) => r.id);
  expect(faults).toHaveLength(30);
  const issues = faults.map((id) => `NOT WORKING: ${id} — no proof.`);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('simone_operations', ?, ?)")
    .bind(JSON.stringify({ day, rows, issues, proposal: null }), Date.now()).run();
  const id = await fileSimoneMessage(env, { source: "simone_daily", subject: "Simone’s daily work", body: "Read the inventory." }, "budget", 1);
  const call = (await claimSimone(env, 2))!;
  expect(call.id).toBe(id);
  const steps = async () => (await row<{ n: number }>("SELECT json_extract(input, '$.simone_tool_steps') AS n FROM tasks WHERE id = ?", id))!.n;
  const summary = await simoneTool(env, { id, lease: call.lease, tool: "operations" }) as Record<string, any>;
  expect(await steps()).toBe(1);
  expect(summary).toMatchObject({ ok: true, total: 800, attentionCount: 30, issueCount: 30, nextPage: 1 });
  expect(summary.attention.map((r: { id: string }) => r.id)).toEqual(faults);
  expect(summary.issues).toEqual(issues);
  expect(summary.counts.coverage).toMatchObject({ paused: 1 });
  expect(summary.rows).toBeUndefined();
  const seen: string[] = [];
  let page: number | null = summary.nextPage;
  while (page != null) {
    const result = await simoneTool(env, { id, lease: call.lease, tool: "operations", task: page }) as Record<string, any>;
    expect(result.ok).toBe(true);
    seen.push(...result.rows.map((r: { id: string }) => r.id));
    page = result.nextPage;
  }
  expect(seen).toEqual(rows.map((r) => r.id));
  expect(await steps()).toBeLessThanOrEqual(10);
  expect(await steps()).toBeLessThan(SIMONE_TOOL_STEPS / 5);
});

it("hands the arrival check yesterday's agent mail and the reply cards each kept morning carried (28 Nov 2026)", async () => {
  const { startOfDay } = await import("../../src/shared/boss/schedule/clock.mjs");
  const { arrivalInputs } = await import("../../src/worker/boss/agents/simoneOperations");
  const now = Date.now();
  const today = startOfDay(now);
  const yesterday = startOfDay(today - 1);
  const ins = env.DB.prepare(`INSERT INTO boss_sent_mail (id, message_id, sent_at, delivery_state, from_addr, to_addr, subject, object_key, thread_id, layout)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  await env.DB.batch([
    ins.bind("aaaaaaaa-1111-4222-8333-444455556666", "<y1@example.test>", yesterday + 3_600_000, "sent", "simone@sequoiataylor.com", "owner@example.test", "Yesterday", "k1", "t1", "digest"),
    ins.bind("bbbbbbbb-1111-4222-8333-444455556666", "<y2@example.test>", yesterday + 7_200_000, "failed", "simone@sequoiataylor.com", "owner@example.test", "Refused", "k2", "t2", "note"),
    ins.bind("cccccccc-1111-4222-8333-444455556666", "<t1@example.test>", today + 60_000, "sent", "simone@sequoiataylor.com", "owner@example.test", "Today", "k3", "t3", "note"),
  ]);
  const payload = JSON.stringify({ decide: [{ key: "reply:pnp:<r1@example.test>" }, { key: "lp:1" }], still_yours: [{ key: "reply:pnp:<r0@example.test>" }] });
  await env.DB.prepare("INSERT INTO morning_digests (day, payload, sent_at, created_at, updated_at) VALUES (?,?,?,?,?)")
    .bind(dayIdInZone(yesterday + 3_600_000), payload, yesterday + 3_600_000 + 30_000, yesterday + 3_500_000, yesterday + 3_600_000).run();
  // A reply shown three weeks ago is still on a kept morning the check reads (27 Dec 2026: only ten were).
  for (let back = 2; back <= 25; back++) {
    await env.DB.prepare("INSERT INTO morning_digests (day, payload, sent_at, created_at, updated_at) VALUES (?,?,?,?,?)")
      .bind(dayIdInZone(today - back * 86_400_000 + 3_600_000), JSON.stringify({ decide: [{ key: `reply:pnp:<old${back}@example.test>` }] }), null, today - back * 86_400_000, today - back * 86_400_000).run();
  }
  const got = await arrivalInputs(env.DB, now);
  expect(got.mornings.flatMap((m: { keys: string[] }) => m.keys)).toContain("reply:pnp:<old25@example.test>");
  // Only what was recorded as sent yesterday: never a refused send, never today's.
  expect((got.sent as { message_id: string }[]).map((r) => r.message_id)).toEqual(["<y1@example.test>"]);
  const kept = got.mornings.find((m: { day: string }) => m.day === dayIdInZone(yesterday + 3_600_000))!;
  expect(kept.keys).toEqual(["reply:pnp:<r1@example.test>", "reply:pnp:<r0@example.test>"]);
  expect(kept.mail).toMatchObject({ id: "aaaaaaaa-1111-4222-8333-444455556666", layout: "digest", from_addr: "simone@sequoiataylor.com" });
  expect(JSON.stringify(got)).not.toContain("Yesterday");
});
