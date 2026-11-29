#!/usr/bin/env node
/**
 * REPO LOCKDOWN (29 Nov 2026, her yes "yes on all … build carefully - go" to "Lock main on 6 repos and turn off
 * self-approval on 3"; the hostile review of the Noelle plan, ~/Work/tasks/noelle-limitless-plan.review.md F4).
 * No branch (Noelle's, a builder's or a stranger's fork) can push to main, approve its own PR, move a release tag,
 * or get a preview build with secrets, in the 14 repos Noelle works on (HER_REPOS). Every change is read back.
 *
 *   node scripts/ops/repo-lockdown.mjs --dry-run      read every setting, print one line per repo per rule, change nothing
 *   node scripts/ops/repo-lockdown.mjs                apply what differs, then read everything back
 *   npm run -s vault:run -- node scripts/ops/repo-lockdown.mjs [--dry-run]   the same, with the Cloudflare Pages rule
 *
 * The rules, per repo (target → how it is read back):
 *   main-ruleset   ruleset "lockdown: main" on the default branch: no deletion, no force-push. In a repo that is
 *                  deploy-key ready (deployKeyReady: every workflow that pushes main checks out with its deploy key
 *                  MAIN_DEPLOY_KEY, none asks GITHUB_TOKEN for contents: write) also a pull request with 0 approvals, bypassed only by the admin role on pull requests (land
 *                  merges through `gh pr merge`, a pull request, so a direct push is refused even with her token) and
 *                  the repo's deploy key, which only main-only `reviewed-main` jobs hold. Elsewhere the PR rule waits:
 *                  GitHub Actions pushes main in every other repo, and GitHub refuses the Actions app as a bypass
 *                  on a personal-account repo (422 "must be part of the ruleset source or owner organization",
 *                  29 Nov 2026), so the rule would stop those jobs. No status check is ever required.
 *   actions        can_approve_pull_request_reviews=false; default_workflow_permissions=read, unless a workflow
 *                  that writes leans on the default with no `permissions:` block (then it stays and is reported).
 *   environments   reviewed-main, and every environment that holds a secret: a custom deployment policy of exactly
 *                  the branch main (the shape noelle-github.mjs requireIsolation checks).
 *   tag-ruleset    search-loop only: "lockdown: release tags" on refs/tags/v*: creation, update and deletion
 *                  refused for everyone but the admin role.
 *   workflows      read only: every workflow that pushes (git push, commit-push.mjs, auto-commit actions) or opens
 *                  PRs, and the commits on main that came from no PR; the pr-rule row says why the PR rule waits.
 *   pages          (needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID) every Pages project linked to one of the
 *                  14: preview builds keep their branches but exclude noelle/*. No token → "not read", exit 75.
 *
 * Exit: 0 every rule matches after read-back; 1 a read-back differs from the target; 75 something could not be read
 * (an API 5xx, a timeout, a missing token): "could not verify", never pass. Nothing is ever deleted: no secret,
 * environment, branch, tag or ruleset (a ruleset is created or updated in place, by its name).
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { HER_REPOS } from "./noelle-guard.mjs";

export const OWNER = "seq23";
export const ADMIN_ROLE_ID = 5; // the repository admin role
export const MAIN_RULESET = "lockdown: main";
export const TAG_RULESET = "lockdown: release tags";
/** The pull-request rule lives in its own ruleset, so the deploy key's bypass never reaches no-deletion or no-force-push. */
export const PR_RULESET = "lockdown: main pull requests";
export const TAG_REPOS = Object.freeze(["search-loop"]);
export const PREVIEW_EXCLUDE = "noelle/*";
/**
 * The deploy key secret a repo's main-only jobs push with (reviewed-main environment). search-loop first (29 Nov 2026,
 * its v1.17.4 moves the release job and mode-sync onto it). Read pass, 29 Nov 2026: every one of the 14 had
 * github-actions[bot] commits on main that came from no PR in its last 100, so none was ready that day.
 */
export const DEPLOY_KEY_SECRET = "MAIN_DEPLOY_KEY";
const USES_KEY = new RegExp(`ssh-key\\s*:\\s*\\$\\{\\{\\s*secrets\\.${DEPLOY_KEY_SECRET}\\s*\\}\\}`);
/** The environment every repo keeps main-only (noelle-github.mjs requireIsolation requires it in each). */
export const MAIN_ENV = "reviewed-main";
/** Committers on main that are a merged PR (GitHub's own web-flow) or her own hand: not an automated push. */
const NOT_AUTOMATION = new Set(["web-flow", OWNER]);

