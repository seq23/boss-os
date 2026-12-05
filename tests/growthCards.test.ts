import { describe, expect, it } from "vitest";
import { addNote, cardFor, growthCards, noelleHomes, noteLines, NOTES_HEADER, PLAYBOOK_FIELDS, BET_COLUMNS } from "../src/shared/boss/growth/cards.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import { simonePrompt } from "../scripts/ops/simone.mjs";

/**
 * The Growth page's playbook cards and her note (Noelle plan phase 4, 4 Dec 2026). Every brain here is an
 * invented TEST fixture; no real brain content is in this file (the repo is public).
 */
const MAP = {
  businesses: [
    { key: "test-co", label: "TEST Co (fixture)", brain: "test-brain", status: "live", lead: "Noelle", units: [
      { key: "test-app", label: "TEST App", status: "live", lead: "Noelle" },
      { key: "test-paused", label: "TEST Paused", status: "paused", until: null, trigger: "until she says", lead: "Noelle" },
      { key: "test-other", label: "TEST Other", status: "live", lead: "Monique" },
      { key: "test-own", label: "TEST Own", brain: "own-brain", playbook: true, status: "live", lead: "Monique" },
    ] },
    { key: "test-clients", label: "TEST Clients", brain: "clients-brain", status: "live", lead: "Noelle", aliases: ["TEST Client A"] },
    { key: "test-fund", label: "TEST Fund", brain: "fund-brain", status: "live", lead: "Wren" },
  ],
};

const SPRYISH = [
  "# TEST brain", "", "## Company", "A test company.", "", "## Growth", "Intro line.", "",
  "### TEST App", "- key: test-app", "- strategy: Win TEST searches", "- current bet: 10 TEST sign-ups by 1 Jan", "- channels: search",
  "  more about channels", "- kill rule: none yet", "- sequoia's notes: none yet", "- paused: no", "",
  "### TEST Paused", "- key: test-paused", "- strategy: Wait", "- channels: shorts", "",
  "### TEST Other", "- key: test-other", "- strategy: Not Noelle's", "",
  "## Settled decisions", "- 2026-12-01 — keep it — test", "",
].join("\n");
const OWN = ["# own", "", "## Growth", "### TEST Own", "- key: test-own", "- strategy: Own brain",
  "- sequoia's notes: " + NOTES_HEADER, "  - Tue 1 Dec 2026: an older note", "    its second line", "- languages: en", ""].join("\n");
const CLIENTS = ["# clients", "", "## Growth", "### TEST Client A", "- key: client-a", "- strategy: Search only",
  "- limits: <!-- confidential -->TEST owner name<!-- /confidential --> approves posts", "",
  "### TEST Client B", "- key: client-b", "- strategy: Search only too", ""].join("\n");

const reads = { "test-brain": { md: SPRYISH }, "own-brain": { md: OWN }, "clients-brain": { md: CLIENTS } };

