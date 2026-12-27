import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SIMONE_TRAILER = "Simone <simone@sequoiataylor.com>";
const MANAGED_BRANCH = /^(?:noelle|danielle)\/|^work\/rc-/;
/** Guard paths in EVERY repository Simone drafts to: its workflows (which hold its secrets) and its owners file. */
const EVERY_REPO_GUARD = /^(?:\.github\/|(?:docs\/)?CODEOWNERS$)/;
/** Boss OS's own guard files; in another repository these paths are that repository's ordinary code. */
const PROTECTED_PATHS = [
  EVERY_REPO_GUARD,
  /^scripts\/(?:validate\/(?:gmail-metadata-only|no-direct-provider-calls|no-unauthorized-effects)\.mjs|vault\/)/,
  /^scripts\/ops\/(?:simone\/|simone(?:-permissions\.json|\.mjs)$|lib\/simone-|noelle-(?:github|judge|ship)\.mjs$|duty-(?:run\.sh|brief\.mjs)$)/,
  // NOELLE'S WALLS (29 Nov 2026, the approved plan's step 7; hostile review F6): Simone may pause, redirect, cap or stop
  // Noelle, never widen what holds her. Her sandbox settings, launcher, guard, broker and the validator that pins them.
  /^scripts\/(?:ops\/(?:noelle-(?:permissions\.json|guard\.mjs|broker(?:-client)?\.mjs)|noelle\.sh|lib\/noelle-sandbox\.sh|lib\/noelle-(?:lane|session-limit)\.mjs|lib\/noelle-lane\/(?:claude|agy|codex)\.mjs)|validate\/claude-runs-locked\.mjs)$/,
  /^src\/shared\/boss\/growth\/noelleControl\.mjs$/,
  /^src\/shared\/boss\/(?:intake\/(?:mail|messageBody)\.|commands\/parse\.|duties\/ownerEdits\.|invitations\/invitations\.)/,
  /^src\/worker\/(?:index|bossMount|env)\.ts$/,
  /^src\/worker\/boss\/(?:(?:index|env)\.ts$|agents\/simone|intake\/(?:inboundMail|readFiles)\.ts$|invitations\/run\.ts$|lib\/operatingStop\.ts$)/,
  /^src\/worker\/boss\/(?:commands\/(?:google|routes)|duties\/ownerEdits|routes\/(?:simone|system|backends|repoChanges|growth))\.ts$/,
  /^src\/client\/boss\/(?:api\.ts|components\/TellSimone\.tsx|pages\/EmployeePage\.tsx)$/,
  /^tests\/(?:boss\/)?(?:simone|chief)/,
  /*
   * THE HARD STOPS SIMONE'S DRAFTS COULD WEAKEN (Simone parity with Wren/Walker, 28 Nov 2026; West Peek review 3,
   * finding 3). Each is a guard her own code leans on, so a draft that edits one is refused like her own files:
   * the subscription-only Codex seat and the run lock (no API key, one run), the lock that keeps her personal Gmail
   * and Drive read-only, the secret scrub and the vault names it reads, the vault's Boss OS-only env, the exact-words
   * check behind her hand-offs, Noelle's untrusted() wrapper and repo guard, the repo lists behind SAFE_REPOS, the
   * Open Loops machine token, the session auth, and the secret hand-off door.
   */
  /^scripts\/lib\/(?:codex-seat|vault-env)\.mjs$/,
  /^scripts\/ops\/(?:connector-reads-permissions\.json|noelle(?:-guard)?\.mjs|lib\/(?:claude-lock|duty-kit|ai-run)\.mjs)$/,
  /^src\/shared\/boss\/(?:service\/(?:secretLines|copiedText)\.|intake\/simoneRouting\.|repoChange\/lane\.)/,
  /^src\/worker\/boss\/(?:routes\/openLoops|auth|service\/secretHandoff)\.ts$/,
];
const PASS_LINE = /^[\s>*-]*(?:Ship-ready|Launch-ready):\s*PASS\b.*$/gim;

export function hasChiefTrailer(message) {
  // Match the parsed Git trailer block. A mention in the commit body cannot satisfy this check.
  const trailers = execFileSync("git", ["interpret-trailers", "--parse"], { input: message, encoding: "utf8" });
  return trailers.split("\n").some((line) => line.toLowerCase() === `co-authored-by: ${SIMONE_TRAILER}`.toLowerCase());
}

/*
 * WHAT EACH REFUSAL NEEDS (#582 review finding 5, 27 Nov 2026): once required, this check must say how a
 * refused PR passes, and a Simone PR must be able to pass. Printed beside the code by the workflow step.
 */
