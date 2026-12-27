import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { gridRepoNames } from "../../../src/shared/boss/repoChange/lane.mjs";
import { HER_REPOS } from "../noelle-guard.mjs";
import { requireIsolation } from "../noelle-github.mjs";
import { SIMONE_TRAILER, hasChiefTrailer, simoneProtectedPath } from "./chief-signoff.mjs";
import { publicDraftProblem, repoKnownRuns } from "./public-draft.mjs";
import { pushHold, recordReceipt, simoneLand } from "./land.mjs";

const mustRun = promisify(execFile);
const SHA = /^[a-f0-9]{40}$/;
const SAFE_REPOS = new Set(["boss-os", ...HER_REPOS, ...gridRepoNames()]);
const failure = (code) => ({ ok: false, code });
/** The same list the broker refuses by, asked before a repair run starts a model. */
export const simoneMayChange = (repo) => SAFE_REPOS.has(repo);

function childOptions() {
  return {
    env: {
      HOME: homedir(),
      PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GH_PROMPT_DISABLED: "1",
      GH_NO_UPDATE_NOTIFIER: "1",
    },
    encoding: "utf8",
    maxBuffer: 2_000_000,
    timeout: 18_000,
  };
}

/*
 * land and land-after run from her checkout, as every lander does, with ~/bin first on PATH. Resolves {code, out}:
 * a refusal is an answer, never a throw. land --check reads GitHub (bounded by land itself); land-after detaches.
 */
function runLand(command, args) {
  return new Promise((resolve) => {
    const options = childOptions();
    execFile(join(homedir(), "bin", command), args, {
      ...options, cwd: join(homedir(), "GitHub", "boss-os"), timeout: 300_000,
      env: { ...options.env, PATH: `${join(homedir(), "bin")}:${options.env.PATH}` },
    }, (error, stdout, stderr) => resolve({
      code: error ? (typeof error.code === "number" ? error.code : 1) : 0, out: `${stdout ?? ""}${stderr ?? ""}`,
    }));
  });
}

/*
 * A PR body she writes is what land reads its lines from, so it may never carry a line only someone else may write:
 * her bypass ("Owner override:"), a reviewer's PASS or verdict, or a mention that notifies a person.
 */
export function bodyProblem(body) {
  if (body === undefined) return null;
  if (typeof body !== "string" || !body.trim() || body.length > 30_000 || /[\x00-\x08\x0b-\x1f\x7f]/.test(body)) return "GITHUB_BODY_REQUIRED";
  if (/^[\s>*_-]*(?:\*\*)?\s*(?:Owner override|Ship-ready|Launch-ready|VERDICT)\s*(?:\*\*)?\s*:/im.test(body) || body.includes("@")) {
    return "GITHUB_BODY_REFUSED";
  }
  return null;
}

async function run(command, args, input, cwd) {
  const process = mustRun(command, args, { ...childOptions(), cwd });
  process.child.stdin.on("error", () => {});
  process.child.stdin.end(input ?? "");
  return (await process).stdout.trim();
}

function verified(repo) {
  const options = { guardDir: join(homedir(), ".boss-os", "simone", "guard") };
  requireIsolation(repo, options, (cmd, args) => {
    try {
      const out = execFileSync(cmd, args, { ...childOptions(), stdio: ["ignore", "pipe", "pipe"] });
      return { ok: true, out };
    } catch {
      return { ok: false };
    }
  });
}

