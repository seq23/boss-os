/**
 * THE RULES REGISTRY (her yes 6 Dec 2026: one list of working rules; CLAUDE.md and the bird's-eye page are
 * generated from it). Every code link inside this repo must still hold its marker; links into ~/bin are
 * checked on her Mac by `npm run rules:check`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { proofVerdict } from "../src/shared/boss/openLoops/openLoops.mjs";
// @ts-expect-error plain .mjs module
import { check, claudeRules, detailSkill, load, proofFor, verifyProof } from "../scripts/rules/rules.mjs";

describe("the rules registry", () => {
  it("passes its own self-test (a removed marker, a duplicate id, an unknown checkpoint are caught)", () => {
    expect(execFileSync("node", ["scripts/rules/rules.mjs", "--self-test"]).toString()).toContain("SELF-TEST OK");
  });
  it("every code link inside this repo still holds its marker, and at least one is read", () => {
    const res = check(load()).filter((x: { state: string }) => x.state !== "absent");
    expect(res.filter((x: { state: string }) => x.state === "missing" && !/~\//.test((x as { why?: string }).why ?? ""))).toEqual([]);
    expect(res.filter((x: { state: string }) => x.state === "ok").length).toBeGreaterThan(0);
  });
  // 11 Dec 2026: #820's live check read the repo's own CLAUDE.md, which the renderer never writes. The public
  // rendered copy on main is docs/WORKING_RULES.md; it must never lag the registry.
  it("docs/WORKING_RULES.md is the registry rendered (run npm run rules:doc and commit it if this fails)", () => {
    const committed = readFileSync("docs/WORKING_RULES.md", "utf8");
    const rendered = claudeRules(load());
    if (committed !== rendered) {
      throw new Error("docs/WORKING_RULES.md differs from src/shared/boss/rules.json rendered: run npm run rules:doc and commit docs/WORKING_RULES.md");
    }
    expect(committed).toContain("**rules-proof-is-public**:");
  });
  it("a landed rule's live check reads the public copy on main, never a CLAUDE.md, and an unknown id has none", () => {
    const pf = proofFor(load(), "store-changes-sent");
    expect(pf.checks[0].check).toContain("docs/WORKING_RULES.md");
    expect(pf.checks[0].check).not.toMatch(/CLAUDE\.md/);
    expect(proofFor(load(), "no-such-rule-id")).toBeNull();
  });

  // 14 Dec 2026: sessions load the short lines (context cost); no rule may drop out, and the full
  // wording of every shortened rule stays readable in the generated skill.
  it("the short file names every rule, and the detail skill holds each shortened rule in full", () => {
    const reg = load();
    const short = claudeRules(reg, { brief: true });
    const skill = detailSkill(reg);
    for (const r of reg.rules) {
      expect(short, r.id).toContain(`**${r.id}**`);
      if (r.short) expect(skill, r.id).toContain(r.rule);
    }
    expect(short.length).toBeLessThan(claudeRules(reg).length);
  });

  it("each generated check can find its rule in the public copy", () => {
    const reg = load();
    const committed = readFileSync("docs/WORKING_RULES.md", "utf8");
    for (const { id } of reg.rules) {
      const { check } = proofFor(reg, id).checks[0];
      expect(Number(runCheck(check, committed)), id).toBeGreaterThan(0);
    }
  });

  // The generated check itself, with the fetch of the public copy swapped for the text given.
  function runCheck(check: string, published: string): string {
    const piped = check.replace(/^curl -fsS \S+/, "cat");
    expect(piped).not.toBe(check);
    return spawnSync("bash", ["-c", piped], { input: published, encoding: "utf8" }).stdout.trim();
  }

  it("the generated check counts nothing when the words survive only under another rule", () => {
    const { check } = proofFor(load(), "no-nags", [phrases[0]]).checks[0];
    expect(runCheck(check, `- **no-nags**: ${phrases[0]}`)).toBe("1");
    expect(runCheck(check, `- **no-nags**: reworded\n- **another-rule**: ${phrases[0]}`)).toBe("0");
  });

  it("counts a literal phrase from the selected rule and refuses words from another rule", () => {
    const reg = {
      checkpoints: [{ key: "live", label: "Live", gate: "g" }],
      rules: [
        { id: "first", checkpoint: "live", rule: "Count --new words?", enforce: [{ by: "model" }] },
        { id: "second", checkpoint: "live", rule: "Unrelated words.", enforce: [{ by: "model" }] },
      ],
    };
    const phrase = "--new words?";
    const proof = proofFor(reg, "first", [phrase]);
    expect(proof.checks[0].check).toContain(`grep -Fc -- "${phrase}"`);
    expect(() => proofFor(reg, "second", [phrase])).toThrow("RULES_PHRASE_NOT_IN_RULE");
    expect(() => proofFor(reg, "first", ['"new words"'])).toThrow("RULES_PHRASE_NOT_IN_RULE");
    expect(() => proofFor({ checkpoints: [], rules: [reg.rules[0]] }, "first")).toThrow("RULES_NOT_IN_PUBLIC_COPY");

    const result = spawnSync("node", ["scripts/rules/rules.mjs", "proof", "pr-body", "--phrase", phrase], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("RULES_PHRASE_NOT_IN_RULE");
  });

  const phrases = ["ill get to it later", "not yet proven for sale"];

  it("generates one check for each changed phrase in no-nags", () => {
    const { checks } = proofFor(load(), "no-nags", phrases);
    expect(checks.map(({ expect }: { expect: string }) => expect)).toEqual([">=1", ">=1"]);
    for (const [index, phrase] of phrases.entries()) {
      expect(checks[index].check).toContain(phrase);
      // What is counted is the phrase; the rule's marker only picks the line it is counted on.
      expect(checks[index].check.split("| grep -Fc -- ")[1]).not.toContain("**no-nags**");
    }
  });

  it.each([
    { published: `- **no-nags**: ${phrases.join(" ")}`, verdict: "PASS", code: 0 },
    { published: `- **no-nags**: ${phrases[0]}`, verdict: "FAIL", code: 1 },
    { published: `- **no-nags**: ${phrases[0]}\n- **another-rule**: ${phrases[1]}`, verdict: "FAIL", code: 1 },
    { published: null, verdict: "COULDNT-CHECK", code: 2 },
  ])("reports $verdict using the pinned published copy", async ({ published, verdict, code }) => {
    const sha = "a".repeat(40);
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json({ sha }))
      .mockResolvedValueOnce(new Response(published, { status: published === null ? 503 : 200 }));
    const result = await verifyProof(load(), "no-nags", phrases, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenNthCalledWith(2, expect.stringContaining(`/${sha}/docs/WORKING_RULES.md`), expect.any(Object));
    expect(result.code).toBe(code);
    const parsed = proofVerdict([{
      body: result.line,
      user: { login: "seq23" },
      html_url: "https://github.com/seq23/boss-os/pull/862#issuecomment-1",
      created_at: "2026-12-13T10:00:00Z",
    }], "seq23/boss-os#862");
    expect(parsed?.verdict).toBe(verdict);
    expect(parsed?.seen).toContain(sha);
    if (published !== null) {
      expect(parsed?.seen).toContain(`"${phrases[0]}" = 1`);
      expect(parsed?.seen).toContain(`"${phrases[1]}" = ${verdict === "PASS" ? 1 : 0}`);
    }
  });
});
