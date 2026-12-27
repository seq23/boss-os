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
