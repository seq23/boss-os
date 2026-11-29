/**
 * REPO LOCKDOWN (29 Nov 2026). scripts/ops/repo-lockdown.mjs sets and READS BACK main rulesets, Actions approval
 * and token rights, environment branch policies, the search-loop tag ruleset and Pages preview excludes on the 14
 * repos Noelle works on. The verdict is the read-back: a setting that differs exits 1, an unread one 75, never 0.
 */
import { describe, expect, it } from "vitest";
import {
  actionsDiff, actionsTarget, classifyWorkflow, envDiff, mainRulesetBody, prRulesetBody, PR_RULESET, pagesDiff, pagesPass, pagesTarget,
  deployKeyReady, insightsRows, prRuleRow, reusableWrites, rulesetDiff, triggers, run, tagRulesetBody, verdict, MAIN_RULESET,
} from "../scripts/ops/repo-lockdown.mjs";

const PR_RULE = { type: "pull_request", parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false } };

/** A fake GitHub: a repo whose settings live in `state`; writes change state the way GitHub would. */
function fakeGitHub(opts: { lieOnWrite?: boolean; down?: string; workflows?: Record<string, string>; envs?: any[]; commits?: any[] } = {}) {
  const st: any = {
    rulesets: [] as any[], actions: { default_workflow_permissions: "write", can_approve_pull_request_reviews: true },
    envs: opts.envs ?? [{ name: "reviewed-main", deployment_branch_policy: null, protection_rules: [] }], policies: [] as any[],
    workflows: opts.workflows ?? { "ci.yml": "on: push\npermissions:\n  contents: read\njobs: {}\n" },
  };
  const writes: string[] = [];
  const api = (path: string, { method = "GET", body }: any = {}) => {
    if (opts.down && path.includes(opts.down)) return { ok: false, status: 502, why: "Bad Gateway" };
    const p = path.replace(/^repos\/seq23\/[^/]+/, "");
    if (method !== "GET") {
      writes.push(`${method} ${p}`);
      if (opts.lieOnWrite) return { ok: true, json: {} }; // GitHub answers 200 and keeps the old setting
      if (p === "/rulesets") st.rulesets.push({ ...body, id: st.rulesets.length + 1, created_at: "2026-11-29T00:00:00Z" });
      else if (p.startsWith("/rulesets/")) st.rulesets = st.rulesets.map((r: any) => (r.id === Number(p.split("/")[2]) ? { ...body, id: r.id } : r));
      else if (p === "/actions/permissions/workflow") st.actions = body;
      else if (p.endsWith("/deployment-branch-policies")) st.policies.push(body);
      else if (p.startsWith("/environments/")) {
        const name = decodeURIComponent(p.split("/")[2] ?? "");
        const e = st.envs.find((x: any) => x.name === name);
        if (e) e.deployment_branch_policy = body.deployment_branch_policy;
        else st.envs.push({ name, deployment_branch_policy: body.deployment_branch_policy, protection_rules: [] });
      }
      return { ok: true, json: {} };
    }
    if (p === "") return { ok: true, json: { default_branch: "main" } };
    if (p === "/branches/main/protection") return { ok: false, status: 404, absent: true, why: "Not Found" };
    if (p.startsWith("/rulesets?")) return { ok: true, json: st.rulesets.map((r: any) => ({ id: r.id, name: r.name })) };
    if (p.startsWith("/rulesets/rule-suites")) return { ok: true, json: [] };
    if (p.startsWith("/rulesets/")) return { ok: true, json: st.rulesets.find((r: any) => r.id === Number(p.split("/")[2])) };
    if (p === "/actions/permissions/workflow") return { ok: true, json: st.actions };
    if (p.startsWith("/environments?")) return { ok: true, json: { total_count: st.envs.length, environments: st.envs } };
    if (p.endsWith("/secrets")) return { ok: true, json: { total_count: 1, secrets: [{ name: "MAIN_DEPLOY_KEY" }] } };
    if (p === "/keys") return { ok: true, json: [{ id: 1, read_only: false }] };
    if (p.endsWith("/deployment-branch-policies")) return { ok: true, json: { total_count: st.policies.length, branch_policies: st.policies } };
    if (p.startsWith("/contents/.github/workflows?")) return { ok: true, json: Object.keys(st.workflows).map((n) => ({ name: n, path: `.github/workflows/${n}` })) };
    if (p.startsWith("/contents/.github/workflows/")) {
      const n = p.split("/").pop()!.split("?")[0];
      return { ok: true, json: { content: Buffer.from(st.workflows[n ?? ""] ?? "").toString("base64") } };
    }
    if (p.startsWith("/commits?")) return { ok: true, json: opts.commits ?? [{ committer: { login: "github-actions[bot]" } }, { committer: { login: "web-flow" } }] };
    return { ok: false, status: 404, absent: true, why: `unhandled ${p}` };
  };
  return { api, st, writes };
}
const quiet = () => {};
const noCf = {} as NodeJS.ProcessEnv;

