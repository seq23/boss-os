import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
// @ts-expect-error -- .mjs runner has no declaration file
import { priorBuildAttempts, supersedeChange } from "../scripts/ops/repo-change.mjs";

it("counts only dispatched builds since the most recent retry", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-change-attempts-"));
  const dispatch = "=== build on ai-run --role worker started\nOut of plan usage";
  try {
    const current = join(dir, "build-current.log");
    writeFileSync(current, dispatch);
    for (let i = 0; i < 71; i++) {
      writeFileSync(join(dir, `build-wait-${i}.log`), "NAMED STOP [REPAIR_CADENCE_WAIT]");
    }
    expect(priorBuildAttempts(dir, current, null)).toBe(0);
    writeFileSync(join(dir, "build-2026-12-19T16-20-03-000Z.log"), dispatch);
    writeFileSync(join(dir, "build-2026-12-19T16-40-03-000Z.log"), dispatch);
    expect(priorBuildAttempts(dir, current, null)).toBe(2);
    const retry = Date.parse("2026-12-19T16:40:03.000Z");
    expect(priorBuildAttempts(dir, current, retry)).toBe(0);
    writeFileSync(join(dir, "build-2026-12-19T17-00-03-000Z.log"), dispatch);
    expect(priorBuildAttempts(dir, current, retry)).toBe(1);
    writeFileSync(join(dir, "build-unknown.log"), dispatch);
    expect(priorBuildAttempts(dir, current, retry)).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const id = "rc_example";
const reason = "The review was refreshed";
const done = { ok: true, data: { id, phase: "done", superseded_reason: reason } };
const failed = { ok: true, data: { id, phase: "failed" } };

it("closes the old change and verifies the recorded reason", async () => {
  const api = vi.fn().mockResolvedValueOnce(failed).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(done);
  await expect(supersedeChange(id, reason, api)).resolves.toBe(`OUTPUT superseded ${id}: done`);
  expect(api.mock.calls).toEqual([[`/${id}`], [`/${id}/supersede`, { reason }], [`/${id}`]]);
});

it("returns the recorded reason for an already closed change without writing", async () => {
  const api = vi.fn().mockResolvedValue(done);
  await expect(supersedeChange(id, "another reason", api)).resolves.toContain(reason);
  expect(api).toHaveBeenCalledTimes(1);
});

it.each([
  [{ ok: false, status: 409, error: "refused" }, done],
  [{ ok: true }, { ok: true, data: null }],
  [{ ok: true }, failed],
])("stops when closure is refused or cannot be verified", async (reply, readback) => {
  const api = vi.fn().mockResolvedValueOnce(failed).mockResolvedValueOnce(reply).mockResolvedValueOnce(readback);
  await expect(supersedeChange(id, reason, api)).rejects.toThrow();
});
