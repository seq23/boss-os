#!/bin/bash
# The week's Ahrefs Site Audit reports, read, fixed at source, and opened as pull requests.
#
# DANIELLE'S DUTY, EXECUTED. `duty_site_audit_repair` in Boss OS names `emp_repo` as the owner and
# names this script as its executor; `validate:duty-delivery` fails the build if the two stop
# agreeing, and `validate:audit-fixer` fails it if this script stops honouring the off-limits list
# or acquires a merge.
#
# WHY THIS CANNOT BE AN AGENT IN THE CLOUD — three reasons, any one sufficient:
#   · It reads the CONTENTS of her personal Gmail. The Claude Code runner strips every credential
#     matching KEY|TOKEN|SECRET|PASSCODE, deliberately, so a cloud agent cannot reach her mail.
#   · It needs working copies of her repositories, git and gh. A Worker has none of those.
#   · The fix has to be proven by each repository's OWN validators before a PR is opened, which
#     means actually running them.
#
# THURSDAY 06:00 CENTRAL, AND THE HOUR IS DERIVED RATHER THAN CHOSEN. Every Site Audit mail in the
# mailbox was timed: Thu 27 Aug 02:20–02:31 UTC, Thu 3 Sep 01:07–03:58, Thu 10 Sep 01:07–02:42.
# Ahrefs recrawls the account weekly and delivers overnight into Thursday UTC — Wednesday evening in
# her zone. 06:00 America/Chicago is 11:00 UTC, seven hours after the latest report ever observed.
# Running before the batch lands would grade last week's crawl and open PRs for findings already
# fixed, which is how an automated fixer teaches its owner to stop reading it.
#
# IT LANDS NOTHING; IT LEAVES EVERY FIX READY FOR THE HAND READ (13 Dec 2026). It landed its own fixes through
# ~/bin/land from 16 Oct until land began to ask for the expert's, buyer's and lawyer's read (11 Dec 2026), which
# only the person landing a PR can give. After the pass every `fixed_pr` row goes through `site-audit-lib.mjs prs`:
# `timeout 1800 gh pr checks <pr> --watch --fail-fast`, then land's own read-only `~/bin/land --check <pr>`. Green
# and complete is `waiting_hand_read`, named in the report and the verdict; anything else is the next pass's work.
# No merge, workflow dispatch or deploy lives here — `validate:audit-fixer` fails the build if one appears. Client
# repos are never branched at all (repoPolicy.mjs).
#
# WHY THE 15 AND 16 OCT PASSES FIXED NOTHING, AND WHAT CHANGED. projects=24 fixed=0 surfaced=10,
# then projects=10 fixed=0 surfaced=9 off_limits=1. Every finding was surfaced because (a) the mail
# carries no URLs and she cannot log into Ahrefs — now `site-crawl.py crawl` supplies them from her
# own crawl of the live site; (b) a dirty working tree was refused — now `audit-worktree.sh` cuts a
# fresh worktree off origin and never touches the owner's checkout; (c) LGCV was off limits as
# "under active heavy change" — removed, collisions are caught as IN_FLIGHT instead; (d) a crawl
# failure stopped at "check robots/DNS/origin" — now `site-crawl.py probe` checks from outside, and
# out-of-credits crawls are AHREFS_CRAWL_CREDITS rows, not site defects.
#
# RULE 0: this script may not exit 0 having done nothing. Either it read the audits and reported, or
# it exits non-zero with a NAMED reason. A quiet week is a report of one row saying so, never silence.
# And a pass that surfaced fixable defects with fixed=0, or opened a PR that is not ready, exits RED
# with each reason named (`site-audit-lib.mjs verdict`, exit 12).

set -uo pipefail

# Each function is parsed whole before the last-line main call, so updating the source during
# a running pass cannot shift the bytes being executed.
write_retry_after() {
  # Resolve at write time so an overnight reset cannot be mistaken for a past reset.
  node -e '
      const fs = require("node:fs");
      const [file, time] = process.argv.slice(1);
      const now = Date.now(); const at = new Date(now);
      const m = /^(\d{1,2})(?::(\d{2}))? ?([AP]M)$/i.exec(time);
      let epoch = Math.floor(now / 1000) + 1800, label = "no reset time given";
      if (m && +m[1] >= 1 && +m[1] <= 12 && +(m[2] ?? 0) < 60) {
        at.setHours(+m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0), +(m[2] ?? 0), 0, 0);
        if (at.getTime() <= now) at.setDate(at.getDate() + 1);
        epoch = Math.floor(at.getTime() / 1000); label = time;
      }
      fs.writeFileSync(file, `${epoch} ${label}\n`);
    ' "$HOME/.boss-os/search-readiness/retry-after" "$1"
}

