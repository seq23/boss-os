import { describe, expect, it } from "vitest";
import { viewFor } from "../src/shared/boss/switches/model.mjs";
import { MAC_WHY_PREFIX, NEVER_PAUSE, SELF_LABEL, confirmFor, parseKey, plan, seeOnly, stopConfirm, NEVER_WORKFLOWS, targetsOf, wasOnFor } from "../src/shared/boss/switches/flip.mjs";
import { applyPlan, applyWorkflows, scheduleWorkflows, workflowRecord } from "../scripts/ops/switch-report.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import schedule from "../src/shared/boss/schedule/manifest.json";

/**
 * OFF REALLY STOPS A JOB, AND THE PAGE ONLY SAYS SO WHEN IT IS READ BACK (24 Dec 2026, step 2 of "On and off").
 * Her words: "i feel like the other session wp xmas blitz 1 can just do 1-4 and u do the rest".
 * Each case is a way the page could say "off" for a job that still runs, or put back a job she had off.
 */
const NOW = Date.UTC(2026, 11, 24, 13, 0);
const fresh = (v: unknown) => ({ v, at: NOW - 60_000 });
const MAC_ROW = { id: "mac", name: "Mailbox sweep", what: "t", kind: "always", business: "spry", slots: [], trigger: { launchd: ["com.seq.test-mac"], duty: "duty_test" } };
const GH_ROW = { id: "gh", name: "Pin drip", what: "t", kind: "social", business: "spry", slots: [], trigger: { repo: "r", file: ".github/workflows/a.yml" } };

const want = (key: string, holder: string, over: Record<string, unknown> = {}) => ({ key, holder, at: NOW - 3_600_000, was_on: 1, lifted_at: null, ...over });

function page(rows: unknown[], reads: Record<string, { v: unknown; at: number }>, wants: unknown[], duties: Record<string, boolean> = {}) {
  return viewFor({
    manifest: { rows } as any,
    reads: new Map(Object.entries(reads)) as any,
    duties: new Map(Object.entries(duties).map(([id, suspended]) => [id, { suspended }])) as any,
    friends: new Set(),
    map: { entries: [] } as any,
    held: () => false,
    wants: wants as any,
    now: NOW,
  } as any) as any;
}

describe("the page calls a job off only from what was read back", () => {
  const asked = [want("launchd:com.seq.test-mac", "owner"), want("duty:duty_test", "owner")];

  it("a request alone is Turning off, never off", () => {
    const item = page([MAC_ROW], { "launchd:com.seq.test-mac": fresh({ loaded: true }) }, asked, { duty_test: false }).items[0];
    expect(item.flip.turning_off).toBe(true);
    expect(item.state).not.toBe("off");
  });

  it("one switch read off and the other still on stays Turning off", () => {
    const item = page([MAC_ROW], { "launchd:com.seq.test-mac": fresh({ loaded: true }) }, asked, { duty_test: true }).items[0];
    expect(item.flip.turning_off).toBe(true);
    expect(item.flip.reach.map((r: any) => r.off).sort()).toEqual([false, true]);
  });

  it("a Mac read that went stale or never came keeps it Turning off, never off", () => {
    const stale = { "launchd:com.seq.test-mac": { v: { loaded: false }, at: NOW - 3 * 86_400_000 } };
    for (const reads of [stale, {}]) {
      const item = page([MAC_ROW], reads, asked, { duty_test: true }).items[0];
      expect(item.flip.turning_off).toBe(true);
      expect(item.state).not.toBe("off");
    }
  });

  it("a duty that is missing is not seen off", () => {
    const item = page([MAC_ROW], { "launchd:com.seq.test-mac": fresh({ loaded: false }) }, asked, {}).items[0];
    expect(item.flip.turning_off).toBe(true);
    expect(item.flip.reach.find((r: any) => r.kind === "duty").off).toBeNull();
  });

  it("both read off: no longer turning off, and it reads off", () => {
    const item = page([MAC_ROW], { "launchd:com.seq.test-mac": fresh({ loaded: false }) }, asked, { duty_test: true }).items[0];
    expect(item.flip.turning_off).toBe(false);
    expect(item.state).toBe("off");
  });

  it("a friend's GitHub job gets no switch and says why; it is never shown stopped", () => {
    const item = page([{ ...GH_ROW, trigger: { ...GH_ROW.trigger, repo: "WPP-llm" } }], {}, []).items[0];
    expect(item.flip.reach).toEqual([]);
    expect(item.flip.cannot.join(" ")).toMatch(/see only/);
    expect(item.flip.turning_off).toBe(false);
  });

  it("her GitHub job is Turning off until GitHub reads disabled, never before", () => {
    const asked = [want("workflow:r/a.yml", "stop:everything")];
    const read = (state: string, ago = 60_000) => ({ "gh:r/.github/workflows/a.yml": { v: { state }, at: NOW - ago } });
    for (const reads of [{}, read("active"), read("disabled_manually", 3 * 86_400_000), read("not_found")]) {
      expect(page([GH_ROW], reads, asked).items[0].flip.turning_off).toBe(true);
    }
    expect(page([GH_ROW], read("disabled_manually"), asked).items[0].flip.turning_off).toBe(false);
  });

  it("a part with no switch is named beside the part that has one", () => {
    // A friend's workflow has no switch here; her own Mac job beside it does.
    const both = { ...GH_ROW, trigger: { ...GH_ROW.trigger, repo: "WPP-llm", launchd: ["com.seq.test-mac"] } };
    const item = page([both], {}, []).items[0];
    expect(item.flip.partly).toBe(true);
    expect(item.flip.confirm.indexOf("Stays on:")).toBeLessThan(item.flip.confirm.indexOf("Switched off:"));
  });

  it("two askers show both names, and lifting one leaves the other holding", () => {
    const two = [...asked, want("launchd:com.seq.test-mac", "stop:everything")];
    expect(page([MAC_ROW], {}, two).items[0].flip.holders).toEqual(["You", "Stop everything"]);
    const lifted = two.map((w) => (w.holder === "owner" ? { ...w, lifted_at: NOW } : w));
    const item = page([MAC_ROW], {}, lifted).items[0];
    expect(item.flip.holders).toEqual(["Stop everything"]);
    expect(item.flip.turning_off).toBe(true);
  });
});

