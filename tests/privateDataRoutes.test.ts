import { beforeEach, describe, expect, it, vi } from "vitest";
import { readAnyModel, resetAnyModel } from "../scripts/ops/lib/any-model.mjs";
import { MASKED, maskNames } from "../src/shared/boss/mail/maskNames.mjs";
import { FREE_LANES } from "../src/worker/boss/router/freeModel";

// Rule private-data-routes (her words 25 Dec 2026: "i dont mind scooter emails or miy emails going to a free model
// its fine. just mask names"; "mask names and move on . keep it low lift"). Her mail: paid lanes first, a free lane
// only with names masked. Calendar, chat, children's text and WKYS customer text: no free lane at all. All text here
// is invented.

const broken = vi.hoisted(() => ({ on: false }));
vi.mock("../src/shared/boss/mail/maskNames.mjs", async (original) => {
  const real = await original<typeof import("../src/shared/boss/mail/maskNames.mjs")>();
  return { ...real, maskNames: (a: any) => { if (broken.on) throw new Error("the masker broke"); return real.maskNames(a); } };
});

const MAIL = {
  worker: "toni",
  instruction: "Say who the booth mail is from. Answer in one line.",
  source: 'From: "Ines Varga" <ines.varga@example.com>\nSubject: booth\n\nCan you confirm the booth with Tobias Quill on Friday?',
  maxOutputTokens: 64,
} as any;
const SECRETS = /Ines|Varga|Tobias|Quill|ines\.varga/i;

const PAID = ["claude_seat", "agy_claude", "agy_gemini", "codex_seat", "claude_api"];
const ALL = [...PAID, ...FREE_LANES];
type Seen = { lane: string; instruction: string; source: string; names: unknown };

/** Fake lanes: each records what it was handed; `answer` gives a lane's text, or nothing for "that lane is out". */
function fake(answer: (lane: string, input: any) => string | null = () => null, mac = true) {
  const seen: Seen[] = [];
  const recorded: any[] = [];
  const lanes = Object.fromEntries(ALL.map((lane) => [lane, async (step: any, input: any, ctx: any) => {
    seen.push({ lane, instruction: input.instruction, source: input.source, names: input.names });
    const text = answer(lane, input);
    if (text === null) return { why: `${lane} is out` };
    await ctx.recordRead?.({ status: "ok", provider: lane, text });
    return { text, result: { status: "ok", provider: lane, text } };
  }]));
  const deps = { lanes, mac, now: () => 1_000_000, log: () => {}, agyUsage: () => ({ "Gemini Models": 40, "Claude and GPT models": 40 }) };
  const read = (input: any, kind: number | string = 3) => readAnyModel({ ...input, kind }, {}, (r: any) => void recorded.push(r), deps);
  return { seen, recorded, read, free: () => seen.filter((s) => (FREE_LANES as readonly string[]).includes(s.lane)) };
}

beforeEach(() => { resetAnyModel(); broken.on = false; });

