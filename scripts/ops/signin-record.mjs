#!/usr/bin/env node
/**
 * `npm run signin:record -- <platform> "<what, no account names>"` — records that she signed in once on a platform
 * (her words 5 Dec 2026: "hopefully u only need my sign in once"). Run by whoever watched her sign in (the coordinator,
 * a helper in her Chrome) right after it happens. It adds the row to src/shared/boss/growth/signIns.json on a branch,
 * opens the PR and lands it on green (`land-after`), so channelLock.mjs refuses any second sign-in ask for that platform
 * (NAMED STOP [SIGNIN_ASKED_TWICE]). Platform names only: the repo is public.
 * Exit 0 recorded or already recorded (said so) · 2 bad input · 3 could not record (git, gh or land refused).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const FILE = "src/shared/boss/growth/signIns.json";
const PRIVATE = /@|\b(gmail|cryptoclearr|password|code)\b/i;

/** The new file text, or null when the platform is already there. Pure. */
export function withSignIn(text, { platform, what, date }) {
  const d = JSON.parse(text);
  const key = String(platform).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9 .-]{1,40}$/.test(key)) throw new Error(`platform "${platform}" is not a plain platform name`);
  if (PRIVATE.test(String(what))) throw new Error("the description names an account, address or secret: platform words only (public repo)");
  if (d.signedIn.some((r) => r.platform === key)) return null;
  d.signedIn.push({ platform: key, what: String(what).trim(), date });
  return JSON.stringify(d, null, 2) + "\n";
}

/** What `land-after` needs for this record. It refuses any landing with no expert, buyer and lawyer read (READS_MISSING). Pure. */
export function landArgs(pr, platform) {
  const reads = `expert: one data row for ${platform}, written and checked by signin-record.mjs, no code changed | buyer: no customer sees this record, nothing on any product changes | lawyer: n/a — a platform name only, the script refuses account names and addresses`;
  return [String(pr), `--reads=${reads}`, "--task", `signin-${platform.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`];
}

const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

async function main() {
  const [platform, what] = process.argv.slice(2);
  if (!platform || !what) { console.error('usage: npm run signin:record -- <platform> "<what she signed into, no account names>"'); process.exit(2); }
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  const wt = path.join(path.dirname(repo), `.wt-signin-${platform.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`);
  const branch = `chore/signin-${platform.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${date}`;
  try {
    sh("git", ["fetch", "-q", "origin", "main"], repo);
    const next = withSignIn(sh("git", ["show", `origin/main:${FILE}`], repo), { platform, what, date });
    if (!next) { console.log(`SIGNIN_ALREADY ${platform}: already recorded; nothing to do`); return; }
    sh("git", ["worktree", "add", "-q", wt, "-b", branch, "origin/main"], repo);
    writeFileSync(path.join(wt, FILE), next);
    sh("git", ["add", FILE], wt);
    sh("git", ["commit", "-q", "-m", `Sign-ins: ${platform} recorded (she signed in once, ${date})`], wt);
    // The pre-push typecheck needs dependencies: borrow the main checkout's for the push, then remove the link.
    sh("ln", ["-sfn", path.join(repo, "node_modules"), path.join(wt, "node_modules")], wt);
    try { sh("git", ["push", "-q", "-u", "origin", branch], wt); } finally { sh("rm", ["-f", path.join(wt, "node_modules")], wt); }
    const body = [`She signed in once on ${platform} (${date}). Recorded so no agent asks her again (SIGNIN_ASKED_TWICE).`, "", "## Self-review",
      `- Row added: \`git diff origin/main -- ${FILE}\` → one new signedIn row for ${platform}`, "", "## Mutation proof", "- n/a — one data row read by channelLock.mjs, whose tests cover the refusal", "",
      "Forms: none — no form changes", "", "Review class: none — a record of a sign-in, no account data", "", `Outcome: the ${platform} sign-in row is on main, so no agent asks her to sign in there again — check: gh api repos/seq23/boss-os/contents/${FILE} --jq .content | base64 -d | grep -c '"platform": "${platform}"' — expect: >= 1 — by: same day`, "", "## Not built", "- Nothing cut."].join("\n");
    const url = sh("gh", ["pr", "create", "--head", branch, "--title", `Sign-ins: ${platform}`, "--body", body], wt);
    const pr = url.match(/\/pull\/(\d+)/)?.[1];
    sh("land-after", landArgs(pr, platform), repo);
    console.log(`SIGNIN_RECORDED ${platform}: PR #${pr} landing (${url})`);
  } catch (e) {
    console.error(`NAMED STOP [SIGNIN_NOT_RECORDED] ${platform}: ${String(e.stderr || e.message).trim().split("\n").slice(-1)[0]}`);
    process.exit(3);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
