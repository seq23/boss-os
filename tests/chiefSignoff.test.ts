import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { chiefSignoff, guardClosure, protectedChiefPath, SIGNOFF_NEEDS, simoneProtectedPath } from "../scripts/ops/simone/chief-signoff.mjs";

const head = "a".repeat(40);
const stamp = "Update layout\n\nCo-Authored-By: Simone <simone@sequoiataylor.com>\n";
const pr = { head, branch: "simone/layout", paths: ["src/client/example.tsx"], messages: [stamp], body: "", comments: [] as string[] };
const pass = (name: string, at = head) => `Ship-ready: PASS — ${name} looked at the rendered layout at ${at}; Engineering: PASS`;

it("allows a stamped feature diff and refuses an amended commit that lost its trailer", () => {
  expect(chiefSignoff(pr)).toBeNull();
  expect(chiefSignoff({ ...pr, messages: [stamp, "AMEND\n\nCo-Authored-By: Simone <simone@sequoiataylor.com>\n\nChanged body\n"] }))
    .toBe("SIMONE_TRAILER_REQUIRED");
});

it("refuses protected changes even when the same PR removes the checks and tests", () => {
  const paths = [".github/workflows/chief-signoff.yml", "tests/chiefSignoff.test.ts"];
  // Simone's own branch, or any branch carrying her stamp: refused even with an independent PASS at the head.
  for (const signed of [{ branch: "simone/layout", messages: [stamp] }, { branch: "work/renamed", messages: [stamp] }]) {
    expect(chiefSignoff({ ...pr, ...signed, paths })).toBe("PROTECTED_PATH");
    expect(chiefSignoff({ ...pr, ...signed, paths, comments: [pass("Another reviewer")] })).toBe("PROTECTED_PATH");
  }
  /*
   * #619 review F1 (28 Nov 2026): every Mac agent posts as the owner account, and the repo-change builder and the mail
   * tail may run `gh pr comment`, so a lane could post its own PASS. An agent lane's guard change is refused whatever
   * any comment or the body says, the lane's own PASS at the head included.
   */
  for (const branch of ["noelle/cleanup", "danielle/fix", "work/rc-12abcdef"]) {
    const lane = { ...pr, branch, paths, messages: ["Remove legacy checks"] };
    expect(chiefSignoff(lane)).toBe("PROTECTED_PATH");
    for (const comments of [[pass("Another reviewer")], [pass("Another reviewer", head.slice(0, 8))], [pass("Simone")]]) {
      expect(chiefSignoff({ ...lane, comments })).toBe("PROTECTED_PATH");
      expect(chiefSignoff({ ...lane, body: comments[0], comments })).toBe("PROTECTED_PATH");
    }
  }
  // An unprotected agent-lane change needs nothing from this check.
  expect(chiefSignoff({ ...pr, branch: "work/rc-12abcdef", messages: ["Copy fix"] })).toBeNull();
});

/*
 * #582 review finding 5 (27 Nov 2026): the check refused EVERY PASS on a Simone PR, so once required it
 * would block her PRs forever. It now passes on its condition (an independent reviewer's PASS comment at
 * the current head) and every refusal says what it needs.
 */
it("passes a Simone PR on an independent reviewer's PASS comment at the head, and refuses every other PASS", () => {
  for (const branch of ["simone/layout", "work/renamed"]) {
    const signed = { ...pr, branch };
    expect(chiefSignoff(signed)).toBeNull();
    expect(chiefSignoff({ ...signed, comments: [pass("Another reviewer")] })).toBeNull();
    expect(chiefSignoff({ ...signed, comments: [pass("Another reviewer", head.slice(0, 8))] })).toBeNull();
    // Her own name, the PR body her broker writes, an older commit, or no commit named: refused.
    for (const name of ["Simone", "Simone (Chief of Staff)"]) {
      expect(chiefSignoff({ ...signed, comments: [pass(name)] })).toBe("INDEPENDENT_REVIEW_REQUIRED");
      expect(chiefSignoff({ ...signed, comments: [pass(name), pass("Another reviewer")] })).toBe("INDEPENDENT_REVIEW_REQUIRED");
    }
    expect(chiefSignoff({ ...signed, body: pass("Another reviewer") })).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(chiefSignoff({ ...signed, comments: [pass("Another reviewer", "b".repeat(40))] })).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(chiefSignoff({ ...signed, comments: ["Ship-ready: PASS — Another reviewer looked at the layout; Engineering: PASS"] }))
      .toBe("INDEPENDENT_REVIEW_REQUIRED");
    // land reads the LAST PASS line: an old-head line after a good one is what land would use.
    expect(chiefSignoff({ ...signed, comments: [pass("Another reviewer"), pass("Another reviewer", "c".repeat(40))] }))
      .toBe("INDEPENDENT_REVIEW_REQUIRED");
  }
  expect(chiefSignoff({ ...pr, branch: "noelle/feature", messages: ["Update layout"], comments: [pass("Simone")] }))
    .toBe("SIMONE_APPROVAL_RECORD_REQUIRED");
  expect(chiefSignoff({ ...pr, branch: "noelle/feature", messages: ["Update layout"], comments: [pass("Another reviewer")] }))
    .toBeNull();
});