main() {

REPO="${BOSS_OS_REPO:-$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)}"  # the checkout this script lives in, symlinks followed (launchd: the runtime)
PROMPT_FILE="${AHREFS_AUDIT_PROMPT:-${BOSS_DUTY_PROMPT_FILE:-$REPO/scripts/ops/ahrefs-audit-fix-prompt.md}}"
OUT_DIR="${BOSS_OS_SITE_AUDIT_DIR:-$HOME/.boss-os/site-audit}"
# A SCOPED PASS OWNS ITS REPO, NOT THE MACHINE (25 Oct 2026). search-readiness-fix.sh runs up to three
# repos at once, so a scoped pass gets its own findings file (and, below, its own lock): two passes
# writing one findings.json would land and report each other's rows. Exported so the reporter reads
# the same file. An unscoped run (the weekly Ahrefs pass) keeps the one shared path and global lock.
if [ -n "${SR_SCOPE_REPO:-}" ]; then
  OUT_DIR="$OUT_DIR/sr-$SR_SCOPE_REPO"
fi
export BOSS_OS_SITE_AUDIT_DIR="$OUT_DIR"

# THE MODEL IS NAMED, AND IT MATCHES THE DUTY ROW. Since 3 Nov 2026 it is the BRAIN step's model (the
# mail digest), handed to ai-run as AI_RUN_CLAUDE_MODEL; the repair itself runs on Codex's default.
#
# `claude -p` with no --model runs whatever the default is, so the model is always named. It was
# Sonnet; the owner's rule since 6 Oct 2026 is Opus for every agent (Haiku and Sonnet stay out), and
# this job is judgement over somebody else's repository. `validate:duty-delivery` and
# `validate:audit-fixer` assert this string equals the duty row's (migration 0287).
MODEL="${AHREFS_AUDIT_MODEL:-claude-opus-5}"
# THE TURN LIMIT REACHES THE WORKER (9 Nov 2026). This was set and never passed (shellcheck SC2034),
# so a pass ran on the engine's own default and stopped part way, leaving half-finished drafts. It is
# handed to ai-run as AI_RUN_CLAUDE_ARGS (the mailbox-sweep.sh form), which reaches `claude -p` both
# when the worker runs on Claude and when a Codex limit hands the run to Claude (ai-run re-runs itself
# with the environment kept). `codex exec` (0.163) has no turn or step limit flag: a Codex pass runs
# until the model ends its turn, and the nearest equivalent is what already follows a cut-short pass:
# salvage as a draft PR, finished first by the next pass (own-open). tests/auditFixerMaxTurns.test.ts.
MAX_TURNS="${AHREFS_AUDIT_MAX_TURNS:-250}"
LOG_DIR="$HOME/Library/Logs/ahrefs-audit-fix"
LOCK="$LOG_DIR/.lock${SR_SCOPE_REPO:+-sr-$SR_SCOPE_REPO}.flock"
RUN_LOG="$LOG_DIR/$(date +%Y-%m-%d-%H%M%S)-$$.log"

mkdir -p "$LOG_DIR" "$OUT_DIR"
say() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$RUN_LOG"; }

# THE SENTINEL MUST BE A RESULT, NOT THE PROMPT'S OWN TEMPLATE (28 Oct 2026). `codex exec` echoes the
# prompt it was given into the run log, and the prompt carries the completion sentinel as a template
# with literal `<n>` placeholders so the model knows the shape to fill in. A loose `grep -q
# "AHREFS-AUDIT-COMPLETE:"` matches that echo before the model ever runs, so a pass that did nothing
# (hit its usage limit in the first second) was judged as a finished one and sent on to land a
# findings file that was never written. Real numbers only.
has_sentinel() { grep -qE 'AHREFS-AUDIT-COMPLETE: projects=[0-9]' "$1"; }
# A SPENT AI ALLOWANCE IS "RETRY LATER", NOT "NOTHING LEFT TO TRY" (28 Oct 2026). Same message either
# runner prints when its usage is gone for the day.
usage_exhausted() { grep -qiE "usage limit|limit reached|out of (extra )?usage|rate.?limit|credit balance" "$1"; }

# Two runs in the same minute shared a log file once and the second inherited the first's sentinel.
# Seconds and pid in the name.
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/flock.sh"  # one run at a time, held by the kernel (lib/flock.sh)
LOCK_RC=0; hold_lock "$LOCK" || LOCK_RC=$?
case $LOCK_RC in
  0) ;;
  1) say "NAMED STOP [ALREADY_RUNNING] another run holds $LOCK"; exit 0 ;;
  *) say "NAMED STOP [LOCK_FAILED] cannot lock $LOCK"; exit 3 ;;
esac

# THE ENGINE IS ~/bin/ai-run IN THE ROLE src/shared/boss/aiRoles.mjs NAMES (owner, 3 Nov 2026: Codex
# is the worker, Claude the brain). Missing → a named stop the next run retries (exit 13).
AI_RUN="${AI_RUN_BIN:-$HOME/bin/ai-run}"
# A ROUTINE CALLER (model plan draft 3, part A): scheduled, so a Codex limit waits for its reset instead of taking
# her plan's other seats. search-readiness-fix.sh runs through this script too. A by-hand run may set 0.
export AI_RUN_ROUTINE="${AI_RUN_ROUTINE:-1}"
[ -x "$AI_RUN" ] || { say "NAMED STOP [AI_RUN_MISSING] $AI_RUN is not installed (seq-bin); the next run retries."; exit 13; }
[ -f "$PROMPT_FILE" ] || { say "NAMED STOP [NO_PROMPT_FILE] $PROMPT_FILE"; exit 5; }
command -v gh >/dev/null 2>&1 || { say "NAMED STOP [NO_GH_CLI] a fix that cannot open a PR is a fix nobody sees."; exit 6; }
# OFFLINE IS NOT LOGGED OUT (25 Oct 2026). `gh auth status` fails the same way for both, and an
# outage once turned every pass of a run into "GH_NOT_AUTHENTICATED". lib/net-wait.sh asks whether
# api.github.com answers at all: no answer waits (bounded, ~2 h, said in the log); an answer with gh
# still failing is the login stop. Exit 13 = the network, so the runner resumes rather than gives up.
# shellcheck source=lib/net-wait.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/net-wait.sh"  # symlinks followed, as line 120 (launchd runs ~/bin/ahrefs-audit-fix.sh, a symlink)
gh_ready; GH_RC=$?
[ "$GH_RC" -eq 0 ] || exit "$GH_RC"

