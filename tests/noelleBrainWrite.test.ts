import { describe, expect, it, vi } from "vitest";
import { applyBrainWrite, checkBrainWrite, untouchedElsewhere, LOCKED_FIELDS, NEVER_WRITE_BRAINS, NOELLE_WRITE_BRAINS, WRITE_MAX } from "../src/shared/boss/growth/noelleBrainWrite.mjs";
// @ts-expect-error plain .mjs
import { NOELLE_BRAINS, cmdBrainWrite } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs
import { shapeProblem, VERBS } from "../scripts/ops/noelle-broker.mjs";
// @ts-expect-error plain .mjs
import { FILE_ARGS } from "../scripts/ops/noelle-broker-client.mjs";

/**
 * NOELLE'S BRAIN WRITE (Open Loops 790zyz, 5 Dec 2026): the rules, on an invented TEST brain and an invented map. No real
 * brain content is in this file (the repo is public). The real route is tests/boss/noelleBrainWrite.test.ts.
 */
const MAP = {
  businesses: [
    { key: "test-co", label: "TEST Co", brain: "keepmyproof", status: "live", lead: "Noelle" },
    { key: "test-other", label: "TEST Other", brain: "keepmyproof", status: "live", lead: "Monique" },
  ],
};
const BRAIN = [
  "# TEST brain", "", "## Company", "A TEST company.", "",
  "## Numbers", "| Metric | Definition | Source | Value | Last updated |", "|---|---|---|---|---|",
  "| TEST sales | sales a week | TEST store | 4 | 2026-11-30 |", "| TEST visits | visits a week | Noelle — TEST analytics | 90 | 2026-11-30 |", "",
  "## Growth", "Intro line.", "",
  "### TEST Co", "- key: test-co", "- strategy: Win TEST searches", "- channels: search", "- sequoia's notes: none yet",
  "- rival notes: old TEST rival line", "  - a second TEST line", "- private notes: <!-- confidential -->TEST secret<!-- /confidential -->", "",
  "### TEST Other", "- key: test-other", "- strategy: Not Noelle's", "",
  "## Settled decisions", "- 2026-12-01 — TEST ruling — <!-- confidential -->TEST private why<!-- /confidential -->", "",
  "## Open questions", "- an older TEST question", "",
  "## History (superseded)", "- 2026-11-01 — TEST old ruling", "",
].join("\n");
const DAY = "2026-12-05";
const write = (section: string, text: string, md = BRAIN, slug = "keepmyproof") => applyBrainWrite(md, checkBrainWrite(slug, section, text), DAY, MAP);
const code = (fn: () => unknown) => { try { fn(); } catch (e: any) { return String(e.message).match(/NAMED STOP \[([A-Z_]+)\]/)?.[1] ?? e.message; } return "no stop"; };
const after = (md: string, heading: string) => md.slice(md.indexOf(heading));

describe("what Noelle may write", () => {
  it("never the personal, risk, team or fund brains, nor any brain off her list", () => {
    for (const slug of [...NEVER_WRITE_BRAINS, "brokerage", "west-peek", "friends", "nope"]) {
      expect(code(() => checkBrainWrite(slug, "Open questions", "a TEST question"))).toBe("PRIVATE_BRAIN");
    }
    expect(NOELLE_WRITE_BRAINS).toEqual(NOELLE_BRAINS.filter((b: string) => b !== "risk"));
  });

  it("never Settled decisions, History (superseded) or any other section; wkys only its Growth", () => {
    for (const s of ["Settled decisions", "settled decisions", "History (superseded)", "Company", "Voice", "People", ""]) {
      expect(code(() => checkBrainWrite("keepmyproof", s, "a TEST line"))).toBe("PRIVATE_SECTION");
    }
    expect(code(() => checkBrainWrite("wkys", "Numbers", "| a | b | c | 1 |"))).toBe("PRIVATE_SECTION");
    expect(code(() => checkBrainWrite("wkys", "Growth/TEST Co/rival notes", "a TEST line"))).toBe("no stop");
  });

  it("never a playbook field, the key or the plays", () => {
    expect(LOCKED_FIELDS).toEqual(expect.arrayContaining(["strategy", "channels", "current bet", "learned", "limits", "sequoia's notes", "key", "plays"]));
    for (const f of LOCKED_FIELDS) expect(code(() => checkBrainWrite("keepmyproof", `Growth/TEST Co/${f}`, "TEST"))).toBe("HER_FIELD");
    expect(code(() => checkBrainWrite("keepmyproof", "Growth/TEST Co/STRATEGY", "TEST"))).toBe("HER_FIELD");
    expect(code(() => checkBrainWrite("keepmyproof", "Growth/TEST Co/rival_notes!", "TEST"))).toBe("WRITE_SHAPE");
    expect(code(() => checkBrainWrite("keepmyproof", "Growth/TEST Co", "TEST"))).toBe("WRITE_SHAPE");
    expect(code(() => checkBrainWrite("keepmyproof", "Numbers/x", "| a | b | c | 1 |"))).toBe("WRITE_SHAPE");
  });

  it("never a confidential mark, an empty text or more than the cap", () => {
    expect(code(() => checkBrainWrite("keepmyproof", "Open questions", "TEST <!-- confidential -->x<!-- /confidential -->"))).toBe("CONFIDENTIAL_TEXT");
    expect(code(() => checkBrainWrite("keepmyproof", "Open questions", "TEST <!--/confidential-->"))).toBe("CONFIDENTIAL_TEXT");
    expect(code(() => checkBrainWrite("keepmyproof", "Open questions", " \n\n "))).toBe("WRITE_EMPTY");
    expect(code(() => checkBrainWrite("keepmyproof", "Open questions", "x".repeat(WRITE_MAX + 1)))).toBe("WRITE_TOO_LONG");
    expect(code(() => checkBrainWrite("keepmyproof", "Open questions", "x".repeat(WRITE_MAX)))).toBe("no stop");
    expect(code(() => checkBrainWrite("keepmyproof", "Open questions", Array.from({ length: 11 }, (_, i) => `q${i}`).join("\n")))).toBe("WRITE_TOO_LONG");
  });

  it("Numbers rows are four filled cells", () => {
    for (const bad of ["TEST sales 4", "| a | b | c |", "| a | b | c | 1 | 2 |", "| a |  | c | 1 |", "| Metric | d | s | v |", "| a | b | c | [MISSING] |"]) {
      expect(code(() => checkBrainWrite("keepmyproof", "Numbers", bad))).toBe("NUMBERS_SHAPE");
    }
  });
});

