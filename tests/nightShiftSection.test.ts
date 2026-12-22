import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MORNING_SECTION_SPECS } from "../src/shared/boss/mail/morningSections.mjs";

// 22 Dec 2026: seq-bin's night-shift writes ~/.boss-os/morning/night_shift.json at 06:30; the morning email shows it as its
// own block (never a new email). The producer is in seq-bin; this guards the boss-os half: the section is known and rendered.
describe("night_shift morning section", () => {
  it("is a known section that is never 'expected' (written only when a shift ran)", () => {
    expect(MORNING_SECTION_SPECS.find((s: any) => s.name === "night_shift")).toMatchObject({ label: "Night shift", expect: null });
  });
  it("is wired into the morning email as its own block", () => {
    const yourDay = readFileSync(new URL("../scripts/ops/your-day.mjs", import.meta.url), "utf8");
    expect(yourDay).toContain("ownBlock(m.night_shift)");
    expect(yourDay).toContain("...(nightShiftSection ? [nightShiftSection] : [])");
  });
});
