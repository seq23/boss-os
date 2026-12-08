import { describe, expect, it } from "vitest";
import { namesCause, parseArgs, runDutyNow } from "../scripts/ops/duty-run-now.mjs";

const jsonRes = (body: unknown, { status = 200, cookie = "" } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(cookie ? { "set-cookie": cookie } : {}),
  json: async () => body,
});

function fakeServer(handlers: Record<string, (req: { method: string; path: string }) => any>) {
  const calls: string[] = [];
  const fetchImpl = async (url: string, init: any = {}) => {
    const path = new URL(url).pathname;
    const method = (init.method ?? "GET").toUpperCase();
    calls.push(`${method} ${path}`);
    if (path === "/api/boss/auth/unlock") return jsonRes({ ok: true }, { cookie: "boss_session=tok; Path=/" });
    const match = Object.entries(handlers).find(([k]) => k === `${method} ${path}` || path.startsWith(k));
    if (!match) return jsonRes({ ok: false, error: `unhandled ${method} ${path}` }, { status: 404 });
    return match[1]({ method, path });
  };
  return { fetchImpl: fetchImpl as any, calls };
}

describe("scripts/ops/duty-run-now.mjs", () => {
  it("parses <duty id> and --parked in either order, and checks cause naming", () => {
    expect(parseArgs(["duty_brokerage_sourcing", "--parked"])).toEqual({ id: "duty_brokerage_sourcing", parked: true });
    expect(parseArgs(["--parked", "duty_brokerage_sourcing"])).toEqual({ id: "duty_brokerage_sourcing", parked: true });
    expect(parseArgs(["duty_invitations"])).toEqual({ id: "duty_invitations", parked: false });
    expect(parseArgs(["not-a-duty"])).toEqual({ id: null, parked: false });

    expect(namesCause("Gmail answered 400")).toBe(false);
    expect(namesCause("Gmail answered 400: invalid_grant")).toBe(true);
    expect(namesCause("suspended")).toBe(true);
    expect(namesCause("")).toBe(false);
  });

  it("with --parked, reads back the parked run and exits 0 naming the run and its seat", async () => {
    let runPolls = 0;
    const { fetchImpl } = fakeServer({
      "POST /api/boss/duties/duty_brokerage_sourcing/run-now": () =>
        jsonRes({ ok: true, data: { fired: true, duty: "duty_brokerage_sourcing", task_id: "tsk_parked_1" } }, { status: 201 }),
      "GET /api/boss/backends/runs": () => {
        runPolls += 1;
        if (runPolls === 1) return jsonRes({ ok: true, data: { runs: [] } });
        return jsonRes({
          ok: true,
          data: {
            runs: [{ id: "brn_parked_1", task_id: "tsk_parked_1", backend_id: "bk_codex", status: "running", claimed_at: null }],
          },
        });
      },
      "GET /api/boss/tasks/tsk_parked_1": () =>
        jsonRes({ ok: true, data: { task: { id: "tsk_parked_1", status: "queued" } } }),
    });

    const out = await runDutyNow({
      id: "duty_brokerage_sourcing",
      parked: true,
      origin: "https://boss.test",
      passcode: "secret",
      fetchImpl,
      sleepImpl: async () => {},
      maxAttempts: 3,
      pollMs: 1,
    });
    expect(out.code).toBe(0);
    expect(out.stdout.join("\n")).toContain("brn_parked_1");
    expect(out.stdout.join("\n")).toContain("bk_codex");
    expect(out.stderr).toEqual([]);
  });

  it("with --parked, a run already in flight is a pass (exit 0) naming the run and seat", async () => {
    const { fetchImpl } = fakeServer({
      "POST /api/boss/duties/duty_brokerage_sourcing/run-now": () =>
        jsonRes({ ok: true, data: { fired: false, reason: "already_in_flight", task_id: "tsk_inflight_1" } }),
      "GET /api/boss/backends/runs": () =>
        jsonRes({
          ok: true,
          data: {
            runs: [{ id: "brn_inflight_1", task_id: "tsk_inflight_1", backend_id: "bk_claude_code", status: "running", claimed_at: null }],
          },
        }),
    });

    const out = await runDutyNow({
      id: "duty_brokerage_sourcing",
      parked: true,
      origin: "https://boss.test",
      passcode: "secret",
      fetchImpl,
      sleepImpl: async () => {},
    });
    expect(out.code).toBe(0);
    expect(out.stdout.join("\n")).toMatch(/already in flight.*brn_inflight_1.*bk_claude_code/);
  });

  it("with --parked, a recorded failure on the run or task still exits 3 with DUTY_FAILED_WITH_REASON", async () => {
    const { fetchImpl } = fakeServer({
      "POST /api/boss/duties/duty_brokerage_sourcing/run-now": () =>
        jsonRes({ ok: true, data: { fired: true, task_id: "tsk_fail_1" } }, { status: 201 }),
      "GET /api/boss/backends/runs": () =>
        jsonRes({
          ok: true,
          data: {
            runs: [{ id: "brn_fail_1", task_id: "tsk_fail_1", backend_id: "bk_codex", status: "failed", error: "Seat refused by budget ceiling" }],
          },
        }),
    });

    const out = await runDutyNow({
      id: "duty_brokerage_sourcing",
      parked: true,
      origin: "https://boss.test",
      passcode: "secret",
      fetchImpl,
      sleepImpl: async () => {},
    });
    expect(out.code).toBe(3);
    expect(out.stderr.join("\n")).toMatch(/DUTY_FAILED_WITH_REASON.*budget ceiling/);
  });

  it("with --parked, a suspended duty exits 3 and a task with no parked run exits 2 (Rule 0)", async () => {
    const suspended = fakeServer({
      "POST /api/boss/duties/duty_brokerage_sourcing/run-now": () =>
        jsonRes({ ok: true, data: { fired: false, reason: "suspended", note: "\"Brokerage Sourcing Sweep\" is suspended." } }),
    });
    const r1 = await runDutyNow({
      id: "duty_brokerage_sourcing",
      parked: true,
      origin: "https://boss.test",
      passcode: "secret",
      fetchImpl: suspended.fetchImpl,
    });
    expect(r1.code).toBe(3);
    expect(r1.stderr.join("\n")).toMatch(/DUTY_FAILED_WITH_REASON.*suspended/);

    const neverParked = fakeServer({
      "POST /api/boss/duties/duty_brokerage_sourcing/run-now": () =>
        jsonRes({ ok: true, data: { fired: true, task_id: "tsk_stuck_q" } }, { status: 201 }),
      "GET /api/boss/backends/runs": () => jsonRes({ ok: true, data: { runs: [] } }),
      "GET /api/boss/tasks/tsk_stuck_q": () => jsonRes({ ok: true, data: { task: { id: "tsk_stuck_q", status: "queued" } } }),
    });
    const r2 = await runDutyNow({
      id: "duty_brokerage_sourcing",
      parked: true,
      origin: "https://boss.test",
      passcode: "secret",
      fetchImpl: neverParked.fetchImpl,
      sleepImpl: async () => {},
      maxAttempts: 2,
      pollMs: 1,
    });
    expect(r2.code).toBe(2);
    expect(r2.stderr.join("\n")).toMatch(/DUTY_CAUSE_NOT_NAMED/);
  });

  it("without --parked, keeps synchronous duty outcome verification intact", async () => {
    const now = 1_700_000_000_000;
    const { fetchImpl } = fakeServer({
      "POST /api/boss/duties/duty_invitations/run-now": () => jsonRes({ ok: true, data: { fired: true } }),
      "GET /api/boss/duties/runs": () =>
        jsonRes({ ok: true, data: { duties: [{ id: "duty_invitations", last_outcome: "ok", last_outcome_at: now + 500 }] } }),
    });
    const out = await runDutyNow({
      id: "duty_invitations",
      parked: false,
      origin: "https://boss.test",
      passcode: "secret",
      fetchImpl,
      now: () => now,
    });
    expect(out.code).toBe(0);
    expect(out.stdout.join("\n")).toContain("duty_invitations: ok");
  });
});
