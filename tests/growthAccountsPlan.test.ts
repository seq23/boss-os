/**
 * HER ACCOUNTS (her yes 5 Dec 2026). accountsPlan.json is the one copy of her social account plan that Boss OS
 * renders (Team → Noelle, Her accounts); the ruling is the dated line in the personal and spry brains.
 * Proven here: the check passes only when every cited phrase and every handle agree with the brain line, says
 * DRIFT or UNREAD otherwise (never PASS), the repo copy names no personal handle, and Noelle's page renders
 * every row with the link to the full plan. Every brain here is an invented TEST copy.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ACCOUNTS_PLAN, planCites, planLine, checkAccountsPlan } from "../src/shared/boss/growth/accountsPlan.mjs";
import { HerAccounts, dayWords } from "../src/client/boss/components/HerAccounts";

const P = ACCOUNTS_PLAN;
const PBS_CITE = P.active[3]!.cites[0]!;
const H0 = P.handles[0]!;
/** A TEST brain line holding every cite, the business handles, one invented personal handle and the link. */
const testLine = (extra = "") =>
  `- ${P.decided} — ${P.planKey} TEST. ${planCites().join(". ")}. Her @test_person_handle. ${P.handles.join(" ")}. Full plan: ${P.fullPlan}${extra}`;
const brain = (line: string | null) => `# TEST\n\n## Settled decisions\n\n${line ?? "- 2026-12-01 — something else"}\n- 2026-11-01 — older\n`;
const reader = (md: Record<string, string | null>) => (slug: string) => md[slug] ?? null;

