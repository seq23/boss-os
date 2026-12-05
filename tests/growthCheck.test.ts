/**
 * THE PLAYBOOK CHECK (`npm run growth:check`, Noelle phase 1, 4 Dec 2026). CI has no brain access (a public
 * repo, no secrets), so this runs the check on TEST COPIES built from the real business map: every business
 * and unit the map marks `playbook` gets an invented entry. The real brains are checked on her Mac after
 * each hourly brains pull. Each behaviour is proven negatively: a missing playbook, a missing field, a
 * playbook that contradicts the map, an account the Social Map lacks, and an unread brain all fail.
 */
import { describe, expect, it } from "vitest";
import { checkPlaybooks, ACCOUNT_ELSEWHERE } from "../scripts/ops/growth-check.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import { growthHomes, PLAYBOOK_FIELDS } from "../src/shared/boss/growth/roster.mjs";
import SOCIAL from "../src/shared/boss/socialMap/manifest.json" with { type: "json" };

const entry = (label: string, key: string, { channels = "search-pages [guide]", paused = "no" } = {}) => [
  `### ${label}`, `- key: ${key}`, `- strategy: TEST strategy`, `- customer: TEST customer`, `- offer: TEST offer`, `- channels: ${channels}`,
  `- current bet: TEST bet`, `- good looks like: TEST good`, `- kill rule: TEST kill`, `- limits: R-AI-02`, `- season: none dated`,
  `- learned: newest first`, `- sequoia's notes: none yet`, `- languages: en`, `- paused: ${paused}`, "",
].join("\n");

/** Test copies of every growth brain, from the real map: one entry per playbook unit, one per playbook business. */
function testBrains(map: any = BUSINESS_MAP) {
  const out: Record<string, string[]> = {};
  for (const slug of growthHomes(map).keys()) out[slug] = [];
  for (const b of map.businesses) {
    if (b.playbook && !(b.units ?? []).some((u: any) => u.playbook && (u.brain ?? b.brain) === b.brain)) out[b.brain]!.push(entry(b.label, b.key));
    for (const u of b.units ?? []) if (u.playbook) out[u.brain ?? b.brain]!.push(entry(u.label, u.key, u.status === "live" ? {} : { paused: `TEST ${u.status}` }));
  }
  return Object.fromEntries(Object.entries(out).map(([slug, es]) => [slug, `# ${slug}\n\n## Company\nTEST\n\n## Growth\n${es.join("\n")}\n## Settled decisions\n- none\n`]));
}
const reader = (brains: Record<string, string | null>) => (slug: string) => brains[slug] ?? null;

