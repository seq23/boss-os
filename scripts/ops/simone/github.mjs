import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { WEST_PEEK_REPOS } from "../../../src/shared/boss/grid.mjs";
import { TECH_HOLDS, techHeld } from "../../../src/shared/boss/techDoor.mjs";
import { gridRepoNames } from "../../../src/shared/boss/repoChange/lane.mjs";
import { HER_REPOS } from "../noelle-guard.mjs";
import { requireIsolation } from "../noelle-github.mjs";
import { SIMONE_TRAILER, hasChiefTrailer, simoneProtectedPath } from "./chief-signoff.mjs";
import { publicDraftProblem, repoKnownRuns } from "./public-draft.mjs";
import { LAND_REPO, pushHold, recordLanded, recordReceipt, simoneLand } from "./land.mjs";

const mustRun = promisify(execFile);
const SHA = /^[a-f0-9]{40}$/;
const SAFE_REPOS = new Set(["boss-os", ...HER_REPOS, ...gridRepoNames()]);
const failure = (code) => ({ ok: false, code });
/** Asked before a repair run starts a model: her own repositories, and West Peek's through the one exception below. */
export const simoneMayRepair = (repo) => SAFE_REPOS.has(repo) || WEST_PEEK_REPOS.includes(repo);

/*
 * THE ONE EXCEPTION TO THE WEST PEEK WALL (26 Dec 2026): inside a tech-door repair run, and only for the repository
 * that report names, she writes the fix on Wren's own-repair branch and opens the pull request. Wren lands it through
 * her own gates: there is no land, ship or merge here, no chief trailer and no receipt, so nothing on this Mac can land
 * it later either. Read from the claimed call, never from anything the model says.
 */
const westPeekAsk = (call) => call.message?.source === "tech_request" && WEST_PEEK_REPOS.includes(call.message.tech?.repo)
  ? call.message.tech : null;
const AUTHOR_EMAIL = "simone@users.noreply.github.com";
/** The broker writes this whole body; the model adds nothing to it. West Peek's checks and Wren's gate read its lines. */
export const WEST_PEEK_BODY = [
  "A repair of one fault West Peek's chief of staff reported through Boss OS's tech door. Wren lands it through her own gates.",
  "",
  "## Asked for → done",
  "n/a — a reported technical fault, not a person's request",
  "",
  "EXPERT POV: a staff engineer repairing one reported fault; the bar is the smallest change that turns a failing test green.",
  "CUSTOMER POV: none — an internal repair that no customer sees.",
  "ENTAILS: the reported fault is fixed; the repository's checks stay green.",
  "Review class: none — a technical repair of one reported fault",
].join("\n");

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

/** The one branch a run of hers may push: from the report's id in a West Peek repository, from the task's id elsewhere. */
const branchFor = (call) => {
  const ask = westPeekAsk(call);
  return ask ? `wren-repair/simone-${String(ask.id).slice(0, 8)}`
    : "simone/" + createHash("sha256").update(call.id).digest("hex").slice(0, 24);
};

/*
 * A REPAIR READS THE WHOLE REPOSITORY (27 Dec 2026). One file a call, with no search and nothing over 120 KB, spent the
 * run's whole step allowance on looking. The broker puts a shallow copy of the public code in the run's own folder
 * before the model starts: her earlier try's branch when there is one, else main. No credential goes with it, and the
 * broker never runs git in that folder afterwards (the model can write there); the patch still goes through `draft`.
 * Null when it cannot be made: the run then reads through the tool, as before.
 */
export async function repairCheckout(call, dir, execute = (args) => mustRun("git", args, { ...childOptions(), timeout: 180_000 }), readRepo = (repo) => run("gh", ["api", `repos/seq23/${repo}`, "--method=GET"])) {
  const { repo } = call.message.tech;
  const folder = join(dir, "repo");
  const git = async (...args) => (await execute(["-c", "core.hooksPath=/dev/null", "-c", "credential.helper=", ...args])).stdout.trim();
  try {
    if (!simoneMayRepair(repo) || JSON.parse(await readRepo(repo))?.private !== false) return null;
    const url = `https://github.com/seq23/${repo}.git`;
    const branch = branchFor(call);
    const earlier = Boolean(await git("ls-remote", url, `refs/heads/${branch}`));
    await git("clone", "--quiet", "--depth=1", "--single-branch", "--no-tags", `--branch=${earlier ? branch : "main"}`, url, folder);
    const head = await git("-C", folder, "rev-parse", "HEAD");
    if (!SHA.test(head)) throw new Error("no head");
    return { head, earlier };
  } catch {
    rmSync(folder, { recursive: true, force: true });
    console.error(`[simone] NAMED EVENT [REPAIR_CHECKOUT_FAILED] ${repo}: no copy of the code; the run reads through the tool`);
    return null;
  }
}

async function run(command, args, input, cwd) {
  const process = mustRun(command, args, { ...childOptions(), cwd });
  process.child.stdin.on("error", () => {});
  process.child.stdin.end(input ?? "");
  return (await process).stdout.trim();
}

/** A read of GitHub for code (the second read), with the same clean environment the broker's own calls get. */
export const readGitHub = (args) => run("gh", args);

function verified(repo) {
  const options = { guardDir: join(homedir(), ".boss-os", "simone", "guard"), directPush: true };
  requireIsolation(repo, options, (cmd, args) => {
    try {
      const out = execFileSync(cmd, args, { ...childOptions(), stdio: ["ignore", "pipe", "pipe"] });
      return { ok: true, out };
    } catch {
      return { ok: false };
    }
  });
}

/**
 * A tech run's own boss-os PR, handed to the land verb by the runner (never by the model, whose tool stops at draft).
 * Null when it is landing or merely has to wait; a hold code when only a person can finish it.
 */
