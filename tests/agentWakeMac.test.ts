/** Her Mac's one-minute check (scripts/ops/agent-wake.mjs). */
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain Node script with no types
import { jobState, wakeOnce } from "../scripts/ops/agent-wake.mjs";

describe("her Mac's script", () => {
  const printed = (state: string) => ({ status: 0, stdout: `com.example = {\n\tstate = ${state}\n}\n` });

  it("reads loaded from the exit code and running from the text", () => {
    expect(jobState("x", 501, () => ({ status: 113, stdout: "" }))).toEqual({ loaded: false, running: false });
    expect(jobState("x", 501, () => printed("running"))).toEqual({ loaded: true, running: true });
    expect(jobState("x", 501, () => printed("not running"))).toEqual({ loaded: true, running: false });
  });

  it("starts only whom the Worker names, never with -k, and fails loudly on a bad answer", async () => {
    const calls: string[][] = [];
    const run = (args: string[]) => { calls.push(args); return printed("not running"); };
    expect(await wakeOnce({ boss: async () => ({ wake: ["simone"] }), run, uid: 501 })).toBe(1);
    expect(calls.filter((c) => c[0] === "kickstart")).toEqual([["kickstart", "gui/501/com.seq.boss-simone-commands"]]);
    await expect(wakeOnce({ boss: async () => ({}), run, uid: 501 })).rejects.toThrow("WAKE_CHECK_UNREADABLE");
    await expect(wakeOnce({ boss: async () => ({ wake: ["simone"] }), run: (a: string[]) => ({ status: a[0] === "print" ? 0 : 1, stdout: "" }), uid: 501 }))
      .rejects.toThrow("WAKE_KICKSTART_FAILED");
  });
});
