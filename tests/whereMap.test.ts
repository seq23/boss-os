/**
 * Where things live (overhaul task 10): the map (src/shared/boss/maps/where.json), its machine check and the README
 * Zora writes (scripts/ops/where-map.mjs, duty_where_map). The machine is faked: no test reads the real disk.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import where from "../src/shared/boss/maps/where.json";
import { codeSpans, machineProblems, manifestProblems, needsOf, readmeText } from "../src/shared/boss/maps/where.mjs";
import { run } from "../scripts/ops/where-map.mjs";

const HOME = "/Users/someone";
/** A Mac that has everything the real map names. */
const fullMac = () => {
  const paths = new Set<string>();
  const programs = new Set<string>(), scripts = new Set<string>();
  for (const h of (where as any).homes) { for (const p of h.paths) paths.add(p.replace("~/", `${HOME}/`)); if (h.runbook.startsWith("~/")) paths.add(h.runbook.replace("~/", `${HOME}/`)); }
  for (const s of (where as any).runbook) for (const span of codeSpans(s.do)) {
    const n = needsOf(span);
    n.paths.forEach((p: string) => paths.add(p.replace("~/", `${HOME}/`)));
    n.programs.forEach((p: string) => programs.add(p));
    n.npmScripts.forEach((p: string) => scripts.add(p));
  }
  return { paths, programs, scripts, look: { exists: (p: string) => paths.has(p), onPath: (p: string) => programs.has(p), npmScripts: scripts } };
};

describe("the where-things-live map", () => {
  it("the real map is whole: every home has an id, a place, a purpose and a runbook", () => {
    expect(manifestProblems(where)).toEqual([]);
    expect((where as any).homes.length).toBeGreaterThan(5);
    expect((where as any).runbook.length).toBeGreaterThan(5);
  });

  it("lists GitHub as the code home", () => {
    expect(where.homes.find((home) => home.id === "code")?.paths).toEqual(["~/GitHub"]);
  });

  it("names every npm script it tells you to run, and they exist in boss-os", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
    const named = (where as any).runbook.flatMap((s: any) => codeSpans(s.do).flatMap((span: string) => needsOf(span).npmScripts));
    expect(named).toContain("vault:status");
    for (const n of named) expect(Object.keys(pkg.scripts)).toContain(n);
  });

  it("reads what a command asks of the machine: programs, ~/ paths, npm scripts; placeholders ask nothing", () => {
    expect(needsOf("cd ~/GitHub/boss-os && npm run -s vault:status")).toEqual({ paths: ["~/GitHub/boss-os"], programs: ["npm"], npmScripts: ["vault:status"] });
    expect(needsOf("launchctl list | grep <name>")).toEqual({ paths: [], programs: ["launchctl", "grep"], npmScripts: [] });
    expect(needsOf("tail -5 ~/Library/Logs/<name>.log")).toEqual({ paths: [], programs: ["tail"], npmScripts: [] });
    expect(needsOf("node ~/bin/token-report.mjs")).toEqual({ paths: ["~/bin/token-report.mjs"], programs: ["node"], npmScripts: [] });
  });

  it("finds nothing wrong on a Mac that has every place, and counts what it looked at", () => {
    const { look } = fullMac();
    const r = machineProblems(where, look, HOME);
    expect(r.problems).toEqual([]);
    expect(r.checked).toBeGreaterThan(30);
  });

  it("a path, a runbook file, a command or an npm script the Mac lacks is named", () => {
    const m = fullMac();
    m.paths.delete(`${HOME}/Brains`);
    m.paths.delete(`${HOME}/bin/README.md`);
    m.programs.delete("launchctl");
    m.scripts.delete("vault:status");
    const r = machineProblems(where, m.look, HOME);
    expect(r.problems.join("\n")).toMatch(/home brains: ~\/Brains is not on this Mac/);
    expect(r.problems.join("\n")).toMatch(/runbook: ~\/bin\/README\.md is not on this Mac/);
    expect(r.problems.join("\n")).toMatch(/the command launchctl is not installed/);
    expect(r.problems.join("\n")).toMatch(/no npm script vault:status/);
  });

  it("refuses a broken map before looking: no homes, a home with nowhere to live, a non-https link", () => {
    expect(manifestProblems({ homes: [], runbook: [] })).toEqual(["the map lists no homes", "the map lists no runbook steps"]);
    const bad = { homes: [{ id: "x", thing: "X", for: "y", paths: [], urls: ["http://x"], runbook: "" }], runbook: [{ when: "w", do: "d" }] };
    expect(manifestProblems(bad).join("; ")).toMatch(/home x has no runbook/);
    expect(manifestProblems(bad).join("; ")).toMatch(/not an https link/);
  });

  it("the README is a short pointer with the Mac's counts; a folder it could not read says so, never 0", () => {
    const t = readmeText(where, { repos: 61, brains: 17, jobs: null, skills: 59 }, "2026-12-13");
    expect(t).toMatch(/\?tab=where/);
    expect(t).toMatch(/61 folders in ~\/GitHub/);
    expect(t).toMatch(/not read scheduled jobs/);
    expect(t).not.toMatch(/\b0 scheduled jobs/);
    expect(t.split("\n").length).toBeLessThan(30);
  });

  it("the run: drift is a named stop with each place listed, a clean Mac is DONE, and the README is written either way", () => {
    const logs: string[] = [], writes: string[] = [];
    const m = fullMac();
    m.paths.delete(`${HOME}/Archive`);
    const code = run({ argv: [], home: HOME, look: m.look, write: (p: string) => writes.push(p), log: (l: string) => logs.push(l) });
    expect(code).toBe(2);
    expect(logs.join("\n")).toMatch(/^OUTPUT \d+ places checked$/m);
    expect(logs.join("\n")).toMatch(/^DRIFT home archive: ~\/Archive is not on this Mac$/m);
    expect(logs.join("\n")).toMatch(/NAMED STOP \[WHERE_MAP_DRIFT\] 1 of/);
    expect(writes).toEqual([`${HOME}/README.md.tmp`]);
    const ok: string[] = [];
    expect(run({ argv: ["--dry"], home: HOME, look: fullMac().look, write: () => { throw new Error("dry writes nothing"); }, log: (l: string) => ok.push(l) })).toBe(0);
    expect(ok.join("\n")).toMatch(/DONE where-map/);
  });

  it("a map that names nothing to look for is a named stop, never green (Rule 0)", () => {
    const logs: string[] = [];
    const empty = { homes: [{ id: "x", thing: "X", for: "y", paths: [], urls: ["https://x.example"], runbook: "https://x.example/doc" }], runbook: [{ when: "w", do: "no commands here" }] };
    expect(run({ argv: ["--dry"], home: HOME, map: empty, look: fullMac().look, log: (l: string) => logs.push(l) })).toBe(2);
    expect(logs.join("\n")).toMatch(/OUTPUT 0 places checked[\s\S]*NAMED STOP \[WHERE_NOTHING_CHECKED\]/);
  });
});
