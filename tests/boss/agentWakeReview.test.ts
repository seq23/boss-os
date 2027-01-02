/**
 * The fresh review of #1329 (1 Jan 2027), its failing cases adopted: a late GitHub failure, a give-back in the middle
 * of a read, an ask that keeps stopping, and what one minute tick reads. Invented data, the network off.
 */
import { env } from "cloudflare:test";
import { beforeEach, expect, it, vi } from "vitest";
import { claimSimone, claimedSimone, fileSimoneMessage, releaseSimone, replySimone } from "../../src/worker/boss/agents/simone";
import { routeSimoneWhenMacIsDown } from "../../src/worker/boss/agents/simoneFallback";
import { giveBackUnstarted, tendLook, wakeCheck, wakeTick } from "../../src/worker/boss/agents/wake";
import { macKey } from "../../src/worker/boss/agents/wakeTimes";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { row } from "./helpers";

const E = env as any;
const MIN = 60_000;
const NOW = Date.UTC(2027, 0, 5, 18, 0);
const gh = { ...E, GITHUB_SEQ23_PAT: "test-pat", BOSS_CLOCK_GITHUB_APP_ID: undefined };
const github = () => vi.fn(async (_u: any, _i?: any) => new Response(null, { status: 204 }));
const ask = (at: number) => fileSimoneMessage(E, { source: "boss_inbound_mail", subject: "A venue", body: "Find the hours.", from: "owner@example.test" }, undefined, at);
const macAt = (at: number) => setSetting(E.DB, macKey("simone"), String(at));
const task = (id: string) => row<any>("SELECT status, attempts FROM tasks WHERE id = ?", id);

beforeEach(async () => {
  await E.DB.prepare("DELETE FROM settings WHERE key LIKE 'agent\\_%' ESCAPE '\\'").run();
  await E.DB.prepare("UPDATE tasks SET status = 'done', finished_at = NULL, created_at = 0 WHERE employee_id IN ('emp_chief','emp_growth')").run();
});

it("A: a late GitHub run that fails must not requeue the ask her Mac is now running", async () => {
  const id = await ask(NOW);
  await macAt(NOW - 60 * MIN);
  const f = github();
  await routeSimoneWhenMacIsDown(gh, NOW, undefined, f as any, { text: false });
  const sent = JSON.parse(String(f.mock.calls[0]![1]!.body)).inputs;
  await giveBackUnstarted(gh, NOW + 11 * MIN);
  await macAt(NOW + 11 * MIN);
  const mac = (await claimSimone(gh, NOW + 11 * MIN, false))!;
  // agent-turn.yml's failure step sends exactly this.
  const released = await releaseSimone(gh, id, Number(sent.lease), "GITHUB_RUN_FAILED", {}, NOW + 12 * MIN);
  const after = await task(id);
  const replied = await replySimone(gh, { id, lease: mac.lease, text: "Open 9 to 5.", work: ["looked"] }, NOW + 13 * MIN);
  console.log("REV_A", JSON.stringify({ released, after, replied, githubLease: sent.lease, macLease: mac.lease }));
  expect(after.status).toBe("running");
});

it("B: a give-back between claimedSimone's read and write must not leave GitHub holding the call", async () => {
  const id = await ask(NOW);
  await macAt(NOW - 60 * MIN);
  const f = github();
  await routeSimoneWhenMacIsDown(gh, NOW, undefined, f as any, { text: false });
  const sent = JSON.parse(String(f.mock.calls[0]![1]!.body)).inputs;
  const DB = new Proxy(E.DB, { get: (t, k) => k === "prepare" ? (sql: string) => {
    if (!/^UPDATE tasks SET input = json_remove\(input, '\$\.agent_unstarted'\)/.test(sql)) return t.prepare(sql);
    return { bind: (...a: any[]) => ({ run: async () => { await giveBackUnstarted(gh, NOW + 11 * MIN); return t.prepare(sql).bind(...a).run(); } }) };
  } : typeof t[k] === "function" ? t[k].bind(t) : t[k] });
  const got = await claimedSimone({ ...gh, DB } as any, id, Number(sent.lease), sent.turn, NOW + 11 * MIN);
  const after = await task(id);
  console.log("REV_B", JSON.stringify({ githubGotTheCall: Boolean(got), after }));
  expect(Boolean(got) && after.status === "queued").toBe(false);
});

