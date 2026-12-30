import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { checkMemoryCopyFresh, runKendraChecks } from "../../src/worker/boss/alarms/kendra";
import { apiJson } from "./helpers";

it("keeps her memory copy behind the machine token, apart per source, and out of the settings page", async () => {
  const token = "olt_" + "b".repeat(64);
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  const headers = { authorization: `Bearer ${token}` };
  const mac = { group: "simone", source: "mac", files: [{ path: "HANDOFF.md", text: "Left off at the vendor reply." }, { path: "owner-notes.md", text: "Mornings clear." }], left_out: ["notes/2026-01-01.md (an older note; kept on the Mac only)"] };

  expect((await apiJson("/api/simone/memory-copy", { method: "PUT", body: mac })).status).toBe(401);
  expect((await apiJson("/api/simone/memory-copy?group=simone")).status).toBe(401);
  expect((await apiJson("/api/simone/memory-copy", { method: "PUT", headers, body: { ...mac, group: "vault" } })).status).toBe(400);
  expect((await apiJson("/api/simone/memory-copy", { method: "PUT", headers, body: { ...mac, files: [{ path: "../x.md", text: "x" }] } })).status).toBe(400);
  expect((await apiJson("/api/simone/memory-copy", { method: "PUT", headers, body: { ...mac, files: [{ path: "a.md", text: "x".repeat(960_000) }] } })).status).toBe(413);

  expect((await apiJson("/api/simone/memory-copy", { method: "PUT", headers, body: mac })).body.data).toMatchObject({ kept: 2 });
  const cloud = { group: "simone", source: "cloud", files: [{ path: "HANDOFF.md", text: "Cloud run: the vendor answered." }] };
  expect((await apiJson("/api/simone/memory-copy", { method: "PUT", headers, body: cloud })).status).toBe(200);
  const read = (await apiJson("/api/simone/memory-copy?group=simone", { headers })).body.data;
  expect(read.files.map((f: any) => [f.path, f.text, f.from])).toEqual([
    ["HANDOFF.md", "Cloud run: the vendor answered.", "cloud"],
    ["owner-notes.md", "Mornings clear.", "mac"],
  ]);
  expect(read.left_out).toEqual(mac.left_out);
  expect((await apiJson("/api/simone/memory-copy?group=nope", { headers })).status).toBe(400);

  // Never on the settings page, never written from it.
  const settings = (await apiJson("/api/system/settings")).body.data as { key: string }[];
  expect(settings.some((r) => r.key.startsWith("memory_copy:"))).toBe(false);
  expect((await apiJson("/api/system/settings/memory_copy:simone:mac", { method: "PUT", body: { value: "{}" } })).status).toBe(400);
});

it("files one card a day when the Mac says her copy failed, and never keeps a key in it", async () => {
  const token = "olt_" + "c".repeat(64);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  const post = (body: unknown, auth = true) => apiJson("/api/simone/memory-copy/failed", {
    // No session cookie: the Mac has only the machine token, so the door must let this path through.
    method: "POST", headers: { cookie: "", ...(auth ? { authorization: `Bearer ${token}` } : {}) }, body,
  });
  expect((await post({ why: "tasks: fetch failed" }, false)).status).toBe(401);
  expect((await post({})).status).toBe(400);
  const first: any = await post({ why: "tasks: fetch failed" });
  expect(first.status).toBe(200);
  const second: any = await post({ why: `tasks: refused sk-ant-api03-${"a".repeat(90)}` });
  expect(second.body.data.taskId).toBe(first.body.data.taskId);
  const cards = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?").bind(first.body.data.taskId).all();
  expect(cards.results).toHaveLength(1);
  expect(JSON.stringify(cards.results)).toContain("tasks: fetch failed");
});

it("files a second card for a second failing streak on the same day, one for each", async () => {
  const token = "olt_" + "d".repeat(64);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  const post = async (since: string) => ((await apiJson("/api/simone/memory-copy/failed", { method: "POST", headers: { cookie: "", authorization: `Bearer ${token}` }, body: { why: "tasks: fetch failed", since } })) as any).body.data.taskId;
  const first = await post("2026-12-30T01:00:00.000Z");
  expect(await post("2026-12-30T01:00:00.000Z")).toBe(first);
  expect(await post("2026-12-30T04:00:00.000Z")).not.toBe(first);
});

it("raises an alarm when the Mac has not finished a copy for a day, and clears it when it does", async () => {
  const token = "olt_" + "e".repeat(64);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").bind(TOKEN_KEY, await sha256Hex(token), Date.now()).run();
  await env.DB.prepare("DELETE FROM settings WHERE key IN ('memory_copy_seen', 'memory_copy_watch_since')").run();
  const headers = { cookie: "", authorization: `Bearer ${token}` };
  const open = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM system_alarms WHERE alarm_key = 'output:memory-copy-stale' AND status = 'open'").first<{ n: number }>())!.n;
  const hours = (n: number) => n * 60 * 60 * 1000;
  const start = Date.now();

  // Never ran: the day is counted from the first look, not alarmed at once.
  await checkMemoryCopyFresh(env as never, start);
  expect(await open()).toBe(0);
  // Through the alarms tick itself: a check nothing calls would never fire.
  await runKendraChecks(env as never, start + hours(25));
  expect(await open()).toBe(1);

  expect((await apiJson("/api/simone/memory-copy/ran", { method: "POST", headers: { cookie: "" }, body: {} })).status).toBe(401);
  expect((await apiJson("/api/simone/memory-copy/ran", { method: "POST", headers, body: {} })).status).toBe(200);
  const read = (await apiJson("/api/simone/memory-copy?group=simone", { headers })).body as any;
  expect(Date.parse(read.data.seen_at)).toBeGreaterThanOrEqual(start);
  await checkMemoryCopyFresh(env as never, Date.now());
  expect(await open()).toBe(0);
});