describe("growth:check on test copies of every growth brain", () => {
  it("passes when every business and unit on the map has a full playbook that agrees with the map", () => {
    const r = checkPlaybooks(reader(testBrains()));
    expect(r.lines).toEqual([]);
    expect(r.verdict).toBe("PASS");
    expect(r.read).toBe(growthHomes().size);
    expect(r.entries).toBeGreaterThanOrEqual(15);
  });

  it("a unit on the map with no playbook fails by name", () => {
    const b = testBrains();
    b.keepmyproof = b.keepmyproof!.replace(/### KeepMyProof[\s\S]*?- paused: no\n/, "");
    const r = checkPlaybooks(reader(b));
    expect(r.verdict).toBe("FAIL");
    expect(r.lines.join("\n")).toMatch(/KeepMyProof: no playbook \(no "- key: keepmyproof" entry in the keepmyproof brain/);
  });

  it("a playbook in another brain than the map says fails", () => {
    const b = testBrains();
    const kdp = /### KDP books[\s\S]*?- paused: [^\n]*\n/.exec(b.spry!)![0];
    b.spry = b.spry!.replace(kdp, ""); b.friends = b.friends!.replace("## Settled", `${kdp}\n## Settled`);
    expect(checkPlaybooks(reader(b)).lines).toContain("FAIL KDP books: its playbook is in the friends brain; the map says spry");
  });

  it("each of the 10 fields missing is a named fail", () => {
    for (const f of PLAYBOOK_FIELDS) {
      const b = testBrains();
      b.wkys = b.wkys!.replace(new RegExp(`^- ${f}:.*\\n`, "m"), "");
      const r = checkPlaybooks(reader(b));
      expect(r.verdict).toBe("FAIL");
      expect(r.lines).toContain(`FAIL wkys: We Keep You Spry: no ${f}`);
    }
  });

  it("a playbook that contradicts the map fails: \"paused: no\" for a parked unit, paused for a live one", () => {
    const parked = BUSINESS_MAP.businesses.flatMap((b: any) => b.units ?? []).find((u: any) => u.playbook && u.status !== "live");
    expect(parked).toBeTruthy();
    const b = testBrains();
    b.spry = b.spry!.replace(`- key: ${parked.key}\n`, `- key: ${parked.key}\n`).replace(new RegExp(`(- key: ${parked.key}\\n[\\s\\S]*?- paused: )TEST \\w+`), "$1no");
    expect(checkPlaybooks(reader(b)).lines).toContain(`FAIL ${parked.label}: the map says ${parked.status}, its playbook says "paused: no"`);
    const c = testBrains();
    c.keepmyproof = c.keepmyproof!.replace("- paused: no", "- paused: until she says");
    expect(checkPlaybooks(reader(c)).lines).toContain('FAIL KeepMyProof: the map says live, its playbook says paused ("until she says")');
  });

  it("an account channel needs its Social Map row for that business", () => {
    const b = testBrains();
    b.spry = b.spry!.replace(/(- key: local-girl-23\n[\s\S]*?- channels: )search-pages \[guide\]/, "$1youtube [comparison-video]");
    const withRow = { ...SOCIAL, rows: [...SOCIAL.rows, { id: "lg23-youtube", business: "local-girl-23", platform: "YouTube" }] };
    expect(checkPlaybooks(reader(b), BUSINESS_MAP, withRow).lines).toEqual([]);
    const noRow = { ...SOCIAL, rows: SOCIAL.rows.filter((r: any) => r.business !== "local-girl-23") };
    expect(checkPlaybooks(reader(b), BUSINESS_MAP, noRow).lines).toEqual(["FAIL @Local_girl_23 (YouTube comparison channel): its playbook lists youtube, and the Social Map has no YouTube row for local-girl-23"]);
    // Not an account (search pages, store, KDP) needs no row; a channel posted from her own account by her ruling is named, not flagged.
    const t = testBrains();
    t.wkys = t.wkys!.replace("- channels: search-pages [guide]", "- channels: search-pages [guide] · threads [reply]");
    expect(ACCOUNT_ELSEWHERE["we-keep-you-spry:threads"]).toMatch(/her own main account/);
    expect(checkPlaybooks(reader(t)).verdict).toBe("PASS");
    t.wkys = t.wkys!.replace("threads [reply]", "instagram [post]");
    expect(checkPlaybooks(reader(t)).lines).toEqual(["FAIL We Keep You Spry: its playbook lists instagram, and the Social Map has no Instagram row for we-keep-you-spry"]);
  });

  it("an unread brain, or a map with no playbook, is UNREAD, never PASS", () => {
    const b: Record<string, string | null> = testBrains();
    b.spry = null;
    const r = checkPlaybooks(reader(b));
    expect(r.verdict).toBe("UNREAD");
    expect(r.lines[0]).toMatch(/GROWTH_BRAINS_UNREAD.*spry/);
    expect(checkPlaybooks(reader(testBrains()), { businesses: [] }).verdict).toBe("UNREAD");
    expect(checkPlaybooks(() => { throw new Error("disk"); }).verdict).toBe("UNREAD");
  });

  it("a brain with no Growth section, or a private mark in it, fails by name", () => {
    const b = testBrains();
    b.approvalprep = "# approvalprep\n\n## Company\nTEST\n";
    expect(checkPlaybooks(reader(b)).lines).toContain("FAIL approvalprep: the brain has no Growth section");
    const c = testBrains();
    c.approvalprep = c.approvalprep!.replace("- strategy: TEST strategy", "- strategy: TEST <!-- confidential -->x<!-- /confidential -->");
    expect(checkPlaybooks(reader(c)).lines.join("\n")).toMatch(/approvalprep: NAMED STOP \[PRIVATE_IN_GROWTH\]/);
  });
});