export const SIGNOFF_NEEDS = Object.freeze({
  INCOMPLETE_PR_METADATA: "GitHub returned this PR's head, commits or files only in part. Run the check again.",
  SIMONE_TRAILER_REQUIRED: "Every commit on a simone/ branch carries Simone's Co-Authored-By trailer. Push the commits again through her dispatcher.",
  PROTECTED_PATH: "Simone's work or an agent's branch (noelle/, danielle/, work/rc-) changes a guard file. No PR comment clears it, because every agent posts as the owner account: only the owner merges it, herself, on GitHub.",
  INDEPENDENT_REVIEW_REQUIRED: "Simone wrote or commissioned this PR. Only a PASS line posted as a PR comment by a reviewer other than Simone, naming the current head commit, counts; a PASS in the PR body, at an older commit or naming Simone does not.",
  SIMONE_APPROVAL_RECORD_REQUIRED: "A PASS naming Simone needs the approval record her dispatcher writes for this head, which is not built yet. A reviewer other than Simone signs it instead.",
});

const namesSimone = (line) => /PASS\s*(?:—|–|-{1,2}|:)\s*simone\b/i.test(line);
/** The line names the head it looked at: `at <sha>`, seven or more hex characters of the current head. */
const atHead = (line, head) => {
  const named = /\bat\s+([0-9a-f]{7,40})\b/i.exec(line)?.[1]?.toLowerCase();
  return Boolean(named) && head.startsWith(named);
};
const passLines = (texts) => texts.flatMap((text) => [...String(text ?? "").matchAll(PASS_LINE)].map(([line]) => line));

/**
 * `body` is the PR description (Simone's broker writes it); `comments` are the OWNER account's comments,
 * which only the owner's sessions can post: Simone and the workers she commissions hold no GitHub
 * credential that comments (the broker opens PRs with a fixed body and posts nothing else).
 */
export function chiefSignoff({ head, branch, messages, paths, body = "", comments = [] }) {
  if (!/^[0-9a-f]{40}$/.test(head) || !messages.length || !paths.length) return "INCOMPLETE_PR_METADATA";
  const simoneBranch = branch.startsWith("simone/");
  const stamps = messages.map(hasChiefTrailer);
  const commissioned = simoneBranch || stamps.some(Boolean);
  if (simoneBranch && !stamps.every(Boolean)) return "SIMONE_TRAILER_REQUIRED";
  // This check runs on boss-os PRs only (chief-signoff.yml lives here), so Simone's guard set is boss-os's.
  const guarded = paths.some((path) => (commissioned ? simoneProtectedPath(path, "boss-os") : protectedChiefPath(path)));
  // Simone never changes her own guards, reviewed or not: her broker refuses to push them too.
  if (commissioned && guarded) return "PROTECTED_PATH";
  const inBody = passLines([body]);
  const inComments = passLines(comments);
  /*
   * NO COMMENT CLEARS A GUARD CHANGE FROM AN AGENT LANE (#619 review F1, 28 Nov 2026). For a day an agent lane's guard
   * change passed on a PASS comment from the owner account, but every Mac agent posts as that account, and the
   * repo-change builder and the mail tail may run `gh pr comment`: a builder could sign off its own guard change.
   * Nothing a lane can write is independent, so the lane is refused outright and only the owner merges it.
   */
  if (MANAGED_BRANCH.test(branch) && guarded) return "PROTECTED_PATH";
  if (commissioned) {
    // No PASS yet: nothing to refuse (land itself asks for one where the PR's class needs it). `land`
    // reads the LAST PASS line, from the body or a comment, so the last comment's must be an
    // independent reviewer's at this head.
    if (!inBody.length && !inComments.length) return null;
    // A PASS in the body never counts on its own: the last comment must carry it.
    if (inComments.some(namesSimone) || !atHead(inComments.at(-1), head)) return "INDEPENDENT_REVIEW_REQUIRED";
    return null;
  }
  if ([...inBody, ...inComments].some(namesSimone)) return "SIMONE_APPROVAL_RECORD_REQUIRED";
  return null;
}

export function protectedChiefPath(path) {
  return PROTECTED_PATHS.some((rule) => rule.test(path));
}

/*
 * WHAT A GUARD FILE LEANS ON IS A GUARD FILE (#619 review F4, 28 Nov 2026). The hand list missed
 * src/shared/boss/text/wholeSentence.mjs (the exact-words binding behind her errands and invites) and
 * src/shared/mail/parseMail.mjs (what messageBody and the secret scrub parse mail with): a Simone draft that made
 * quoteStands() return true weakened every "her exact words" check without touching a listed file. For Simone's work
 * the protected set is therefore every file a listed file imports, transitively, read from this tree's own code with
 * TypeScript's import scanner (the code of `main` in CI, the broker's own copy on the Mac). Anything unreadable or
 * unresolved fails closed: every path is protected.
 */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CODE_FILE = /\.(?:[cm]?[jt]sx?|mts)$/;
