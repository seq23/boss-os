/**
 * The Promise check's own suite (tests/test_promise_check.py) is Python, and vitest is the gate CI
 * runs. This runs that suite under the gate, so a broken verdict, resume or snapshot rule fails CI
 * instead of sitting in a file nothing runs (4 Dec 2026).
 */
import { it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

it("the Promise check's Python suite passes and really ran its cases", () => {
  const run = spawnSync("python3", ["-B", "-m", "unittest", "discover", "-s", "tests", "-p", "test_promise_check.py"], {
    cwd: join(__dirname, ".."), encoding: "utf8", timeout: 60_000,
  });
  const out = `${run.stdout}${run.stderr}`;
  expect(out).toMatch(/Ran [4-9] tests?/);
  expect(run.status, out).toBe(0);
});