describe("the playbook cards", () => {
  it("makes one card per business the map gives Noelle, in map order, from its own brain", () => {
    const cards = growthCards(reads, MAP);
    expect(cards.map((c) => [c.key, c.brain])).toEqual([
      ["test-app", "test-brain"], ["test-paused", "test-brain"], ["test-own", "own-brain"],
      ["client-a", "clients-brain"], ["client-b", "clients-brain"],
    ]);
    // The umbrella with units gets no empty card of its own; a unit Noelle does not lead and has no playbook mark is not hers.
    expect(cards.find((c) => c.key === "test-co")).toBeUndefined();
    expect(cards.find((c) => c.key === "test-other")).toBeUndefined();
    expect(noelleHomes(MAP).map((h) => h.key)).not.toContain("test-fund");
  });

  it("reads the plan's fields by name, names the unwritten ones and never shows a placeholder as written", () => {
    const app = growthCards(reads, MAP).find((c) => c.key === "test-app")!;
    expect(app.fields.map((f) => f.label)).toEqual(["Strategy", "Channels", "Current bet"]);
    expect(app.fields.find((f) => f.name === "channels")!.text).toBe("search\nmore about channels");
    expect(app.missing).toEqual(["Customer", "Good looks like", "Kill rule", "Limits", "Season", "Learned"]);
    expect(app.notes).toEqual([]);
    expect(PLAYBOOK_FIELDS).toHaveLength(10);
  });

  it("says why a card is held and cuts private spans out of what it shows", () => {
    const cards = growthCards(reads, MAP);
    expect(cards.find((c) => c.key === "test-paused")!.held).toBe("paused until she says");
    const a = cards.find((c) => c.key === "client-a")!;
    expect(JSON.stringify(a)).not.toContain("TEST owner name");
    expect(a.fields.find((f) => f.name === "limits")!.text).toContain("(private part removed)");
  });

  it("a brain that was not read is 'not read', never an empty or missing playbook", () => {
    const cards = growthCards({ ...reads, "own-brain": { error: "the brain could not be read" } }, MAP);
    expect(cards.find((c) => c.key === "test-own")).toMatchObject({ unread: "not read: the brain could not be read", playbook: false });
    const none = growthCards({ ...reads, "own-brain": { md: "# own\n\n## Company\nx\n" } }, MAP).find((c) => c.key === "test-own")!;
    expect(none).toMatchObject({ unread: null, playbook: false, missing: PLAYBOOK_FIELDS.map(([, l]) => l) });
  });

  it("shows her notes newest first, each with its continuation lines", () => {
    expect(growthCards(reads, MAP).find((c) => c.key === "test-own")!.notes).toEqual(["Tue 1 Dec 2026: an older note\nits second line"]);
  });

  it("finds a card by key, label or map alias, and nothing for a name it does not have", () => {
    const cards = growthCards(reads, MAP);
    expect(cardFor(cards, "TEST App", MAP)?.key).toBe("test-app");
    expect(cardFor(cards, "client-b", MAP)?.key).toBe("client-b");
    expect(cardFor(cards, "TEST Other", MAP)).toBeNull();
    expect(cardFor(cards, "", MAP)).toBeNull();
  });

  it("an entry that only an alias of another business names stays a card of the brain it lives in", () => {
    const map = { businesses: [
      { key: "test-community", label: "TEST Community", brain: "community-brain", status: "live", lead: "Parker", playbook: true },
      { key: "test-clients", label: "TEST Clients", brain: "clients-brain", status: "live", lead: "Noelle", aliases: ["TEST Agency"] },
    ] };
    const community = { md: ["# c", "", "## Growth", "### TEST Agency", "- key: test-agency", "- strategy: Search only", ""].join("\n") };
    const cards = growthCards({ "community-brain": community, "clients-brain": { md: CLIENTS } }, map);
    expect(cards.map((c) => [c.key, c.brain])).toEqual([["test-agency", "community-brain"], ["client-a", "clients-brain"], ["client-b", "clients-brain"]]);
    const md = addNote(community.md, cards[0]!, "TEST agency note", "Fri 4 Dec 2026", map).md;
    expect(md).toContain("  - Fri 4 Dec 2026: TEST agency note");
  });

  it("the Bets tab's columns are the plan's agreed shape", () => {
    expect(BET_COLUMNS.map(([k]) => k)).toEqual(["business", "channel", "number", "floor", "start", "judge", "verdict", "lesson"]);
  });

  it("the real business map gives cards for the businesses Noelle leads", () => {
    const keys = noelleHomes(BUSINESS_MAP).map((h) => h.key);
    expect(keys).toEqual(expect.arrayContaining(["porch-and-party", "keepmyproof", "peace-be-still", "we-keep-you-spry", "friends"]));
    expect(keys).not.toContain("west-peek-ventures");
  });
});

