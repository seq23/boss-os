/**
 * AN INVENTED EXECUTIVE INTELLIGENCE REPORT the size of a real one. Every company, person, figure
 * and address here is made up (the repo is public).
 */
const SENTENCES = [
  "Northwind Orbital said on Wednesday that it closed a tender offer at a valuation of 41 billion dollars, about 12 percent above the last round [1].",
  "Two secondary buyers described the book as covered within a day, and both said allocations to new holders were cut back [2].",
  "The read-through is for late-stage paper: the discount to the primary mark narrowed for the third month running [3].",
  "Regulators in the invented Republic of Calder opened a review of fund-of-one structures, with comments due at 14:00 UTC on 9 January [4].",
  "A filing shows Meridian Compute's lenders agreed to widen the covenant by half a turn, which buys the company about two quarters [5].",
  "Harbor Lane Capital told limited partners that distributions this year will reach 0.18 of paid-in capital, up from 0.11 [6].",
];
const prose = (n, at = 0) => Array.from({ length: n }, (_, i) => SENTENCES[(at + i) % SENTENCES.length]).join(" ");

const item = (i) => ({
  headline: `Invented headline ${i + 1}: Northwind Orbital reprices its late-stage book`,
  summary: prose(3, i),
  numbers: ["41 billion dollars: the tender's implied valuation [1]", "12 percent: the step up from the last round [2]"],
  why_it_matters: prose(2, i + 2),
  importance: "8/10",
});

const section = (key, heading, extra = {}) => ({ key, heading, so_what: prose(2, heading.length), bullets: [prose(2, key.length), prose(1, 3), prose(2, 5)], ...extra });

export function inventedBriefing(day = "2026-12-24") {
  return {
    status: "complete",
    for_day: day,
    headline: "Late-stage discounts narrow as tender books cover in a day [1]",
    summary: prose(3),
    edition: { day_label: "Thursday, December 24, 2026", edition_label: "Morning edition", checked_through_label: "Checked through 2:41 AM Central" },
    written_by: { kind: "seat", backend_id: "bk_claude_code", model: "model-x", label: "Claude Code on her Max seat (model-x)", refused_seats: [] },
    shortfalls: ["one section ran short"],
    standing: { incomplete: false, headline_count: 5 },
    sections: [
      { key: "one_minute_summary", heading: "One-Minute Summary", bullets: [prose(1), prose(1, 1), prose(1, 2), prose(1, 3)] },
      { key: "top_5_headlines", heading: "Top 5 Headlines", items: [0, 1, 2, 3, 4].map(item) },
      section("what_this_means_for_you", "What This Means For You"),
      section("since_last_issue", "Since the Last Issue"),
      section("markets_dashboard", "Markets Dashboard", {
        table: { columns: ["Instrument", "Level", "Change"], rows: [["Calder 100", "6,210.44", "+0.4%"], ["Ten-year", "4.02%", "-3 bp"], ["Bitcoin", "101,300", "+1.1%"]] },
        table_built_by: "system",
      }),
      section("spacex_watch", "SpaceX Watch", { items: [{ headline: "Invented launch cadence note", bullets: [prose(2, 1), prose(2, 4)] }] }),
      section("ai_technology", "AI & Technology"),
      section("capital_markets", "Capital Markets"),
      section("private_markets", "Private Markets"),
      section("government_legal", "Government & Legal"),
      section("key_events", "Key Events"),
      section("one_thing_to_watch", "One Thing to Watch"),
      { key: "investor_insight", heading: "Investor Insight", so_what: prose(1), insight: { synthesis: prose(2), how_reached: prose(2, 2), transferable_frame: "Who has to sell, and by when?", falsified_by: prose(1, 4), cites: [{ fact: prose(1, 2), from: "1" }] } },
    ],
    corrections: [],
    gaps: ["Whether the tender's cut-back applied to existing holders."],
    watching: ["The Calder comment deadline."],
    missing_sections: [],
    sources: Array.from({ length: 42 }, (_, i) => ({ name: `The Invented Ledger: report number ${i + 1} on late-stage pricing`, url: `https://news.example.com/2026/12/23/late-stage-pricing-report-number-${i + 1}`, read_at: null })),
  };
}
