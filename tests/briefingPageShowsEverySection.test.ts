/**
 * 21 Dec 2026 (the read of the real daily): Investor Insight was blank on the phone page although the packet held
 * its full text, because the excerpt rendered the sections without the grounded insight. This renders the REAL
 * BriefingRest the page uses over a packet that has every section, and asks that every section's own words reach
 * the page: heading, so-what, each bullet, each item, each table cell and the insight's parts.
 * Invented text only.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BriefingRest, figureOf } from "../src/client/boss/pages/Today";
import { BRIEFING_SECTIONS } from "../src/worker/boss/today/briefing";

const sections = BRIEFING_SECTIONS.filter((s) => s.key !== "one_minute_summary").map((s) => {
  const base: Record<string, unknown> = { key: s.key, heading: `H-${s.key}`, so_what: `SW-${s.key}`, sources: [] };
  if (s.key === "top_5_headlines" || s.key === "spacex_watch") base.items = [{ headline: `IT-${s.key}`, bullets: [`IB-${s.key}`] }];
  else if (s.key === "investor_insight") base.insight = { synthesis: "SYNTH-X", how_reached: "HOW-X", transferable_frame: "FRAME-X", falsified_by: "BREAK-X", cites: [{ fact: "CITE-X" }] };
  else base.bullets = [`B-${s.key}`];
  if (s.key === "markets_dashboard") base.table = { columns: ["Indicator", "Latest"], rows: [[`ROW-${s.key}`, "1"]] };
  return base;
});
const all = [{ key: "one_minute_summary", heading: "SUMMARY-ONLY", bullets: ["SUMMARY-BULLET"] }, ...sections];
const grounded = { grounded: true, insight: sections.find((s) => s.key === "investor_insight")!.insight, withheld_because: null };

describe("the page shows every section of the packet", () => {
  const html = renderToStaticMarkup(createElement(BriefingRest, { brief: { sections: all, insight: grounded } }));
  it("shows each section's heading and its own words", () => {
    for (const s of sections) {
      const key = String(s.key);
      expect(html, key).toContain(`H-${key}`);
      expect(html, key).toContain(`SW-${key}`);
      if (key === "markets_dashboard") expect(html).toContain("ROW-markets_dashboard");
      if (Array.isArray(s.bullets)) expect(html, key).toContain(`B-${key}`);
      if (Array.isArray(s.items)) expect(html, key).toContain(`IT-${key}`);
    }
  });
  it("leaves the one-minute summary to the excerpt above it", () => {
    expect(html).not.toContain("SUMMARY-ONLY");
  });
  it("shows the whole Investor Insight, not only its so-what", () => {
    for (const part of ["SYNTH-X", "HOW-X", "FRAME-X", "BREAK-X", "CITE-X"]) expect(html).toContain(part);
  });
  it("a withheld insight shows its reason instead of a blank", () => {
    const out = renderToStaticMarkup(createElement(BriefingRest, { brief: { sections: all, insight: { grounded: false, insight: null, withheld_because: "WHY-WITHHELD" } } }));
    expect(out).toContain("WHY-WITHHELD");
  });
});

describe("the phone summary carries the figure, not only the claim (expert read, 21 Dec 2026)", () => {
  it("takes the sentence after the bold claim, without its citation marks", () => {
    expect(figureOf("**The claim is priced in.** Shares were $144.67 live at 12:22 CT, down 6.7% [17]. The next thing happened [14].")).toBe("Shares were $144.67 live at 12:22 CT, down 6.7%.");
    expect(figureOf("**A claim alone.**")).toBe("");
    expect(figureOf("First sentence. Second at 5.02% [9]. Third.")).toBe("Second at 5.02%.");
  });
});