describe("the live run sets every rule and the verdict is the read-back", () => {
  it("an unlocked repo is locked and reads back ok (exit 0 apart from the missing Cloudflare token, 75)", async () => {
    const gh = fakeGitHub();
    const lines: string[] = [];
    const code = await run({ dryRun: false, repos: ["p-n-p"], api: gh.api, env: noCf, out: (l: string) => lines.push(l) });
    expect(gh.st.rulesets[0].name).toBe(MAIN_RULESET);
    expect(gh.st.actions).toEqual({ default_workflow_permissions: "read", can_approve_pull_request_reviews: false });
    expect(gh.st.policies).toEqual([{ name: "main", type: "branch" }]);
    expect(lines.filter((l) => l.startsWith("DIFFERS"))).toEqual([]);
    expect(code).toBe(75); // Pages could not be read without the token: never a pass
  });
  it("MUTATION: GitHub answers 200 to every write but keeps the old settings → exit 1, never 0", async () => {
    const gh = fakeGitHub({ lieOnWrite: true });
    const lines: string[] = [];
    const code = await run({ dryRun: false, repos: ["p-n-p"], api: gh.api, env: { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a" } as any,
      fetchImpl: (async () => new Response(JSON.stringify({ success: true, result: [], result_info: { total_pages: 1 } }))) as any, out: (l: string) => lines.push(l) });
    expect(gh.writes.length).toBeGreaterThan(0);
    expect(lines.some((l) => l.startsWith("DIFFERS") && l.includes("main-ruleset"))).toBe(true);
    expect(lines.some((l) => l.startsWith("DIFFERS") && l.includes("actions"))).toBe(true);
    expect(code).toBe(1);
  });
  it("a dry run writes nothing and reports every difference", async () => {
    const gh = fakeGitHub();
    const code = await run({ dryRun: true, repos: ["p-n-p"], api: gh.api, env: noCf, out: quiet });
    expect(gh.writes).toEqual([]);
    expect(code).toBe(75);
  });
  it("a GitHub 502 on any read is 'could not verify' (75), and nothing is written for that repo", async () => {
    const gh = fakeGitHub({ down: "/actions/permissions/workflow" });
    const code = await run({ dryRun: false, repos: ["p-n-p"], api: gh.api, env: { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a" } as any,
      fetchImpl: (async () => new Response(JSON.stringify({ success: true, result: [], result_info: { total_pages: 1 } }))) as any, out: quiet });
    expect(code).toBe(75);
    expect(gh.writes).toEqual([]);
  });
  it("a repo with no reviewed-main gets one, empty and main-only (search-loop had none)", async () => {
    const gh = fakeGitHub({ envs: [] });
    const lines: string[] = [];
    await run({ dryRun: false, repos: ["search-loop"], api: gh.api, env: noCf, out: (l: string) => lines.push(l) });
    expect(gh.st.envs.map((e: any) => e.name)).toEqual(["reviewed-main"]);
    expect(gh.st.policies).toEqual([{ name: "main", type: "branch" }]);
    expect(gh.st.rulesets.map((r: any) => r.name).sort()).toEqual(["lockdown: main", "lockdown: release tags"]);
    expect(lines.filter((l) => l.startsWith("DIFFERS"))).toEqual([]);
  });
  it("a repo where nothing pushes main gets the PR rule; one where Actions pushes gets deletion + force-push only", async () => {
    const quietRepo = fakeGitHub({ commits: [{ committer: { login: "web-flow" } }] });
    await run({ dryRun: false, repos: ["WPP-llm"], api: quietRepo.api, env: noCf, out: quiet });
    const named = (st: any, n: string) => st.rulesets.find((r: any) => r.name === n);
    expect(named(quietRepo.st, MAIN_RULESET).rules.map((r: any) => r.type)).toEqual(["deletion", "non_fast_forward"]);
    expect(named(quietRepo.st, PR_RULESET).rules.map((r: any) => r.type)).toEqual(["pull_request"]);
    // the deploy key is never a bypass of no-deletion / no-force-push (review of search-loop #50)
    expect(named(quietRepo.st, MAIN_RULESET).bypass_actors.some((a: any) => a.actor_type === "DeployKey")).toBe(false);
    const busy = fakeGitHub();
    await run({ dryRun: false, repos: ["p-n-p"], api: busy.api, env: noCf, out: quiet });
    expect(busy.st.rulesets.map((r: any) => r.name)).toEqual([MAIN_RULESET]);
    expect(busy.st.rulesets[0].rules.map((r: any) => r.type)).toEqual(["deletion", "non_fast_forward"]);
  });
  it("a second live run on a locked repo writes nothing (idempotent)", async () => {
    const gh = fakeGitHub();
    await run({ dryRun: false, repos: ["p-n-p"], api: gh.api, env: noCf, out: quiet });
    const before = gh.writes.length;
    await run({ dryRun: false, repos: ["p-n-p"], api: gh.api, env: noCf, out: quiet });
    expect(gh.writes.length).toBe(before);
  });
  it("a write-leaning workflow keeps the token at write and is reported, never silently broken", async () => {
    const gh = fakeGitHub({ workflows: { "bump.yml": "on: schedule\njobs:\n  x:\n    steps:\n      - run: gh pr create --fill\n" } });
    const lines: string[] = [];
    await run({ dryRun: false, repos: ["p-n-p"], api: gh.api, env: noCf, out: (l: string) => lines.push(l) });
    expect(gh.st.actions).toEqual({ default_workflow_permissions: "write", can_approve_pull_request_reviews: false });
    expect(lines.some((l) => l.startsWith("DIFFERS") && /token stays write: bump\.yml/.test(l))).toBe(true);
  });
});

describe("the targets", () => {
  it("a deploy-key repo: main's no-deletion / no-force-push stay admin-only; the PR rule (0 approvals) is its own ruleset, admin on PRs + deploy key", () => {
    const m = mainRulesetBody();
    expect(m.rules.map((r: any) => r.type)).toEqual(["deletion", "non_fast_forward"]);
    expect(m.bypass_actors).toEqual([{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "pull_request" }]);
    const b = prRulesetBody();
    expect(b.name).not.toBe(m.name);
    expect(b.rules.map((r: any) => r.type)).toEqual(["pull_request"]);
    expect(b.rules[0].parameters.required_approving_review_count).toBe(0);
    expect(b.bypass_actors).toEqual([{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "pull_request" }, { actor_id: null, actor_type: "DeployKey", bypass_mode: "always" }]);
    // a deploy key added to the main ruleset by hand is a difference, never ok
    expect(rulesetDiff({ ...m, bypass_actors: [...m.bypass_actors, { actor_id: null, actor_type: "DeployKey", bypass_mode: "always" }] }, m)[0]).toMatch(/^bypass=/);
  });
  it("any other repo: no deletion, no force-push, no bypass for pushes, never the Actions app (GitHub 422s it on a personal repo)", () => {
    const b = mainRulesetBody();
    expect(b.rules.map((r: any) => r.type)).toEqual(["deletion", "non_fast_forward"]);
    expect(b.bypass_actors).toEqual([{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "pull_request" }]);
    expect(rulesetDiff({ ...b, rules: [...b.rules, PR_RULE] }, b)).toEqual(["extra pull_request rule"]);
  });
  it("a live ruleset that drifted is a difference: evaluate mode, a status check, a wider bypass, a missing rule", () => {
    const want = prRulesetBody();
    expect(rulesetDiff({ ...want }, want)).toEqual([]);
    expect(rulesetDiff({ ...want, enforcement: "evaluate" }, want)).toEqual(["enforcement=evaluate"]);
    expect(rulesetDiff({ ...want, rules: [...want.rules, { type: "required_status_checks" }] }, want)).toEqual(["requires status checks"]);
    expect(rulesetDiff({ ...want, bypass_actors: [{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" }] }, want)[0]).toMatch(/^bypass=/);
    expect(rulesetDiff({ ...mainRulesetBody(), rules: [{ type: "deletion" }, PR_RULE] }, mainRulesetBody())).toEqual(["no non_fast_forward rule", "extra pull_request rule"]);
    expect(rulesetDiff({ ...want, rules: [{ type: "pull_request", parameters: { ...PR_RULE.parameters, required_approving_review_count: 1 } }] }, want))
      .toEqual(["pull_request.required_approving_review_count=1"]);
    expect(rulesetDiff(undefined, want)).toEqual(["missing"]);
  });
  it("tags: v* creation, update and deletion; only the admin and the main-only deploy key bypass", () => {
    const t = tagRulesetBody();
    expect(t.bypass_actors.map((a: any) => a.actor_type).sort()).toEqual(["DeployKey", "RepositoryRole"]);
    expect(t.bypass_actors.some((a: any) => a.actor_type === "Integration")).toBe(false);
    expect(t.conditions.ref_name.include).toEqual(["refs/tags/v*"]);
    expect(t.rules.map((r: any) => r.type).sort()).toEqual(["creation", "deletion", "update"]);
    expect(rulesetDiff({ ...t, conditions: { ref_name: { include: ["refs/tags/*"], exclude: [] } } }, t)[0]).toMatch(/^include=/);
  });
  it("actions: approve=true or token=write differ; a read target with approve off matches", () => {
    const wf = [classifyWorkflow("a.yml", "permissions:\n  contents: write\nrun: git push")];
    const want = actionsTarget({ default_workflow_permissions: "write" }, wf);
    expect(want.default_workflow_permissions).toBe("read");
    expect(actionsDiff({ default_workflow_permissions: "read", can_approve_pull_request_reviews: false }, want)).toEqual([]);
    expect(actionsDiff({ default_workflow_permissions: "read", can_approve_pull_request_reviews: true }, want)).toEqual(["can_approve=true"]);
    expect(actionsDiff(undefined, want)).toEqual(["not read"]);
  });
  it("environments: main only, exactly", () => {
    const pol = { protected_branches: false, custom_branch_policies: true };
    expect(envDiff({ policy: pol, branchPolicies: [{ name: "main", type: "branch" }] })).toEqual([]);
    expect(envDiff({ policy: null })[0]).toMatch(/any branch/);
    expect(envDiff({ policy: { protected_branches: true, custom_branch_policies: false } })).toEqual(["policy=protected branches"]);
    expect(envDiff({ policy: pol, branchPolicies: [{ name: "main", type: "branch" }, { name: "noelle/*", type: "branch" }] })[0]).toMatch(/noelle/);
    expect(envDiff({ policy: pol, branchPolicies: [{ name: "main", type: "tag" }] })[0]).toMatch(/tag:main/);
  });
  it("Pages: 'all' becomes custom include * exclude noelle/*; custom keeps its includes; none stays none", () => {
    expect(pagesTarget({ preview_deployment_setting: "all" })).toEqual({ preview_deployment_setting: "custom", preview_branch_includes: ["*"], preview_branch_excludes: ["noelle/*"] });
    expect(pagesTarget({ preview_deployment_setting: "custom", preview_branch_includes: ["work/*"], preview_branch_excludes: ["x"] }))
      .toEqual({ preview_deployment_setting: "custom", preview_branch_includes: ["work/*"], preview_branch_excludes: ["x", "noelle/*"] });
    expect(pagesTarget({ preview_deployment_setting: "none" })).toBeNull();
    expect(pagesDiff({ preview_deployment_setting: "all" })).toEqual(["previews=all"]);
    expect(pagesDiff({ preview_deployment_setting: "custom", preview_branch_excludes: ["noelle/*"] })).toEqual([]);
  });
  it("Pages: a Cloudflare outage or a refused token is never a pass", async () => {
    const down = (async () => { throw new Error("ECONNRESET"); }) as any;
    const rows = await pagesPass({ dryRun: true, env: { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a" } as any, fetchImpl: down });
    expect(verdict(rows)).toBe(75);
    const project = { name: "pnp", source: { type: "github", config: { owner: "seq23", repo_name: "p-n-p", preview_deployment_setting: "all" } } };
    const denied = (async (_u: string, i: any) => (i?.method === "PATCH"
      ? new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }), { status: 403 })
      : new Response(JSON.stringify({ success: true, result: [project], result_info: { total_pages: 1 } })))) as any;
    const r2 = await pagesPass({ dryRun: false, env: { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "a" } as any, fetchImpl: denied, repos: ["p-n-p"] });
    expect(r2[0]?.detail).toMatch(/NAMED STOP \[CF_PAGES\]/);
    expect(verdict(r2)).toBe(1);
  });
});

describe("rule insights after the lockdown", () => {
  const at = "2026-11-29T20:00:00Z";
  it("an Actions push refused on main is an outage (differs); a bypassed one and her refused test push are not", () => {
    const ok = insightsRows("p-n-p", [
      { actor_name: "github-actions[bot]", ref: "refs/heads/main", result: "bypass", pushed_at: "2026-11-29T21:00:00Z" },
      { actor_name: "seq23", ref: "refs/heads/main", result: "fail", pushed_at: "2026-11-29T21:05:00Z" },
      { actor_name: "github-actions[bot]", ref: "refs/heads/main", result: "fail", pushed_at: "2026-11-29T19:00:00Z" }, // before the lockdown
    ], at);
    expect(ok[0]?.state).toBe("info");
    const bad = insightsRows("p-n-p", [{ actor_name: "github-actions[bot]", ref: "refs/heads/main", result: "fail", pushed_at: "2026-11-29T21:00:00Z" }], at);
    expect(bad[0]?.state).toBe("differs");
    expect(insightsRows("p-n-p", undefined, at)[0]?.state).toBe("unread");
  });
});

describe("a comment is never a permission or a step", () => {
  it("search-loop's ci.yml: contents: write in a comment does not keep the repo from the PR rule; the real line still counts", () => {
    const ci = "permissions:\n  contents: read\njobs:\n  release:\n    # GITHUB_TOKEN (any branch can ask for contents: write) can no longer move v1.\n    permissions:\n      contents: read\n    steps:\n      - uses: actions/checkout@v4\n        with: { ssh-key: ${{ secrets.MAIN_DEPLOY_KEY }} }\n      - run: echo \"#1 tag\" && git push origin v1  # move v1\n";
    const w = classifyWorkflow("ci.yml", ci);
    expect([w.asksContentsWrite, w.pushes]).toEqual([false, true]);
    expect(classifyWorkflow("x.yml", "permissions:\n  contents: write # needed").asksContentsWrite).toBe(true);
    expect(classifyWorkflow("y.yml", "# run: git push").pushes).toBe(false);
  });
});

describe("workflows that push", () => {
  it("git push and auto-commit actions push; create-pull-request opens a PR; a permissions block is seen", () => {
    expect(classifyWorkflow("a", "run: git push origin HEAD:main").pushes).toBe(true);
    expect(classifyWorkflow("b", "uses: stefanzweifel/git-auto-commit-action@v5").pushes).toBe(true);
    const c = classifyWorkflow("c", "uses: peter-evans/create-pull-request@v6");
    expect([c.pushes, c.opensPr, c.leansOnDefault]).toEqual([false, true, true]);
    expect(classifyWorkflow("d", "permissions:\n  contents: write\nuses: peter-evans/create-pull-request@v6").leansOnDefault).toBe(false);
    expect(classifyWorkflow("e", "jobs:\n  x:\n    uses: seq23/search-loop/.github/workflows/search-loop.yml@v1").leansOnDefault).toBe(true);
    expect(classifyWorkflow("f", "on: push\njobs:\n  t:\n    steps:\n      - run: npm test\n").leansOnDefault).toBe(false);
  });
  it("the PR rule goes on only where every push to main uses the main-only deploy key", () => {
    const key = { writeKeys: 1, envSecret: true };
    const plain = [classifyWorkflow("sync.yml", "on: schedule\npermissions:\n  contents: write\njobs:\n  s:\n    steps:\n      - run: git push")];
    expect(deployKeyReady(plain, 3, key).why.join(";")).toMatch(/GITHUB_TOKEN: sync\.yml.*contents: write: sync\.yml/);
    expect(prRuleRow("p-n-p", deployKeyReady(plain, 3, key)).state).toBe("info");
    // search-loop after v1.17.4: pushes only with the key, token read; the workflow_call engine file does not count
    const keyed = [
      classifyWorkflow("mode-sync.yml", "on:\n  schedule:\n    - cron: x\npermissions:\n  contents: read\njobs:\n  s:\n    environment: reviewed-main\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ssh-key: ${{ secrets.MAIN_DEPLOY_KEY }}\n      - run: node bin/commit-push.mjs --branch main\n"),
      classifyWorkflow("search-loop.yml", "on:\n  workflow_call:\n    inputs: {}\npermissions:\n  contents: write\njobs:\n  l:\n    steps:\n      - run: node .search-loop-engine/bin/commit-push.mjs\n"),
    ];
    expect(deployKeyReady(keyed, 4, key)).toEqual({ ready: true, why: [] });
    expect(prRuleRow("search-loop", deployKeyReady(keyed, 4, key)).state).toBe("ok");
    // the key or its secret gone: not ready (its own job would be refused)
    expect(deployKeyReady(keyed, 4, { writeKeys: 0, envSecret: true }).why).toEqual(["no write deploy key"]);
    expect(deployKeyReady(keyed, 4, { writeKeys: 1, envSecret: false }).why).toEqual(["no MAIN_DEPLOY_KEY in reviewed-main"]);
    // bot commits on main and no pushing file found: never ready (the push is somewhere unseen)
    expect(deployKeyReady([], 79, key).why[0]).toMatch(/79 automated commits/);
    // nothing pushes at all: ready, no key needed
    expect(deployKeyReady([], 0, {}).ready).toBe(true);
    // a caller of a reusable that pushes is a pusher
    const ref = "seq23/search-loop/.github/workflows/search-loop.yml@v1";
    expect(classifyWorkflow("c", `on: schedule\njobs:\n  l:\n    uses: ${ref}\n`, { [ref]: true }, { [ref]: true }).pushes).toBe(true);
    expect(triggers("on:\n  workflow_call:\n    inputs: {}\n")).toEqual(["workflow_call"]);
    expect(triggers("on: [push, pull_request]")).toEqual(["push", "pull_request"]);
  });
  it("node bin/commit-push.mjs pushes; a reusable that asks for write makes its caller lean on the default", () => {
    expect(classifyWorkflow("m", "run: node bin/commit-push.mjs --branch main").pushes).toBe(true);
    const ref = "seq23/seq-bin/.github/workflows/ship-ready-baseline.yml@v1";
    const caller = `jobs:\n  b:\n    uses: ${ref}\n`;
    expect(classifyWorkflow("c", caller, { [ref]: false }).leansOnDefault).toBe(false);
    expect(classifyWorkflow("c", caller, { [ref]: true }).leansOnDefault).toBe(true);
    expect(classifyWorkflow("c", caller, {}).leansOnDefault).toBe(true); // not read is never "safe"
    expect(reusableWrites("permissions:\n  contents: read\njobs: {}")).toBe(false);
    expect(reusableWrites("jobs:\n  r:\n    permissions:\n      contents: write\n")).toBe(true);
  });
});