describe("the plan file", () => {
  it("has every active account with all four columns and a cite", () => {
    expect(P.active.length).toBeGreaterThanOrEqual(10);
    for (const r of P.active) {
      for (const k of ["account", "where", "posts", "keeps"] as const) expect(r[k].trim().length, `${r.account} ${k}`).toBeGreaterThan(1);
      expect(r.cites.length, r.account).toBeGreaterThan(0);
    }
    for (const b of [P.quiet, P.notOnSocial, P.rules]) { expect(b.text.length).toBeGreaterThan(20); expect(b.cites.length).toBeGreaterThan(0); }
  });

  it("carries her LinkedIn alias for We Keep You Spry and A Player Mode, by hand, and never the alias's name (her 5 Dec ruling)", () => {
    const li = P.active.filter((r) => /LinkedIn/.test(r.where));
    expect(li.length).toBe(1);
    expect(li[0]!.posts).toBe("We Keep You Spry and A Player Mode");
    expect(li[0]!.keeps).toMatch(/by hand in your Chrome/);
    expect(readFileSync(new URL("../src/shared/boss/growth/accountsPlan.json", import.meta.url), "utf8")).not.toMatch(/cryptoclearr/i);
  });

  it("names no personal handle: every @handle in the file is a business handle on the plan", () => {
    const text = readFileSync(new URL("../src/shared/boss/growth/accountsPlan.json", import.meta.url), "utf8");
    const found = new Set(text.match(/@[A-Za-z0-9_.]*[A-Za-z0-9_]/g) ?? []);
    for (const h of found) expect(P.handles, h).toContain(h);
    expect(P.personalHandles).toBe(1);
  });

  it("links the full plan on Noelle's artifact, #accounts", () => {
    expect(P.fullPlan).toMatch(/^https:\/\/claude\.ai\/artifact\/\w+#accounts$/);
  });
});

describe("accounts:check holds the plan to the brain line", () => {
  it("PASS when both brains carry the line", () => {
    const r = checkAccountsPlan(reader({ personal: brain(testLine()), spry: brain(testLine()) }));
    expect(r.lines).toEqual([]);
    expect(r.verdict).toBe("PASS");
    expect(r.read).toBe(2);
  });

  it("DRIFT when the brain line no longer says what a row cites", () => {
    const cut = testLine().replace(PBS_CITE, "The Peace Be Still Instagram");
    const r = checkAccountsPlan(reader({ personal: brain(cut), spry: brain(testLine()) }));
    expect(r.verdict).toBe("DRIFT");
    expect(r.lines.join("\n")).toContain(PBS_CITE);
  });

  it("DRIFT when the brain line names a handle the plan lacks, or loses one it has", () => {
    expect(checkAccountsPlan(reader({ personal: brain(testLine(" @newbrandaccount")), spry: brain(testLine()) })).verdict).toBe("DRIFT");
        expect(checkAccountsPlan(reader({ personal: brain(testLine()), spry: brain(testLine().split(H0).join("dream wedding")) })).verdict).toBe("DRIFT");
  });

  it("DRIFT when the line does not link the full plan", () => {
    const r = checkAccountsPlan(reader({ personal: brain(testLine().replace(P.fullPlan, "")), spry: brain(testLine()) }));
    expect(r.verdict).toBe("DRIFT");
  });

  it("DRIFT, never PASS, when a brain has no plan line; UNREAD when a brain cannot be read", () => {
    expect(planLine(brain(null))).toBeNull();
    expect(checkAccountsPlan(reader({ personal: brain(null), spry: brain(testLine()) })).verdict).toBe("DRIFT");
    expect(checkAccountsPlan(reader({ personal: null, spry: brain(testLine()) })).verdict).toBe("UNREAD");
    expect(checkAccountsPlan(reader({})).verdict).toBe("UNREAD");
  });
});

describe("Noelle's page shows her accounts", () => {
  const html = renderToStaticMarkup(createElement(HerAccounts));

  it("renders one row per active account, as phone cards, with every column named", () => {
    expect(html.match(/data-testid="account-row"/g)?.length).toBe(P.active.length);
    expect(html).toContain("phone-cards");
    for (const l of ["Account", "Where", "What it posts", "Who keeps it up"]) expect(html).toContain(`data-label="${l}"`);
    for (const r of P.active) expect(html).toContain(r.keeps.replace(/&/g, "&amp;").replace(/'/g, "&#x27;"));
  });

  it("shows what goes quiet, what is not on social, the persona rules and the full-plan link", () => {
    for (const id of ["her-accounts-quiet", "her-accounts-not", "her-accounts-rules"]) expect(html).toContain(`data-testid="${id}"`);
    expect(html).toContain(`href="${P.fullPlan}"`);
    expect(html).toContain(dayWords(P.decided));
    expect(dayWords("2026-12-05")).toBe("5 Dec 2026");
  });

  it("sits on Noelle's page only, inside her emp_growth block", () => {
    const src = readFileSync(new URL("../src/client/boss/pages/EmployeePage.tsx", import.meta.url), "utf8");
    const block = src.slice(src.indexOf('{e.id === "emp_growth" && <>'), src.indexOf("</>}", src.indexOf('{e.id === "emp_growth" && <>')));
    expect(block).toContain("<HerAccounts />");
    expect(src.match(/<HerAccounts \/>/g)?.length).toBe(1);
  });
});

describe("Google Business Profile is hers by hand (her ruling 15 Dec 2026: \"drop google business profile postings ill do them from her account\")", () => {
  it("the plan row says no agent posts, and Noelle's weekly watch has no Business Profile item", async () => {
    const rows = (ACCOUNTS_PLAN as any).active;
    const gbp = rows.filter((r: any) => (r.channels ?? []).includes("google-business-profile"));
    expect(gbp.length).toBe(1);
    expect(gbp[0].posts).toMatch(/never by an agent/);
    expect(gbp[0].keeps).not.toMatch(/noelle|runs by itself/i);
    const noelle = readFileSync(new URL("../src/shared/boss/growth/noelle.mjs", import.meta.url), "utf8");
    expect(noelle).not.toMatch(/Google Business Profile|gbp/i);
  });
});