const SKIP_DIR = /(?:^|\/)(?:node_modules|\.git|\.wrangler|dist|coverage)(?:\/|$)/;
const closures = new Map();
export function guardClosure(root = ROOT) {
  const require = createRequire(join(root, "package.json"));
  const ts = require("typescript");
  const files = new Set(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath ?? entry.path, entry.name)).split(sep).join("/"))
    .filter((path) => !SKIP_DIR.test(path)));
  const resolve = (from, spec) => {
    const base = posix.normalize(posix.join(posix.dirname(from), spec));
    const stem = base.replace(/\.(?:[cm]?js|jsx)$/, "");
    const found = [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`, `${stem}.ts`, `${stem}.tsx`,
      `${base}/index.ts`, `${base}/index.mjs`, `${base}/index.js`].find((candidate) => files.has(candidate));
    if (!found) throw new Error(`GUARD_IMPORT_UNRESOLVED ${from} -> ${spec}`);
    // A .mjs module's types (its .d.mts) ride with it.
    return [found, ...[found.replace(/\.mjs$/, ".d.mts")].filter((types) => types !== found && files.has(types))];
  };
  const seen = new Set([...files].filter((path) => protectedChiefPath(path)));
  const queue = [...seen].filter((path) => CODE_FILE.test(path));
  while (queue.length) {
    const from = queue.pop();
    const { importedFiles } = ts.preProcessFile(readFileSync(join(root, from), "utf8"), true, true);
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith(".")) continue;
      for (const path of resolve(from, fileName)) {
        if (seen.has(path)) continue;
        seen.add(path);
        if (CODE_FILE.test(path)) queue.push(path);
      }
    }
  }
  return seen;
}

/**
 * A path Simone's work may not change in `repo`. Every repository: its workflows and CODEOWNERS. boss-os (or any
 * `repo` that is not a plain other repository name): every listed guard file and anything one imports, and with
 * unreadable code, every path. The boss-os list and closure name boss-os files, so they never bind another
 * repository's own src/worker/index.ts (#619 review, "beyond the list", 28 Nov 2026).
 */
export function simoneProtectedPath(path, repo, root = ROOT) {
  if (EVERY_REPO_GUARD.test(path)) return true;
  if (typeof repo === "string" && /^[\w.-]+$/.test(repo) && repo !== "boss-os") return false;
  if (protectedChiefPath(path)) return true;
  try {
    if (!closures.has(root)) closures.set(root, guardClosure(root));
  } catch { return true; }
  return closures.get(root).has(path);
}

function inspectPull(number, repo, base) {
  if (!Number.isSafeInteger(number) || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Invalid PR identity");
  const path = `repos/${repo}/pulls/${number}`;
  const read = (endpoint, pages = false) => JSON.parse(execFileSync("gh", ["api", endpoint,
    ...(pages ? ["--paginate", "--slurp"] : [])], { encoding: "utf8", timeout: 120_000, maxBuffer: 30 * 1024 * 1024 }));
  const pr = read(path);
  if (pr.state !== "open" || pr.base.ref !== "main") return { head: null, reason: null };
  const head = pr.head.sha;
  if (base && head !== base) return { head: null, reason: "PR_REF_CHANGED" };
  const commits = read(`${path}/commits?per_page=100`, true).flat();
  const files = read(`${path}/files?per_page=100`, true).flat();
  const comments = read(`repos/${repo}/issues/${number}/comments?per_page=100`, true).flat();
  if (commits.length !== pr.commits || files.length !== pr.changed_files || commits.at(-1)?.sha !== head ||
      read(path).head.sha !== head) return { head, reason: "INCOMPLETE_PR_METADATA" };
  return { head, reason: chiefSignoff({
    head, branch: pr.head.ref, messages: commits.map(({ commit }) => commit.message),
    paths: files.flatMap(({ filename, previous_filename }) => previous_filename ? [filename, previous_filename] : [filename]),
    body: pr.body ?? "",
    comments: comments.filter((comment) => comment.author_association === "OWNER").map(({ body }) => body),
  }), stillHead: () => read(path).head.sha === head };
}

/*
 * THE VERDICT LANDS ON THE PR'S HEAD (copied in shape from west-peek-os scripts/chiefs/chief-signoff.mjs @ a29c16fb).
 * A run started by a PR comment (issue_comment) reports its check on main's commit, never on the PR, so a reviewer's
 * PASS comment could not turn the PR's check green and a required check would stay on its first verdict. Every run
 * therefore posts the `chief-signoff-verdict` commit status on the PR's head: that is the context to require.
 */
export const VERDICT_CONTEXT = "chief-signoff-verdict";
export function verdictStatus(reason) {
  return { state: reason ? "failure" : "success", context: VERDICT_CONTEXT,
    description: (reason ? `${reason}: ${SIGNOFF_NEEDS[reason] ?? "GitHub could not be read for this PR."}` : "Chief sign-off metadata passed").slice(0, 140) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    const pr = event.pull_request;
    const { head, reason, stillHead } = inspectPull(pr?.number ?? event.issue?.number, process.env.GITHUB_REPOSITORY, pr?.head.sha);
    if (head && stillHead?.() !== false) {
      execFileSync("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/statuses/${head}`, "--method", "POST", "--input", "-"],
        { encoding: "utf8", timeout: 60_000, input: JSON.stringify(verdictStatus(reason)), stdio: ["pipe", "ignore", "pipe"] });
    }
    if (reason) throw new Error(reason);
    console.log("Chief sign-off metadata passed.");
  } catch (error) {
    const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "PR_METADATA_UNAVAILABLE";
    console.error(`${code}: ${SIGNOFF_NEEDS[code] ?? "GitHub could not be read for this PR, or its verdict could not be posted. Run the check again."}`);
    process.exitCode = 1;
  }
}
