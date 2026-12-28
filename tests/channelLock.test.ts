/**
 * THE CHANNEL LOCK AND THE INITIALIZATION ENGINE (her asks, 5 Dec 2026: "ENGINE THAT DECIDES CHANNELS AND LOCKS THEM IN
 * THEN TELLS ME AND ONLY CHANGES IT BASED ON DATA AND MY OVERRIDE"; "u need a fucking initialization engine that picks
 * the channels"; "NO do not fucking come to me about creating new accounts. hopefully u only need my sign in once").
 * Proven here: a channel or account ask to her is refused (CHANNEL_ASK) while a sign-in or money ask passes; a second
 * sign-in ask for a platform she already signed into is refused; a locked channel added or dropped without data or her
 * override is refused, with either it passes; the engine stops without a customer line, refuses a pick that breaks her
 * standing rules, and a model outage locks nothing. Every brain and playbook here is an invented TEST copy.
 */
import { describe, expect, it } from "vitest";
import { channelAsk, channelChangeProblems, entryLockProblems, familyChangeProblems, lockOf, lockState, lockStatement, sectionChannelAsks } from "../src/shared/boss/growth/channelLock.mjs";
import { againstNow, initProblems, lockedLine, mapGrowthScope, ruledChannels, standingRule, liveChannels, plainCell } from "../src/shared/boss/growth/channelInit.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import { morningSectionProblems } from "../src/shared/boss/mail/morningSections.mjs";
import { mayAct, parseRoster } from "../src/shared/boss/growth/roster.mjs";
import { findPlaybook, pickChannels, withLockedChannels, withOverride } from "../scripts/ops/channels-init.mjs";

const NOTE = "TEST her words: drop pinterest for this app now please";
const KILL = "under 20 saves a week by week 8 TEST";
const lockedChannels = (extra = "") =>
  `search-pages [guide] (buyers ask Google first; locked 2026-12-05, expert; kill: under 50 impressions a week by week 8) · pinterest [pin] (planners save ideas; locked 2026-12-05, expert; kill: ${KILL})${extra}`;
const playbook = ({ channels = lockedChannels(), learned = "none yet", notes = "none yet", customer = "TEST renters who need dated proof" } = {}) => [
  "### KeepMyProof", "- key: keepmyproof", "- strategy: TEST", `- customer: ${customer}`, "- offer: TEST", `- channels: ${channels}`,
  "- current bet: TEST", "- good looks like: TEST", "- kill rule: one changed version after a missed floor TEST", "- limits: R-ADV-05",
  "- season: TEST", `- learned: ${learned}`, `- sequoia's notes: ${notes}`, "- languages: en",
].join("\n");
const brain = (pb: string) => `# TEST\n\n## Company\n\nTEST\n\n## Growth\n\n${pb}\n\n## Settled decisions\n\n- 2026-12-01 — TEST\n`;
const entryOf = (pb: string) => parseRoster(pb, "keepmyproof")[0]!;

describe("channel initialization with topic brains", () => {
  const map = { businesses: [{ key: "spry", label: "Spry", brain: "spry", playbook: true, status: "live" }] };
  const parent = brain("");
  const topic = brain(playbook());

  it("updates the topic document that holds the playbook using the parent's roster context", () => {
    const docs: Record<string, string | undefined> = { spry: parent, "spry-growth": topic, "spry-products": brain("") };
    const found = findPlaybook("keepmyproof", (slug) => docs[slug] ?? null, map);
    expect(found.home).toBe("spry-growth");
    expect(found.entry.home).toBe("spry");
    expect(found.entry.brain).toBe("spry");
    expect(found.md).toBe(topic);
    expect(withLockedChannels(found.md, found.entry, "TEST replacement")).toContain("- channels: TEST replacement");
  });

  it("refuses a duplicated entry or an unread topic before returning a write target", () => {
    const docs: Record<string, string | undefined> = { spry: topic, "spry-growth": topic, "spry-products": brain("") };
    expect(() => findPlaybook("keepmyproof", (slug) => docs[slug] ?? null, map)).toThrow("DUPLICATE_PLAYBOOK");
    expect(() => findPlaybook("keepmyproof", (slug: string) => slug === "spry" ? topic : null, map)).toThrow("BRAIN_UNREAD");
  });
});
const morning = (decide: { title: string; body?: string }[]) => ({
  section: "growth", at: new Date().toISOString(), rows: [], lines: [],
  decide: decide.map((d) => ({ ...d, buttons: [{ label: "Open", url: "https://boss.sequoiataylor.com/tap/TEST" }] })),
});

