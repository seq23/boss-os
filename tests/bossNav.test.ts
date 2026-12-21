/**
 * BOSS OS NAVIGATION, TEAM PAGES AND DARK MODE (her yes to the layout, 5 Dec 2026; hostile review items 4-16).
 * The journeys themselves (taps, reload, Back) are e2e/boss-team.spec.ts and e2e/boss-journeys-today.spec.ts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentHref, tabHref } from "../src/client/boss/nav";
import { agentStatus, charterLine, isMachineRow, recentWork, NOELLE_HOW_SHE_WORKS_URL } from "../src/client/boss/lib/team";
import { MORE_GROUPS, IN_SYSTEMS, MORE_TABS, PRIMARY_TABS, type TabId } from "../src/client/boss/components/Shell";
import { todayLine } from "../src/client/boss/pages/YourTeam";
import { mapEntries } from "../src/shared/boss/businessMap.mjs";
import MAP from "../src/shared/boss/business-map.json" with { type: "json" };

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("one address per teammate's page (item 4, main's shape)", () => {
  it("is /?tab=team&agent=<id>, and ☰ More's faces push it", () => {
    expect(agentHref("emp_growth")).toBe("?tab=team&agent=emp_growth");
    // World is the first screen (her words 21 Dec 2026), so it is "/" and Today carries its tab.
    expect(tabHref("world")).toBe("/");
    expect(tabHref("today")).toBe("?tab=today");
    expect(tabHref("growth")).toBe("?tab=growth");
    expect(read("src/client/boss/App.tsx")).toMatch(/<TeamFaces onOpen=\{\(id\) => \{ close\(\); setSettingsOpen\(false\); go\(agentHref\(id\)\); \}\} \/>/);
  });
  it("the agent page is titled with her name and has one Back: the shell's is hidden there", () => {
    const app = read("src/client/boss/App.tsx");
    expect(app).toMatch(/onAgentPage \? agentName! :/);
    expect(app).toMatch(/onBack=\{onAgentPage \? undefined :/);
    expect(read("src/client/boss/pages/Team.tsx")).toMatch(/onLoaded=\{\(n\) => onAgent\?\.\(n \?\? "Team"\)\}/);
  });
});

describe("on or off comes from the business map (item 8)", () => {
  const noelle = (MAP as any).agents.find((a: any) => a.name === "Noelle");
  it("shows the map's status and reason, whatever her duties say", () => {
    const s = agentStatus("Noelle", { total: 8, paused: 0 });
    const want = noelle.status === "live" ? "On" : noelle.status === "off" ? "Off" : noelle.status === "parked" ? "Parked" : "Paused";
    expect(s?.word).toBe(want);
    if (noelle.status !== "live") expect(s?.why).toContain(noelle.trigger);
  });
  it("follows the map when the map changes (never hard-coded)", () => {
    const flipped = mapEntries({ ...(MAP as any), agents: [{ ...noelle, status: "live" }] });
    expect(agentStatus("Noelle", { total: 8, paused: 0 }, flipped)).toEqual({ word: "On", on: true, why: null });
    const off = mapEntries({ ...(MAP as any), agents: [{ name: "Simone", role: "x", status: "off", trigger: "she says" }] });
    expect(agentStatus("Simone", { total: 3, paused: 0 }, off)?.word).toBe("Off");
  });
  it("reads an agent the map does not list from her duties, and draws no pill with none", () => {
    expect(agentStatus("Toni", { total: 2, paused: 2 })?.word).toBe("Paused");
    expect(agentStatus("Toni", { total: 2, paused: 1 })?.word).toBe("On");
    expect(agentStatus("Toni", { total: 0, paused: 0 })).toBeNull();
    expect(agentStatus("Toni")).toBeNull();
  });
});

describe("Recent work is work, not machine rows (item 9)", () => {
  it("drops TEST rows and Simone's automatic daily check-ins, keeps the rest in order", () => {
    const rows = [
      { id: "1", title: "TEST post-land-check — automated" },
      { id: "2", title: "Simone’s daily work: 4 jobs" },
      { id: "3", title: "Simone's daily work: 2 sites" },
      { id: "4", title: "Draft the KeepMyProof pin plan" },
      { id: "5", title: "Testimonial page for Peace Be Still" },
    ];
    expect(recentWork(rows).map((r) => r.id)).toEqual(["4", "5"]);
    expect(isMachineRow("TESTING the new header")).toBe(false);
    expect(recentWork(null)).toEqual([]);
  });
  it("the page says Nothing yet when nothing is left", () => {
    expect(read("src/client/boss/pages/EmployeePage.tsx")).toMatch(/work\.length === 0 \?[\s\S]{0,80}Nothing yet\./);
  });
});

describe("the page's order (items 5, 6, 16)", () => {
  const src = read("src/client/boss/pages/EmployeePage.tsx");
  const body = src.slice(src.indexOf("export function EmployeePage("), src.indexOf("function SimoneAccounts()"));
  it("what she is for under her name, then duties, recent work, her own blocks, the forms last", () => {
    const at = (needle: string) => { const i = body.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i; };
    const order = [
      at("{back}\n      <div className=\"sheet-id office-head\">"),
      at('aria-label="What she is for"'), at("<AllPlays />"), at('data-testid="noelle-how-she-works"'), at("Her duties (tap one to open)"), at(">Recent work<"),
      at("<MessageNoelle"), at('data-testid="employee-tell-simone"'), at("<AddDuty"),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("has one Back of its own, at the top, and hides Give-a-task on Simone's page", () => {
    expect(body.match(/\{back\}/g)?.length).toBe(3); // the loading state, a retired seat (12 Dec 2026) and the page, never twice on one screen
    expect(body).toMatch(/e\.id !== "emp_chief" && \(\s*<section className="panel" data-testid="employee-tell-simone"/);
  });
  it("Noelle's page links once to How Noelle works, right under All plays, in a new tab", () => {
    expect(NOELLE_HOW_SHE_WORKS_URL).toBe("https://claude.ai/artifact/DspvSJ9PqdksQLwrCdW5fq#calendar");
    const at = body.indexOf('data-testid="noelle-how-she-works"');
    expect(at).toBeGreaterThan(body.indexOf("<AllPlays />"));
    expect(at).toBeLessThan(body.indexOf("Her duties (tap one to open)"));
    expect(body).toMatch(/<AllPlays \/>\s*\{\/\*[^*]*\*\/\}\s*<a className="panel office-link" data-testid="noelle-how-she-works" href=\{NOELLE_HOW_SHE_WORKS_URL\} target="_blank" rel="noopener noreferrer">\s*How Noelle works: her week and her tools ›/);
    // One constant: the address is written nowhere else in the client.
    expect(read("src/client/boss/pages/EmployeePage.tsx")).not.toMatch(/DspvSJ9PqdksQLwrCdW5fq/);
  });
  it("charterLine gives the first sentence and keeps the rest one tap away", () => {
    expect(charterLine("You grow sales. Every day you read the numbers.")).toEqual({ first: "You grow sales.", rest: "Every day you read the numbers." });
    expect(charterLine("Chief of Staff: runs your day")).toEqual({ first: "Chief of Staff: runs your day", rest: "" });
    expect(charterLine(null)).toEqual({ first: "", rest: "" });
  });
});

describe("Team cards are picture cards (item 7)", () => {
  it("one Today line, never the whole duty list", () => {
    expect(todayLine({ today: ["Morning sweep: done 6:10 AM", "Pins: done 7:00 AM"], next: null })).toBe("Morning sweep: done 6:10 AM · 1 more");
    expect(todayLine({ today: [], next: null })).toBe("nothing yet");
    const src = read("src/client/boss/pages/YourTeam.tsx");
    expect(src).not.toMatch(/Handles:/);
    expect(src).toMatch(/team-card-face/);
    expect(src).toMatch(/office ›/);
  });
});

describe("☰ More (item 11 and the recommendation)", () => {
  const all: TabId[] = ["world", "today", "inbox", "capital", "spirit", "team", "agents", "brains", "repos", "domains", "sites", "accounts", "aikeys", "emails", "social", "schedule", "where", "scorecard", "growth", "loops", "decided", "updates", "validators", "memory", "trading", "vault", "systems", "succession"];
  it("four groups, Growth then Team first, Memory and Trading in Systems, every tab reachable once", () => {
    expect(MORE_GROUPS.map((g) => g.label)).toEqual(["People & growth", "Maps", "Health", "Rarely"]);
    expect(MORE_GROUPS[0]!.tabs.slice(0, 2)).toEqual(["growth", "team"]);
    const tiled = MORE_GROUPS.flatMap((g) => g.tabs);
    for (const t of IN_SYSTEMS) expect(tiled).not.toContain(t);
    expect([...PRIMARY_TABS, ...MORE_TABS].sort()).toEqual([...all].sort());
    expect(new Set(MORE_TABS).size).toBe(MORE_TABS.length);
  });
  it("Settings is called Settings, and the panel opens on the team's faces", () => {
    const shell = read("src/client/boss/components/Shell.tsx");
    expect(shell).not.toMatch(/>Operations</);
    expect(shell).toMatch(/aria-label="Open settings"[^\n]*>Settings<\/button>/);
    expect(shell.indexOf("moreTop?.(")).toBeLessThan(shell.indexOf("MORE_GROUPS.map"));
    expect(read("src/client/boss/pages/Systems.tsx")).toMatch(/tabHref\("memory"\)[\s\S]*tabHref\("trading"\)/);
  });
});

describe("dark mode and contrast (items 12, 14)", () => {
  const css = read("src/client/boss/styles.css");
  const tokens = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
  const light = tokens(css.slice(css.indexOf(":root {"), css.indexOf("\n}\n", css.indexOf(":root {"))));
  const darkAt = css.indexOf("@media (prefers-color-scheme: dark)");
  const dark = { ...light, ...tokens(css.slice(darkAt, css.indexOf("\n}\n", darkAt))) };
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  it("has a dark block that re-values the ground and the ink", () => {
    expect(darkAt).toBeGreaterThan(-1);
    expect(dark.ground).not.toBe(light.ground);
    expect(lum(dark.ground!)).toBeLessThan(0.05);
  });
  for (const [mode, t] of [["light", light], ["dark", dark]] as const) {
    it(`text reads at 4.5:1 or more on every surface in ${mode} mode`, () => {
      for (const fg of ["ink", "muted", "gold-deep", "rose", "reject", "ok"]) {
        for (const bg of ["ground", "card", "card-2"]) {
          expect(ratio(t[fg]!, t[bg]!), `${mode} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
  it("on a laptop the tab bar is the phone's bar centred, and reading text keeps a column (item 15)", () => {
    expect(css).toMatch(/@media \(min-width: 760px\)[\s\S]*?\.tabs \{[^}]*width: min\(560px/);
    expect(css).toMatch(/\.page \{\s*padding: 0 18px 24px;\s*max-width: 760px;/);
  });
  it("buttons, small buttons and segment tabs are at least 44px tall", () => {
    for (const sel of [".btn {", ".btn-small {", ".seg-btn {"]) {
      const rule = css.slice(css.indexOf(`\n${sel}`), css.indexOf("}", css.indexOf(`\n${sel}`)));
      expect(rule, sel).toMatch(/min-height: 44px/);
    }
  });
});

describe("a cold load asks for the stylesheet and the app at once (item 13)", () => {
  it("Promise.all, never one await after the other", () => {
    const main = read("src/client/main.tsx");
    expect(main).toMatch(/Promise\.all\(\[import\("\.\/boss\/styles\.css"\)[^\]]*import\("\.\/boss\/App"\)\]\)/);
  });
});

describe("Growth opens on the focus bets (item 10)", async () => {
  const { focusOrder } = await import("../src/client/boss/pages/Growth");
  const { FOCUS } = await import("../src/shared/boss/growth/roster.mjs");
  it("focus bets first in FOCUS order, everything else after in its own order", () => {
    const cards = [{ key: "wpp-llm" }, { key: "peace-be-still" }, { key: "dream-wedding" }, { key: "keepmyproof" }, { key: "we-keep-you-spry" }];
    const { focus, rest } = focusOrder(cards);
    expect(focus.map((c) => c.key)).toEqual([...FOCUS]);
    expect(rest.map((c) => c.key)).toEqual(["wpp-llm", "dream-wedding"]);
    expect(focusOrder([{ key: "wpp-llm" }]).focus).toEqual([]);
  });
  it("draws a jump list on top and every non-focus card as one closed row", () => {
    const src = read("src/client/boss/pages/Growth.tsx");
    expect(src.indexOf('data-testid="growth-jump"')).toBeLessThan(src.indexOf("{focus.map((c) => <PlaybookCard"));
    expect(src).toMatch(/\{rest\.map\(\(c\) => \(\s*<details key=/);
    expect(src).not.toMatch(/<details[^>]*\bopen\b[^>]*growth-autopilot/);
  });
});

describe("small follow-ups after #723 (5 Dec 2026)", () => {
  it("a long first sentence becomes one line cut at a clause break, every word still behind Show more", async () => {
    const { charterLine, ONE_LINE_MAX } = await import("../src/client/boss/lib/team");
    const long = "You are the Growth Director for every business she runs, from the apps to the friends' sites — you pick the channels, plan the week and read the numbers every day. Second sentence.";
    const r = charterLine(long);
    expect(r.first.length).toBeLessThanOrEqual(ONE_LINE_MAX + 1);
    expect(r.first).not.toContain("…");
    expect((r.first.replace(/\.$/, "") + " " + r.rest).replace(/\s+/g, " ")).toContain("plan the week and read the numbers every day");
    expect(r.rest.endsWith("Second sentence.")).toBe(true);
  });
  it("a long playbook field folds at a sentence or word, never losing words", async () => {
    const { foldText, FIELD_FOLD_AT } = await import("../src/client/boss/pages/Growth");
    const text = "First sentence that is long enough to count as one. " + "word ".repeat(80).trim();
    const f = foldText(text);
    expect(f.head.length).toBeLessThanOrEqual(FIELD_FOLD_AT);
    expect(f.tail.length).toBeGreaterThan(0);
    expect((f.head + " " + f.tail).replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
    expect(foldText("short").tail).toBe("");
  });
  it("the More faces load eagerly", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/client/boss/components/TeamFaces.tsx", "utf8");
    expect(src).not.toContain('loading="lazy"');
  });
});
