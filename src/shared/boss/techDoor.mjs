/**
 * THE TECH DOOR'S TOOL WALL, held twice with one rule (26 Dec 2026): the Worker (simoneTools.ts) and her Mac's broker
 * (scripts/ops/lib/simone-tools.mjs). A West Peek fault report is another system's words, so its run gets one tool,
 * three actions and the report's own repository. `task` is the JSON string the tool client sends.
 */
export function techToolAllowed(repo, tool, task) {
  if (tool !== "github" || typeof task !== "string") return false;
  try {
    const asked = JSON.parse(task);
    return ["read", "draft", "resume"].includes(asked?.action) && asked.repo === repo;
  } catch {
    return false;
  }
}

/** The stop her Mac names when the report is about a repository Simone may not change: answered at once, never retried. */
export const TECH_NOT_HERS = "TECH_REPO_NOT_HERS";

/*
 * WHAT A TECH REPAIR NEVER CALLS FINISHED (26 Dec 2026): a change to the agents' limits, workflows, land tools, this
 * door, private data, money or legal words is left as an open pull request for a person, and the answer is CANNOT.
 * Read from the file PATHS GitHub lists, never from the report. Holding one file too many is the safe side.
 */
const HELD = [
  /(^|\/)\./, // .github/, .claude/ and every dot file
  /(^|\/)(migrations|legal|vault)(\/|$)/i,
  /^scripts\/(chiefs|claimer|vault|validate|deploy|seed|ci)\//,
  /(^|\/)(AGENTS\.md|CLAUDE\.md|CODEOWNERS|wrangler\.(toml|jsonc?)|package\.json|package-lock\.json|pnpm-lock\.yaml|[^/]+\.lock|rules\.json|chains\.json)$/i,
  /(vault|legal|privacy|consent|pric(e|ing)|owner-?authority|authority|permission|signoff|tech-?door|simonetech|own-?repair)/i,
  /(^|[/_.-])(gates?|land|terms)([/_.-]|$)/i,
  /[a-z]Gates?([A-Z/_.-]|$)/,
];
const TESTS = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[a-z]+$/i;

/** The files of a pull request (GitHub's `pulls/{n}/files`) that hold it for a person. A rename counts under both names. */
export function techHeld(files) {
  return files.flatMap((file) => {
    const names = [file.filename, file.previous_filename].filter((name) => typeof name === "string");
    const removedTest = (file.status === "removed" || file.status === "renamed") && names.some((name) => TESTS.test(name));
    return !names.length || removedTest || names.some((name) => HELD.some((rule) => rule.test(name)))
      ? [names[0] ?? "an unnamed file"] : [];
  });
}