describe("her mail: paid lanes first, a free lane only with names masked", () => {
  // Kinds 3 and 4 list the free lanes FIRST in chains.json, so they prove the order is changed for her mail.
  it.each([3, 4, "first_read"])("kind %s tries every plan lane before any free lane, and the capped API last", async (kind) => {
    const f = fake();
    expect((await f.read({ ...MAIL, private: MASKED }, kind)).status).toBe("unavailable");
    const order = f.seen.map((s) => (s.lane === "claude_api" ? "api" : (FREE_LANES as readonly string[]).includes(s.lane) ? "free" : "plan"));
    expect(order.join(" ")).toMatch(/^plan( plan)*( free)+ api$/);
  });

  it("hands a free lane stand-ins only, and gives the answer back with the names in", async () => {
    const f = fake((lane, input) => (lane === "gemini_free" ? `The mail is from ${/From: "([^"]+)"/.exec(input.source)![1]}.` : null));
    const accepted: string[] = [];
    const result = await f.read({ ...MAIL, private: MASKED, names: ["Tobias Quill"], accept: (t: string) => { accepted.push(t); return true; } });

    expect(result).toMatchObject({ status: "ok", text: "The mail is from Ines Varga." });
    expect(f.free().length).toBeGreaterThan(0);
    for (const s of f.free()) {
      expect(`${s.instruction}\n${s.source}`).not.toMatch(SECRETS);
      expect(s.names).toBeUndefined();
      expect(s.source).toContain("[Name ");
      expect(s.source).toContain("booth");
    }
    // The caller's own check and the recorded read see the names, never the stand-ins.
    expect(accepted).toEqual(["The mail is from Ines Varga."]);
    expect(f.recorded.map((r) => r.text)).toEqual(["The mail is from Ines Varga."]);
    // A paid lane is handed the mail as it is.
    expect(f.seen[0]!.source).toContain("Ines Varga");
  });

  it("sends nothing to a free lane when the masker fails (fail closed), and still tries the paid lanes", async () => {
    broken.on = true;
    const f = fake((lane) => ((FREE_LANES as readonly string[]).includes(lane) ? "a free answer" : null));
    expect((await f.read({ ...MAIL, private: MASKED })).status).toBe("unavailable");
    expect(f.free()).toEqual([]);
    expect(f.seen.map((s) => s.lane)).toEqual(["agy_gemini", "claude_seat", "claude_api"]);
  });

  it("off the Mac, where the plan lanes cannot be tried, the read waits: no free lane gets it", async () => {
    const f = fake((lane) => ((FREE_LANES as readonly string[]).includes(lane) ? "a free answer" : null), false);
    expect((await f.read({ ...MAIL, private: MASKED })).status).not.toBe("ok");
    expect(f.free()).toEqual([]);
  });
});

describe("what never reaches a free lane, even masked", () => {
  it.each([
    ["her calendar details", "Calendar: Tue 14:00 dentist with Ines Varga, 12 Elm Street."],
    ["her chat", "Chat: i keep thinking about what Tobias said last night"],
    ["a child's writing", "Homework: my dog ran in the park and I was happy"],
    ["WKYS customer text", "Intake: my studio books 40 clients a week and I lose two days to admin"],
  ])("%s: every paid lane out, the read stops rather than go free", async (_what, source) => {
    const f = fake((lane) => ((FREE_LANES as readonly string[]).includes(lane) ? "a free answer" : null));
    expect((await f.read({ ...MAIL, source, private: true })).status).toBe("unavailable");
    expect(f.free()).toEqual([]);
    expect(f.seen.map((s) => s.lane)).toEqual(["agy_gemini", "claude_seat", "claude_api"]);
  });

  it.each(["yes", "masked", 1])("a private value that is not the mask's own (%s) is refused like `true`", async (value) => {
    const f = fake((lane) => ((FREE_LANES as readonly string[]).includes(lane) ? "a free answer" : null));
    expect((await f.read({ ...MAIL, private: value })).status).toBe("unavailable");
    expect(f.free()).toEqual([]);
  });
});

describe("the mask", () => {
  it("masks names and addresses, keeps header words and machine ids, and restores them", () => {
    const source = JSON.stringify({ id: "Varga-77", threadId: "Tobias9", subject: "Re: Email from Ines Varga", from: "Ines Varga <ines@vargaworks.example>" });
    const masked = maskNames({ instruction: "Read it.", source });
    const out = JSON.parse(masked.source);
    expect(out.id).toBe("Varga-77");
    expect(out.threadId).toBe("Tobias9");
    expect(out.subject).toMatch(/^Re: Email from \[Name \d+\] \[Name \d+\]$/);
    // A domain that carries the name goes too.
    expect(out.from).not.toMatch(/varga|ines/i);
    expect(masked.restore(out.from)).toBe("Ines Varga <ines@vargaworks.example>");
  });

  it("throws on anything that is not text, so the caller skips the free lane", () => {
    expect(() => maskNames({ instruction: "Read it.", source: { body: "Ines" } as any })).toThrow(TypeError);
    expect(() => maskNames({ instruction: null as any, source: "Ines" })).toThrow(TypeError);
  });
});
