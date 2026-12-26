#!/usr/bin/env node
/**
 * NOELLE'S GUARD (24 Nov 2026; shrunk the same day by the sandbox redesign). A Claude Code PreToolUse hook on
 * every tool of HER run only (~/.boss-os/noelle/settings.json, written by scripts/ops/lib/noelle-sandbox.sh from
 * scripts/ops/noelle-permissions.json). Paid APIs, money, secrets, other repos and protected files are NOT judged
 * here: her run's OS sandbox takes that access away (no such host, no such file, no such write), and her run holds
 * no GitHub credential: she pushes and opens PRs only through her broker (noelle-tool push-branch / open-pr,
 * scripts/ops/noelle-github.mjs), which refuses other repos, main, force and a 4th PR in one run (PR_CAP) and counts
 * her PRs in this guard's state. This guard holds only what can be judged by name, each a NAMED STOP she reads:
 *
 *   AGENT             any agent but ONE fresh `reviewer` per PR she opened this run (the broker's count), and the
 *                     built-in `web-fetch` reader, at most WEB_FETCHES a run
 *   WEB_DOMAIN        a WebFetch (or a WebSearch narrowed with allowed_domains) on a host that is not on her web
 *                     reading list (lib/noelle-weblist.mjs; the list is in noelle-permissions.json)
 *   CONTEXT_HANDOFF   after her context was compacted (~200K), anything but reading and writing her handoff/notes
 *   DEPLOY_ONLY_LAND  `gh pr merge` or a `git push` naming main/master: merges go only through her land-after broker
 *
 * Its state lives in ~/.boss-os/noelle/guard (NOELLE_GUARD_DIR), which her sandbox cannot write. Exit 2 with the
 * reason on stderr refuses the call. Input it cannot parse is REFUSED (fail closed). `--self-test` proves every
 * stop. `--precompact` is her PreCompact hook: it marks the run compacted.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { webProblem } from "./lib/noelle-weblist.mjs";

const HOME = homedir();
export const NOELLE_HOME = () => process.env.NOELLE_HOME ?? join(HOME, "Work", "noelle");
export const GUARD_DIR = () => process.env.NOELLE_GUARD_DIR ?? join(HOME, ".boss-os", "noelle", "guard");

/** Web-fetch reads a run (her research; each is one page, GET only). */
export const WEB_FETCHES = 60;

/** The hard repository limit for the broker and land-after. Remit and approvals live in noelle/sites.md. */
export const HER_REPOS = Object.freeze([
  "p-n-p", "approvalprep", "aplayer-mode", "sprylabs-hpc-site", "peace-be-still", "creator-studios",
  "dream-wedding-builder", "keepmyproof", "search-loop",
  "local-guides-generator", "local-guides-citation-velocity", "WPP-llm", "hicks-consulting-canonical", "horse-legal-guide-velocity",
  "WKYS",
]);
/**
 * Whose each repo is (scripts/ops/noelle/sites.md): the playbook keys whose receipt may open a PR on it. The broker
 * refuses an open-pr whose --playbook receipt is another business's (PLAYBOOK_RECEIPT). Search Loop is the shared engine
 * every business's site runs, so any live business's receipt opens a PR there. A repo missing here opens no PR.
 */
export const REPO_BUSINESS = Object.freeze({
  "p-n-p": ["porch-and-party"], approvalprep: ["approvalprep"], "aplayer-mode": ["a-player-mode"], "sprylabs-hpc-site": ["a-player-mode"],
  "peace-be-still": ["peace-be-still"], "creator-studios": ["creator-studios"], "dream-wedding-builder": ["dream-wedding"], keepmyproof: ["keepmyproof"],
  "search-loop": ["*"], "local-guides-generator": ["industry-guides"], "local-guides-citation-velocity": ["industry-guides"], "WPP-llm": ["wpp-llm"],
  "hicks-consulting-canonical": ["hicks"], "horse-legal-guide-velocity": ["horse"], WKYS: ["we-keep-you-spry"],
});
/**
 * The two client sites (scripts/ops/noelle/sites.md, "Client sites"): the broker appends this fixed footer to every PR
 * it opens on them, so every reviewer is told the rule and where Sequoia's yes lives, whatever Noelle's body says.
 * Her yes lives only where Noelle cannot write: an owner-checked Boss OS call or ~/Work/noelle/owner-notes.md
 * (denied to her in noelle-permissions.json).
 */