describe("her note", () => {
  const day = "Fri 4 Dec 2026";
  const card = (key: string) => growthCards(reads, MAP).find((c) => c.key === key)!;

  it("goes in verbatim as the newest note; 'none yet' becomes the header; nothing else in the brain changes", () => {
    const { md, already } = addNote(SPRYISH, card("test-app"), "TEST: lean on the January reset", day, MAP);
    expect(already).toBe(false);
    const before = SPRYISH.split("\n");
    const after = md.split("\n");
    const at = before.indexOf("- sequoia's notes: none yet");
    expect(after.slice(at, at + 2)).toEqual([`- sequoia's notes: ${NOTES_HEADER}`, `  - ${day}: TEST: lean on the January reset`]);
    expect([...after.slice(0, at), ...after.slice(at + 2)]).toEqual([...before.slice(0, at), ...before.slice(at + 1)]);
  });

  it("a second note goes above the first", () => {
    const one = addNote(OWN, card("test-own"), "TEST newer", day, MAP).md;
    expect(growthCards({ ...reads, "own-brain": { md: one } }, MAP).find((c) => c.key === "test-own")!.notes)
      .toEqual([`${day}: TEST newer`, "Tue 1 Dec 2026: an older note\nits second line"]);
  });

  it("an entry with no notes field gets one at its end, before the next entry", () => {
    const md = addNote(SPRYISH, card("test-paused"), "TEST paused note", day, MAP).md.split("\n");
    const i = md.indexOf("- channels: shorts");
    expect(md.slice(i, i + 4)).toEqual(["- channels: shorts", `- sequoia's notes: ${NOTES_HEADER}`, `  - ${day}: TEST paused note`, ""]);
  });

  it("keeps her line breaks indented, so no line of hers can start a field, an entry or a section", () => {
    const words = "TEST first\n- key: hijack\n### Fake entry\n## Settled decisions\n\nlast";
    const lines = noteLines(words, day);
    expect(lines.every((l) => l.startsWith("  "))).toBe(true);
    const md = addNote(SPRYISH, card("test-app"), words, day, MAP).md;
    const cards = growthCards({ ...reads, "test-brain": { md } }, MAP);
    expect(cards.map((c) => c.key)).toEqual(growthCards(reads, MAP).map((c) => c.key));
    expect(cards.find((c) => c.key === "test-app")!.notes[0]).toBe(`${day}: ${words.replace("\n\n", "\n")}`);
    expect(md.match(/^## Settled decisions$/gm)).toHaveLength(1);
  });

  it("the same words on the same day are saved once (a double tap, a retried email)", () => {
    const once = addNote(SPRYISH, card("test-app"), "TEST twice", day, MAP).md;
    expect(addNote(once, card("test-app"), "TEST twice", day, MAP)).toEqual({ md: once, already: true });
  });

  it("writes into the client card's own entry, private spans kept in the brain", () => {
    const md = addNote(CLIENTS, card("client-b"), "TEST client note", day, MAP).md;
    expect(md).toContain("<!-- confidential -->TEST owner name<!-- /confidential -->");
    const lines = md.split("\n");
    expect(lines.indexOf(`  - ${day}: TEST client note`)).toBeGreaterThan(lines.indexOf("### TEST Client B"));
  });

  it("refuses an empty or too-long note and a business whose brain has no entry, changing nothing", () => {
    expect(() => addNote(SPRYISH, card("test-app"), "   \n ", day, MAP)).toThrow(expect.objectContaining({ code: "EMPTY_NOTE" }));
    expect(() => addNote(SPRYISH, card("test-app"), "x".repeat(4001), day, MAP)).toThrow(expect.objectContaining({ code: "NOTE_TOO_LONG" }));
    expect(() => addNote("# own\n\n## Company\nx\n", card("test-own"), "TEST", day, MAP)).toThrow(expect.objectContaining({ code: "NO_PLAYBOOK" }));
    expect(() => addNote(SPRYISH, { key: "test-other", home: "test-other", label: "TEST Other", brain: "test-brain" }, "TEST", day, MAP))
      .toThrow(expect.objectContaining({ code: "NO_PLAYBOOK" }));
  });
});

describe("Simone is told about the note path", () => {
  it("her prompt names note_for_noelle and says to save it while Noelle is off and to say where it went", () => {
    const prompt = simonePrompt({ roster: [], message: { body: "TEST note for Noelle: TEST Business: TEST", subject: "TEST", to: null } });
    expect(prompt).toMatch(/note_for_noelle with JSON containing business .* and quote .*whether Noelle is on or off.*says where it went/);
  });
});