describe("writing the real brain text", () => {
  it("replaces one field of her own Growth entry and nothing else", () => {
    const out = write("Growth/TEST Co/rival notes", "new TEST rival line\nand a TEST detail");
    expect(out.md).toContain("- rival notes: new TEST rival line\n  and a TEST detail\n- private notes:");
    expect(out.md).not.toContain("old TEST rival line");
    expect(out.md.replace("- rival notes: new TEST rival line\n  and a TEST detail", "- rival notes: old TEST rival line\n  - a second TEST line")).toBe(BRAIN);
    expect(out.note).toBe("Noelle wrote Growth / TEST Co / rival notes");
  });

  it("adds a new field at the end of her entry", () => {
    const out = write("Growth/test-co/market evidence", "TEST demand peaks in June");
    expect(out.md).toContain("TEST secret<!-- /confidential -->\n- market evidence: TEST demand peaks in June\n\n### TEST Other");
    expect(out.note).toMatch(/\(new field\)$/);
  });

  it("refuses another lead's entry, a field holding a confidential span, and an entry that is not there", () => {
    expect(code(() => write("Growth/TEST Other/rival notes", "TEST"))).toBe("NOT_YOUR_ENTRY");
    expect(code(() => write("Growth/TEST Co/private notes", "TEST"))).toBe("CONFIDENTIAL_SECTION");
    expect(code(() => write("Growth/TEST Co/rival notes", "TEST", BRAIN.replace("### TEST Co", "### TEST Gone").replace("- key: test-co", "- key: gone")))).toBe("NOT_YOUR_ENTRY");
  });

  it("adds her Numbers rows, stamped with the day and her name, and updates only her own", () => {
    const out = write("Numbers", "| TEST signups | new accounts a week | TEST store | 12 |\n| TEST visits | visits a week | TEST analytics | 120 |");
    expect(out.md).toContain(`| TEST signups | new accounts a week | Noelle — TEST store | 12 | ${DAY} |`);
    expect(out.md).toContain(`| TEST visits | visits a week | Noelle — TEST analytics | 120 | ${DAY} |`);
    expect(out.md).toContain("| TEST sales | sales a week | TEST store | 4 | 2026-11-30 |");
    expect(after(out.md, "## Growth")).toBe(after(BRAIN, "## Growth"));
    expect(code(() => write("Numbers", "| test sales | sales a week | TEST store | 5 |"))).toBe("NOT_HER_NUMBER");
  });

  it("adds Open questions at the end, dated and signed, keeping every question there", () => {
    const out = write("Open questions", "- Does TEST search peak in June?\nIs TEST worth a second channel?");
    expect(out.md).toContain(`## Open questions\n- an older TEST question\n- ${DAY} (Noelle): Does TEST search peak in June?\n- ${DAY} (Noelle): Is TEST worth a second channel?\n\n## History (superseded)`);
    expect(out.note).toBe("Noelle added 2 open questions");
  });

  it("refuses a target section that holds a confidential span, and a missing section", () => {
    const marked = BRAIN.replace("- an older TEST question", "- <!-- confidential -->TEST private question<!-- /confidential -->");
    expect(code(() => write("Open questions", "TEST", marked))).toBe("CONFIDENTIAL_SECTION");
    expect(code(() => write("Open questions", "TEST", BRAIN.replace("## Open questions", "## Open things")))).toBe("NO_SECTION");
  });

  it("keeps the head, every other section and every confidential span byte for byte", () => {
    for (const [s, t] of [["Open questions", "TEST?"], ["Numbers", "| TEST n | d | s | 1 |"], ["Growth/TEST Co/rival notes", "TEST"]]) {
      const out = write(s!, t!).md;
      expect(out.slice(0, out.indexOf("## Numbers"))).toBe(BRAIN.slice(0, BRAIN.indexOf("## Numbers")));
      expect(after(out, "## Settled decisions").split("## Open questions")[0]).toBe(after(BRAIN, "## Settled decisions").split("## Open questions")[0]);
      expect(after(out, "## History (superseded)")).toBe(after(BRAIN, "## History (superseded)"));
      expect(out.match(/<!-- confidential -->[^<]*<!-- \/confidential -->/g)).toEqual(BRAIN.match(/<!-- confidential -->[^<]*<!-- \/confidential -->/g));
    }
  });
});

