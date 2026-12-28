import { describe, expect, it } from "vitest";
import { agentUse, weekOf } from "../src/shared/boss/agents/agentUse.mjs";

const registry = {
  capabilities: [{ id: "web_search" }, { id: "browser" }, { id: "github" }, { id: "schedule" }, { id: "land_deploy" }, { id: "brand_new_power" }],
  agents: {
    Simone: { web_search: { state: "have" }, browser: { state: "have" }, github: { state: "have" }, schedule: { state: "have" }, land_deploy: { state: "have" }, brand_new_power: { state: "have" } },
    Noelle: { web_search: { state: "have" }, browser: { state: "her_ruling" }, github: { state: "have" }, schedule: { state: "have" }, land_deploy: { state: "have" }, brand_new_power: { state: "have" } },
  },
};
const map = { agents: [{ name: "Simone", status: "live" }, { name: "Noelle", status: "off" }] };
const today = "2027-03-15";
const firsts = [{ agent: "simone", first: "2026-12-19" }];
const log = [
  { agent: "simone", tool: "WebSearch", last: "2027-03-12" },
  { agent: "simone", tool: "browse", last: "2027-01-04" },
  { agent: "noelle", tool: "WebSearch", last: "2027-03-12" },
];
const scheduled = [{ agent: "simone", last: "2027-03-15" }];
const run = (over: Partial<Parameters<typeof agentUse>[0]> = {}) => agentUse({ today, log, firsts, scheduled, registry, map, ...over });
const states = (rows: ReturnType<typeof agentUse>["rows"], agent: string) =>
  Object.fromEntries(rows.filter((r) => r.agent === agent).map((r) => [r.power, r.state]));

describe("the weekly powers check (parity gap G9)", () => {
  it("calls a power used only from a log row or a job record, and says what has no record", () => {
    const { rows, lines } = run();
    expect(states(rows, "Simone")).toEqual({ web_search: "used", browser: "unused", github: "unused", schedule: "used", land_deploy: "unused", brand_new_power: "no_record" });
    expect(lines).toEqual([
      "Simone has not used these since Mon 15 Feb: browser (last Mon 4 Jan), GitHub, shipping code.",
      "Noelle is off, so Noelle's powers are not counted.",
      "No record is kept for these, so they were not checked: brand new power.",
    ]);
  });

  it("counts her own booking as a scheduled run and a landed PR as shipping code", () => {
    const booked = [...log, { agent: "simone", tool: "schedule_work", last: "2027-03-14" }, { agent: "simone", tool: "land_deploy", last: "2027-03-10" }];
    const { rows } = run({ log: booked, scheduled: [] });
    expect(states(rows, "Simone")).toMatchObject({ schedule: "used", land_deploy: "used" });
    expect(rows.find((r) => r.agent === "Simone" && r.power === "schedule")?.lastDay).toBe("2027-03-14");
    // Her booking is seen, so an unread job list does not hide it; with no booking it is unread, never unused.
    expect(states(run({ log: booked, scheduled: null }).rows, "Simone").schedule).toBe("used");
    expect(states(run({ scheduled: null }).rows, "Simone").schedule).toBe("unread");
    expect(states(run({ log: null, firsts: null, scheduled: [] }).rows, "Simone").schedule).toBe("unread");
  });

  it("keeps no record of shipping for an agent whose landings are not logged", () => {
    const on = { agents: [{ name: "Simone", status: "live" }, { name: "Noelle", status: "live" }] };
    const { rows } = run({ map: on, firsts: [...firsts, { agent: "noelle", first: "2026-12-19" }] });
    expect(states(rows, "Noelle").land_deploy).toBe("no_record");
  });

  it("reads Noelle as off, never as a gap, while the business map has her off", () => {
    const { rows, lines } = run();
    expect(new Set(rows.filter((r) => r.agent === "Noelle").map((r) => r.state))).toEqual(new Set(["off"]));
    expect(lines.join(" ")).not.toContain("Noelle has not used");
  });

  it("counts a live Noelle, and never calls a power her ruling keeps from her unused", () => {
    const live = { agents: [{ name: "Simone", status: "live" }, { name: "Noelle", status: "live" }] };
    const { rows, lines } = run({ map: live, firsts: [...firsts, { agent: "noelle", first: "2027-03-01" }] });
    expect(states(rows, "Noelle")).toMatchObject({ web_search: "used", browser: "not_held", github: "unused" });
    expect(lines).toContain("Noelle has not used these since Mon 1 Mar: GitHub, scheduled runs.");
  });

  it("says it couldn't check when the log cannot be read, never used or unused", () => {
    const { rows, lines } = run({ log: null, firsts: null });
    expect(states(rows, "Simone")).toMatchObject({ web_search: "unread", browser: "unread", github: "unread" });
    expect(lines[0]).toBe("COULDN'T CHECK: which powers Simone used, because the action log could not be read.");
    expect(lines.join(" ")).not.toMatch(/Simone has not used|Simone used every/);
  });

  it("says it couldn't check when the job records cannot be read", () => {
    const { rows, lines } = run({ scheduled: null });
    expect(states(rows, "Simone").schedule).toBe("unread");
    expect(lines[0]).toBe("COULDN'T CHECK: when Simone's jobs last ran, because the job records could not be read.");
  });

  it("claims nothing from an empty log", () => {
    const { rows, lines } = run({ log: [], firsts: [] });
    expect(states(rows, "Simone")).toMatchObject({ web_search: "unread", github: "unread" });
    expect(lines[0]).toBe("COULDN'T CHECK: which powers Simone used, because the action log has nothing from Simone yet.");
    expect(lines.join(" ")).not.toContain("Simone has not used");
  });

  it("looks back only as far as the log goes", () => {
    expect(run({ firsts: [{ agent: "simone", first: "2027-03-10" }] }).lines[0]).toMatch(/^Simone has not used these since Wed 10 Mar: /);
  });

  it("keeps one week key from Monday to Sunday, across the spring clock change", () => {
    expect([weekOf("2027-03-14"), weekOf("2027-03-15"), weekOf("2027-03-21"), weekOf("2027-03-22")])
      .toEqual(["2027-03-08", "2027-03-15", "2027-03-15", "2027-03-22"]);
  });

  it("reads the real list of agents and powers", () => {
    const { rows } = agentUse({ today, log, firsts, scheduled });
    expect(rows.filter((r) => r.agent === "Simone").length).toBeGreaterThan(10);
    expect(rows.filter((r) => r.agent === "Noelle").every((r) => r.state === "off")).toBe(true);
  });
});
