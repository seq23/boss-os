/**
 * THE ON AND OFF PAGE SAYS ONLY WHAT WAS READ (23 Dec 2026). The page is rendered from the real model's answer, with
 * invented reads: an unread job is never written as off, "you said off" comes first, and her counts leave out West Peek
 * and friends' sites.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { viewFor, type SwitchView } from "../src/shared/boss/switches/model.mjs";
import { POSTER_CHECKS } from "../src/shared/boss/switches/posting.mjs";
import { clockWords, countWords, otherSide, OnOffView, stateOf } from "../src/client/boss/pages/OnOff";

const NOW = Date.UTC(2026, 11, 23, 13, 40); // 7:40am Central
const fresh = (v: unknown) => ({ v, at: NOW - 60_000 });
const WF = ".github/workflows/a.yml";
// Her senders on their own sites are always listed; until one answers it is one of the "not checked".
const SENDERS = POSTER_CHECKS.length;
const held = Object.fromEntries(POSTER_CHECKS.map((p) => [`poster:${p.name}`, fresh({ switch: "held" })]));
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, what: "test", kind: "search", business: "spry", slots: ["daily 06:00"], trigger: { repo: id, file: WF }, ...over,
});
const view = (rows: unknown[], reads: Record<string, { v: unknown; at: number }>): SwitchView =>
  viewFor({
    manifest: { rows } as any, reads: new Map(Object.entries(reads)), duties: new Map(), friends: new Set(["friend-site"]),
    map: { entries: [] } as any, held: () => false, now: NOW,
  });
const html = (v: SwitchView) => renderToStaticMarkup(createElement(OnOffView, { view: v }));
const text = (v: SwitchView) => html(v).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the page claims only what was read", () => {
  it("an account with no key keeps Social posts from reading OFF, and the page says what it does not cover", () => {
    const quiet = { from: "A", service: "instagram", name: "shop", scheduled: 0, drafts: 0, owner: "yours", business: "spry" };
    const account = (env: string, label: string) => ({ env, label, business: "spry", owner: "yours" as const });
    const t = text(viewFor({
      manifest: { rows: [] } as any, duties: new Map(), friends: new Set(), map: { entries: [] } as any, held: () => false, now: NOW,
      reads: new Map([["bufacct:A", fresh({ why: "ok" })], ["bufacct:B", fresh({ why: "no_key" })], ["buffer:c", fresh(quiet)]]),
      accounts: [account("A", "Shop"), account("B", "Second")],
    }));
    expect(t).toContain("Social posts: NOT CHECKED.");
    expect(t).toContain("Buffer: 1 of 2 listed accounts checked. Only an account with a key here is covered, so posts from any other account do not show on this page.");
    expect(t).toContain("Buffer account: Second");
  });

  it("an unread job is NOT CHECKED, never OFF, and the page does not say nothing is on", () => {
    const t = text(view([row("unread", { kind: "social" })], {}));
    expect(t).toContain("Social posts: NOT CHECKED.");
    expect(t).toContain("Nothing we could read is on that you said off.");
    expect(t).toContain(`0 on · 0 off · ${1 + SENDERS} not checked · ${1 + SENDERS} of your jobs`);
    expect(t).toContain("Could not read: GitHub, Buffer, Pin feeds, Your Mac, Cloudflare timers.");
    expect(t).not.toContain("Social posts: OFF");
    expect(t).toContain("Not on the list yet: not checked");
  });

  it("counts the jobs not on the list only after a whole read", () => {
    const whole = { "reader:github": fresh({ ok: true, error: null, ok_at: NOW }), "pending:github": fresh({ n: 0 }) };
    expect(text(view([], whole))).toContain("Not on the list yet: 0");
    const extra = { "unlisted:spry/.github/workflows/x.yml": fresh({ name: "x", repo: "spry", state: "active" }) };
    expect(text(view([], { ...whole, ...extra, "pending:github": fresh({ n: 3 }) }))).toContain("Not on the list yet: at least 1");
  });

  it("a job on that a note says is off is listed first, under its own heading", () => {
    const v = view([row("quiet"), row("noted", { paused: "Paused while Noelle is off." })], {
      [`gh:quiet/${WF}`]: fresh({ state: "active" }), [`gh:noted/${WF}`]: fresh({ state: "active" }),
    });
    const t = text(v);
    expect(t).toContain("1 job is on that you said off.");
    expect(t.indexOf("On, but you said off")).toBeGreaterThan(-1);
    expect(t.indexOf("On, but you said off")).toBeLessThan(t.indexOf("By type"));
    expect(t).toContain("Paused while Noelle is off.");
    // One line per job in the red box: the note is there when the line is opened.
    // (the raw markup, not the text)
    expect(html(v)).toMatch(/data-testid="onoff-said-off".*?<details class="onoff-item onoff-line"><summary>/s);
  });

  it("West Peek and friends' sites are See only and outside her counts", () => {
    const v = view([row("mine"), row("fund", { business: "west-peek" }), row("pal", { trigger: { repo: "friend-site", file: WF } })], {
      [`gh:mine/${WF}`]: fresh({ state: "disabled_manually" }),
    });
    const t = text(v);
    expect(t).toContain(`0 on · 1 off · ${SENDERS} not checked · ${1 + SENDERS} of your jobs`);
    expect(t).toContain("West Peek See only");
    expect(t).toContain("Friends&#x27; sites See only");
    expect(t).not.toContain("does switch");
  });

  it("an always-on check that is off is said at the top", () => {
    const v = view([row("backup", { kind: "always" })], { [`gh:backup/${WF}`]: fresh({ state: "disabled_manually" }) });
    expect(text(v)).toContain("1 always-on check is off with no reason written down: backup.");
    const noted = view([row("backup", { kind: "always", paused: "Paused on purpose." })], { [`gh:backup/${WF}`]: fresh({ state: "disabled_manually" }) });
    expect(text(noted)).not.toContain("always-on");
  });

  it("some on and some off reads SOME OFF, and the headline counts only jobs that post", () => {
    const both = { [`gh:a/${WF}`]: fresh({ state: "active" }), [`gh:b/${WF}`]: fresh({ state: "disabled_manually" }) };
    const mixed = text(view([row("a", { kind: "social" }), row("b", { kind: "social" })], both));
    expect(mixed).toContain("Social posts: SOME OFF.");
    expect(mixed).toContain("Social posts SOME OFF 1 on · 1 off");
    // "a" only writes drafts and is on; the one that posts is off.
    const quiet = [row("a", { kind: "social", posts: false }), row("b", { kind: "social" })];
    // A sender that has not answered keeps it from reading OFF: it may still be posting.
    expect(text(view(quiet, both))).toContain("Social posts: NOT CHECKED.");
    expect(text(view(quiet, { ...both, ...held }))).toContain("Social posts: OFF.");
  });

  it("the Checked time is the oldest read on the page, not the newest", () => {
    const read = (ms: number) => ({ v: { ok: true, ok_at: ms }, at: NOW });
    const v = view([], {
      "reader:github": read(NOW), "reader:buffer": read(NOW), "reader:pins": read(NOW),
      "reader:mac": read(NOW - 3 * 3600_000), "reader:cloudflare": read(NOW),
    });
    expect(text(v)).toContain("Checked 4:40am Central or later.");
  });

  it("a group is OFF only when every job in it was seen off", () => {
    expect(stateOf({ on: 0, off: 2, unknown: 0, total: 2 })).toBe("off");
    expect(stateOf({ on: 0, off: 2, unknown: 1, total: 3 })).toBe("unknown");
    expect(stateOf({ on: 1, off: 2, unknown: 0, total: 3 })).toBe("on");
    expect(stateOf({ on: 0, off: 0, unknown: 0, total: 0 })).toBe("unknown");
    expect(countWords({ on: 1, off: 2, unknown: 0, total: 3 })).toBe("1 on · 2 off");
  });

  it("a closed card names the smaller side", () => {
    const v = view([row("a", { brand: "Alpha" }), row("b", { brand: "Beta" }), row("c", { brand: "Gamma" })], {
      [`gh:a/${WF}`]: fresh({ state: "active" }), [`gh:b/${WF}`]: fresh({ state: "disabled_manually" }), [`gh:c/${WF}`]: fresh({ state: "disabled_manually" }),
    });
    expect(otherSide(v.items)).toBe("Still on: Alpha");
  });

  it("says when it was last seen in Central time", () => {
    expect(clockWords(NOW, NOW)).toBe("7:40am");
    expect(clockWords(NOW - 86_400_000, NOW)).toBe("Tue 7:40am");
    expect(clockWords(NOW - 11 * 86_400_000, NOW)).toBe("12 Dec 7:40am");
  });
});