// ---------- pure: what a workflow file does ----------

const PUSH = /\bgit\s+push\b|\bcommit-push\.mjs\b|stefanzweifel\/git-auto-commit-action|EndBug\/add-and-commit|ad-m\/github-push-action/;
const OPENS_PR = /peter-evans\/create-pull-request|\bgh\s+pr\s+(create|merge|review|comment)\b/;
const OTHER_WRITE = /\bgh\s+(release|issue|api\s+-X\s*(POST|PUT|PATCH|DELETE))\b|actions\/github-script|softprops\/action-gh-release|\bgit\s+tag\b/;
const PERMISSIONS = /^\s*permissions\s*:/m;
const CALLS_REUSABLE = /^\s*uses\s*:\s*["']?([^\s#"']+\/\.github\/workflows\/[^\s#"']+)/gm;

/** A workflow's text with its comments taken out (YAML `#` and the shell's, outside quotes): a comment is never a
 *  permission or a step. search-loop's ci.yml says "any branch can ask for contents: write" in a comment, and that
 *  line alone kept it from the PR rule (29 Nov 2026). */
export function code(text) {
  return String(text ?? "").split("\n").map((line) => {
    let q = "";
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === q) q = ""; continue; }
      if (c === "'" || c === '"') q = c;
      else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
    }
    return line;
  }).join("\n");
}

/** A reusable workflow's own text → does it ask for (or lean on) a write token, and does it push? */
export function reusableWrites(text) {
  const t = code(text);
  return /:\s*write\b/.test(t) || ((PUSH.test(t) || OPENS_PR.test(t) || OTHER_WRITE.test(t)) && !PERMISSIONS.test(t));
}
export function reusablePushes(text) { return PUSH.test(code(text)); }

/** The trigger names under `on:` (block or inline form). */
export function triggers(text) {
  const t = String(text ?? "");
  const inline = /^(?:on|"on"|'on')\s*:\s*(\[[^\]]*\]|[A-Za-z_]+)\s*$/m.exec(t);
  if (inline) return inline[1].replace(/[[\]\s]/g, "").split(",").filter(Boolean);
  const block = /^(?:on|"on"|'on')\s*:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(t);
  if (!block) return [];
  const ind = /^([ \t]+)\S/m.exec(block[1])?.[1].length ?? 2;
  return [...block[1].matchAll(new RegExp(`^[ \\t]{${ind}}([A-Za-z_]+)\\s*:`, "gm"))].map((m) => m[1]);
}

/**
 * One workflow file → what it can do. Structure only (which steps exist), never what a person meant.
 * `called` maps each reusable `uses:` ref to reusableWrites() of its text (undefined = not read).
 */