describe("what can be switched, and what never is", () => {
  it("the safety jobs and this job itself are never reachable", () => {
    for (const label of [...NEVER_PAUSE, SELF_LABEL]) {
      const t = targetsOf({ id: "x", system: "mac", trigger: { launchd: [label] } });
      expect(t.reach).toEqual([]);
      expect(t.cannot.length).toBe(1);
    }
    expect(NEVER_PAUSE).toContain("com.seq.post-land-check");
    expect(NEVER_PAUSE).toContain("com.seq.resume-paused");
  });

  it("every Cloudflare and West Peek OS row reaches nothing; a GitHub-only row reaches its own workflow and no friend's", () => {
    let hers = 0;
    let friends = 0;
    for (const r of (schedule as { rows: any[] }).rows) {
      if (r.system === "cloudflare" || r.system === "west-peek-os" || r.trigger?.wpos) {
        expect(targetsOf(r).reach, r.id).toEqual([]);
        continue;
      }
      if (!r.trigger?.file?.startsWith(".github/workflows/") || !r.trigger.repo || r.trigger.launchd || r.trigger.duty) continue;
      const reach = targetsOf(r).reach;
      if (NEVER_WORKFLOWS.includes(r.id)) {
        expect(reach, r.id).toEqual([]);
      } else if (seeOnly(r.trigger.repo)) {
        friends++;
        expect(reach, r.id).toEqual([]);
      } else {
        hers++;
        expect(reach.map((t: any) => t.key), r.id).toEqual([`workflow:${r.trigger.repo}/${r.trigger.file.split("/").pop()}`]);
      }
    }
    expect(seeOnly("WPP-llm")).toBe(true);
    expect(hers).toBeGreaterThan(0);
    expect(friends).toBeGreaterThan(0);
  });

  it("the database backup, the keep-alives and the jobs that carry reminders can never be switched off from here", () => {
    const rows = (schedule as { rows: any[] }).rows;
    for (const id of ["wkys-db-backup", "aplayer-mode-supabase-keep-alive", "dailystory-supabase-keep-alive", "local-guides-generator-senior-tick", "dailystory-lifecycle-emails"]) {
      expect(targetsOf(rows.find((r) => r.id === id)).reach, id).toEqual([]);
    }
  });

  it("a key that is not a duty or a Mac label is not a key", () => {
    expect(parseKey("workflow:approvalprep/pinterest-refill.yml")).toEqual({ kind: "workflow", id: "approvalprep/pinterest-refill.yml" });
    for (const k of ["workflow:x", "workflow:a/b/c.yml", "workflow:a/b.sh", "launchd:", "launchd:a b", "duty:../x", "launchd:com.seq.a;rm", 5, null]) expect(parseKey(k as any), String(k)).toBeNull();
    expect(parseKey("launchd:com.seq.mailbox")).toEqual({ kind: "launchd", id: "com.seq.mailbox" });
  });
});

