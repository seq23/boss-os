import { describe, expect, it } from "vitest";
import { applyWorkflows, knownWorkflows } from "../scripts/ops/switch-report.mjs";
import { makerIds } from "../src/shared/boss/switches/pages.mjs";
import schedule from "../src/shared/boss/schedule/manifest.json";

describe("her Mac switches the jobs that add pages", () => {
  it("turns off a page job even when the Schedule has no row for it", async () => {
    const off: string[] = [];
    const kept = new Set<string>();
    const gh = { state: async () => "active", disable: async (id: string) => void off.push(id), enable: async () => {}, liveRuns: async () => [], cancel: async () => {} };
    const record = { add: (id: string) => void kept.add(id), has: (id: string) => kept.has(id), remove: (id: string) => void kept.delete(id) };
    await applyWorkflows({ work: { off: makerIds(), restore: [] }, known: knownWorkflows((schedule as any).rows), gh, record });
    expect(off.sort()).toEqual([...makerIds()].sort());
  });
});