export function classifyWorkflow(file, text, called = {}, calledPushes = {}) {
  const t = code(text);
  const on = triggers(t);
  // a workflow_call-only file runs in its CALLER's repo, never on this repo's main
  const callOnly = on.length > 0 && on.every((x) => x === "workflow_call");
  const calls0 = [...t.matchAll(CALLS_REUSABLE)].map((m) => m[1]);
  const pushes = PUSH.test(t) || calls0.some((c) => calledPushes[c] === true);
  const opensPr = OPENS_PR.test(t);
  const calls = [...t.matchAll(CALLS_REUSABLE)].map((m) => m[1]);
  const reusable = calls.length > 0;
  const hasPermissions = PERMISSIONS.test(t);
  // a reusable that was not read counts as writing: unknown is never "safe to flip"
  const writes = pushes || opensPr || OTHER_WRITE.test(t) || /:\s*write\b/.test(t) || calls.some((c) => called[c] !== false);
  const environments = [...t.matchAll(/^\s*environment\s*:\s*(?:\n\s*name\s*:\s*)?["']?([\w.-]+)/gm)].map((m) => m[1]);
  const tags = /^\s*tags\s*:/m.test(t);
  return { file, pushes, opensPr, reusable, calls, hasPermissions, writes, leansOnDefault: writes && !hasPermissions, environments, tags,
    callOnly, usesKey: USES_KEY.test(t), asksContentsWrite: /\bcontents\s*:\s*write\b/.test(t) };
}

// ---------- pure: targets and the comparison ----------

/**
 * Is the repo ready for the pull-request rule? Every workflow that runs on this repo and pushes main checks out with
 * the deploy key, none asks GITHUB_TOKEN for contents: write, the key and its secret exist when anything pushes,
 * and commits on main from no PR are not left unexplained (automation commits with no pushing file found).
 * Returns { ready, why }.
 */
export function deployKeyReady(workflows, automationCommits = 0, key = {}) {
  const own = workflows.filter((w) => !w.callOnly);
  const pushers = own.filter((w) => w.pushes);
  const why = [];
  const unkeyed = pushers.filter((w) => !w.usesKey).map((w) => w.file);
  if (unkeyed.length) why.push(`pushes main with GITHUB_TOKEN: ${unkeyed.join(",")}`);
  const asks = own.filter((w) => w.asksContentsWrite).map((w) => w.file);
  if (asks.length) why.push(`asks for contents: write: ${asks.join(",")}`);
  if (!pushers.length && automationCommits > 0) why.push(`${automationCommits} automated commits on main and no pushing file found`);
  if (pushers.length && !(key.writeKeys > 0)) why.push("no write deploy key");
  if (pushers.length && !key.envSecret) why.push(`no ${DEPLOY_KEY_SECRET} in ${MAIN_ENV}`);
  return { ready: why.length === 0, why };
}

/**
 * No deletion and no force-push of main: the admin (on PRs) is the only bypass, ever. The deploy key is never on this
 * ruleset, so a leaked or later-added write key can still not delete or rewrite main (review of search-loop #50, 29 Nov 2026).
 */
export function mainRulesetBody() {
  return {
    name: MAIN_RULESET, target: "branch", enforcement: "active",
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: [{ type: "deletion" }, { type: "non_fast_forward" }],
    bypass_actors: [{ actor_id: ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "pull_request" }],
  };
}

/** A PR with 0 approvals for main; the admin on PRs and the repo's main-only deploy key may push without one. */
export function prRulesetBody() {
  return {
    name: PR_RULESET, target: "branch", enforcement: "active",
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: [{ type: "pull_request", parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false,
      require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false } }],
    bypass_actors: [{ actor_id: ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "pull_request" },
      { actor_id: null, actor_type: "DeployKey", bypass_mode: "always" }],
  };
}

export function tagRulesetBody() {
  return {
    name: TAG_RULESET, target: "tag", enforcement: "active",
    conditions: { ref_name: { include: ["refs/tags/v*"], exclude: [] } },
    rules: [{ type: "creation" }, { type: "update" }, { type: "deletion" }],
    // the admin by hand, and the repo's deploy key, which only main's release job holds (reviewed-main, main-only)
    bypass_actors: [{ actor_id: ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "always" },
      { actor_id: null, actor_type: "DeployKey", bypass_mode: "always" }],
  };
}

const key = (a) => `${a.actor_type}:${a.actor_id ?? ""}:${a.bypass_mode}`;
const sorted = (xs) => [...(xs ?? [])].sort();

/** Does a ruleset read from GitHub match the target? Returns the list of differences (empty = match). */
export function rulesetDiff(live, want) {
  if (!live) return ["missing"];
  const d = [];
  if (live.enforcement !== "active") d.push(`enforcement=${live.enforcement}`);
  if (live.target !== want.target) d.push(`target=${live.target}`);
  const inc = sorted(live.conditions?.ref_name?.include);
  if (JSON.stringify(inc) !== JSON.stringify(sorted(want.conditions.ref_name.include))) d.push(`include=${inc.join(",") || "none"}`);
  if ((live.conditions?.ref_name?.exclude ?? []).length) d.push(`exclude=${live.conditions.ref_name.exclude.join(",")}`);
  const types = new Map((live.rules ?? []).map((r) => [r.type, r]));
  for (const r of want.rules) {
    const got = types.get(r.type);
    if (!got) { d.push(`no ${r.type} rule`); continue; }
    for (const [k, v] of Object.entries(r.parameters ?? {})) if (got.parameters?.[k] !== v) d.push(`${r.type}.${k}=${got.parameters?.[k]}`);
  }
  if (types.has("required_status_checks")) d.push("requires status checks");
  for (const t of types.keys()) if (!want.rules.some((r) => r.type === t) && t !== "required_status_checks") d.push(`extra ${t} rule`);
  const lb = sorted((live.bypass_actors ?? []).map(key)), wb = sorted(want.bypass_actors.map(key));
  if (JSON.stringify(lb) !== JSON.stringify(wb)) d.push(`bypass=${lb.join(",") || "none"} want ${wb.join(",")}`);
  return d;
}

/** Actions permissions target, given the repo's workflows. */
export function actionsTarget(live, workflows) {
  const leaning = workflows.filter((w) => w.leansOnDefault).map((w) => w.file);
  const keepWrite = live?.default_workflow_permissions === "write" && leaning.length > 0;
  return { default_workflow_permissions: keepWrite ? "write" : "read", can_approve_pull_request_reviews: false, keepWrite, leaning };
}

export function actionsDiff(live, want) {
  if (!live) return ["not read"];
  const d = [];
  if (live.can_approve_pull_request_reviews !== false) d.push(`can_approve=${live.can_approve_pull_request_reviews}`);
  if (live.default_workflow_permissions !== want.default_workflow_permissions) d.push(`token=${live.default_workflow_permissions}`);
  if (want.keepWrite) d.push(`token stays write: ${want.leaning.join(",")} lean on it with no permissions block`);
  return d;
}

/** Which environments must be main-only: reviewed-main, and any with a secret. */
export function envNeedsLock(env) { return env.name === "reviewed-main" || env.secrets > 0; }

export function envDiff(env) {
  const p = env.policy;
  if (!p) return ["no deployment branch policy (any branch can deploy)"];
  if (p.protected_branches || !p.custom_branch_policies) return [`policy=${p.protected_branches ? "protected branches" : "none"}`];
  const b = env.branchPolicies;
  if (!Array.isArray(b)) return ["branch policies not read"];
  if (b.length !== 1 || b[0].name !== "main" || (b[0].type ?? "branch") !== "branch") return [`allows ${b.map((x) => `${x.type ?? "branch"}:${x.name}`).join(",") || "nothing"}`];
  return [];
}

/** Pages preview target: same includes, excludes gain noelle/*; "all" becomes custom with include "*". */
export function pagesTarget(config) {
  const c = config ?? {};
  if (c.preview_deployment_setting === "none") return null; // previews off already: nothing to exclude
  const includes = c.preview_deployment_setting === "custom" ? (c.preview_branch_includes ?? []) : ["*"];
  const excludes = [...new Set([...(c.preview_branch_excludes ?? []), PREVIEW_EXCLUDE])];
  return { preview_deployment_setting: "custom", preview_branch_includes: includes, preview_branch_excludes: excludes };
}

export function pagesDiff(config) {
  const c = config ?? {};
  if (c.preview_deployment_setting === "none") return [];
  if (c.preview_deployment_setting !== "custom") return [`previews=${c.preview_deployment_setting ?? "unread"}`];
  if (!(c.preview_branch_excludes ?? []).includes(PREVIEW_EXCLUDE)) return [`excludes=${(c.preview_branch_excludes ?? []).join(",") || "none"}`];
  return [];
}

/** One row saying whether main requires a pull request here, and if not, exactly what it waits on. */
export function prRuleRow(repo, readiness) {
  return readiness.ready
    ? { repo, rule: "pr-rule", state: "ok", detail: `PR required; automated pushes (if any) use ${DEPLOY_KEY_SECRET} from ${MAIN_ENV} (main only)` }
    : { repo, rule: "pr-rule", state: "info", detail: `NOT YET (GitHub refuses the Actions app as a bypass on a personal repo): ${readiness.why.join("; ")}` };
}

/** Rule insights since the lockdown: an automated push refused on main is an outage, never ok. */
export function insightsRows(repo, suites, rulesetCreated) {
  if (!Array.isArray(suites)) return [{ repo, rule: "insights", state: "unread", detail: "rule suites not read" }];
  const since = rulesetCreated ? Date.parse(rulesetCreated) : 0;
  const after = suites.filter((x) => Date.parse(x.pushed_at) >= since && /refs\/(heads\/main|tags\/v)/.test(x.ref ?? ""));
  const by = (pred) => after.filter(pred).map((x) => `${x.actor_name ?? "?"}@${x.ref?.replace("refs/", "")}`);
  const refusedBots = by((x) => x.result === "fail" && x.actor_name !== OWNER);
  const refusedHer = by((x) => x.result === "fail" && x.actor_name === OWNER);
  const bypassed = by((x) => x.result === "bypass");
  const detail = `${after.length} pushes evaluated since the lockdown; bypassed: ${bypassed.length ? [...new Set(bypassed)].join(",") + ` ×${bypassed.length}` : "none"}; refused: ${[...refusedBots, ...refusedHer].join(",") || "none"}`;
  return [{ repo, rule: "insights", state: refusedBots.length ? "differs" : "info", detail }];
}

/** One line per repo per rule; overall exit code. */
export function verdict(rows) {
  let code = 0;
  for (const r of rows) {
    if (r.state === "unread") code = Math.max(code, 75);
    else if (r.state === "differs" && code !== 75) code = 1;
  }
  return code;
}

export function line(r) {
  const mark = { ok: "OK      ", differs: "DIFFERS ", unread: "UNREAD  ", info: "INFO    ", changed: "CHANGED " }[r.state] ?? r.state;
  return `${mark}${r.repo.padEnd(32)}${r.rule.padEnd(14)}${r.detail ?? ""}`;
}

// ---------- IO ----------

/** gh api call. 404 is "absent"; any other failure (5xx, timeout, auth) is "unread", never a pass. */
export function ghApi(path, { method = "GET", body, run = spawnSync } = {}) {
  const args = ["api", "-H", "Accept: application/vnd.github+json", path];
  if (method !== "GET") args.push("-X", method);
  if (body !== undefined) args.push("--input", "-");
  const res = run("gh", args, { input: body === undefined ? undefined : JSON.stringify(body), encoding: "utf8", timeout: 60_000 });
  if (res.status === 0) {
    try { return { ok: true, json: res.stdout ? JSON.parse(res.stdout) : null }; } catch { return { ok: false, status: 0, why: "unparseable reply" }; }
  }
  const m = /\(HTTP (\d{3})\)/.exec(res.stderr ?? "");
  const status = m ? Number(m[1]) : 0;
  return { ok: false, status, absent: status === 404, why: (res.stderr ?? res.error?.message ?? "no answer").trim().split("\n")[0].slice(0, 160) };
}

const reusableCache = new Map();
/** Read a reusable workflow `owner/repo/.github/workflows/f.yml@ref` (or `./.github/workflows/f.yml`) once. */
function readReusable(ref, repo, ref0, api) {
  const k = ref.startsWith("./") ? `${repo}:${ref}` : ref;
  if (reusableCache.has(k)) return reusableCache.get(k);
  let path;
  if (ref.startsWith("./")) path = `repos/${OWNER}/${repo}/contents/${ref.slice(2)}?ref=${ref0}`;
  else {
    const m = /^([^/]+)\/([^/]+)\/(\.github\/workflows\/[^@]+)@(.+)$/.exec(ref);
    path = m ? `repos/${m[1]}/${m[2]}/contents/${m[3]}?ref=${encodeURIComponent(m[4])}` : null;
  }
  const r = path ? api(path) : { ok: false };
  const txt = r.ok ? Buffer.from(r.json?.content ?? "", "base64").toString("utf8") : null;
  const v = txt === null ? undefined : { writes: reusableWrites(txt), pushes: reusablePushes(txt) };
  reusableCache.set(k, v);
  return v;
}

function readRepo(repo, api = ghApi) {
  const R = `repos/${OWNER}/${repo}`;
  const s = { repo, unread: [] };
  const get = (p, { absentOk = false } = {}) => {
    const r = api(`${R}${p}`);
    if (r.ok) return r.json;
    if (absentOk && r.absent) return null;
    s.unread.push(`${p || "/"}: ${r.status || ""} ${r.why}`);
    return undefined;
  };
  const meta = get("");
  s.defaultBranch = meta?.default_branch;
  s.classic = get(`/branches/${s.defaultBranch ?? "main"}/protection`, { absentOk: true });
  const list = get("/rulesets?includes_parents=false&per_page=100");
  s.rulesets = Array.isArray(list) ? list.map((x) => get(`/rulesets/${x.id}`)).filter(Boolean) : undefined;
  s.actions = get("/actions/permissions/workflow");
  const envs = get("/environments?per_page=100", { absentOk: true });
  s.envs = envs === undefined ? undefined : (envs?.environments ?? []).map((e) => {
    const p = `/environments/${encodeURIComponent(e.name)}`;
    const sec = get(`${p}/secrets`);
    const pol = e.deployment_branch_policy?.custom_branch_policies ? get(`${p}/deployment-branch-policies`) : null;
    return { name: e.name, raw: e, policy: e.deployment_branch_policy, secrets: sec?.total_count, branchPolicies: pol?.branch_policies ?? (pol === null ? [] : undefined) };
  });
  const dir = get(`/contents/.github/workflows?ref=${s.defaultBranch ?? "main"}`, { absentOk: true });
  s.workflows = dir === undefined ? undefined : (dir ?? []).filter((f) => /\.ya?ml$/.test(f.name)).map((f) => {
    const c = get(`/contents/${f.path}?ref=${s.defaultBranch ?? "main"}`);
    if (!c) return null;
    const text = Buffer.from(c.content ?? "", "base64").toString("utf8");
    const called = {}, calledPushes = {};
    for (const ref of classifyWorkflow(f.name, text).calls) {
      const v = readReusable(ref, repo, s.defaultBranch ?? "main", api);
      if (v === undefined) s.unread.push(`reusable ${ref} (called by ${f.name}) not read`);
      called[ref] = v?.writes;
      calledPushes[ref] = v?.pushes;
    }
    return classifyWorkflow(f.name, text, called, calledPushes);
  });
  if (s.workflows?.includes(null)) s.workflows = undefined;
  const commits = get(`/commits?sha=${s.defaultBranch ?? "main"}&per_page=100`);
  if (Array.isArray(commits)) {
    const tally = {};
    for (const c of commits) {
      const who = c.committer?.login ?? c.commit?.committer?.name ?? "?";
      if (who !== "web-flow") tally[who] = (tally[who] ?? 0) + 1;
    }
    s.directPushers = Object.entries(tally).map(([k, v]) => `${k}×${v}`);
    s.automationCommits = Object.entries(tally).filter(([k]) => !NOT_AUTOMATION.has(k)).reduce((n, [, v]) => n + v, 0);
  }
  {
    const keys = get("/keys");
    const sec = get(`/environments/${MAIN_ENV}/secrets`, { absentOk: true });
    s.key = { writeKeys: Array.isArray(keys) ? keys.filter((k) => k.read_only === false).length : undefined,
      envSecret: (sec?.secrets ?? []).some((x) => x.name === DEPLOY_KEY_SECRET) };
  }
  if (s.workflows && s.automationCommits !== undefined && s.key?.writeKeys !== undefined) {
    s.readiness = deployKeyReady(s.workflows, s.automationCommits, s.key);
  } else s.unread.push("deploy-key readiness not read");
  const lock = s.rulesets?.find((r) => r.name === MAIN_RULESET);
  if (lock) {
    const suites = get(`/rulesets/rule-suites?time_period=day&per_page=100`);
    s.insights = insightsRows(repo, suites, lock.created_at);
  }
  return s;
}

function evaluate(s) {
  const rows = [];
  const add = (rule, state, detail) => rows.push({ repo: s.repo, rule, state, detail });
  if (s.unread.length) add("read", "unread", s.unread.join("; "));
  if (s.workflows) {
    const w = s.workflows;
    const pushers = w.filter((x) => x.pushes).map((x) => x.file), prs = w.filter((x) => x.opensPr).map((x) => x.file);
    add("workflows", "info", `${w.length} files; pushes: ${pushers.join(",") || "none"}; opens PRs: ${prs.join(",") || "none"}; direct commits on main (last 100, not via PR): ${s.directPushers?.join(",") || "none"}`);
    if (s.readiness) rows.push(prRuleRow(s.repo, s.readiness));
  }
  if (s.rulesets) {
    const live = s.rulesets.find((r) => r.name === MAIN_RULESET);
    const full = !!s.readiness?.ready;
    const d = rulesetDiff(live, mainRulesetBody());
    const others = s.rulesets.filter((r) => ![MAIN_RULESET, TAG_RULESET, PR_RULESET].includes(r.name)).map((r) => `${r.name}(${r.target},${r.enforcement})`);
    add("main-ruleset", d.length ? "differs" : "ok", `${d.join("; ") || "deletion+force-push blocked"}; bypass: admin on PRs only (never a deploy key); classic protection: ${s.classic ? "yes" : s.classic === null ? "none" : "unread"}${others.length ? `; other rulesets: ${others.join(",")}` : ""}`);
    const prLive = s.rulesets.find((r) => r.name === PR_RULESET);
    if (full) {
      const p = rulesetDiff(prLive, prRulesetBody());
      add("pr-ruleset", p.length ? "differs" : "ok", p.join("; ") || "PR required (0 approvals); bypass: admin on PRs + deploy key");
    } else if (prLive) add("pr-ruleset", "differs", "a PR ruleset exists on a repo whose bots are not on the deploy key yet; left in place, not removed");
    if (TAG_REPOS.includes(s.repo)) {
      const t = rulesetDiff(s.rulesets.find((r) => r.name === TAG_RULESET), tagRulesetBody());
      add("tag-ruleset", t.length ? "differs" : "ok", t.join("; ") || "refs/tags/v* create/update/delete: admin + deploy key only");
    }
  }
  if (s.actions && s.workflows) {
    const want = actionsTarget(s.actions, s.workflows);
    const d = actionsDiff(s.actions, want);
    add("actions", d.length ? "differs" : "ok", d.join("; ") || "can_approve=false, token=read");
  }
  if (s.insights) rows.push(...s.insights);
  if (s.envs) {
    const locked = s.envs.filter(envNeedsLock);
    if (!s.envs.some((e) => e.name === MAIN_ENV)) add("environments", "differs", `no ${MAIN_ENV} environment`);
    for (const e of locked) {
      const d = envDiff(e);
      add("environments", d.length ? "differs" : "ok", `${e.name} (${e.secrets} secrets): ${d.join("; ") || "main only"}`);
    }
  }
  return rows;
}

function applyRepo(s, api = ghApi) {
  const R = `repos/${OWNER}/${s.repo}`;
  const done = [];
  const call = (method, p, body, what) => {
    const r = api(`${R}${p}`, { method, body });
    done.push({ repo: s.repo, rule: "write", state: r.ok ? "changed" : "unread", detail: `${what}${r.ok ? "" : `: ${r.status} ${r.why}`}` });
    return r;
  };
  if (s.rulesets) {
    const want = mainRulesetBody(), live = s.rulesets.find((r) => r.name === MAIN_RULESET);
    if (rulesetDiff(live, want).length) call(live ? "PUT" : "POST", live ? `/rulesets/${live.id}` : "/rulesets", want, `main ruleset ${live ? "updated" : "created"}`);
    if (s.readiness?.ready) {
      const pw = prRulesetBody(), pl = s.rulesets.find((r) => r.name === PR_RULESET);
      if (rulesetDiff(pl, pw).length) call(pl ? "PUT" : "POST", pl ? `/rulesets/${pl.id}` : "/rulesets", pw, `PR ruleset ${pl ? "updated" : "created"}`);
    }
    if (TAG_REPOS.includes(s.repo)) {
      const tw = tagRulesetBody(), tl = s.rulesets.find((r) => r.name === TAG_RULESET);
      if (rulesetDiff(tl, tw).length) call(tl ? "PUT" : "POST", tl ? `/rulesets/${tl.id}` : "/rulesets", tw, `tag ruleset ${tl ? "updated" : "created"}`);
    }
  }
  if (s.actions && s.workflows) {
    const want = actionsTarget(s.actions, s.workflows);
    if (s.actions.can_approve_pull_request_reviews !== false || s.actions.default_workflow_permissions !== want.default_workflow_permissions) {
      call("PUT", "/actions/permissions/workflow", { default_workflow_permissions: want.default_workflow_permissions, can_approve_pull_request_reviews: false },
        `actions: can_approve=false, token=${want.default_workflow_permissions}`);
    }
  }
  if (s.envs && !s.envs.some((e) => e.name === MAIN_ENV)) {
    // additive: a new, empty, main-only environment (no secret is moved or touched)
    const p = `/environments/${MAIN_ENV}`;
    if (call("PUT", p, { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }, `${MAIN_ENV}: created, custom policy`).ok) {
      call("POST", `${p}/deployment-branch-policies`, { name: "main", type: "branch" }, `${MAIN_ENV}: main added`);
    }
  }
  for (const e of (s.envs ?? []).filter(envNeedsLock)) {
    if (!envDiff(e).length) continue;
    const p = `/environments/${encodeURIComponent(e.name)}`;
    if (!e.policy?.custom_branch_policies || e.policy.protected_branches) {
      // keep the environment's reviewers, wait timer and self-review rule exactly as they are
      const rules = e.raw?.protection_rules ?? [];
      const wait = rules.find((r) => r.type === "wait_timer")?.wait_timer;
      const rev = rules.find((r) => r.type === "required_reviewers");
      const body = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
      if (wait !== undefined) body.wait_timer = wait;
      if (rev) { body.reviewers = (rev.reviewers ?? []).map((x) => ({ type: x.type, id: x.reviewer?.id })); body.prevent_self_review = !!rev.prevent_self_review; }
      if (!call("PUT", p, body, `${e.name}: custom deployment policy`).ok) continue;
    }
    const names = (e.branchPolicies ?? []).map((b) => `${b.type ?? "branch"}:${b.name}`);
    if (!names.includes("branch:main")) call("POST", `${p}/deployment-branch-policies`, { name: "main", type: "branch" }, `${e.name}: main added`);
    const extra = (e.branchPolicies ?? []).filter((b) => !(b.name === "main" && (b.type ?? "branch") === "branch"));
    if (extra.length) done.push({ repo: s.repo, rule: "environments", state: "differs", detail: `${e.name} also allows ${extra.map((b) => b.name).join(",")}: left in place, decide by hand` });
  }
  return done;
}

// ---------- Cloudflare Pages ----------

async function cf(path, { method = "GET", body, env = process.env, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}${path}`, {
      method, headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000),
    });
    const j = await res.json().catch(() => null);
    if (res.ok && j?.success) return { ok: true, json: j };
    return { ok: false, status: res.status, why: (j?.errors ?? []).map((e) => `${e.code} ${e.message}`).join("; ") || `HTTP ${res.status}` };
  } catch (e) { return { ok: false, status: 0, why: e.message }; }
}

export async function pagesPass({ dryRun, env = process.env, fetchImpl = fetch, repos = HER_REPOS } = {}) {
  const rows = [];
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
    return [{ repo: "(cloudflare)", rule: "pages", state: "unread", detail: "no CLOUDFLARE_API_TOKEN/ACCOUNT_ID: run through npm run -s vault:run --" }];
  }
  const projects = [];
  for (let page = 1; page < 20; page++) {
    const r = await cf(`/pages/projects?per_page=10&page=${page}`, { env, fetchImpl });
    if (!r.ok) return [{ repo: "(cloudflare)", rule: "pages", state: "unread", detail: `project list: ${r.status} ${r.why}` }];
    projects.push(...(r.json.result ?? []));
    const info = r.json.result_info;
    if (!info || page >= (info.total_pages ?? Math.ceil((info.total_count ?? 0) / (info.per_page || 10)))) break;
  }
  const linked = projects.filter((p) => p.source?.type === "github" && p.source?.config?.owner === OWNER && repos.includes(p.source?.config?.repo_name));
  if (!linked.length) rows.push({ repo: "(cloudflare)", rule: "pages", state: "info", detail: `no Pages project is linked to the 14 (${projects.length} projects read)` });
  for (const p of linked) {
    const repo = p.source.config.repo_name;
    const c = p.source.config;
    const was = `${c.preview_deployment_setting}${c.preview_deployment_setting === "custom" ? ` in=${(c.preview_branch_includes ?? []).join(",")} ex=${(c.preview_branch_excludes ?? []).join(",") || "none"}` : ""}`;
    let d = pagesDiff(c);
    if (d.length && !dryRun) {
      const w = await cf(`/pages/projects/${p.name}`, { method: "PATCH", body: { source: { type: p.source.type, config: { ...c, ...pagesTarget(c) } } }, env, fetchImpl });
      if (!w.ok) {
        const denied = w.status === 403 || /auth|permission/i.test(w.why);
        rows.push({ repo, rule: "pages", state: denied ? "differs" : "unread", detail: `${p.name}: ${denied ? "NAMED STOP [CF_PAGES] token cannot edit Pages: " : ""}${w.status} ${w.why}` });
        continue;
      }
      const back = await cf(`/pages/projects/${p.name}`, { env, fetchImpl });
      if (!back.ok) { rows.push({ repo, rule: "pages", state: "unread", detail: `${p.name}: read-back ${back.status} ${back.why}` }); continue; }
      d = pagesDiff(back.json.result?.source?.config);
      const now = back.json.result?.source?.config ?? {};
      rows.push({ repo, rule: "pages", state: d.length ? "differs" : "ok", detail: `${p.name}: was ${was}; now ${now.preview_deployment_setting} in=${(now.preview_branch_includes ?? []).join(",")} ex=${(now.preview_branch_excludes ?? []).join(",")}${d.length ? `; ${d.join("; ")}` : ""}` });
      continue;
    }
    rows.push({ repo, rule: "pages", state: d.length ? "differs" : "ok", detail: `${p.name}: ${was}${d.length ? `; ${d.join("; ")}` : ""}` });
  }
  return rows;
}

// ---------- main ----------

export async function run({ dryRun, repos = HER_REPOS, api = ghApi, env = process.env, fetchImpl = fetch, out = console.log } = {}) {
  const rows = [];
  for (const repo of repos) {
    let s = readRepo(repo, api);
    if (!dryRun && !s.unread.length) {
      const writes = applyRepo(s, api);
      writes.forEach((w) => out(line(w)));
      rows.push(...writes.filter((w) => w.state !== "changed"));
      if (writes.length) s = readRepo(repo, api); // the verdict is the read-back, never the write's reply
    }
    for (const r of evaluate(s)) { rows.push(r); out(line(r)); }
  }
  for (const r of await pagesPass({ dryRun, env, fetchImpl, repos })) { rows.push(r); out(line(r)); }
  const code = verdict(rows);
  out(`${dryRun ? "DRY RUN" : "LIVE"}: ${rows.filter((r) => r.state === "ok").length} ok, ${rows.filter((r) => r.state === "differs").length} differ, ${rows.filter((r) => r.state === "unread").length} not read → exit ${code}`);
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run({ dryRun: process.argv.includes("--dry-run") }).then((c) => process.exit(c), (e) => { console.error(`UNREAD: ${e.message}`); process.exit(75); });
}
