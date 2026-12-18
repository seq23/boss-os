/**
 * BRAINS — the shared definition, the morning email's two pieces, and the local copy. Pinned against
 * the "Brains" section of docs/boss/FEATURE_RULES.md, which this file reads. Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as B from "../src/shared/boss/brains/brain.mjs";
import { brainsSectionFor, scoreboardSectionFor, buildDay } from "../scripts/ops/your-day.mjs";
import { pull, header } from "../scripts/brains/pull.mjs";

const claude = readFileSync(join(__dirname, "..", "docs/boss/FEATURE_RULES.md"), "utf8");
const section = claude.slice(claude.indexOf("## Brains: one document per business, read first")).replace(/\s+/g, " ");

describe("the rules in FEATURE_RULES.md are the rules in code", () => {
  it("names every brain slug and every section, in order", () => {
    expect(section.length).toBeGreaterThan(200);
    for (const slug of B.BRAIN_SLUGS) expect(section).toContain(`\`${slug}\``);
    expect(section).toContain(B.SECTIONS.join(", "));
    expect(section).toContain(B.NUMBERS_HEADER);
    expect(section).toContain("<!-- confidential -->…<!-- /confidential -->");
    expect(B.CONFIDENTIAL_OPEN).toBe("<!-- confidential -->");
    expect(B.CONFIDENTIAL_CLOSE).toBe("<!-- /confidential -->");
    expect(B.BRAINS).toHaveLength(24);
    expect(B.BRAIN_SLUGS).not.toContain("west-peek-events");
    expect(B.BRAIN_SLUGS).not.toContain("westpeek-live");
  });
});

describe("the restructure (owner, 1 Nov 2026)", () => {
  it("has exactly twenty-four slugs: thirteen brains (five Spry Labs apps, 4 Dec 2026), the risk rules, the team doc, the operating map, three dated archives and four topic brains (18 Dec 2026), in scoreboard order", () => {
    expect([...B.BRAIN_SLUGS]).toEqual([
      "brokerage", "west-peek-ventures", "west-peek", "porch-and-party", "time-2-read", "spry", "a-player-mode", "dream-wedding", "keepmyproof", "approvalprep", "peace-be-still", "wkys", "friends", "personal", "risk", "team", "operating-map", "spry-archive", "wkys-archive", "personal-archive", "spry-growth", "spry-products", "wkys-growth", "boss-system",
    ]);
    expect([...B.BUSINESS_SLUGS]).toEqual(["brokerage", "west-peek-ventures", "west-peek", "porch-and-party", "time-2-read", "spry", "a-player-mode", "dream-wedding", "keepmyproof", "approvalprep", "peace-be-still", "wkys", "friends"]);
    expect(B.BRAIN_SLUGS).not.toContain("industry-guides");
  });
  it("carries the approved titles", () => {
    const t = Object.fromEntries(B.BRAINS.map((b) => [b.slug, b.title]));
    expect(t.brokerage).toBe("Spry Ventures (spry.vc) — the brokerage");
    expect(t["west-peek-ventures"]).toBe("West Peek Ventures — the fund");
    expect(t["west-peek"]).toBe("West Peek — the community");
    expect(t.spry).toBe("Spry Labs — the umbrella for every side business");
    expect(t["time-2-read"]).toBe("Time-2-Read — a Spry Labs company");
    // Owner, 27 Nov 2026: the public name is "We Keep You Spry" (WKYS), never "SPRY" alone.
    expect(t.wkys).toBe("We Keep You Spry (WKYS)");
  });
  it("industry-guides is retired into spry: the alias resolves, live slugs resolve to themselves", () => {
    expect(B.RETIRED_BRAINS).toEqual({ "industry-guides": "spry" });
    expect(B.resolveBrainSlug("industry-guides")).toBe("spry");
    for (const s of B.BRAIN_SLUGS) expect(B.resolveBrainSlug(s)).toBe(s);
    expect(B.resolveBrainSlug("nope")).toBe("nope");
    expect(B.historySlugsFor("spry")).toEqual(["spry", "industry-guides"]);
    expect(B.historySlugsFor("brokerage")).toEqual(["brokerage"]);
  });
});

describe("the skeleton and its gaps", () => {
  it("has the eight sections in order, each a gap", () => {
    const md = B.skeleton("Spry");
    expect(B.parseSections(md).sections.map((s) => s.name)).toEqual([...B.SECTIONS]);
    expect(B.missingCount(md)).toBe(8);
    expect(B.numbersRows(md)).toEqual([]);
  });
  it("the team doc is one plain document with no gaps", () => {
    const md = B.seedFor("team", "Who's who — your AI teams");
    expect(B.parseSections(md).sections).toEqual([]);
    expect(B.missingCount(md)).toBe(0);
  });
  it("replacing one section keeps the others and their order", () => {
    const md = B.replaceSection(B.skeleton("X"), "priorities", "1. a\n2. b");
    expect(B.sectionBody(md, "Priorities")).toBe("1. a\n2. b");
    expect(B.parseSections(md).sections.map((s) => s.name)).toEqual([...B.SECTIONS]);
    expect(B.missingCount(md)).toBe(7);
  });
  it("stale means untouched for more than 90 days", () => {
    const now = Date.parse("2026-11-02T12:00:00Z");
    expect(B.isStale(now - 91 * 86_400_000, now)).toBe(true);
    expect(B.isStale(now - 89 * 86_400_000, now)).toBe(false);
  });
});

describe("private spans", () => {
  it("cuts closed, repeated, mixed-case and unclosed spans; a stray close mark goes too", () => {
    expect(B.stripConfidential("a <!-- confidential -->LP<!-- /confidential --> b")).toBe("a (private part removed) b");
    expect(B.stripConfidential("x <!--CONFIDENTIAL-->terms and everything after")).toBe("x (private part removed)");
    const two = B.stripConfidential("<!-- confidential -->one<!-- /confidential --> and <!-- confidential -->two<!-- /confidential --> end");
    expect(two).not.toMatch(/one|two/);
    expect(B.stripConfidential("left <!-- /confidential --> right")).toBe("left  right");
    expect(B.hasConfidential(two)).toBe(false);
  });
  it("the brain block keeps them only when asked to (the Claude seat)", () => {
    const brain = { slug: "spry", title: "Spry", body_md: B.replaceSection(B.skeleton("Spry"), "People", "Buyer: <!-- confidential -->Synthetic Fund Q<!-- /confidential -->") };
    expect(B.brainBlock([brain])).not.toContain("Synthetic Fund Q");
    expect(B.brainBlock([brain], { keepConfidential: true })).toContain("Synthetic Fund Q");
    expect(B.brainBlock([brain], { summarised: true })).toContain("### Spry");
  });
});

describe("the operating map (owner, 16 Dec 2026)", () => {
  it("is a plain document, not a business, seeded with one placeholder line and read by Simone", () => {
    expect(B.PLAIN_DOCS).toContain("operating-map");
    expect(B.BUSINESS_SLUGS).not.toContain("operating-map");
    expect(B.seedFor("operating-map", "Operating map — how your whole system runs")).toBe(
      `# Operating map — how your whole system runs\n\n${B.OPERATING_MAP_PLACEHOLDER_LINE}\n`);
    expect(B.brainsFor("emp_chief").slugs).toContain("operating-map");
    expect(B.brainSlugFor("operating map")).toBe("operating-map");
  });
  it("in Simone's summarised read, says [MISSING] while it is the placeholder and shows the map once written", () => {
    const title = "Operating map — how your whole system runs";
    const seed = { slug: "operating-map", title, body_md: B.seedFor("operating-map", title) };
    const empty = B.brainBlock([seed], { summarised: true });
    expect(empty).toContain(`### ${title}\n[MISSING]`);
    expect(empty).not.toContain("Paste the operating map");
    expect(empty).not.toContain("Company:");
    const written = B.brainBlock([{ ...seed, body_md: `# ${title}\n\nSimone runs the daily check. <!-- confidential -->LP list<!-- /confidential -->` }], { summarised: true });
    expect(written).toContain("Simone runs the daily check.");
    expect(written).not.toContain("LP list");
    expect(written).not.toContain("Company:");
  });
});

describe("who reads which brain", () => {
  it("maps the roster: Camille P&P, Monique the brokerage, the fund, the community and the two businesses whose outreach she runs, Simone everything plus personal, Toni nothing", () => {
    expect(B.brainsFor("emp_research").slugs).toEqual(["porch-and-party"]);
    // Owner, 31 Oct 2026: Monique runs time-2-read's group and institution sales and the Industry
    // Guides' outreach. Restructure 1 Nov 2026: the Industry Guides live in Spry Labs (`spry`), and
    // her TLC/Rooms-related work reads the community brain (`west-peek`).
    expect(B.brainsFor("emp_relationship").slugs).toEqual(["brokerage", "west-peek-ventures", "west-peek", "time-2-read", "spry", "spry-growth", "spry-products", "a-player-mode", "dream-wedding", "keepmyproof", "approvalprep", "peace-be-still"]);
    // Nobody reads a retired brain; every live brain is read by someone.
    for (const emp of Object.keys(B.EMPLOYEE_BRAINS)) expect(B.brainsFor(emp).slugs).not.toContain("industry-guides");
    for (const s of B.BUSINESS_SLUGS) expect(Object.keys(B.EMPLOYEE_BRAINS).some((e) => B.brainsFor(e).slugs.includes(s))).toBe(true);
    expect(B.brainsFor("emp_relationship").summarised).toBe(false);
    const simone = B.brainsFor("emp_chief");
    expect(simone.summarised).toBe(true);
    expect(simone.slugs).toEqual(B.withTopicBrains([...B.BUSINESS_SLUGS, "personal", "operating-map"]));
    expect(B.brainsFor("emp_repo").slugs).not.toContain("personal");
    expect(B.brainsFor("emp_risk").slugs).toEqual(["risk"]);
    expect(B.BUSINESS_SLUGS).not.toContain("risk");
    expect(B.brainsFor(null).slugs).toEqual([]);
  });
  it("the who's who is empty while the team doc is still its placeholder", () => {
    expect(B.whosWhoBlock({ body_md: B.seedFor("team", "Who's who") })).toBe("");
    expect(B.whosWhoBlock({ body_md: "# Who's who\n\nCamille: P&P." })).toContain("Camille: P&P.");
  });
});

describe("edits in her words", () => {
  const today = "2026-10-31";
  it("reads the brain names she uses", () => {
    expect(B.brainSlugFor("P&P")).toBe("porch-and-party");
    expect(B.brainSlugFor("pnp")).toBe("porch-and-party");
    expect(B.brainSlugFor("time-2-read")).toBe("time-2-read");
    expect(B.brainSlugFor("WKYS")).toBe("wkys");
    expect(B.brainSlugFor("We Keep You Spry")).toBe("wkys");
    expect(B.brainSlugFor("wekeepyouspry.com")).toBe("wkys");
    expect(B.brainSlugFor("spry")).toBe("spry");
    // Restructure 1 Nov 2026: TLC, Rooms and westpeek.live are the community; the fund is the fund.
    expect(B.brainSlugFor("TLC")).toBe("west-peek");
    expect(B.brainSlugFor("Rooms")).toBe("west-peek");
    expect(B.brainSlugFor("westpeek.live")).toBe("west-peek");
    expect(B.brainSlugFor("West Peek")).toBe("west-peek");
    expect(B.brainSlugFor("west-peek")).toBe("west-peek");
    expect(B.brainSlugFor("the fund")).toBe("west-peek-ventures");
    expect(B.brainSlugFor("West Peek Ventures")).toBe("west-peek-ventures");
    expect(B.brainSlugFor("WPV")).toBe("west-peek-ventures");
    expect(B.brainSlugFor("brokerage")).toBe("brokerage");
    expect(B.brainSlugFor("Spry Ventures")).toBe("brokerage");
    expect(B.brainSlugFor("spry.vc")).toBe("brokerage");
    expect(B.brainSlugFor("Spry Labs")).toBe("spry");
    expect(B.brainSlugFor("industry guides")).toBe("spry");
    expect(B.brainSlugFor("industry-guides")).toBe("spry");
    expect(B.brainSlugFor("lunch")).toBeNull();
  });
  it("a settled decision becomes a dated line with its why", () => {
    const [e] = B.parseBrainEdits("P&P brain: add settled decision No rentals in December — the crew is off", today);
    expect(e).toMatchObject({ slug: "porch-and-party", section: "Settled decisions", op: "add" });
    expect(e!.lines).toEqual(["- 2026-10-31 — No rentals in December — the crew is off"]);
    expect(B.decisionLine("Keep prices", today)).toBe("- 2026-10-31 — Keep prices — [MISSING]");
  });
  it("numbered priorities, on one line or several", () => {
    expect(B.parseBrainEdits("time-2-read priorities: 1 grow 2 hire", today)[0]!.lines).toEqual(["1. grow", "2. hire"]);
    const multi = B.parseBrainEdits("spry brain: priorities:\n1. ship\n2. sell\nThanks", today)[0]!;
    expect(multi).toMatchObject({ slug: "spry", section: "Priorities", op: "replace", lines: ["1. ship", "2. sell"] });
  });
  it("sets a number and never touches the others", () => {
    const [e] = B.parseBrainEdits("spry brain: set Sales to 3", today);
    expect(e).toMatchObject({ op: "set_number", metric: "Sales", value: "3" });
    const md = B.applyEdit(B.skeleton("Spry"), e!, today);
    expect(B.numbersRows(md)).toEqual([{ metric: "Sales", definition: "[MISSING]", source: "[MISSING]", value: "3", last_updated: today }]);
  });
  it("an ordinary sentence is not an edit", () => {
    expect(B.parseBrainEdits("Can you move lunch to Friday?\nThe team decisions: later\nWho's who decisions: none", today)).toEqual([]);
  });
});

describe("the scoreboard never invents", () => {
  it("'not tracked yet' for a missing value or an empty table; personal and team are not on it", () => {
    const md = B.setNumber(B.skeleton("X"), "Leads", "[MISSING]", "2026-10-31");
    expect(B.scoreboardRows({ slug: "spry", title: "Spry", body_md: md })[0]).toMatchObject({ metric: "Leads", value: null, words: "not tracked yet" });
    expect(B.scoreboardRows({ slug: "spry", title: "Spry", body_md: B.skeleton("Spry") })).toEqual([expect.objectContaining({ metric: null, words: "not tracked yet" })]);
    expect(B.scoreboardRows({ slug: "personal", title: "Personal", body_md: md })).toEqual([]);
    expect(B.scoreboardRows({ slug: "team", title: "Team", body_md: md })).toEqual([]);
  });
});

describe("Simone's morning email", () => {
  const MONDAY = Date.parse("2026-11-02T13:00:00Z");
  const FIRST = Date.parse("2026-12-01T13:00:00Z"); // a Tuesday
  const TUESDAY = Date.parse("2026-11-03T13:00:00Z");

  it("Mondays carry one plain Brains line; other days none", () => {
    const s = brainsSectionFor({ brainsCheck: { line: "Cohesion: all clear" } }, MONDAY);
    expect(s!.items[0].text).toBe("Cohesion: all clear");
    expect(s!.tone).not.toBe("alarm");
    expect(brainsSectionFor({ brainsCheck: { line: "x" } }, TUESDAY)).toBeNull();
    expect(brainsSectionFor({}, MONDAY)!.items[0].text).toMatch(/^Weekly check of the setup: .*did not load/);
    expect(brainsSectionFor({}, MONDAY)!.items[0].text).not.toMatch(/all clear/);
  });

  it("the 1st carries one grid, business × key numbers, with a link; never a made-up number", () => {
    const rows = [
      { slug: "spry", business: "Spry", metric: "Sales", value: "3", words: "3", last_updated: "2026-11-20" },
      { slug: "spry", business: "Spry", metric: "Visitors", value: null, words: "not tracked yet", last_updated: null },
      { slug: "friends", business: "Friends' businesses", metric: null, value: null, words: "not tracked yet", last_updated: null },
    ];
    const s = scoreboardSectionFor({ scoreboard: rows }, FIRST)!;
    expect(s.rows.data).toEqual([
      { business: "Spry", numbers: "Sales: 3 · Visitors: not tracked yet", updated: "November 20" },
      { business: "Friends' businesses", numbers: "not tracked yet", updated: "not yet" },
    ]);
    expect(s.link.url).toMatch(/\?tab=brains&view=scoreboard$/);
    expect(scoreboardSectionFor({ scoreboard: rows }, MONDAY)).toBeNull();
  });

  it("both reach the built email and it passes the plain-email gate", () => {
    const base = { tasks: [], approvals: [], repoChanges: [], morning: {}, waiting: [], carried: [], settings: [] };
    const mon = buildDay({ ...base, brainsCheck: { line: "Brains: P&P brain not updated in 94 days · 6 gaps across 3 brains" } }, MONDAY);
    expect(JSON.stringify(mon)).toContain("P&P brain not updated in 94 days");
    const first = buildDay({ ...base, scoreboard: [{ slug: "spry", business: "Spry", metric: "Sales", value: "3", words: "3", last_updated: "2026-11-20" }] }, FIRST);
    expect(JSON.stringify(first)).toContain("Scoreboard: this month");
  });
});

describe("the local copy", () => {
  function fakeBossOS(brains: { slug: string; title: string; body_md: string }[]) {
    const calls: string[] = [];
    const impl = async (url: string, init?: any) => {
      calls.push(url);
      if (url.endsWith("/auth/unlock")) {
        expect(JSON.parse(init.body).passcode).toBe("test-passcode");
        return new Response("{}", { status: 200, headers: { "set-cookie": "boss_session=abc; Path=/" } });
      }
      if (url.endsWith("/api/boss/brains")) return Response.json({ ok: true, data: { brains: brains.map(({ slug, title }) => ({ slug, title })) } });
      const slug = decodeURIComponent(url.split("/").pop()!);
      return Response.json({ ok: true, data: brains.find((b) => b.slug === slug) });
    };
    return { impl, calls };
  }

  it("writes every brain with its header, private spans kept", async () => {
    const out = mkdtempSync(join(tmpdir(), "brains-"));
    const body = B.replaceSection(B.skeleton("Spry"), "People", "<!-- confidential -->Synthetic Fund Q<!-- /confidential -->");
    const { impl } = fakeBossOS([{ slug: "spry", title: "Spry", body_md: body }, { slug: "team", title: "Team", body_md: "# Team\n" }]);
    const at = new Date("2026-10-31T12:00:00Z");
    const written = await pull({ out, passcode: "test-passcode", fetchImpl: impl as any, origin: "https://boss.test", now: at });
    expect(written).toHaveLength(2);
    expect(readdirSync(out).sort()).toEqual(["spry.md", "team.md"]);
    const file = readFileSync(join(out, "spry.md"), "utf8");
    expect(file.split("\n")[0]).toBe("Source: Boss OS · pulled 2026-10-31T12:00:00.000Z · edit in Boss OS, not here");
    expect(header(at)).toBe(file.split("\n")[0]);
    expect(file).toContain("Synthetic Fund Q");
  });

  it("a brain Boss OS no longer lists is moved into _retired/, never deleted; her own files are left alone", async () => {
    const out = mkdtempSync(join(tmpdir(), "brains-"));
    writeFileSync(join(out, "industry-guides.md"), "Source: Boss OS · pulled 2026-10-31T00:00:00.000Z · edit in Boss OS, not here\n\n# Old\n");
    writeFileSync(join(out, "notes.md"), "my own notes\n");
    mkdirSync(join(out, "_retired"));
    writeFileSync(join(out, "_retired", "industry-guides.md"), "Source: Boss OS · an even older copy\n");
    const { impl } = fakeBossOS([{ slug: "spry", title: "Spry Labs", body_md: "# Spry Labs\n" }]);
    const at = new Date("2026-11-01T12:00:00Z");
    await pull({ out, passcode: "test-passcode", fetchImpl: impl as any, origin: "https://boss.test", now: at });
    expect(readdirSync(out).sort()).toEqual(["_retired", "notes.md", "spry.md"]);
    const retired = readdirSync(join(out, "_retired")).sort();
    expect(retired).toEqual(["industry-guides.2026-11-01T12-00-00-000Z.md", "industry-guides.md"]);
    expect(readFileSync(join(out, "_retired", "industry-guides.2026-11-01T12-00-00-000Z.md"), "utf8")).toContain("# Old");
    expect(readFileSync(join(out, "_retired", "industry-guides.md"), "utf8")).toContain("an even older copy");
  });

  it("Rule 0: no passcode or no brains is a named stop, never a quiet success", async () => {
    await expect(pull({ out: mkdtempSync(join(tmpdir(), "brains-")), passcode: "" })).rejects.toThrow(/NO_PASSCODE/);
    const { impl } = fakeBossOS([]);
    await expect(pull({ out: mkdtempSync(join(tmpdir(), "brains-")), passcode: "test-passcode", fetchImpl: impl as any, origin: "https://boss.test" })).rejects.toThrow(/NO_BRAINS/);
  });
});

describe("dated archives (18 Dec 2026)", () => {
  it("are plain documents, not businesses, never written by Noelle, and not counted for size or age", async () => {
    const { NEVER_WRITE_BRAINS } = await import("../src/shared/boss/growth/noelleBrainWrite.mjs");
    for (const s of B.ARCHIVE_BRAINS) {
      expect(B.PLAIN_DOCS).toContain(s);
      expect(B.BUSINESS_SLUGS).not.toContain(s);
      expect(NEVER_WRITE_BRAINS).toContain(s);
    }
    const long = "word ".repeat(B.BRAIN_WORDS_MAX + 10);
    const old = Date.parse("2026-01-01");
    expect(B.shapeBit([{ slug: "wkys-archive", title: "x", body_md: long }])).toBeNull();
    expect(B.shapeBit([{ slug: "wkys", title: "x", body_md: long }])).not.toBeNull();
    expect(B.staleBit([{ slug: "spry-archive", title: "x", updated_at: old }], Date.parse("2026-12-18"))).toBeNull();
    expect(B.staleBit([{ slug: "spry", title: "x", updated_at: old }], Date.parse("2026-12-18"))).not.toBeNull();
  });
});

describe("topic brains (18 Dec 2026)", () => {
  const CHILDREN = ["spry-growth", "spry-products", "wkys-growth", "boss-system"];
  const title = (s: string) => B.BRAINS.find((b) => b.slug === s)!.title;

  it("the parent→children map is spry→growth+products, wkys→growth, personal→boss-system, one level, every slug a real brain", () => {
    expect(B.TOPIC_BRAINS).toEqual({ spry: ["spry-growth", "spry-products"], wkys: ["wkys-growth"], personal: ["boss-system"] });
    expect(B.withTopicBrains(["spry"])).toEqual(["spry", "spry-growth", "spry-products"]);
    expect(B.withTopicBrains(["friends"])).toEqual(["friends"]);
    expect(B.topicParentOf("boss-system")).toBe("personal");
    for (const c of CHILDREN) expect(B.BRAIN_SLUGS).toContain(c);
    for (const c of CHILDREN) expect(B.TOPIC_BRAINS[c as never]).toBeUndefined();
    expect(B.resolveBrainSlug("boss-system")).toBe("boss-system");
  });

  it("brainsFor hands every reader of a parent its children, right after the parent", () => {
    expect(B.brainsFor("emp_relationship").slugs.slice(4, 7)).toEqual(["spry", "spry-growth", "spry-products"]);
    const simone = B.brainsFor("emp_chief").slugs;
    for (const c of CHILDREN) expect(simone).toContain(c);
    expect(simone.indexOf("boss-system")).toBe(simone.indexOf("personal") + 1);
  });

  it("a child is a real brain with the eight sections, counted for size and age on its own, never a business", () => {
    for (const c of CHILDREN) {
      expect(B.BUSINESS_SLUGS).not.toContain(c);
      expect(B.PLAIN_DOCS).not.toContain(c);
      expect(B.missingCount(B.seedFor(c, title(c)))).toBeGreaterThanOrEqual(B.SECTIONS.length);
    }
    const long = "word ".repeat(B.BRAIN_WORDS_MAX + 10);
    expect(B.shapeBit([{ slug: "spry-growth", title: "x", body_md: long }])).not.toBeNull();
    expect(B.staleBit([{ slug: "boss-system", title: "x", updated_at: Date.parse("2026-01-01") }], Date.parse("2026-12-18"))).not.toBeNull();
  });

  it("mergeTopicMd puts a child's ruling and Growth entry under the parent's own headings; [MISSING] never carries over", () => {
    const parent = B.replaceSection(B.skeleton("Spry"), "Settled decisions", "- 2026-01-01 — parent ruling — why");
    const child = B.replaceSection(B.replaceSection(B.skeleton("Spry growth"), "Settled decisions", "- 2026-12-18 — child ruling — why"), "Growth", "### TEST Entry\n- key: test");
    const merged = B.mergeTopicMd(parent, [child]);
    expect(B.sectionBody(merged, "Settled decisions")).toContain("parent ruling");
    expect(B.sectionBody(merged, "Settled decisions")).toContain("child ruling");
    expect(B.sectionBody(merged, "Growth")).toContain("### TEST Entry");
    expect(B.sectionBody(merged, "Company")).not.toContain("child");
    expect(B.sectionBody(B.mergeTopicMd(parent, [B.skeleton("Empty child")]), "Settled decisions")).toBe(B.sectionBody(parent, "Settled decisions"));
  });

  it("readWithTopics fails closed: an unread child makes the whole read unread, never a parent without its rulings", () => {
    const docs: Record<string, string | undefined> = { spry: B.skeleton("Spry"), "spry-growth": B.skeleton("G"), "spry-products": B.skeleton("P") };
    const read = (s: string) => { if (docs[s] === undefined) throw new Error("gone"); return docs[s]!; };
    expect(B.readWithTopics("spry", read)).toEqual(expect.any(String));
    docs["spry-products"] = undefined;
    expect(B.readWithTopics("spry", read)).toBeNull();
    expect(B.readWithTopics("friends", () => "plain")).toBe("plain");
  });

  it("the local copy writes a child as its own file and names the children in the parent's first lines, the parent in the child's", async () => {
    const { fileFor, topicLine } = await import("../scripts/brains/pull.mjs");
    expect(topicLine("spry")).toContain("spry-growth.md");
    expect(topicLine("spry")).toContain("spry-products.md");
    expect(topicLine("spry-growth")).toContain("spry.md");
    expect(topicLine("friends")).toBe("");
    const lines = fileFor({ slug: "wkys", body_md: "# WKYS" }, new Date("2026-12-18T10:00:00Z")).split("\n");
    expect(lines[0]).toMatch(/^Source: Boss OS/);
    expect(lines.slice(1, 3).join(" ")).toContain("wkys-growth.md");
    expect(fileFor({ slug: "friends", body_md: "# F" }).split("\n")[1]).toBe("");
  });

  it("the local copy pull writes all four children as files", async () => {
    const out = mkdtempSync(join(tmpdir(), "brains-"));
    const brains = ["spry", ...CHILDREN].map((slug) => ({ slug, title: slug, body_md: `# ${slug}\n` }));
    const impl = async (url: string) => {
      if (url.endsWith("/auth/unlock")) return new Response("{}", { headers: { "set-cookie": "s=1; Path=/" } });
      if (url.endsWith("/api/boss/brains")) return Response.json({ ok: true, data: { brains: brains.map(({ slug, title }) => ({ slug, title })) } });
      return Response.json({ ok: true, data: brains.find((b) => b.slug === decodeURIComponent(url.split("/").pop()!)) });
    };
    await pull({ out, passcode: "test-passcode", fetchImpl: impl as any, origin: "https://boss.test" });
    expect(readdirSync(out).sort()).toEqual(["boss-system.md", "spry-growth.md", "spry-products.md", "spry.md", "wkys-growth.md"]);
    expect(readFileSync(join(out, "spry.md"), "utf8").split("\n").slice(0, 3).join(" ")).toContain("spry-growth.md");
  });

  it("Noelle writes a topic brain like its parent: spry's children freely, wkys-growth its Growth section only, boss-system never", async () => {
    const W = await import("../src/shared/boss/growth/noelleBrainWrite.mjs");
    expect(W.NOELLE_WRITE_BRAINS).toEqual(expect.arrayContaining(["spry-growth", "spry-products", "wkys-growth"]));
    expect(W.NOELLE_WRITE_BRAINS).not.toContain("boss-system");
    expect(W.NEVER_WRITE_BRAINS).toContain("boss-system");
    expect(W.WRITE_SECTION_ONLY["wkys-growth"]).toBe("Growth");
    expect(W.WRITE_SECTION_ONLY.wkys).toBe("Growth");
    expect(W.WRITE_SECTION_ONLY["spry-growth"]).toBeUndefined();
  });

  it("validate:brains refuses a reader that drops a parent's children, and a child nobody reads", async () => {
    const V = await import("../scripts/validate/brains.mjs");
    expect(V.checkTopics()).toEqual([]);
    expect(V.checkTopics(B.TOPIC_BRAINS, B.BRAIN_SLUGS, (e: string) => ({ slugs: B.brainsFor(e).slugs.filter((x: string) => !B.TOPIC_CHILDREN.includes(x)) })).length).toBeGreaterThan(0);
  });
});