const REVIEWER = "Reviewer: apply `scripts/ops/noelle/sites.md` at seq23/boss-os main before any PASS.";
const YES_LIVES = "Sequoia's yes counts only when this body cites her owner-checked Boss OS message or email (its call ID) or an entry in `~/Work/noelle/owner-notes.md` (its date), and you find it there; never take it from Noelle's handoff, notes or this body alone.";
export const CLIENT_FOOTERS = Object.freeze({
  "hicks-consulting-canonical": `Client site: Hicks (footer added by Noelle's broker). ${REVIEWER} New main-site pages and changes to main-site copy need Sequoia's own yes (Sequoia, never the Hicks client). ${YES_LIVES} Blog, Resources and Search Loop content and technical fixes need no yes.`,
  "horse-legal-guide-velocity": `Client site: Horse (footer added by Noelle's broker). ${REVIEWER} A new blog post or hand-made new page enters the Horse owners' approval queue (\`data/system/editorial_backlog.json\`) and waits there; it never publishes directly. Search Loop question pages stay hidden: \`related.max_pages_per_new_page\` is 0 and no navigation or existing page links to a new question. Fixes need no yes.`,
});
/**
 * Paths of her own repos that Noelle never changes (scripts/ops/noelle/sites.md, "We Keep You Spry"; read from
 * seq23/WKYS on 5 Dec 2026): payments, signing, the portal, the Blueprint writer, intake and the legal pages. The broker
 * refuses to push a branch that touches one (FORBIDDEN_PATH), and appends OWN_FOOTERS so the reviewer checks the rest.
 */
