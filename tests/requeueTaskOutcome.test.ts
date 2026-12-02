import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import { waitForOutcome } from "../scripts/ops/requeue-task.mjs";

/**
 * The post-land proof for a requeued task reads three outcomes, not two (13 Nov 2026): a duty that is
 * correctly WAITING for a seat's usage reset (queued, newest named stop USAGE_LIMIT) is not a timeout.
 */
const fast = { pollMs: 1, maxWaitMs: 20, sleep: async () => {} };
const reader = (data: unknown) => async () => data;

describe("requeue-task waitForOutcome", () => {
  it("a queued task under NAMED STOP [USAGE_LIMIT] is waiting for the reset, with its time", async () => {
    const resumeAt = Date.UTC(2026, 10, 14, 13, 0);
    const out = await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({
      task: { status: "queued" },
      events: [
        { event: "dispatched", detail: JSON.stringify({ run_id: "brn_old", backend_id: "bk_codex" }) },
        { event: "named_stop", detail: JSON.stringify({ code: "USAGE_LIMIT", resume_at: resumeAt }) },
      ],
    }) });
    expect(out).toMatchObject({ outcome: "waiting", resumeAt });
  });

  it("a queued task with no stop and no dispatch is still a timeout", async () => {
    const out = await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({ task: { status: "queued" }, events: [] }) });
    expect(out.outcome).toBe("timed_out");
  });

  it("a different named stop is not read as a usage wait", async () => {
    const out = await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({
      task: { status: "queued" }, events: [{ event: "named_stop", detail: JSON.stringify({ code: "NO_SEAT_AVAILABLE", resume_at: 1 }) }],
    }) });
    expect(out.outcome).toBe("timed_out");
  });

  it("dispatched after the stop, and failed, read as before", async () => {
    const dispatched = await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({
      task: { status: "running" },
      events: [
        { event: "named_stop", detail: JSON.stringify({ code: "USAGE_LIMIT", resume_at: 1 }) },
        { event: "dispatched", detail: JSON.stringify({ run_id: "brn_new", backend_id: "bk_codex" }) },
      ],
    }) });
    expect(dispatched).toMatchObject({ outcome: "dispatched", runId: "brn_new", backendId: "bk_codex" });
    const failed = await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({ task: { status: "failed", error: "no" }, events: [] }) });
    expect(failed).toMatchObject({ outcome: "failed", error: "no" });
  });

  it("a task on Simone's seat is claimed by her Mac, never dispatched: queued after the requeue is the outcome", async () => {
    const task = { status: "queued", error: null, input: JSON.stringify({ agent: "simone", source: "simone_daily", unit: "schedule" }) };
    const out = await waitForOutcome("tsk_835d6ff96a1f8fc80606f663bb5d8db1", { ...fast, fetchTask: reader({ task, events: [{ event: "requeued" }] }) });
    expect(out).toMatchObject({ outcome: "mac_seat", status: "queued" });
    for (const status of ["running", "done"]) {
      expect(await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({ task: { ...task, status }, events: [] }) })).toMatchObject({ outcome: "mac_seat", status });
    }
    const failed = await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({ task: { ...task, status: "failed", error: "NO_OUTPUT_LINE" }, events: [] }) });
    expect(failed).toMatchObject({ outcome: "failed", error: "NO_OUTPUT_LINE" });
  });

  it("a queued task on any other seat still waits for its dispatch", async () => {
    const task = { status: "queued", input: JSON.stringify({ agent: "danielle" }) };
    expect((await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({ task, events: [] }) })).outcome).toBe("timed_out");
    expect((await waitForOutcome("tsk_x", { ...fast, fetchTask: reader({ task: { status: "queued", input: "not json" }, events: [] }) })).outcome).toBe("timed_out");
  });
});