# WHICH ENGINE DOES WHAT (owner, 3 Nov 2026), read from src/shared/boss/aiRoles.mjs — no choice here:
#   site_audit.repair      the pass itself (crawl, edit, validate, PRs)            → worker (Codex)
#   site_audit.mail_digest reading the week's Ahrefs mail (claude.ai Gmail connector,
#                          which Codex cannot reach), read-only, writing a digest  → brain (Claude)
#                          ONLY while personal Gmail has no read-only grant: with one, the free reader
#                          writes the digest (scripts/ops/ahrefs-digest.mjs) and this role is not used.
# THE REPAIR WALKS HER MODEL PLAN'S WORKER CHAIN (her yes 4 Dec 2026, draft 3; the chain and its order live in
# ~/bin/ai-run): Codex → Antigravity Gemini → Antigravity Claude → Claude on her plan. It is routine work
# (AI_RUN_ROUTINE=1): with Codex back within a day and both Antigravity lanes spent, it waits for Codex rather
# than use Claude. The capped Claude API credit is NOT used here (AI_RUN_NO_CREDIT=1). When every lane is out,
# ai-run ends on one named stop and this pass exits 13 (retried), never 0: see THE CHAIN'S LAST WORD below.
# The mail digest stays on Claude alone (AI_RUN_NO_CREDIT=1 keeps a brain run Claude-only): only Claude reaches
# the claude.ai Gmail connector, and a lane without it could only write an empty digest.
role_of() { node "$REPO/scripts/ops/lib/ai-run.mjs" role "$1"; }
REPAIR_ROLE="$(role_of site_audit.repair)" || { say "NAMED STOP [NO_AI_ROLE] site_audit.repair"; exit 11; }
DIGEST_ROLE="$(role_of site_audit.mail_digest)" || { say "NAMED STOP [NO_AI_ROLE] site_audit.mail_digest"; exit 11; }

# ─── THE OFF-LIMITS REPOSITORY, READ FROM THE ONE LIST ──────────────────────
#
# NOT HARDCODED HERE. `src/shared/boss/siteAudit/repoPolicy.mjs` is the single source, and the
# ingest endpoint reads the same file — so the rule cannot be true in one place and stale in the
# other, which is this repository's most-named defect. Printed into the run log so the constraint
# the run actually operated under is visible after the fact rather than assumed.
NO_AUTO_FIX="$(node -e 'import("'"$REPO"'/src/shared/boss/siteAudit/repoPolicy.mjs").then(m=>console.log(m.NO_AUTO_FIX_REPOS.join(" ")))' 2>/dev/null)"
[ -n "$NO_AUTO_FIX" ] || { say "NAMED STOP [NO_POLICY] could not read the off-limits list; refusing to run without it."; exit 11; }
say "off limits to the fixer: $NO_AUTO_FIX"
# Parked repos (the personal brain's Repo categories "Parked …" lines), read by the one parser.
say "parked (off limits too): $(node -e 'import("'"$REPO"'/scripts/ops/lib/repo-categories.mjs").then(m=>{const p=m.parkedRepos();console.log(p.problem?`none read (${p.problem})`:p.parked.join(" ")||"none")})' 2>/dev/null)"

# THE PREVIOUS FILE IS REMOVED BEFORE THE RUN, NOT AFTER.
#
# `ahrefs-audit-report.mjs` refuses a findings file older than the run, which is the backstop.
# Deleting it here is the belt: a run that crashes halfway cannot leave last week's findings looking
# like this week's, and "nothing was written" is then unambiguous on disk as well as in the reporter.
rm -f "$OUT_DIR/findings.json" "$OUT_DIR/scope.json"