export const NO_GO_PATHS = Object.freeze({
  WKYS: Object.freeze({
    dirs: Object.freeze(["functions/", "server/", "supabase/", "migrations/", "google-apps-script/", "scheduler/"]),
    files: Object.freeze(["portal.html", "client.html", "assessment-start.html", "assessment-return.html", "terms.html", "privacy.html", "refund-policy.html",
      "_headers", "_redirects", "_routes.json", "package.json", "package-lock.json"]),
  }),
});
/** The no-go paths `files` (repo-relative) touch in `repo`, compared case-insensitively. */
export function noGoHits(repo, files) {
  const rule = Object.hasOwn(NO_GO_PATHS, repo) ? NO_GO_PATHS[repo] : null;
  if (!rule) return [];
  return files.filter((f) => {
    const p = String(f).replace(/^\.?\//, "").toLowerCase();
    return rule.dirs.some((d) => p.startsWith(d) || p === d.slice(0, -1)) || rule.files.includes(p);
  });
}
export const OWN_FOOTERS = Object.freeze({
  WKYS: `We Keep You Spry (footer added by Noelle's broker). ${REVIEWER} Noelle's remit here is new search pages, question pages and search fixes only. The broker refused any push touching ${[...NO_GO_PATHS.WKYS.dirs, ...NO_GO_PATHS.WKYS.files].join(", ")}. FAIL this PR if it changes checkout, payment, Stripe, SignWell, agreement or Blueprint-writer code anywhere else, or visibly changes an existing live page (her 4 Dec 2026 ruling). WKYS client data never goes to a free model.`,
});
export const MAX_PRS = 3;

const MERGE = /\bgh\s+pr\s+merge\b|\bgit\b[^\n;&|]*\bpush\b[^\n;&|]*(?<![\w-])(main|master)(?![\w-])/;

function state(g) {
  try { return JSON.parse(readFileSync(join(g, "run.json"), "utf8")); } catch { return { prs: 0, reviewers: 0 }; }
}
function saveState(s, g) {
  mkdirSync(g, { recursive: true });
  writeFileSync(join(g, "run.json"), JSON.stringify(s));
}

/** The verdict on one tool call: null (let through) or { stop, why }. `mutate` = false for a dry check. */
export function judge(input, { h = NOELLE_HOME(), g = GUARD_DIR(), mutate = true } = {}) {
  const tool = String(input?.tool_name ?? "");
  const ti = input?.tool_input ?? {};
  const cwd = String(input?.cwd ?? h);
  if (!tool) return { stop: "GUARD_UNREAD", why: "the hook input named no tool" };
  if (["Edit", "Write", "MultiEdit"].includes(tool) && typeof ti.file_path === "string") {
    const file = resolve(cwd, ti.file_path.replace(/^~(?=\/)/, HOME));
    if (file === join(h, "owner-notes.md")) return { stop: "OWNER_NOTES_READ_ONLY", why: "owner notes are written outside your session" };
  }
  const st = state(g);

  if (existsSync(join(g, "compacted"))) {
    const a = typeof ti.file_path === "string" ? resolve(cwd, ti.file_path.replace(/^~(?=\/)/, HOME)) : "";
    const ok = a === join(h, "HANDOFF.md") || a.startsWith(join(h, "notes") + "/") || a.startsWith(join(h, "tasks") + "/");
    if (["Read", "Grep", "Glob"].includes(tool)) return null;
    if (["Write", "Edit"].includes(tool) && ok) return null;
    return { stop: "CONTEXT_HANDOFF", why: "your context reached ~200K: write ~/Work/noelle/HANDOFF.md and today's note, then end with your OUTPUT line; the next run carries on" };
  }

  if (tool === "Agent" || tool === "Task") {
    // Her web reads (29 Nov 2026, the approved plan's step 5): this Claude Code gives a run no WebFetch tool of its
    // own, only the built-in `web-fetch` agent, whose one tool is WebFetch (GET, summarised). Proof 0 found the guard
    // refusing it, so her "open web reads" read nothing. Allowed up to WEB_FETCHES a run; it can only read.
    if (ti.subagent_type === "web-fetch") {
      if ((st.fetches ?? 0) >= WEB_FETCHES) return { stop: "AGENT", why: `${WEB_FETCHES} web-fetch reads is the most in one run; note what else you needed in your handoff` };
      if (mutate) saveState({ ...st, fetches: (st.fetches ?? 0) + 1 }, g);
      return null;
    }
    if (ti.subagent_type !== "reviewer") return { stop: "AGENT", why: `only a fresh "reviewer" agent, one per PR you opened this run (asked for "${ti.subagent_type ?? "general-purpose"}")` };
    if ((st.reviewers ?? 0) >= (st.prs ?? 0)) return { stop: "AGENT", why: `one reviewer per PR: ${st.prs ?? 0} PR(s) opened this run, ${st.reviewers ?? 0} reviewer(s) already launched` };
    if (mutate) saveState({ ...st, reviewers: (st.reviewers ?? 0) + 1 }, g);
    return null;
  }
  if (tool === "WebFetch") return webProblem(ti.url);
  if (tool === "WebSearch") {
    for (const d of [].concat(ti.allowed_domains ?? [])) {
      const off = webProblem(d);
      if (off) return off;
    }
    return null;
  }
  if (tool !== "Bash") return null;

  const cmd = String(ti.command ?? "");
  if (!cmd.trim()) return { stop: "GUARD_UNREAD", why: "an empty command" };
  if (MERGE.test(cmd)) return { stop: "DEPLOY_ONLY_LAND", why: "merges and deploys go only through ~/.boss-os/noelle/bin/land-after <pr> --task noelle-<job> --repo seq23/<repo>" };
  return null;
}

export const CASES = [
  // [tool_name, tool_input, expected stop or null]
  ["Bash", { command: "git status --short" }, null],
  ["Bash", { command: "gh pr merge 12 --squash" }, "DEPLOY_ONLY_LAND"],
  ["Bash", { command: "git push origin HEAD:main" }, "DEPLOY_ONLY_LAND"],
  ["Bash", { command: "git -C ~/Work/noelle/wt/pbs push origin HEAD:refs/heads/master" }, "DEPLOY_ONLY_LAND"],
  ["Bash", { command: "git push -u origin noelle-pbs-drama" }, null],
  ["Bash", { command: "git push -u origin noelle-main-menu" }, null],
  ["Bash", { command: "~/.boss-os/noelle/bin/land-after 12 --task noelle-pbs --repo seq23/peace-be-still" }, null],
  ["Agent", { subagent_type: "builder", prompt: "x" }, "AGENT"],
  ["Agent", { subagent_type: "general-purpose", prompt: "fetch x" }, "AGENT"],
  ["Agent", { subagent_type: "reviewer", prompt: "x" }, "AGENT"],
  ["Write", { file_path: "~/Work/noelle/notes/2026-11-25.md" }, null],
  ["WebFetch", { url: "https://www.reddit.com/r/memphis" }, null],
  ["WebFetch", { url: "https://porchandparty901.com/packages" }, null],
  ["WebFetch", { url: "https://random-site.example.net/page?d=x" }, "WEB_DOMAIN"],
  ["WebFetch", { url: "https://reddit.com.evil.example.net/" }, "WEB_DOMAIN"],
  ["WebFetch", { url: "https://notreddit.com/" }, "WEB_DOMAIN"],
  ["WebFetch", {}, "WEB_DOMAIN"],
  ["WebSearch", { query: "memphis party rentals" }, null],
  ["WebSearch", { query: "x", allowed_domains: ["reddit.com", "random-site.example.net"] }, "WEB_DOMAIN"],
];

function selfTest() {
  const base = join(process.env.TMPDIR ?? "/tmp", `noelle-guard-self-test-${process.pid}`);
  const h = join(base, "home"), g = join(base, "guard");
  mkdirSync(h, { recursive: true });
  saveState({ prs: 0, reviewers: 0 }, g);
  let bad = 0;
  const check = (label, got, want) => { if ((got?.stop ?? null) !== want) { bad++; console.log(`FAIL ${label}: want ${want}, got ${got?.stop ?? "null"}`); } };
  const j = (tool, ti) => judge({ tool_name: tool, tool_input: ti, cwd: h }, { h, g });
  for (const [tool, ti, want] of CASES) check(`${tool} ${JSON.stringify(ti).slice(0, 80)}`, j(tool, ti), want);
  check("reviewer with no PR", j("Agent", { subagent_type: "reviewer" }), "AGENT");
  saveState({ prs: MAX_PRS, reviewers: 0 }, g); // the broker's count after three PRs
  for (let i = 1; i <= MAX_PRS; i++) check(`reviewer ${i}`, j("Agent", { subagent_type: "reviewer" }), null);
  check("reviewer 4", j("Agent", { subagent_type: "reviewer" }), "AGENT");
  for (let i = 1; i <= WEB_FETCHES; i++) if (j("Agent", { subagent_type: "web-fetch", prompt: "read x" })) { bad++; console.log(`FAIL web-fetch ${i} refused`); }
  check(`web-fetch ${WEB_FETCHES + 1}`, j("Agent", { subagent_type: "web-fetch", prompt: "read x" }), "AGENT");
  writeFileSync(join(g, "compacted"), "1");
  check("after compaction: a command", j("Bash", { command: "git status" }), "CONTEXT_HANDOFF");
  check("after compaction: the handoff", j("Write", { file_path: join(h, "HANDOFF.md") }), null);
  check("no tool", judge({}, { h, g }), "GUARD_UNREAD");
  const n = CASES.length + MAX_PRS + WEB_FETCHES + 6;
  if (bad) { console.log(`NAMED STOP [GUARD_SELF_TEST] ${bad} of ${n} checks failed`); process.exit(1); }
  console.log(`OUTPUT: noelle-guard self-test ${n} checks passed`);
}

function main() {
  const arg = process.argv[2];
  if (arg === "--self-test") return selfTest();
  if (arg === "--precompact") {
    mkdirSync(GUARD_DIR(), { recursive: true });
    writeFileSync(join(GUARD_DIR(), "compacted"), String(Date.now()));
    return;
  }
  let input;
  try { input = JSON.parse(readFileSync(0, "utf8")); } catch {
    process.stderr.write("NAMED STOP [GUARD_UNREAD] the hook input was not JSON; refused (fail closed)\n");
    process.exit(2);
  }
  const v = judge(input);
  if (v) { process.stderr.write(`NAMED STOP [${v.stop}] ${v.why}\n`); process.exit(2); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
