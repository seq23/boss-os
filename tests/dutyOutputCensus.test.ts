import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outputLines as credentialLines } from "../scripts/ops/credential-check.mjs";
import { outputLines as tidyLines } from "../scripts/ops/inbox-tidy.mjs";
import { itemVerdict, tallyRuns } from "../src/shared/boss/agents/measured.mjs";

// Agents page, 12 Dec 2026: Toni amber ("7 runs said OK without saying what it made") and Simone amber ("7 runs
// said OK and made nothing"). Each job's census line is read by duty-run.sh exactly as it runs on her Mac, then
// judged by the Agents page's own rules (measured.mjs, unchanged), so the test covers the whole path a run takes.

const sh = readFileSync("scripts/ops/duty-run.sh", "utf8");
const grepPattern = /OUTPUT_LINE="\$\(grep -E '([^']+)'/.exec(sh)?.[1];

/** What duty-run.sh records from a run's lines: the last line its grep matches, as output_count. */
function recorded(lines: string[]): number | null {
  if (!grepPattern) throw new Error("duty-run.sh no longer greps an OUTPUT line: this test is watching an empty room");
  const hits = lines.filter((l) => new RegExp(grepPattern).test(l));
  return hits.length ? Number(hits.at(-1)!.split(" ")[1]) : null;
}
const verdictFor = (lines: string[], days = 7) =>
  itemVerdict({ per: "day", count: 1 } as any, days, tallyRuns(Array.from({ length: days }, () => ({ outcome: "ok", output_count: recorded(lines) }))));

describe("Toni's login check says how many logins it checked", () => {
  const probes = [
    { id: "cred_google_service_account", state: "live" },
    { id: "cred_cal_seq_taylor", state: "live" },
    { id: "cred_westpeek_delegation", state: "dead" },
    { id: "cred_gmail_connector", state: "unknown" },
  ];
  const applied = [{ id: "cred_anthropic_key", state: "live" }, { id: "cred_google_service_account", state: "live" }];

  it("counts every login that reached an answer, live or dead, including the ones the Worker probed, once each", () => {
    const lines = credentialLines(probes, applied);
    expect(lines.at(-1)).toBe("OUTPUT 4 logins checked");
    expect(recorded(lines)).toBe(4);
    expect(verdictFor(lines).color).toBe("green");
  });

  it("never counts a probe that gave no answer, and names it", () => {
    const lines = credentialLines(probes, applied);
    expect(lines).toContain("NOTE [NOT_CHECKED] 1 login(s) gave no answer, so they are not counted as checked: cred_gmail_connector.");
  });

  it("when nothing answered, it says 0, and the Agents page stays amber", () => {
    const lines = credentialLines([{ id: "a", state: "unknown" }, { id: "b", state: "unknown" }], []);
    expect(recorded(lines)).toBe(0);
    expect(verdictFor(lines).color).toBe("amber");
  });

  it("the real run prints the census only after Boss OS accepted the report, with the Worker's answers in it", () => {
    const src = readFileSync("scripts/ops/credential-check.mjs", "utf8");
    const main = src.slice(src.indexOf("async function main()"), src.indexOf("export function outputLines"));
    const accepted = main.indexOf("if (!res.ok) throw");
    const census = main.indexOf("outputLines(probes, back?.data?.applied");
    expect(accepted).toBeGreaterThan(0);
    expect(census).toBeGreaterThan(accepted);
  });

  it("a malformed Worker answer adds nothing", () => {
    expect(credentialLines([{ id: "a", state: "live" }], [null as any, { id: "x" } as any]).at(-1)).toBe("OUTPUT 1 logins checked");
  });
});

describe("Simone's inbox clean-out counts the clean inbox she owes, never a dry run", () => {
  it("a dry run records 0 with its reason, and the Agents page keeps it amber", () => {
    const lines = tidyLines({ mode: "dry", planned: 1, archived: 0, kept: 18 });
    expect(lines.some((l: string) => l.startsWith("NOTE [DRY_RUN]"))).toBe(true);
    expect(recorded(lines)).toBe(0);
    expect(verdictFor(lines).color).toBe("amber");
  });

  it("a live run on an already clean inbox records 1 and reads green", () => {
    const lines = tidyLines({ mode: "live", planned: 0, archived: 0, kept: 36 });
    expect(lines[0]).toMatch(/^NOTE \[ALREADY_CLEAN\] Every one of the 36 inbox threads/);
    expect(recorded(lines)).toBe(1);
    expect(verdictFor(lines).color).toBe("green");
  });

  it("an empty inbox is named as empty", () => {
    expect(tidyLines({ mode: "live", planned: 0, archived: 0, kept: 0 })[0]).toMatch(/The inbox was empty/);
  });

  it("a live run that could not archive everything records 0", () => {
    const lines = tidyLines({ mode: "live", planned: 3, archived: 2, unapplied: 1, kept: 5 });
    expect(recorded(lines)).toBe(0);
    expect(lines[0]).toMatch(/^NOTE \[NOT_ALL_ARCHIVED\]/);
  });
});