describe("CHANNEL_ASK: what may reach her", () => {
  it.each([
    "Should we keep Pinterest for A Player Mode?",
    "Which channels should KeepMyProof use this month?",
    "Do you want Noelle to drop TikTok for ApprovalPrep?",
    "Should I create a new Instagram account for Peace Be Still?",
    "OK to open a Threads account for Dream Wedding?",
  ])("refuses a channel or account ask: %s", (t) => {
    expect(channelAsk(t)?.stop).toBe("CHANNEL_ASK");
  });

  it.each([
    "Sign in to TikTok once so Noelle can post from the persona.",
    "Type the verification code Instagram sent to finish the sign-up.",
    "Pay $22 a month for the Tavus Starter plan, checkout is open.",
    "Channels locked: search pages, App Store, backlinks. Changed: dropped Pinterest because 0 pin visits in 8 weeks.",
  ])("lets a first sign-in, money ask or a statement through: %s", (t) => {
    // No sign-ins on record: the real list grows each time she signs in somewhere, and must not turn this red.
    expect(channelAsk(t, { signedIn: [] })).toBeNull();
  });

  it("refuses a second sign-in ask for a platform she already signed into (LinkedIn, 5 Dec)", () => {
    expect(channelAsk("Sign in to LinkedIn so the alias can post.")?.stop).toBe("SIGNIN_ASKED_TWICE");
    expect(channelAsk("Sign in to LinkedIn so the alias can post.", { signedIn: [] })).toBeNull();
  });

  it("the morning email's one validator refuses a section that asks her about a channel, and keeps a sign-in ask", () => {
    const bad = morningSectionProblems(morning([{ title: "Keep Pinterest for A Player Mode?", body: "0 visits since October." }]));
    expect(bad.join(" ")).toMatch(/NAMED STOP \[CHANNEL_ASK\]/);
    expect(morningSectionProblems(morning([{ title: "Sign in to TikTok once", body: "The page is open in your Chrome." }]))).toEqual([]);
    // A statement line passes; a line that asks is held to the same rule.
    expect(sectionChannelAsks({ lines: ["Channels locked for KeepMyProof: search pages, App Store."] })).toEqual([]);
    expect(sectionChannelAsks({ lines: ["Should we add Reddit for KeepMyProof?"] })[0]).toMatch(/CHANNEL_ASK/);
  });
});