describe("the post-check, the last stop before a save", () => {
  const q = { kind: "questions", section: "Open questions", field: "" } as const;
  const g = { kind: "growth", section: "Growth", field: "rival notes" } as const;
  it("refuses an edit that would touch the head, another section, a confidential span or another field", () => {
    expect(code(() => untouchedElsewhere(BRAIN, BRAIN.replace("- an older TEST question", "- a new TEST question"), q))).toBe("no stop");
    expect(code(() => untouchedElsewhere(BRAIN, BRAIN.replace("TEST ruling", "TEST changed ruling"), q))).toBe("OTHER_SECTION_CHANGED");
    expect(code(() => untouchedElsewhere(BRAIN, BRAIN.replace("# TEST brain", "# TEST brain!"), q))).toBe("OTHER_SECTION_CHANGED");
    expect(code(() => untouchedElsewhere(BRAIN, BRAIN.replace("## History (superseded)\n- 2026-11-01 — TEST old ruling\n", ""), q))).toBe("OTHER_SECTION_CHANGED");
    expect(code(() => untouchedElsewhere(BRAIN, BRAIN.replace("- an older TEST question", "- <!-- confidential -->x<!-- /confidential -->"), q))).toBe("OTHER_SECTION_CHANGED");
    expect(code(() => untouchedElsewhere(BRAIN, BRAIN.replace("old TEST rival line", "new TEST rival line"), g))).toBe("no stop");
    expect(code(() => untouchedElsewhere(BRAIN, BRAIN.replace("- strategy: Win TEST searches", "- strategy: TEST other"), g))).toBe("OTHER_SECTION_CHANGED");
  });
});

describe("her tool", () => {
  it("brain-write is a broker verb with its text file carried, on both sides", () => {
    expect(VERBS["brain-write"]).toEqual({ n: [3], files: [2], via: "noelle" });
    expect(FILE_ARGS["brain-write"]).toEqual([2]);
    expect(shapeProblem({ argv: ["brain-write", "keepmyproof", "Open questions"] })).toMatch(/BROKER_ARGS/);
    expect(shapeProblem({ argv: ["brain-write", "keepmyproof", "Open questions", "q.txt"], files: {} })).toMatch(/BROKER_FILE/);
    expect(shapeProblem({ argv: ["brain-write", "keepmyproof", "Open questions", "q.txt"], files: { 2: Buffer.from("TEST?").toString("base64") } })).toBeNull();
  });

  it("refuses before Boss OS is asked, and says what was saved after", async () => {
    const api = vi.fn(async () => ({ revision: "brv_test", note: "Noelle added 1 open question" }));
    const read = (t: string) => () => t;
    await expect(cmdBrainWrite("keepmyproof", "Settled decisions", "f", api, read("TEST"))).rejects.toThrow(/NAMED STOP \[PRIVATE_SECTION\]/);
    await expect(cmdBrainWrite("personal", "Open questions", "f", api, read("TEST"))).rejects.toThrow(/NAMED STOP \[PRIVATE_BRAIN\]/);
    await expect(cmdBrainWrite("keepmyproof", "Open questions", "f", api, () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); })).rejects.toThrow(/BRAIN_WRITE_FILE/);
    expect(api).not.toHaveBeenCalled();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await cmdBrainWrite("KeepMyProof", "Open questions", "f", api, read("TEST?"));
    expect(api).toHaveBeenCalledWith("POST", "/brain", { slug: "keepmyproof", section: "Open questions", text: "TEST?" });
    expect(log).toHaveBeenCalledWith("OUTPUT brain-write keepmyproof Open questions: saved (Noelle added 1 open question)");
    log.mockRestore();
  });

  it("a Boss OS answer with no revision is a stop, never a quiet done", async () => {
    await expect(cmdBrainWrite("keepmyproof", "Open questions", "f", async () => ({}), () => "TEST?")).rejects.toThrow(/BRAIN_WRITE_UNANSWERED/);
    await expect(cmdBrainWrite("keepmyproof", "Open questions", "f", async () => { throw new Error("NAMED STOP [BOSS_REFUSED] POST /brain → 503"); }, () => "TEST?")).rejects.toThrow(/BOSS_REFUSED/);
  });
});