# THE WORKER'S OWN SCRATCH FOLDER (27 Nov 2026). The prompt sent crawls to /tmp, which is outside the worker's
# folders, so every jq, grep, rg and head on its own crawl files was refused (24-25 Nov: 20+ refusals, six
# PERMISSION_DENIED stops, nothing landed). Its scratch is $OUT_DIR/tmp, inside the pass's own folder, emptied
# here so one pass never reads another's crawl. The prompt names it as `~/…` (the form the list matches) and,
# for `git show --output=`, whose `~` the shell never expands, by its full path.
SR_TMP="$OUT_DIR/tmp"
rm -rf "${OUT_DIR:?}/tmp" && mkdir "$SR_TMP" && chmod 700 "$SR_TMP" || { say "NAMED STOP [NO_SCRATCH] could not empty and make $SR_TMP"; exit 8; }
SR_TMP_TILDE="$SR_TMP"
case "$SR_TMP" in "$HOME"/*) SR_TMP_TILDE="~${SR_TMP#"$HOME"}";; esac

# A QUEUE PASS'S EVIDENCE IS WRITTEN BEFORE IT STARTS (26 Oct 2026). It reads no mailbox, so what it
# looked at is the queue and the briefs it was handed. The reporter sends this snapshot as `searched`
# (evidence.mjs `queueEvidence`), so the evidence never depends on how the model worded its own.
if [ -n "${SR_SCOPE_REPO:-}" ]; then
  node "$REPO/scripts/ops/site-audit-lib.mjs" scope "$SR_SCOPE_REPO" "${SR_SCOPE_BRIEFS:-}" > "$OUT_DIR/scope.json" 2>>"$RUN_LOG" \
    || say "NAMED STOP [NO_SCOPE_SNAPSHOT] the queue could not be read before the pass; the reporter will read it again."
fi

say "=== ahrefs audit pass starting (repair on ai-run --role $REPAIR_ROLE) ==="
cd "$HOME" || { say "NAMED STOP [NO_HOME]"; exit 8; }

# THE PROMPT'S PATHS FOLLOW $REPO. It names ~/GitHub/boss-os/scripts/ops/… for the crawler, the
# worktree helper and the IN_FLIGHT check; on 16 Oct the owner's checkout there was on a docs branch
# without those scripts, so the run would have called files that did not exist. Rewritten to the
# checkout this runner was started from, which is the one that has them.
PROMPT_TEXT="$(sed "s#~/GitHub/boss-os#$REPO#g" "$PROMPT_FILE" | sed "s#~/.boss-os/site-audit/findings.json#$OUT_DIR/findings.json#g" | sed -e "s#<scratch-abs>#$SR_TMP#g" -e "s#<scratch>#$SR_TMP_TILDE#g")"
# ─── ONE REPO OF THE SEARCH READINESS QUEUE, WHEN THE DAILY QUEUE RUN ASKS (25 Oct 2026) ─────────
# scripts/ops/search-readiness-fix.sh works the whole queue one repository at a time so no single
# pass runs out of turns half way through 242 briefs. SR_SCOPE_REPO narrows THIS pass to section 1b,
# that repo's briefs only; everything else in the prompt (off-limits list, worktrees, validators,
# land) still applies. Protected briefs are skipped here: they are fixed only on their own.
if [ -n "${SR_SCOPE_REPO:-}" ]; then
  SCOPE_IDS_NOTE=""
  [ -n "${SR_SCOPE_BRIEFS:-}" ] && SCOPE_IDS_NOTE=" (only the ids this pass was handed; the rest of this repo's briefs go to the next pass)"
  PROMPT_TEXT="$PROMPT_TEXT

## THIS PASS IS SCOPED (daily Search Readiness queue run)

Work ONLY section 1b, and ONLY the briefs in YOUR PASS PACKET below: code read them from
~/.boss-os/search-readiness/fix-queue.json for \`repo\` \`$SR_SCOPE_REPO\`$SCOPE_IDS_NOTE, mapped each domain to its
repository and listed the repo's open work, so you start at the fix. Do not read the Ahrefs mail this pass. Fix EVERY such brief that is not
\`protected\` — batch them into as few PRs as the repo's own validators allow, and get each green.
Skip any brief with \`protected\` set; record it as off_limits with the reason (it is fixed only on its own pass). Record every brief in
findings.json as section 1b says. Open the PR and get it green before you finish, so nothing is lost. End with the usual completion sentinel."
  # THE PASS PACKET (27 Nov 2026, ahrefs-code-tools): the queue read, repo-for and the open-work read are
  # code, made here, instead of the model's first turns (site-audit-lib.mjs passPacket). A queue that
  # cannot be read stops the pass (a queue pass never runs without its briefs); open work GitHub would
  # not give is said as UNREAD in the packet, and the model checks in-flight itself.
  PACKET="$(node "$REPO/scripts/ops/site-audit-lib.mjs" packet "$SR_SCOPE_REPO" "${SR_SCOPE_BRIEFS:-}" 2>>"$RUN_LOG")"
  PACKET_RC=$?
  if [ "$PACKET_RC" -ne 0 ] || ! printf '%s\n' "$PACKET" | grep -q '^## YOUR PASS PACKET'; then
    say "$(printf '%s\n' "$PACKET" | grep -m1 'NAMED STOP' || echo "NAMED STOP [NO_PASS_PACKET] site-audit-lib.mjs packet exited $PACKET_RC without a packet")"
    exit 11
  fi
  PROMPT_TEXT="$PROMPT_TEXT

$PACKET"
  say "scoped pass: Search Readiness queue, repo $SR_SCOPE_REPO ($(printf '%s\n' "$PACKET" | sed -n 's/^BRIEFS (\([0-9]*\),.*/\1/p') briefs in the packet)"
  # OUR OWN OPEN PRs GO FIRST (9 Nov 2026). A draft left at a turn limit, or a green PR main has moved
  # past, used to be recorded in_flight by every later pass and skipped: the draft waited on the next
  # pass and the next pass waited on the draft (p-n-p #179, LGG #161/#166, LGCV #272, 4-6 days). The
  # runner lists them deterministically and hands them to the worker ahead of the new briefs.
  OWN_OPEN="$(node "$REPO/scripts/ops/site-audit-lib.mjs" own-open "$SR_SCOPE_REPO" 2>>"$RUN_LOG")" \
    || say "NOTE: could not list $SR_SCOPE_REPO's own open PRs ($OWN_OPEN); the pass runs on its briefs alone."
  if printf '%s\n' "$OWN_OPEN" | grep -q '^OWN_OPEN '; then
    say "own open PRs handed to the worker first: $(printf '%s\n' "$OWN_OPEN" | grep -c '^OWN_OPEN ')"
    PROMPT_TEXT="## FIRST: FINISH YOUR OWN OPEN PULL REQUESTS (before any new brief)

An earlier pass of yours left these open in $SR_SCOPE_REPO:
$(printf '%s\n' "$OWN_OPEN" | grep '^OWN_OPEN ' | sed 's/^OWN_OPEN /- /')