describe("Undo restores exactly what was on", () => {
  const k = "duty:d";
  it("puts back only what every asker saw on", () => {
    expect(plan([want(k, "owner", { lifted_at: 1 })]).get(k)).toBe("restore");
    expect(plan([want(k, "owner", { was_on: 0, lifted_at: 1 })]).get(k)).toBe("drop");
    expect(plan([want(k, "owner", { was_on: null, lifted_at: 1 })]).get(k)).toBe("drop");
  });
  it("a Mac job comes back unless an asker saw it off: not seen is not off", () => {
    const mac = "launchd:com.seq.test-mac";
    const lifted = (was_on: number | null, holder = "owner") => want(mac, holder, { was_on, lifted_at: 1 });
    expect(plan([lifted(null)]).get(mac)).toBe("restore");
    expect(plan([lifted(1)]).get(mac)).toBe("restore");
    expect(plan([lifted(0)]).get(mac)).toBe("drop");
    expect(plan([lifted(null), lifted(0, "stop:everything")]).get(mac)).toBe("drop");
  });
  it("holds while any asker is still holding", () => {
    expect(plan([want(k, "owner", { lifted_at: 1 }), want(k, "stop:everything")]).get(k)).toBe("hold");
  });
  it("a second asker inherits what was true before any of them, not what the first one left", () => {
    expect(wasOnFor([want(k, "owner")], false)).toBe(1);
    expect(wasOnFor([want(k, "owner", { was_on: 0 })], true)).toBe(0);
    expect(wasOnFor([], true)).toBe(1);
    expect(wasOnFor([], false)).toBe(0);
    expect(wasOnFor([], null)).toBeNull();
  });
});

describe("the words before a stop name what stays on first", () => {
  const manifest = schedule as { rows: any[] };
  it("Stop everything keeps search by her setting and says so first", () => {
    const words = stopConfirm({ command: "everything", keepsSearch: true, manifest });
    expect(words.startsWith("Stays on:")).toBe(true);
    expect(words).toMatch(/Search jobs/);
    expect(words.indexOf("Stays on:")).toBeLessThan(words.indexOf("Switched off:"));
    expect(stopConfirm({ command: "everything", keepsSearch: false, manifest })).not.toMatch(/Search jobs/);
  });
  it("names what has no switch here, never claiming everything stops", () => {
    const words = stopConfirm({ command: "everything", keepsSearch: true, manifest });
    expect(words).toMatch(/no switch yet and keep running/);
    expect(words).toMatch(/GitHub jobs are switched off by your Mac within five minutes of it being awake, and keep running until then/);
    expect(words).not.toMatch(/pauses every agent and job/);
  });
  it("one job's confirmation puts what stays on before what goes off", () => {
    const words = confirmFor("Mailbox sweep", { reach: [{ key: "duty:d", kind: "duty", id: "d" }], cannot: ["Its timer is on GitHub."] });
    expect(words.indexOf("Stays on: Its timer")).toBe(0);
    expect(words.indexOf("Switched off:")).toBeGreaterThan(0);
  });
});

