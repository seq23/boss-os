import { describe, expect, it } from "vitest";
import { buildDay } from "../scripts/ops/your-day.mjs";

// Regression guard for repeated/noisy notices (seen twice on 5 Dec 2026).
// Exercise the real morning renderer, without sending mail or reading live data.
const NOW = Date.parse("2026-12-05T12:15:00Z");
const notice = (i: number) => `Synthetic notice ${i} is complete.`;
const render = (lines: string[]) => buildDay({
  diary: [], approvals: [], repoChanges: [], tasks: [], briefing: null, feed: null,
  morning: { notices: { section: "notices", at: new Date(NOW).toISOString(), lines } },
}, NOW);

function emittedLines(text: string) {
  const section = text.split("Moving without you\n")[1]?.split("\n\n")[0] ?? "";
  return section.split("\n").filter((line) => line.startsWith("- "));
}

describe("morning notices per run", () => {
  it.each([0, 1, 3, 10, 100])("caps %i distinct notices at three emitted lines, retaining the rest on Today", (count) => {
    const lines = Array.from({ length: count }, (_, i) => notice(i));
    const result = render(lines);
    expect(emittedLines(result.text)).toHaveLength(Math.min(count, 3));
    expect(result.digest.done.map((row: { text: string }) => row.text)).toEqual(lines);
    for (const [i, line] of lines.entries()) {
      expect(result.text.split(line).length - 1).toBe(i < 3 ? 1 : 0);
      expect(result.html.split(line).length - 1).toBe(i < 3 ? 1 : 0);
    }
  });

  it("collapses repeats before the cap so distinct notices still get a line", () => {
    const result = render([...Array(20).fill(notice(0)), notice(1), notice(0), notice(2), notice(3)]);
    const emitted = emittedLines(result.text);
    expect(emitted).toHaveLength(3);
    for (const i of [0, 1, 2]) {
      expect(emitted.filter((line) => line.includes(notice(i)))).toHaveLength(1);
      expect(result.html.split(notice(i)).length - 1).toBe(1);
    }
    expect(result.digest.done.map((row: { text: string }) => row.text)).toEqual([0, 1, 2, 3].map(notice));
  });
});