export async function simoneGitHub(call, text, hasCredential, deps = {}) {
  let args;
  try { args = JSON.parse(text); } catch { return failure("GITHUB_REQUEST_REQUIRED"); }
  const { repo, action, path, base, patch, title, body } = args ?? {};
  if (!SAFE_REPOS.has(repo)) return failure("GITHUB_REPO_NOT_AUTHORIZED");
  const project = "seq23/" + repo;
  const execute = deps.run ?? run;
  const gh = (params) => execute("gh", params);
  const ledger = { ledgerFile: deps.ledgerFile, tasksDir: deps.tasksDir };
  if (["land", "land_status", "ship", "ship_status"].includes(action)) {
    // Her own boss-os fix, landed through land itself (land.mjs). `land` takes only the "none" class; `ship` carries
    // her quoted words, which come from the run she started (deps.owner), never from an argument.
    const scratch = mkdtempSync(join(tmpdir(), "simone-land-"));
    try {
      return await simoneLand(args, {
        gh, exec: deps.exec ?? runLand, hasCredential, repoUrl: `https://github.com/${project}.git`,
        git: (params, input) => execute("git", ["-c", "core.hooksPath=/dev/null", "-c", "credential.helper=",
          "-c", "credential.helper=!gh auth git-credential", ...params], input, scratch),
        ...(deps.ledgerFile ? { ledgerFile: deps.ledgerFile } : {}), ...(deps.tasksDir ? { tasksDir: deps.tasksDir } : {}),
        ...(deps.readClass ? { readClassOf: deps.readClass } : {}),
        ...(deps.owner ? { owner: deps.owner } : {}), ...(deps.readAsk ? { readAskOf: deps.readAsk } : {}),
        ...(deps.detach ? { detach: deps.detach } : {}),
      });
    } catch { return failure("GITHUB_COULD_NOT_CHECK"); } finally { rmSync(scratch, { recursive: true, force: true }); }
  }
  if (action === "read") {
    if (path !== undefined && (typeof path !== "string" || path.length > 250 ||
      !path.split("/").every((segment) => /^[\w.-]+$/.test(segment) && segment !== "." && segment !== ".."))) {
      return failure("GITHUB_PATH_REQUIRED");
    }
    try {
      const ref = JSON.parse(await gh(["api", `repos/${project}/git/ref/heads/main`, "--method=GET"]));
      const head = ref?.object?.sha;
      if (!SHA.test(head)) return failure("GITHUB_COULD_NOT_CHECK");
      const endpoint = `repos/${project}/contents${path ? "/" + path : ""}?ref=${head}`;
      const evidence = await gh(["api", endpoint, "--method=GET", "-H", "Accept: application/vnd.github.raw+json"]);
      if (evidence.length > 120_000) return failure("GITHUB_NARROW_THE_READ");
      return { ok: true, receipt: "github", evidence, head };
    } catch {
      return failure("GITHUB_COULD_NOT_CHECK");
    }
  }
  if (action !== "draft" && action !== "resume") return failure("GITHUB_OPERATION_RESTRICTED");
  if (Object.keys(args).some((key) => !["repo", "action", "title", "base", "patch", "body"].includes(key)) || typeof title !== "string" || !title.trim() || title.length > 150 || /[\x00-\x1f\x7f]/.test(title) ||
      /(?:@|Ship-ready\s*:|Launch-ready\s*:|VERDICT\s*:)/i.test(title) || hasCredential(title)) {
    return failure("GITHUB_TITLE_REQUIRED");
  }
  if (action === "draft" && (!SHA.test(base) || typeof patch !== "string" || !patch.trim() ||
      patch.length > 54_000 || hasCredential(patch))) return failure("GITHUB_PATCH_REQUIRED");
  const bodyRefusal = bodyProblem(body);
  if (bodyRefusal || (body !== undefined && hasCredential(body))) return failure(bodyRefusal ?? "GITHUB_BODY_REFUSED");

  try { await (deps.verified ?? verified)(repo); } catch { return failure("REPO_SETTINGS"); }
  const branch = "simone/" + createHash("sha256").update(call.id).digest("hex").slice(0, 24);
  const held = () => pushHold(branch, Object.fromEntries(Object.entries(ledger).filter(([, value]) => value)));
  if (action === "draft" && held()) return failure("LAND_IN_PROGRESS");
  const scratch = mkdtempSync(join(tmpdir(), "simone-git-"));
  const repoUrl = `https://github.com/${project}.git`;
  const git = (params, input) => execute("git", [
    "-c", "core.hooksPath=/dev/null", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...params,
  ], input, scratch);
  const remote = async () => (await git(["ls-remote", repoUrl, "refs/heads/" + branch])).split(/\s+/)[0];
  // Nothing private goes to the public repository (public-draft.mjs). No readings ledger is an unchecked draft.
  const publicProblem = (rev, draftPatch) => publicDraftProblem({
    title: body === undefined ? title.trim() : `${title.trim()}\n\n${body}`, patch: draftPatch, readings: deps.readings ?? null, hasCredential,
    knownAddress: async (address) => {
      try { await git(["grep", "-q", "-F", "-i", "-e", address, rev]); return true; } catch { return false; }
    },
    // A run of words main already shows is public, never a copy; a failed read refuses (public-draft.mjs).
    knownRuns: repoKnownRuns(git, "refs/heads/main"),
    ...(deps.readDraft ? { read: deps.readDraft } : {}),
  });
  const view = async () => {
    const pulls = JSON.parse(await gh(["api", `repos/${project}/pulls?state=open&base=main&head=seq23:${branch}`, "--method=GET"]));
    if (!Array.isArray(pulls) || pulls.length > 1) throw new Error("Incomplete pull request read");
    return pulls[0];
  };
  try {
    await git(["init", "--bare", "--quiet"]);
    await git(["fetch", "--no-tags", repoUrl, "refs/heads/main:refs/heads/main"]);
    const main = await git(["rev-parse", "refs/heads/main"]);
    const published = await remote();
    if (published) {
      await git(["fetch", "--no-tags", repoUrl, `refs/heads/${branch}:refs/heads/${branch}`]);
      if (await git(["rev-parse", "refs/heads/" + branch]) !== published) return failure("GITHUB_HEAD_CHANGED");
      const commits = (await git(["rev-list", `refs/heads/main..${published}`])).split("\n");
      if (!commits.length || commits.length > 20 || commits.some((sha) => !SHA.test(sha))) return failure("GITHUB_REFUSED");
      for (const sha of commits) {
        if (!hasChiefTrailer(await git(["show", "-s", "--format=%B", sha]))) return failure("SIMONE_TRAILER_REQUIRED");
      }
    }
    let pr = await view();
    if (pr && (pr.draft !== true || pr.head?.sha !== published)) return failure("GITHUB_PR_UNVERIFIED");
    const head = published || main;
    let result = head;
    if (action === "draft") {
      if (base !== head) return { ...failure("GITHUB_HEAD_CHANGED"), head };
      await git(["read-tree", head]);
      try { await git(["apply", "--cached", "--whitespace=error", "-"], patch); }
      catch { return failure("GITHUB_PATCH_DOES_NOT_APPLY"); }
      const tree = await git(["write-tree"]);
      const paths = (await git(["diff", "--no-renames", "--name-only", "-z", head, tree])).split("\0").filter(Boolean);
      if (!paths.length) return failure("GITHUB_PATCH_EMPTY");
      if (paths.some((path) => simoneProtectedPath(path, repo))) return failure("PROTECTED_PATH");
      const privateDraft = await publicProblem(head, patch);
      if (privateDraft) return failure(privateDraft);
      const message = `${title.trim()}\n\nCo-Authored-By: ${SIMONE_TRAILER}\n`;
      result = await git(["-c", "user.name=Simone", "-c", "user.email=simone@users.noreply.github.com",
        "commit-tree", tree, "-p", head], message);
      if (!SHA.test(result)) return failure("GITHUB_COULD_NOT_CHECK");
      const aggregate = (await git(["diff", "--no-renames", "--name-only", "-z", main, result])).split("\0").filter(Boolean);
      if (!aggregate.length || aggregate.some((path) => simoneProtectedPath(path, repo))) return failure("PROTECTED_PATH");
      if (await remote() !== published) return failure("GITHUB_HEAD_CHANGED");
      if (deps.recheck && !await deps.recheck()) return failure("STALE_SIMONE_RUN");
      if (held()) return failure("LAND_IN_PROGRESS");
      await git(["push", "--no-verify", repoUrl, `${result}:refs/heads/${branch}`]);
    } else if (!published) {
      return failure("GITHUB_BRANCH_MISSING");
    }
    if (await remote() !== result) return failure("GITHUB_HEAD_CHANGED");
    const changes = (await git(["diff", "--no-renames", "--name-only", "-z", main, result])).split("\0").filter(Boolean);
    if (!changes.length || changes.some((path) => simoneProtectedPath(path, repo))) return failure("PROTECTED_PATH");
    pr = await view();
    if (!pr) {
      const privateTitle = action === "resume" || body !== undefined ? await publicProblem(result, "") : null;
      if (privateTitle) return failure(privateTitle);
      if (deps.recheck && !await deps.recheck()) return failure("STALE_SIMONE_RUN");
      await gh(["pr", "create", "--draft", `--repo=${project}`, "--base=main", `--head=${branch}`,
        `--title=${title.trim()}`, `--body=${body ?? "Prepared by Simone. Review the branch diff and checks before landing."}`]);
      pr = await view();
    } else if (body !== undefined && pr.body !== body) {
      if (held()) return failure("LAND_IN_PROGRESS");
      const privateBody = action === "resume" ? await publicProblem(result, "") : null;
      if (privateBody) return failure(privateBody);
      await gh(["api", `repos/${project}/pulls/${pr.number}`, "--method=PATCH", "-f", `body=${body}`]);
      pr = await view();
    }
    if (pr?.head?.sha !== result || pr?.head?.ref !== branch || pr?.base?.ref !== "main" || pr?.draft !== true ||
        !Number.isSafeInteger(pr?.number) || pr.number < 1) return failure("GITHUB_PR_UNVERIFIED");
    // The receipt ledger (land.mjs): only a PR this broker opened, on this branch, may later be landed by her.
    recordReceipt({ repo, number: pr.number, branch }, ...(deps.ledgerFile ? [deps.ledgerFile] : []));
    const url = `https://github.com/${project}/pull/${pr.number}`;
    return { ok: true, receipt: url, head: result };
  } catch {
    return failure("GITHUB_COULD_NOT_CHECK");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