export async function landTechPr(call, pr, head, hasCredential, deps = {}) {
  const result = await simoneGitHub(call, JSON.stringify({ repo: LAND_REPO, action: "land", pr, head }), hasCredential, deps);
  if (result.ok) return null;
  console.error(`[simone] NAMED EVENT [TECH_LAND_REFUSED] PR #${pr}: ${result.code}`);
  return Object.hasOwn(TECH_HOLDS, result.code) ? result.code : null;
}

export async function simoneGitHub(call, text, hasCredential, deps = {}) {
  let args;
  try { args = JSON.parse(text); } catch { return failure("GITHUB_REQUEST_REQUIRED"); }
  const { repo, action, path, base, patch, title, body } = args ?? {};
  const ask = westPeekAsk(call);
  if (ask ? repo !== ask.repo : !SAFE_REPOS.has(repo)) return failure("GITHUB_REPO_NOT_AUTHORIZED");
  if (ask && !["read", "draft", "resume"].includes(action)) return failure("GITHUB_OPERATION_RESTRICTED");
  const project = "seq23/" + repo;
  const execute = deps.run ?? run;
  const gh = (params) => execute("gh", params);
  const ledger = { ledgerFile: deps.ledgerFile, tasksDir: deps.tasksDir };
  if (ask) {
    // Only public code comes into this run: a West Peek repository that is private, or unread, is not opened.
    try {
      if (JSON.parse(await gh(["api", `repos/${project}`, "--method=GET"]))?.private !== false) return failure("GITHUB_REPO_NOT_PUBLIC");
    } catch { return failure("GITHUB_COULD_NOT_CHECK"); }
  }
  if (["land", "land_status", "ship", "ship_status"].includes(action)) {
    // Her own boss-os fix, landed through land itself (land.mjs). `land` takes only the "none" class; `ship` carries
    // her quoted words, which come from the run she started (deps.owner), never from an argument.
    const scratch = mkdtempSync(join(tmpdir(), "simone-land-"));
    try {
      return await simoneLand(args, {
        gh, exec: deps.exec ?? runLand, hasCredential, record: deps.record ?? recordLanded,
        // A tech repair is also held to the stricter list the Worker judges by (tests removed, migrations, money...).
        ...(call.message?.source === "tech_request" ? { heldBy: techHeld } : {}),
        repoUrl: `https://github.com/${project}.git`,
        git: (params, input) => execute("git", ["-c", "core.hooksPath=/dev/null", "-c", "credential.helper=",
          "-c", "credential.helper=!gh auth git-credential", ...params], input, scratch),
        ...(deps.ledgerFile ? { ledgerFile: deps.ledgerFile } : {}), ...(deps.tasksDir ? { tasksDir: deps.tasksDir } : {}),
        ...(deps.readClass ? { readClassOf: deps.readClass } : {}),
        ...(deps.readVerdict ? { verdictOf: deps.readVerdict } : {}),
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

  try { await (deps.verified ?? verified)(repo); } catch (error) {
    // The run hears only the code; the log says which setting, so a refusal is never a guess again.
    console.error(`[simone] NAMED EVENT [REPO_SETTINGS] ${repo}: ${String(error?.message ?? error).slice(0, 300)}`);
    return failure("REPO_SETTINGS");
  }
  const branch = branchFor(call);
  const draftPr = !ask; // Wren's gate refuses a draft; every other PR of hers opens as one.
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
        // A West Peek branch carries no chief trailer, so its commits are told apart by the author she writes them as.
        const hers = ask ? await git(["show", "-s", "--format=%ae", sha]) === AUTHOR_EMAIL
          : hasChiefTrailer(await git(["show", "-s", "--format=%B", sha]));
        if (!hers) return failure("SIMONE_TRAILER_REQUIRED");
      }
    }
    let pr = await view();
    if (pr && (pr.draft !== draftPr || pr.head?.sha !== published)) return failure("GITHUB_PR_UNVERIFIED");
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
      const message = ask ? `${title.trim()}\n` : `${title.trim()}\n\nCo-Authored-By: ${SIMONE_TRAILER}\n`;
      result = await git(["-c", "user.name=Simone", "-c", `user.email=${AUTHOR_EMAIL}`,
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
      await gh(["pr", "create", ...(draftPr ? ["--draft"] : []), `--repo=${project}`, "--base=main", `--head=${branch}`,
        `--title=${title.trim()}`, `--body=${ask ? WEST_PEEK_BODY : body ?? "Prepared by Simone. Review the branch diff and checks before landing."}`]);
      pr = await view();
    } else if (!ask && body !== undefined && pr.body !== body) {
      if (held()) return failure("LAND_IN_PROGRESS");
      const privateBody = action === "resume" ? await publicProblem(result, "") : null;
      if (privateBody) return failure(privateBody);
      await gh(["api", `repos/${project}/pulls/${pr.number}`, "--method=PATCH", "-f", `body=${body}`]);
      pr = await view();
    }
    if (pr?.head?.sha !== result || pr?.head?.ref !== branch || pr?.base?.ref !== "main" || pr?.draft !== draftPr ||
        !Number.isSafeInteger(pr?.number) || pr.number < 1) return failure("GITHUB_PR_UNVERIFIED");
    // The receipt ledger (land.mjs): only a PR this broker opened, on this branch, may later be landed by her.
    if (!ask) recordReceipt({ repo, number: pr.number, branch }, ...(deps.ledgerFile ? [deps.ledgerFile] : []));
    const url = `https://github.com/${project}/pull/${pr.number}`;
    return { ok: true, receipt: url, head: result };
  } catch {
    return failure("GITHUB_COULD_NOT_CHECK");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