describe("the lock: a locked channel changes only on data or her override", () => {
  it("reads a lock from a channel's note", () => {
    expect(lockOf(`planners save ideas; locked 2026-12-05, expert; kill: ${KILL}`)).toEqual({ why: "planners save ideas", since: "2026-12-05", by: "expert", kill: KILL });
    expect(lockOf("1st: buyers search")).toBeNull();
    expect(lockState(entryOf(playbook())).locked).toBe(true);
  });

  it("refuses a drop with no change line, and one whose data quote is nowhere in the playbook", () => {
    const before = entryOf(playbook());
    const after = entryOf(playbook({ channels: lockedChannels().split(" · ")[0]! }));
    expect(entryLockProblems(before, after).join(" ")).toMatch(/drop pinterest without data or her override/);
    const forged = entryOf(playbook({ channels: lockedChannels().split(" · ")[0]!, learned: "\n  - 2026-12-12 channel change: drop pinterest — data: \"zero saves in eight weeks of pins\"" }));
    expect(entryLockProblems(before, forged).join(" ")).toMatch(/data quote is not in/);
  });

  it("passes a drop backed by the channel's own kill rule (data)", () => {
    const after = entryOf(playbook({ channels: lockedChannels().split(" · ")[0]!, learned: `\n  - 2026-12-12 channel change: drop pinterest — data: "${KILL}"` }));
    expect(entryLockProblems(entryOf(playbook()), after)).toEqual([]);
  });

  it("passes a drop backed by her override only when her words are in sequoia's notes", () => {
    const line = `\n  - 2026-12-12 channel change: drop pinterest — her override: "${NOTE}"`;
    const before = entryOf(playbook());
    expect(entryLockProblems(before, entryOf(playbook({ channels: lockedChannels().split(" · ")[0]!, learned: line })))[0]).toMatch(/not in sequoia's notes/);
    expect(entryLockProblems(before, entryOf(playbook({ channels: lockedChannels().split(" · ")[0]!, learned: line, notes: `\n  - 2026-12-11: ${NOTE}` })))).toEqual([]);
  });

  it("refuses an added channel with no backing, and the lock removed or half-written", () => {
    const before = entryOf(playbook());
    expect(entryLockProblems(before, entryOf(playbook({ channels: lockedChannels(" · reddit [reply] (threads ask; locked 2026-12-12, expert; kill: 0 installs in 6 sittings)") })))[0]).toMatch(/add reddit without data/);
    expect(entryLockProblems(before, entryOf(playbook({ channels: "search-pages [guide] (1st) · pinterest [pin] (2nd)" })))[0]).toMatch(/removes the channel lock/);
    expect(entryLockProblems(null, entryOf(playbook({ channels: lockedChannels(" · reddit [reply] (no lock)") })))[0]).toMatch(/reddit have no lock/);
  });

  it("the brains' save gate reads the whole brain: an unlocked entry may be locked whole; a locked one may not drop silently", () => {
    const unlocked = brain(playbook({ channels: "search-pages [guide] (1st) · pinterest [pin] (2nd)" }));
    expect(channelChangeProblems("keepmyproof", unlocked, brain(playbook()))).toEqual([]);
    expect(channelChangeProblems("keepmyproof", brain(playbook()), brain(playbook({ channels: lockedChannels().split(" · ")[0]! }))).join(" ")).toMatch(/drop pinterest/);
    // A format change on a locked channel is not a channel change.
    expect(channelChangeProblems("keepmyproof", brain(playbook()), brain(playbook({ channels: lockedChannels().replace("[pin]", "[pin, idea-pin]") })))).toEqual([]);
    // A brain with no playbook is never read for locks.
    expect(channelChangeProblems("risk", "x", "y")).toEqual([]);
  });

  it("a topic family is judged as one: moving a locked entry into a child is no drop; a child's save cannot drop it unseen", () => {
    const pb = playbook().replace("### KeepMyProof", "### We Keep You Spry").replace("- key: keepmyproof", "- key: wkys");
    const moved = "## Growth\n\nMoved 18 Dec 2026, word for word, to the `wkys-growth` brain (same heading), which now holds it, rulings included: read and edit it there.";
    const parentBefore = brain(pb);
    const parentAfter = parentBefore.replace(`## Growth\n\n${pb}`, moved);
    const child = `# TEST child\n\n## Growth\n\n${pb}\n`;
    const emptyChild = "# TEST child\n\n## Settled decisions\n[MISSING]\n";
    // The copy is in the child first, then the parent's cut is saved: nothing dropped.
    expect(familyChangeProblems("wkys", parentAfter, { wkys: parentBefore, "wkys-growth": child })).toEqual([]);
    // The same cut with no copy in the child is a drop (the old single-brain check, unchanged).
    expect(familyChangeProblems("wkys", parentAfter, { wkys: parentBefore, "wkys-growth": emptyChild }).join(" ")).toMatch(/removes a locked playbook entry/);
    // Once moved, the child's own save may not drop the entry.
    expect(familyChangeProblems("wkys-growth", emptyChild, { wkys: parentAfter, "wkys-growth": child }).join(" ")).toMatch(/removes a locked playbook entry/);
    // An unreadable member counts as empty, so the check fails closed.
    expect(familyChangeProblems("wkys", parentAfter, { wkys: parentBefore }).join(" ")).toMatch(/removes a locked playbook entry/);
    // A brain with no family keeps the single-brain check.
    expect(familyChangeProblems("keepmyproof", brain(playbook({ channels: lockedChannels().split(" · ")[0]! })), { keepmyproof: brain(playbook()) }).join(" ")).toMatch(/drop pinterest/);
  });

  it("the weekly statement says what is locked and what changed and why, never a question", () => {
    const e = entryOf(playbook({ channels: lockedChannels().split(" · ")[0]!, learned: `\n  - 2026-12-12 channel change: drop pinterest — data: "${KILL}"` }));
    const s = lockStatement(e, "2026-12-07");
    expect(s).toMatch(/^KeepMyProof: Channels locked: search-pages \(buyers ask Google first\)\. Changed: dropped pinterest because the numbers said/);
    expect(s).not.toMatch(/\?/);
  });
});

describe("the initialization engine", () => {
  const pick = (channels: { channel: string; formats?: string[]; why?: string; kill?: string }[]) => ({
    channels: channels.map((c) => ({ formats: [], why: "TEST why", kill: "TEST kill rule", ...c })), passed: [],
  });

  it("stops by name when the playbook has no customer line, and never asks a model", async () => {
    let asked = 0;
    const entry = entryOf(playbook({ customer: "[MISSING]" }));
    await expect(pickChannels({ entry, md: brain(playbook()), read: () => null, ask: async () => { asked += 1; return { status: "ok", text: "{}" }; } }))
      .rejects.toThrow(/NAMED STOP \[NO_CUSTOMER_LINE\]/);
    expect(asked).toBe(0);
  });

  it("a pick that breaks her rules twice locks nothing: PICK_REFUSED after one re-ask that names the refusal", async () => {
    const asks: string[] = [];
    const entry = entryOf(playbook({ channels: "search-pages [guide] (1st)" }));
    const bad = JSON.stringify(pick([{ channel: "not-a-channel" }]));
    await expect(pickChannels({ entry, md: brain(playbook()), read: () => brain(playbook()), ask: async (i: Record<string, unknown>) => { asks.push(String(i.instruction)); return { status: "ok", text: bad }; } }))
      .rejects.toThrow(/NAMED STOP \[PICK_REFUSED\].*"not-a-channel" is not a channel name/);
    expect(asks).toHaveLength(2);
    expect(asks[1]).toMatch(/Your last pick was refused by her standing rules: .*not-a-channel/);
  });

  it("a model outage locks nothing: MODEL_UNSURE, never a default pick", async () => {
    const entry = entryOf(playbook({ channels: "search-pages [guide] (1st)" }));
    await expect(pickChannels({ entry, md: brain(playbook()), read: () => brain(playbook()), ask: async () => ({ status: "unavailable" }) }))
      .rejects.toThrow(/NAMED STOP \[MODEL_UNSURE\]/);
  });

  it("holds her standing rules in code: friends search only, WHA none, Time-2-Read partnerships, Glory By Us backlinks", () => {
    expect(initProblems({ key: "hicks", label: "Hicks Consulting", tier: "search", channels: [] } as never, pick([{ channel: "search-pages" }, { channel: "instagram" }]))[0]).toMatch(/search only.*instagram is not allowed/);
    expect(initProblems({ key: "topbarz", label: "Top Barz and Shirley Brown / WHA", tier: "search", channels: [] } as never, pick([{ channel: "search-pages" }]))[0]).toMatch(/WHA: none/);
    expect(initProblems({ key: "topbarz", label: "Top Barz and Shirley Brown / WHA", tier: "search", channels: [] } as never, pick([]))).toEqual([]);
    expect(standingRule({ key: "time-2-read", label: "Time-2-Read" })?.only).toEqual(["partnerships"]);
    expect(standingRule({ key: "glory-by-us", label: "Glory By Us" })?.only).toEqual(["backlinks"]);
    expect(initProblems({ key: "glory-by-us", label: "Glory By Us", channels: [] } as never, pick([{ channel: "search-pages" }]))[0]).toMatch(/Glory By Us: backlinks only: search-pages is not allowed/);
    expect(standingRule({ key: "porch-and-party", label: "Porch & Party", tier: "search" })).toBeNull();
    expect(standingRule({ key: "keepmyproof", label: "KeepMyProof" })).toBeNull();
  });

  it("takes WHA's and Glory By Us's scope from the business map's growthScope field: the key decides, never the label", () => {
    const friends = BUSINESS_MAP.businesses.find((b: { key: string }) => b.key === "friends");
    expect(friends.growthScope.topbarz).toMatchObject({ why: "WHA: none" });
    expect(friends.growthScope["glory-by-us"]).toMatchObject({ only: ["backlinks"] });
    // A renamed label still resolves by its key.
    expect(standingRule({ key: "topbarz", label: "Top Barz" })?.none).toMatch(/no growth work/);
    expect(standingRule({ key: "glory-by-us", label: "Carlos's brand" })?.only).toEqual(["backlinks"]);
    // The old names on another key decide nothing.
    expect(standingRule({ key: "some-new-site", label: "Shirley Brown / WHA" })).toBeNull();
    expect(standingRule({ key: "some-new-site", label: "Glory By Us" })).toBeNull();
    // A map without the field holds no such rule; a map that moves it moves the rule.
    const bare = { businesses: [{ key: "friends" }] };
    expect(mapGrowthScope("topbarz", bare)).toBeNull();
    expect(standingRule({ key: "topbarz", label: "Top Barz and Shirley Brown / WHA" }, bare)).toBeNull();
    const moved = { businesses: [{ key: "friends", growthScope: { "new-key": { only: ["backlinks"], why: "test: backlinks only" } } }] };
    expect(standingRule({ key: "new-key", label: "anything" }, moved)).toEqual({ only: ["backlinks"], why: "test: backlinks only" });
    expect(mapGrowthScope("_why", { businesses: [{ key: "friends", growthScope: { _why: { why: "x" } } }] })).toBeNull();
  });

  it("keeps what she already ruled (her accounts plan) and running work, and an app's short video", () => {
    const kmp = { ...entryOf(playbook()), plays: [{ channel: "search-pages", status: "live" }] };
    expect(ruledChannels(kmp).map((r: { channel: string }) => r.channel)).toEqual(expect.arrayContaining(["tiktok", "instagram", "threads", "youtube-howweknow"]));
    expect(liveChannels(kmp)).toEqual(["search-pages"]);
    const p = initProblems(kmp as never, pick([{ channel: "app-store" }, { channel: "backlinks" }]));
    expect(p.join(" ")).toMatch(/accounts plan puts KeepMyProof on tiktok/);
    expect(p.join(" ")).toMatch(/search-pages has a live play/);
    expect(p.join(" ")).toMatch(/short-video channel/);
    const ok = pick([{ channel: "search-pages" }, { channel: "backlinks" }, { channel: "tiktok", formats: ["reel"] }, { channel: "instagram", formats: ["reel"] }, { channel: "threads" }, { channel: "youtube-howweknow" }]);
    expect(initProblems(kmp as never, ok)).toEqual([]);
  });

  it("writes a locked line the lock reads back, her ruled channels as her override, into the channels line only", () => {
    const kmp = entryOf(playbook({ channels: "search-pages [guide] (1st)" }));
    const line = lockedLine(pick([{ channel: "search-pages", formats: ["guide"] }, { channel: "tiktok", formats: ["reel"] }]), "2026-12-05", kmp);
    const next = withLockedChannels(brain(playbook({ channels: "search-pages [guide] (1st)" })), kmp, line);
    const e = entryOf(next.split("## Growth\n\n")[1]!.split("\n\n## ")[0]!);
    expect(lockState(e).locked).toBe(true);
    expect(e.channels.map((c) => lockOf(c.note)?.by)).toEqual(["expert", "her override"]);
    expect(plainCell("ask Google (and AI) · then | store")).not.toMatch(/[()·|]/);
  });

  it("a re-pick that adds a channel saves only with her override: one change line per channel and her words in her notes", () => {
    const before = entryOf(playbook());
    const p = pick([{ channel: "search-pages", formats: ["guide"] }, { channel: "pinterest", formats: ["pin"] }, { channel: "tiktok", formats: ["reel"] }]);
    const line = lockedLine(p, "2026-12-05", before);
    const locked = withLockedChannels(brain(playbook()), before, line);
    const of = (md: string) => entryOf(md.split("## Growth\n\n")[1]!.split("\n\n## ")[0]!);
    expect(entryLockProblems(before, of(locked)).join(" ")).toMatch(/tiktok/);
    const words = "TEST we determine that first and all channels it needs";
    const next = withOverride(locked, before, againstNow(before, p), words, "2026-12-05");
    expect(next).toContain(`2026-12-05 channel change: add tiktok — her override: "${words}"`);
    expect(entryLockProblems(before, of(next))).toEqual([]);
    expect(withOverride(next, before, { added: [], dropped: [] }, words, "2026-12-05")).toBe(next);
  });

  it("an override re-pick saves when her notes are the entry's last field and the added channel was picked by the expert (5 Dec: 8 of 8 refused)", () => {
    const last = (md: string) => md.replace("- languages: en", "\n### Other TEST\n- key: other-test\n- strategy: TEST");
    const before = entryOf(last(playbook()));
    const p = pick([{ channel: "search-pages", formats: ["guide"] }, { channel: "reddit", formats: ["comment"] }]);
    const locked = withLockedChannels(last(brain(playbook())), before, lockedLine(p, "2026-12-05", before));
    const of = (md: string) => entryOf(md.split("## Growth\n\n")[1]!.split("\n\n## ")[0]!);
    expect(of(locked).channels.find((c) => c.channel === "reddit")?.note).toMatch(/locked 2026-12-05, expert/);
    const words = "TEST we determine that first and all channels it needs";
    const next = withOverride(locked, before, againstNow(before, p), words, "2026-12-05");
    expect(next.match(/- sequoia's notes:/g)?.length).toBe(1);
    expect(of(next).channels.find((c) => c.channel === "reddit")?.note).toMatch(/locked 2026-12-05, her override/);
    expect(entryLockProblems(before, of(next))).toEqual([]);
  });

  it("a re-pick keeps the marks mayAct reads: a by-hand channel stays by hand, a waiting one keeps waiting", () => {
    const pnp = { ...entryOf(playbook({ channels: "google-business-profile [post] (1st: locals search Maps; by hand, Valerie) · linkedin [text-post] (waits: no live page yet)" })), key: "test-shop" };
    const line = lockedLine(pick([{ channel: "google-business-profile", formats: ["post"], why: "locals search Maps first" }, { channel: "linkedin", formats: ["text-post"], why: "buyers read it" }]), "2026-12-05", pnp);
    const e = entryOf(playbook({ channels: line }));
    expect(mayAct([{ ...e, key: "keepmyproof", problems: [] }] as never, { business: "keepmyproof", channel: "google-business-profile", format: "post" })).toMatchObject({ ok: false, why: expect.stringMatching(/by hand/) });
    expect(mayAct([{ ...e, key: "keepmyproof", problems: [] }] as never, { business: "keepmyproof", channel: "linkedin", format: "text-post" })).toMatchObject({ ok: false, why: expect.stringMatching(/waits: no live page yet/) });
  });
});

describe("need first: a missing account is never a reason to pass a channel (her words 5 Dec 2026)", () => {
  it("refuses a pass that says no page or account exists, and keeps need-based passes", async () => {
    const { initProblems, NO_ACCOUNT_REASON } = await import("../src/shared/boss/growth/channelInit.mjs");
    expect(NO_ACCOUNT_REASON.test("No KeepMyProof Page exists, and the reel channel is already covered by instagram and tiktok.")).toBe(true);
    const { accountOnlyReason } = await import("../src/shared/boss/growth/channelInit.mjs");
    // her words 5 Dec 2026: the other accounts covering the buyer is a need reason; a missing account alone is not.
    expect(accountOnlyReason("No KeepMyProof Page exists, and the reel channel is already covered by instagram and tiktok.")).toBe(false);
    expect(accountOnlyReason("No Dream Wedding Page exists yet.")).toBe(true);
    expect(NO_ACCOUNT_REASON.test("Holdco owners do not pick a $1,500 adviser from Quora answers")).toBe(false);
    const entry = { key: "x-test", label: "X" } as never;
    const pick = { channels: [{ channel: "search-pages", formats: ["guide"], why: "buyers search", kill: "0 clicks in 8 weeks" }, { channel: "backlinks", formats: ["guide"], why: "authority", kill: "none in 12 weeks" }],
      passed: [{ channel: "facebook-page", why: "No X Page exists yet" }] } as never;
    expect(initProblems(entry, pick).some((p: string) => /no account exists/.test(p))).toBe(true);
  });
  it("the prompt asks the need question first and bans account reasons", async () => {
    const { initPrompt } = await import("../src/shared/boss/growth/channelInit.mjs");
    const text = JSON.stringify(initPrompt({ key: "x-test", label: "X" } as never));
    expect(text).toMatch(/NEED FIRST/);
    expect(text).toMatch(/NEVER a reason to pick or pass/);
  });
});