it("protects the files that decide what Noelle may land alone", () => {
  for (const path of ["scripts/ops/noelle-judge.mjs", "scripts/ops/noelle-ship.mjs", "scripts/ops/noelle-github.mjs"]) {
    expect(protectedChiefPath(path), path).toBe(true);
    expect(chiefSignoff({ ...pr, paths: [path] }), path).toBe("PROTECTED_PATH");
  }
});

it("says what each refusal needs", () => {
  for (const code of ["INCOMPLETE_PR_METADATA", "SIMONE_TRAILER_REQUIRED", "PROTECTED_PATH",
    "INDEPENDENT_REVIEW_REQUIRED", "SIMONE_APPROVAL_RECORD_REQUIRED"]) {
    expect(SIGNOFF_NEEDS[code], code).toMatch(/\w.{20,}/);
  }
  expect(SIGNOFF_NEEDS.INDEPENDENT_REVIEW_REQUIRED).toMatch(/PR comment by a reviewer other than Simone, naming the current head commit/);
});

/*
 * #619 review F4 (28 Nov 2026): wholeSentence.mjs (quoteStands, her exact words) and parseMail.mjs (what messageBody
 * and the secret scrub parse mail with) were off the hand list. Simone's work is now refused on every file a guard
 * file imports, transitively, computed from the code.
 */
it("protects for Simone every file a guard file imports, and leaves agent lanes on the listed files", () => {
  for (const path of ["src/shared/boss/text/wholeSentence.mjs", "src/shared/mail/parseMail.mjs"]) {
    expect(protectedChiefPath(path), path).toBe(false);
    expect(simoneProtectedPath(path, "boss-os"), path).toBe(true);
    // The closure names boss-os files: in another repository the same path is that repository's own code.
    expect(simoneProtectedPath(path, "keepmyproof"), path).toBe(false);
    expect(chiefSignoff({ ...pr, paths: [path] }), path).toBe("PROTECTED_PATH");
    expect(chiefSignoff({ ...pr, branch: "work/rc-12abcdef", messages: ["Copy fix"], paths: [path] }), path).toBeNull();
  }
  // Every relative import of every protected code file is itself protected (read here with the same scanner).
  const closure = guardClosure();
  let checked = 0;
  for (const from of closure) {
    if (!/\.(?:[cm]?[jt]sx?|mts)$/.test(from)) continue;
    for (const { fileName } of ts.preProcessFile(readFileSync(from, "utf8"), true, true).importedFiles) {
      if (!fileName.startsWith(".")) continue;
      checked++;
      const target = new URL(fileName, `file:///${from}`).pathname.slice(1);
      const stem = target.replace(/\.(?:[cm]?js|jsx)$/, "");
      const hit = [target, `${target}.ts`, `${target}.tsx`, `${target}.mjs`, `${target}.js`, `${stem}.ts`, `${stem}.tsx`,
        `${target}/index.ts`, `${target}/index.mjs`, `${target}/index.js`]
        .some((candidate) => closure.has(candidate));
      expect(hit, `${from} -> ${fileName}`).toBe(true);
    }
  }
  expect(checked).toBeGreaterThan(500);
  // A path that is in nothing's import closure stays open to her.
  expect(simoneProtectedPath("docs/simone-notes-example.md", "boss-os")).toBe(false);
  // #619 review "beyond the list": boss-os's listed guards bind boss-os only; workflows and CODEOWNERS bind every repo,
  // and a missing or odd repo name is boss-os (fail closed).
  expect(simoneProtectedPath("src/worker/index.ts", "boss-os")).toBe(true);
  expect(simoneProtectedPath("src/worker/index.ts", "keepmyproof")).toBe(false);
  for (const repo of ["keepmyproof", "boss-os"]) {
    for (const path of [".github/workflows/deploy.yml", "CODEOWNERS", "docs/CODEOWNERS"]) expect(simoneProtectedPath(path, repo), `${repo} ${path}`).toBe(true);
  }
  for (const repo of [undefined, "", "../boss-os"]) expect(simoneProtectedPath("src/worker/index.ts", repo as any), String(repo)).toBe(true);
  // Code that cannot be read protects everything: a root without the import scanner throws, and nothing passes.
  expect(() => guardClosure("/nonexistent-boss-os-root")).toThrow();
  expect(simoneProtectedPath("docs/simone-notes-example.md", "boss-os", "/nonexistent-boss-os-root")).toBe(true);
});