For EACH, before anything else: cut your worktree as usual, then \`git fetch origin <its branch> &&
git reset --hard origin/<its branch>\` inside \$WT, merge origin/main BY HAND (resolve every conflict
yourself; never a union script), review the diff, keep only correct at-source fixes, finish what is
half done, run the repo's validators until green, push to THAT branch, \`gh pr ready <pr>\`, and
record every brief it covers as \`fixed_pr\` with that PR's \`pr_url\` so the runner reads where it stands. On a
client_approval site a new post goes to the site's approval queue; fixes land (section client_draft). Never record
\`in_flight\` against one of these PRs, and never open a second PR for the same briefs. If one is
genuinely superseded (its fix is already on main), close it with a one-line reason instead.

$PROMPT_TEXT"
  fi
  # FINISHED WORK IS NOT REDONE (13 Dec 2026). A green, complete PR waits for the hand read; a push from a later
  # pass would move its head under the reader.
  if printf '%s\n' "$OWN_OPEN" | grep -q '^OWN_WAITING '; then
    say "own PRs waiting for the hand read, left alone: $(printf '%s\n' "$OWN_OPEN" | grep -c '^OWN_WAITING ')"
    PROMPT_TEXT="## ALREADY FINISHED: THESE PULL REQUESTS WAIT FOR THE HAND READ

Green and complete, from an earlier pass of yours. Do not push to, change, close or duplicate them. Record every
brief one of them covers as \`in_flight\` with that PR's \`pr_url\`:
$(printf '%s\n' "$OWN_OPEN" | grep '^OWN_WAITING ' | sed 's/^OWN_WAITING /- /')

$PROMPT_TEXT"
  fi
fi
# THE MAIL PASS: the brain reads the mail and writes the digest; the worker repairs from it.
if [ -z "${SR_SCOPE_REPO:-}" ] && { [ -z "${AHREFS_DIGEST:-}" ] || [ ! -s "$AHREFS_DIGEST" ]; }; then
  AHREFS_DIGEST="$OUT_DIR/ahrefs-digest.md"
  rm -f "$AHREFS_DIGEST"
  # THE FREE READER FIRST (27 Nov 2026, #584 Not built). scripts/ops/ahrefs-digest.mjs reads personal Gmail
  # through the direct read-only grant and each email through readWorkerSource. Exit 10 is NAMED STOP
  # [HER_ACCOUNT] (the grant is not in the vault yet) or TONI_PERSONAL_GMAIL_REJECTED (Google refused the saved
  # grant; re-run npm run gmail:grant), and ONLY then does the connector step below run.
  # Any other failure (the free reader down, its allowance spent, Gmail unread) stops the pass with no digest:
  # once the grant exists, the connector is never the fallback.
  # AHREFS_FREE_DIGEST_BIN replaces the vault run in tests (tests/ahrefsFreeDigest.test.ts).
  if [ -n "${AHREFS_FREE_DIGEST_BIN:-}" ]; then
    "$AHREFS_FREE_DIGEST_BIN" --out "$AHREFS_DIGEST" >> "$RUN_LOG" 2>&1
  else
    ( cd "$REPO" && npm run --silent vault:run -- node scripts/ops/ahrefs-digest.mjs --out "$AHREFS_DIGEST" ) >> "$RUN_LOG" 2>&1
  fi
  FREE_DIGEST_RC=$?
  if [ "$FREE_DIGEST_RC" -eq 0 ] && [ -s "$AHREFS_DIGEST" ]; then
    say "digest written by the free reader: $AHREFS_DIGEST"
  elif [ "$FREE_DIGEST_RC" -ne 10 ]; then
    rm -f "$AHREFS_DIGEST"
    say "NAMED STOP [NO_DIGEST] the free reader (rc=$FREE_DIGEST_RC) wrote no Ahrefs digest; the next run retries."
    exit 13
  else
    say "NAMED STOP [HER_ACCOUNT] no working personal Gmail read-only grant (none yet, or Google refused it: npm run gmail:grant); the Ahrefs mail is read through the connector this pass."
    # AI_RUN_SEAT=login: the Gmail connector is on the Mac's Claude login only (a plan-token run has none; ai-run THE SEAT).
    AI_RUN_SEAT=login AI_RUN_NO_CREDIT=1 AI_RUN_CLAUDE_MODEL="$MODEL" "$AI_RUN" --role "$DIGEST_ROLE" --out "$AHREFS_DIGEST" -- "Read my personal Gmail through the Gmail connector for every Ahrefs Site Audit email of the last 8 days. Run these searches and record each one: from:sa@ahrefs.com newer_than:8d in:anywhere, and from:ahrefs.com newer_than:8d in:anywhere. Ahrefs sends two kinds and both count: the weekly report, and one alert email per issue whose subject is '(Project) Issue name: N URLs' (for example '(Spry) 3XX redirect: 2 URLs'), which never contains the words Site Audit. Change nothing and fix nothing. Reply with ONLY a markdown digest. Its first line is always, even in a week with no mail, SEARCHED: mailbox=<the address you read> since=<YYYY-MM-DD> until=<YYYY-MM-DD> messages=<total emails read> queries=<each search, separated by | >. Then, for each project, the site, the crawl date, the health score if given, and every issue named with its count and severity, exactly as the mail says. If there were none, keep the SEARCHED line first and then reply with the line NO AHREFS SITE AUDIT MAIL THIS WEEK followed by every search you ran and how many emails each returned." >> "$RUN_LOG" 2>&1
    DIGEST_RC=$?
    if [ ! -s "$AHREFS_DIGEST" ]; then
      say "NAMED STOP [NO_DIGEST] the brain step (rc=$DIGEST_RC) wrote no Ahrefs digest; the next run retries."
      exit 13
    fi
    say "digest written by ai-run --role $DIGEST_ROLE: $AHREFS_DIGEST"
  fi
fi
if [ -n "${AHREFS_DIGEST:-}" ] && [ -s "$AHREFS_DIGEST" ] && [ -z "${SR_SCOPE_REPO:-}" ]; then
  PROMPT_TEXT="$PROMPT_TEXT
Do NOT read Gmail this pass. This week's Ahrefs reports are summarised in $AHREFS_DIGEST: read it in
place of the mail, find the exact URLs on each live site, and fix at source as section 1 says.
The digest's first line (SEARCHED: …) is the mail search the brain ran for you: copy it into your report's
\`searched\` (mailbox, queries as a list, since, until, messages) exactly as written. Never leave \`searched\` empty."
  say "mail pass from digest: $AHREFS_DIGEST"
fi
[[ "$MAX_TURNS" =~ ^[1-9][0-9]*$ ]] || { say "NAMED STOP [BAD_MAX_TURNS] AHREFS_AUDIT_MAX_TURNS='$MAX_TURNS' is not a positive whole number."; exit 5; }
# ONLY THE COMMANDS A PASS USES (22 Nov 2026). The Claude worker ran with every permission skipped;
# it now runs in dontAsk mode with the allow and deny lists in sr-fix-permissions.json, built from
# what the 17-21 Nov passes ran. A settings FILE, not --allowedTools: ai-run splits AI_RUN_CLAUDE_ARGS
# on spaces, and "Bash(git status:*)" has one. Codex keeps its own sandbox.
# THE FILE IS THE WHOLE LIST: `--setting-sources=` loads none of her own settings (with --cwd $HOME her
# user, project and local files would all add their allow rules: her signed-in Chrome, `wrangler r2 *`,
# any `git push`). Probed 22 Nov 2026: `wrangler r2 bucket list --help` ran without it, was refused with it.
# Her command guard rides in the file itself, as the backstop for `node` and `python3`, which are code.
# WHAT THE LIST LETS THROUGH IS PROVEN, NOT ASSUMED (27 Nov 2026): the 24-25 Nov passes were refused 28+ in-scope
# commands that a hand-built matcher called allowed. `node scripts/ops/sr-fix-permissions-probe.mjs` runs one real
# dontAsk session with these exact flags against throwaway fixtures; tests/srFixPermissions.test.ts reads its result
# and goes red when the file changes without a fresh probe.
SR_FIX_SETTINGS="$REPO/scripts/ops/sr-fix-permissions.json"
[ -s "$SR_FIX_SETTINGS" ] || { say "NAMED STOP [NO_PERMISSIONS_FILE] $SR_FIX_SETTINGS is missing; the worker never runs without its allow list."; exit 6; }
case "$SR_FIX_SETTINGS" in *[[:space:]]*) say "NAMED STOP [PERMISSIONS_PATH_SPACE] '$SR_FIX_SETTINGS' has a space, which ai-run would split."; exit 6;; esac
# A REFUSED COMMAND IS A NAMED STOP (23 Nov 2026). dontAsk refuses quietly and the model works around
# it, so the session is named and its transcript read after the pass (lib/permission-denials.mjs).
# Each refusal is logged with its command; a pass that would end 0 ends 14 instead. No transcript
# (Codex ran the pass, or Claude never started) is said, not counted as clean.
SR_FIX_SESSION="$(node -e 'console.log(crypto.randomUUID())')"
# ONLY THE TOOLS THE ALLOW LIST NAMES ARE LOADED (27 Nov 2026, ahrefs-code-tools). Every other built-in tool
# (Agent, Monitor, WebFetch, cron, worktree, notebook…) was refused by dontAsk anyway, yet its schema rode in
# every turn: measured on this exact launch, 19,943 input tokens before the prompt with all of them, 9,021
# with --tools. A pass re-reads that on each of its ~58 turns. Read from sr-fix-permissions.json, so the
# loaded tools and the allowed ones are one list.
SR_FIX_TOOLS="$(node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).permissions.allow;console.log([...new Set(a.map(r=>r.replace(/\(.*$/,"")))].filter(t=>/^[A-Z][A-Za-z]+$/.test(t)).join(","))' "$SR_FIX_SETTINGS" 2>/dev/null)"
case "$SR_FIX_TOOLS" in *Bash*) ;; *) say "NAMED STOP [NO_TOOL_LIST] could not read the worker's tools from $SR_FIX_SETTINGS (got '$SR_FIX_TOOLS')."; exit 6;; esac
AI_RUN_NO_CREDIT=1 AI_RUN_CODEX_REASONING="${AI_RUN_CODEX_REASONING:-low}" AI_RUN_AGY_GEMINI_MODEL="${AI_RUN_AGY_GEMINI_MODEL:-gemini-4-carbon-medium}" AI_RUN_AGY_WEEKLY_FLOOR="${AI_RUN_AGY_WEEKLY_FLOOR:-30}" AI_RUN_CLAUDE_ARGS="--max-turns $MAX_TURNS --session-id $SR_FIX_SESSION --tools $SR_FIX_TOOLS --permission-mode dontAsk --setting-sources= --settings $SR_FIX_SETTINGS" \
TMPDIR="$SR_TMP" "$AI_RUN" --role "$REPAIR_ROLE" --network --cwd "$HOME" --out "$RUN_LOG" -- "$PROMPT_TEXT" >> "$RUN_LOG" 2>&1
RC=$?
say "=== ai-run --role $REPAIR_ROLE exited rc=$RC ==="
DENIED=0
TRANSCRIPT="$(find "$HOME/.claude/projects" -maxdepth 2 -name "$SR_FIX_SESSION.jsonl" 2>/dev/null | head -1)"
if [ -n "$TRANSCRIPT" ]; then
  say "$(node "$REPO/scripts/ops/site-audit-lib.mjs" tokens "$TRANSCRIPT" 2>&1 | tail -1)"
  DENIALS="$(node "$REPO/scripts/ops/lib/permission-denials.mjs" "$TRANSCRIPT" 2>&1)"
  DENIED="$(printf '%s\n' "$DENIALS" | sed -n 's/^denied=\([0-9][0-9]*\)$/\1/p')"
  if [ -z "$DENIED" ]; then
    DENIED=1; say "NAMED STOP [PERMISSION_DENIED] the worker's transcript $TRANSCRIPT could not be read, so its refusals are unknown"
  elif [ "$DENIED" -gt 0 ]; then
    printf '%s\n' "$DENIALS" | grep '^DENIED ' | tee -a "$RUN_LOG"
    say "NAMED STOP [PERMISSION_DENIED] the worker was refused $DENIED command(s) (DENIED lines above); add the safe ones to scripts/ops/sr-fix-permissions.json"
  fi
else
  say "no Claude transcript for session $SR_FIX_SESSION (Codex ran the pass, or Claude never started); no refusals to read"
fi
# THE CHAIN'S LAST WORD (her model plan, 4 Dec 2026). When every lane is out, ai-run ends on ONE named stop: exit 75
# [CODEX_LIMIT] or [WAIT_FOR_CODEX_RESET] (routine work waiting for Codex), or exit 76 [CLAUDE_LIMIT] (every lane was
# tried, Claude last). Only that final stop counts: a lane that fell before another lane answered is not a spent pass.
CODEX_RESETS="" CHAIN_OUT=""
if [ "$RC" -eq 75 ] || grep -q 'NAMED STOP \[\(CODEX_LIMIT\|WAIT_FOR_CODEX_RESET\)\]' "$RUN_LOG"; then
  CODEX_LIMIT_LINE="$(grep -oE 'NAMED STOP \[(CODEX_LIMIT|WAIT_FOR_CODEX_RESET)\].*' "$RUN_LOG" | tail -1)"
  CODEX_RESETS="$(printf '%s' "$CODEX_LIMIT_LINE" | sed -nE 's/.*resets ([0-9]{1,2}:[0-9]{2} [AaPp][Mm]).*/\1/p')"
  CODEX_RESETS="${CODEX_RESETS:-unknown}"
elif [ "$RC" -eq 76 ] && CHAIN_OUT="$(grep -oE '^NAMED STOP \[CLAUDE_LIMIT\].*' "$RUN_LOG" | tail -1)" && [ -n "$CHAIN_OUT" ]; then
  CLAUDE_RESETS="$(printf '%s' "$CHAIN_OUT" | sed -nE 's/^NAMED STOP \[CLAUDE_LIMIT\] resets ([0-9]{1,2}(:[0-9]{2})? ?[AaPp][Mm])([^0-9A-Za-z].*)?$/\1/p')"
fi

SENTINEL_OK=1
if ! has_sentinel "$RUN_LOG"; then
  SENTINEL_OK=0
elif [ ! -f "$OUT_DIR/findings.json" ]; then
  SENTINEL_OK=0
  say "NAMED STOP [AUDIT_DID_NOT_COMPLETE] the sentinel printed but findings.json was never written — treating this as unfinished, not a quiet success."
fi

if [ "$SENTINEL_OK" -eq 0 ]; then
  # A SPENT AI ALLOWANCE IS RETRY-LATER, NOT "NOTHING LEFT TO TRY" (28 Oct 2026). Every runner this
  # pass could use is out of usage: salvage what ran, write when it resets, and exit 13 so the caller
  # (search-readiness-fix.sh) treats this round as blocked rather than as a round that fixed nothing.
  USAGE_EXHAUSTED=0
  # 1 Dec 2026: 33 of 33 first-round passes hit the limit without a reset time. Record the fallback
  # too, so the runner can wait instead of spending the remaining rounds.
  # The fallback grep skips ai-run's hand-off notes: a lane that fell and was followed by another is not the pass's end.
  if ! has_sentinel "$RUN_LOG" && { [ -n "${CODEX_RESETS:-}" ] || [ -n "$CHAIN_OUT" ] || usage_exhausted <(grep -v '^ai-run: lane ' "$RUN_LOG"); }; then
    USAGE_EXHAUSTED=1
    if [ -n "${CODEX_RESETS:-}" ]; then
      RETRY_AT="$CODEX_RESETS"
      say "NAMED STOP [CODEX_LIMIT] resets $CODEX_RESETS — this pass waits for the reset; the next scheduled run retries it. Not handed to Claude."
    elif [ -n "$CHAIN_OUT" ]; then
      RETRY_AT="${CLAUDE_RESETS:-}"
      say "NAMED STOP [AI_USAGE_EXHAUSTED] every lane of the model plan's worker chain is out of usage (ai-run: ${CHAIN_OUT#NAMED STOP }); the next run retries${RETRY_AT:+ at $RETRY_AT}. The Claude API credit is not used for this job."
    else
      RETRY_LINE="$(grep -o 'try again at [0-9][0-9:]* *[AaPp][Mm]' "$RUN_LOG" | tail -1)"
      RETRY_AT="${RETRY_LINE#try again at }"
      say "NAMED STOP [AI_USAGE_EXHAUSTED] every runner available to this pass is out of usage${RETRY_AT:+; it says to try again at $RETRY_AT}."
    fi
    mkdir -p "$HOME/.boss-os/search-readiness"
    write_retry_after "$RETRY_AT"
  else
    say "NAMED STOP [AUDIT_DID_NOT_COMPLETE] no sentinel in the log — the run started and never reached"
    say "  its end, so its silence is not evidence that there was nothing to fix."
  fi
  # NOTHING IT DID IS LOST (25 Oct 2026). Round 1 of the first full Search Readiness run hit its
  # turn limit with 63 files changed and none committed, and the runner moved on. Every worktree
  # this pass cut is committed, pushed and opened as a DRAFT "Salvaged:" PR, which the next scoped
  # pass for that repo continues (prompt: "Never lose finished work"). The pass start is read back
  # from RUN_LOG's own name. (The body is a function now, so edits anywhere are safe to land.)
  # A PASS THAT LOST THE NETWORK waits for it first, so its salvage can push, then exits 13: the
  # runner re-plans that chunk instead of counting it as "fixed nothing".
  NET_LOST=0
  if [ "$USAGE_EXHAUSTED" -eq 0 ] && ! net_up; then
    NET_LOST=1
    wait_for_network "saving this pass's work" || say "the network is still down; salvaging what can be saved locally"
  fi
  SINCE="$(basename "$RUN_LOG" | sed -E 's/^([0-9]{4})-([0-9]{2})-([0-9]{2})-([0-9]{6}).*/\1\2\3-\4/')"
  node "$REPO/scripts/ops/salvage-pass-worktrees.mjs" --since "$SINCE" ${SR_SCOPE_REPO:+--repo "$SR_SCOPE_REPO"} 2>&1 | tee -a "$RUN_LOG" | sed 's/^/  /'
  [ "${PIPESTATUS[0]}" -eq 0 ] || say "NAMED STOP [SALVAGE_FAILED] a worktree of this pass could not be saved; see the SALVAGE lines above."
  if [ "$USAGE_EXHAUSTED" -eq 1 ]; then
    exit 13
  fi
  if [ "$NET_LOST" -eq 1 ]; then
    say "NAMED STOP [NETWORK_LOST_MID_PASS] the pass ended because the network went away, not because the work was done; the runner re-runs it."
    exit 13
  fi
  exit 9
fi

say "sentinel: $(grep -oE 'AHREFS-AUDIT-COMPLETE: projects=[0-9].*' "$RUN_LOG" | tail -1)"
ln -sf "$RUN_LOG" "$LOG_DIR/latest.log"

# THE RUNNER CRAWLS WHAT THE ROWS CLAIM (27 Nov 2026, ahrefs-code-tools). The model used to crawl each site
# after its PR only to copy pages_crawled onto the row, then parse the file, at the most expensive turns of
# the pass. Code does it now, once per domain, for every surfaced or fixed_pr row with no crawl yet; a crawl
# that fails or reads no sitemap leaves the row uncrawled and the verdict below RED (NOT_CRAWLED).
node "$REPO/scripts/ops/site-audit-lib.mjs" finish "$OUT_DIR/findings.json" 2>&1 | tee -a "$RUN_LOG"
[ "${PIPESTATUS[0]}" -eq 0 ] || say "NAMED STOP [FINISH_FAILED] the runner's crawl step failed; rows without a crawl stay NOT_CRAWLED."

# WHERE EVERY FIX STANDS. Deterministic, not left to the model: checks to green, then land's read-only
# --check. Nothing is merged here: a green, complete PR waits for the hand read (header).
node "$REPO/scripts/ops/site-audit-lib.mjs" prs "$OUT_DIR/findings.json" 2>&1 | tee -a "$RUN_LOG" | grep '^PR ' || true

# Report even when the pass's verdict is red. Delivery and repair are separate claims; check both
# before exiting so a completed pass whose report never arrived cannot quietly succeed.
REPORT_RC=1
if [ -d "$REPO" ]; then
  (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/ahrefs-audit-report.mjs >> "$RUN_LOG" 2>&1)
  REPORT_RC=$?
  [ $REPORT_RC -eq 0 ] || say "NAMED STOP [REPORT_NOT_DELIVERED] rc=$REPORT_RC — the pass ran; Boss OS was not told. See above."
else
  say "NAMED STOP [NO_REPO] $REPO — the pass ran; Boss OS was not told."
fi

# RULE 0, THE VERDICT. Fixable defects left with fixed=0, a PR that is not ready, a row with no
# crawl behind it: RED, every reason named.
node "$REPO/scripts/ops/site-audit-lib.mjs" verdict "$OUT_DIR/findings.json" 2>&1 | tee -a "$RUN_LOG"
VERDICT_RC=${PIPESTATUS[0]}
[ $RC -ne 0 ] && exit $RC
[ $VERDICT_RC -eq 0 ] || { say "NAMED STOP [AUDIT_PASS_RED] see the AUDIT-VERDICT lines above."; exit 12; }
[ $REPORT_RC -eq 0 ] || exit "$REPORT_RC"
[ "$DENIED" -eq 0 ] || exit 14
exit 0
}

main "$@"; exit $?