it("B2: a GitHub run that starts late takes nothing once her Mac holds the call", async () => {
  const id = await ask(NOW);
  await macAt(NOW - 60 * MIN);
  const f = github();
  await routeSimoneWhenMacIsDown(gh, NOW, undefined, f as any, { text: false });
  const sent = JSON.parse(String(f.mock.calls[0]![1]!.body)).inputs;
  await giveBackUnstarted(gh, NOW + 11 * MIN);
  await macAt(NOW + 11 * MIN);
  expect(await claimSimone(gh, NOW + 11 * MIN, false)).toMatchObject({ id });
  expect(await claimedSimone(gh, id, Number(sent.lease), sent.turn, NOW + 12 * MIN)).toBeNull();
});

it("C: an ask that keeps stopping must not start her Mac every minute", async () => {
  await ask(NOW);
  let rings = 0;
  for (let m = 0; m < 30; m++) {
    const at = NOW + m * MIN;
    const { wake } = await wakeCheck(gh, { simone: { loaded: true, running: false } }, at);
    if (!wake.length) continue;
    rings++;
    const call = await claimSimone(gh, at, false);
    if (call) await releaseSimone(gh, call.id, call.lease, "RUN_FAILED", {}, at + 20_000);
  }
  console.log("REV_C rings in 30 min", rings);
  expect(rings).toBeLessThanOrEqual(4);
});

it("D: rows read by one tick with 5,000 old tasks of hers", async () => {
  const stmts = [];
  for (let i = 0; i < 5000; i++) stmts.push(E.DB.prepare("INSERT INTO tasks (id, lane, title, status, employee_id, input, created_at, finished_at) VALUES (?, 'ops', 'x', 'done', 'emp_chief', '{\"agent\":\"simone\"}', ?, ?)").bind(`rev_${i}`, NOW - 40 * 24 * 3600_000 + i, NOW - 40 * 24 * 3600_000 + i));
  for (let i = 0; i < stmts.length; i += 500) await E.DB.batch(stmts.slice(i, i + 500));
  let read = 0, wrote = 0;
  const wrap = (s: any): any => ({ raw: s, bind: (...a: any[]) => wrap(s.bind(...a)), run: async () => { const r = await s.run(); read += r.meta.rows_read; wrote += r.meta.rows_written; return r; },
    all: async () => { const r = await s.all(); read += r.meta.rows_read; wrote += r.meta.rows_written; return r; }, first: async () => { const r = await s.all(); read += r.meta.rows_read; wrote += r.meta.rows_written; return r.results[0] ?? null; } });
  const DB = { prepare: (q: string) => wrap(E.DB.prepare(q)), batch: async (x: any[]) => { const rs = await E.DB.batch(x.map((w) => w.raw)); for (const r of rs) { read += r.meta.rows_read; wrote += r.meta.rows_written; } return rs; } };
  await macAt(NOW);
  await E.DB.prepare("UPDATE tasks SET finished_at = ? WHERE id = 'rev_4999'").bind(NOW - MIN).run();
  await wakeTick({ ...gh, DB } as any, NOW, github() as any);
  console.log("REV_D busy tick", JSON.stringify({ read, wrote }));
  read = 0; wrote = 0;
  await tendLook({ ...gh, DB } as any, NOW + 300 * MIN);
  console.log("REV_D quiet look filed", JSON.stringify({ read, wrote }));
  await E.DB.prepare("UPDATE tasks SET status = 'done', finished_at = ? WHERE employee_id = 'emp_chief' AND status = 'queued'").bind(NOW + 300 * MIN).run();
  read = 0; wrote = 0;
  await wakeTick({ ...gh, DB } as any, NOW + 301 * MIN, github() as any);
  console.log("REV_D quiet tick", JSON.stringify({ read, wrote }));
  expect(read).toBeLessThan(100); // 5,000 old tasks of hers are never read by a quiet minute
  read = 0; wrote = 0;
  await wakeCheck({ ...gh, DB } as any, { simone: { loaded: true, running: false } }, NOW + 302 * MIN);
  console.log("REV_D mac check", JSON.stringify({ read, wrote }));
  expect(read).toBeLessThan(100); // nor by her Mac's own minute check
});