describe("her Mac switches only what the page asked for, only through pause-job", () => {
  const labels = ["com.seq.a", "com.seq.b", ...NEVER_PAUSE, SELF_LABEL];
  const loaded = new Set(labels);
  const base = { loaded, manifestLabels: labels, today: "2026-12-24" };

  it("pauses a loaded, listed job and marks the pause as its own", () => {
    const r = applyPlan({ ...base, work: { off: [{ label: "com.seq.a", holders: ["owner"] }], restore: [] }, paused: new Map() });
    expect(r.commands).toEqual([{ label: "com.seq.a", args: ["com.seq.a", "manual", `${MAC_WHY_PREFIX} (owner) 2026-12-24`] }]);
  });
  it("never touches a safety job, this job, or a label the Schedule does not list", () => {
    const r = applyPlan({ ...base, work: { off: [...NEVER_PAUSE, SELF_LABEL, "com.seq.not-listed"].map((label) => ({ label, holders: ["owner"] })), restore: [...NEVER_PAUSE, SELF_LABEL] }, paused: new Map() });
    expect(r.commands).toEqual([]);
    expect(r.skipped).toHaveLength(7);
  });
  it("leaves a job someone else already paused, and a job that is not loaded", () => {
    const paused = new Map([["com.seq.a", { until: "manual", why: "resting" }]]);
    const r = applyPlan({ ...base, loaded: new Set(["com.seq.a"]), work: { off: [{ label: "com.seq.a", holders: ["owner"] }, { label: "com.seq.b", holders: ["owner"] }], restore: [] }, paused });
    expect(r.commands).toEqual([]);
  });
  it("resumes only a pause this page made, never one made by hand", () => {
    const paused = new Map([
      ["com.seq.a", { until: "manual", why: `${MAC_WHY_PREFIX} (owner) 2026-12-23` }],
      ["com.seq.b", { until: "manual", why: "I paused this by hand" }],
    ]);
    const r = applyPlan({ ...base, work: { off: [], restore: ["com.seq.a", "com.seq.b"] }, paused });
    expect(r.commands).toEqual([{ label: "com.seq.a", args: ["--resume", "com.seq.a"] }]);
    expect(r.skipped.map((s) => s.label)).toEqual(["com.seq.b"]);
  });
  it("a holder name cannot smuggle anything into the why", () => {
    const r = applyPlan({ ...base, work: { off: [{ label: "com.seq.a", holders: ['x"; rm -rf ~ #'] }], restore: [] }, paused: new Map() });
    expect(r.commands[0]?.args[2]).not.toMatch(/["';#]/);
  });
  it("no work at all runs nothing", () => {
    expect(applyPlan({ ...base, work: {}, paused: new Map() }).commands).toEqual([]);
  });
});

describe("her Mac switches GitHub jobs, and puts back only what it switched off", () => {
  const KNOWN = new Set(["r/a.yml", "r/b.yml"]);
  const record = () => workflowRecord(join(mkdtempSync(join(tmpdir(), "sw-")), "record.json"));
  const fake = (states: Record<string, string>, live: number[] = []) => {
    const calls: string[] = [];
    return {
      calls,
      gh: {
        state: (id: string) => states[id] ?? "active",
        disable: (id: string) => { calls.push(`disable ${id}`); states[id] = "disabled_manually"; },
        enable: (id: string) => { calls.push(`enable ${id}`); states[id] = "active"; },
        liveRuns: () => live,
        cancel: (id: string, run: number) => calls.push(`cancel ${id} ${run}`),
      },
    };
  };

  it("disables an active job, cancels its running and queued runs, and later enables it", async () => {
    const mine = record();
    const { calls, gh } = fake({}, [7, 8]);
    expect(await applyWorkflows({ work: { off: ["r/a.yml"] }, known: KNOWN, gh, record: mine })).toEqual({ changed: 1, failed: [] });
    expect(calls).toEqual(["disable r/a.yml", "cancel r/a.yml 7", "cancel r/a.yml 8"]);
    await applyWorkflows({ work: { restore: ["r/a.yml"] }, known: KNOWN, gh, record: mine });
    expect(calls.at(-1)).toBe("enable r/a.yml");
    expect(mine.has("r/a.yml")).toBe(false);
  });

  it("a job that was off before the stop is never cancelled or switched on again", async () => {
    const mine = record();
    const { calls, gh } = fake({ "r/a.yml": "disabled_manually" }, [7]);
    await applyWorkflows({ work: { off: ["r/a.yml"] }, known: KNOWN, gh, record: mine });
    await applyWorkflows({ work: { restore: ["r/a.yml"] }, known: KNOWN, gh, record: mine });
    expect(calls).toEqual([]);
  });

  it("a job the Schedule does not name is never touched", async () => {
    const { calls, gh } = fake({});
    await applyWorkflows({ work: { off: ["r/other.yml"], restore: ["r/other.yml"] }, known: KNOWN, gh, record: record() });
    expect(calls).toEqual([]);
  });

  it("it is recorded before it is disabled, so a disable that fails is named and still put back later", async () => {
    const mine = record();
    const { gh } = fake({});
    const done = await applyWorkflows({ work: { off: ["r/a.yml", "r/b.yml"] }, known: KNOWN, gh: { ...gh, disable: (id: string) => { if (id === "r/a.yml") throw new Error("HTTP 403"); } }, record: mine });
    expect(done).toEqual({ changed: 1, failed: ["r/a.yml (HTTP 403)"] });
    expect(mine.has("r/a.yml")).toBe(true);
  });

  it("a record that cannot be read turns nothing on and is named", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "sw-")), "record.json");
    writeFileSync(path, "{half");
    const { calls, gh } = fake({ "r/a.yml": "disabled_manually" });
    const done = await applyWorkflows({ work: { restore: ["r/a.yml"] }, known: KNOWN, gh, record: workflowRecord(path) });
    expect(done.failed.length).toBe(1);
    expect(calls).toEqual([]);
  });

  it("never knows a friend's workflow", () => {
    const known = scheduleWorkflows((schedule as { rows: any[] }).rows);
    expect(known.has("approvalprep/pinterest-refill.yml")).toBe(true);
    expect([...known].filter((id) => id.startsWith("WPP-llm/"))).toEqual([]);
  });
});
