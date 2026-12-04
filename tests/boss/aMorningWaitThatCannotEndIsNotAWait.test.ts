import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleTask } from "../../src/worker/boss/queue/consumer";
import { materialiseDueDuties } from "../../src/worker/boss/duties/materialise";
import { morningCannotWait } from "../../src/worker/boss/queue/freeRung";
import { ladderOutUntil } from "../../src/worker/boss/duties/deliverReport";
import { MORNING_LAST_START, morningLastStart, morningLastStartAfter, morningStillPossible } from "../../src/shared/boss/schedule/clock.mjs";
import { all, row } from "./helpers";

/**
 * A MORNING WAIT THAT CANNOT END IN TIME IS NOT A WAIT (4 Dec 2026).
 *
 * Camille's briefing had not landed by 07:45 Central for the third time in eight days. It was parked
 * at 04:00 on a seat out of usage until 06:59 Central, and the 30 Nov rule (out of usage is a wait,
 * never a failure) held it all morning: the task read `running`, the email waited to its cap and went
 * without it, and nothing said why. Every reader now asks one derived moment, the morning's last start
 * (clock.mjs: her Mac's rest less one poll, 06:55), and a reset that lands at or after it is said now.
 */

// 4 Dec 2026 is CST: Central = UTC-6.
const at = (h: number, m = 0, day = 4) => Date.UTC(2026, 11, day, h + 6, m);
const BRIEFING = { delivers: "executive_reports" };

describe("the morning's last start is derived, never written", () => {
  it("is her Mac's rest less one poll, 06:55 Central, on the day and the next morning", () => {
    expect(MORNING_LAST_START).toBe(6 * 60 + 55);
    expect(morningLastStart(at(4))).toBe(at(6, 55));
    expect(morningLastStartAfter(at(4))).toBe(at(6, 55));
    expect(morningLastStartAfter(at(6, 55))).toBe(at(6, 55));
    expect(morningLastStartAfter(at(8))).toBe(at(6, 55, 5));
    expect(morningStillPossible(at(4), at(6, 54))).toBe(true);
    expect(morningStillPossible(at(4), at(6, 55))).toBe(false);
  });
});

describe("the dispatcher's usage wait reads the same rule", () => {
  it("morning work whose reset lands after 06:55 cannot wait; one that lands in time can; other work always can", () => {
    expect(morningCannotWait(BRIEFING, at(6, 59), at(4))).toBe(true);
    expect(morningCannotWait(BRIEFING, at(5, 30), at(4))).toBe(false);
    expect(morningCannotWait({ delivers: "practice_week" }, at(12), at(4))).toBe(false);
    expect(morningCannotWait({}, at(12), at(4))).toBe(false);
  });
});

describe("the briefing retry declines while every seat on its ladder is out", () => {
  it("names the earliest reset only when every seat is out; a free or unknown seat lets the retry walk the ladder", () => {
    const now = at(4, 25);
    expect(ladderOutUntil([{ id: "bk_claude_code", exhausted_until: at(6, 59) }, { id: "bk_codex", exhausted_until: at(9) }], now)).toBe(at(6, 59));
    expect(ladderOutUntil([{ id: "bk_claude_code", exhausted_until: at(6, 59) }, { id: "bk_codex", exhausted_until: null }], now)).toBeNull();
    expect(ladderOutUntil([{ id: "bk_claude_code", exhausted_until: at(6, 59) }], now)).toBeNull();
    expect(ladderOutUntil([{ id: "bk_claude_code", exhausted_until: now - 1 }, { id: "bk_codex", exhausted_until: at(9) }], now)).toBeNull();
  });
});

async function seats(until: number | null) {
  await env.DB.prepare(`UPDATE execution_backends SET status = 'enabled', exhausted_until = ?, exhausted_reason = ? WHERE id IN ('bk_claude_code','bk_codex')`)
    .bind(until, until ? "usage limit reached" : null).run();
}

describe("dispatch: the briefing on two seats out for a week is failed out loud, not re-queued in silence", () => {
  beforeEach(() => seats(Date.now() + 7 * 24 * 3_600_000));
  afterEach(() => seats(null));

  it("the task ends failed with the seats' refusal, no USAGE_LIMIT wait, and the decline is on the record", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    const out = await materialiseDueDuties(env as any, Date.now(), "duty_exec_intel");
    expect(out.fired, JSON.stringify(out.skipped)).toHaveLength(1);
    const taskId = out.fired[0]!.task_id!;
    await handleTask(env as any, { taskId, lane: "ops" });
    const t = await row<any>(`SELECT status, error FROM tasks WHERE id = ?`, taskId);
    expect(t.status, "a morning wait that cannot end in time was re-queued").toBe("failed");
    expect(await all<any>(`SELECT 1 FROM task_events WHERE task_id = ? AND event = 'named_stop' AND detail LIKE '%USAGE_LIMIT%'`, taskId)).toHaveLength(0);
    expect(await all<any>(`SELECT 1 FROM system_events WHERE event = 'usage_wait_too_late_for_morning' AND entity_id = ?`, taskId)).toHaveLength(1);
  });
});
