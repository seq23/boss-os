#!/bin/bash
# THE AI ANSWERS LOOP'S WEEKLY READ (her ask, 22 Nov 2026: "build the ai visibility loop"; weekly by her yes).
#
# `duty_ai_visibility` (migration 0377) names this script. Once a week a LOCKED Claude session reads
# OpenSEO's weekly run for each selling site in aiAnswers.mjs AI_SITES (eight since 5 Dec 2026) through the openseo plugin, and code records
# it: scripts/ops/ai-visibility-report.mjs (context, then post), src/shared/boss/growth/aiAnswers.mjs
# (the one reading of a site's week), POST /api/boss/growth/ai-week (every count recomputed there).
#
# WHY THE MAC: the OpenSEO plugin is a Claude plugin signed in on her Mac, read through ~/bin/ai-run
# (her ruling 22 Nov 2026: ai-run jobs stay on the Mac). No OpenSEO HTTP call lives in any repo code.
#
# TUESDAY 12:00 CENTRAL, CLASS LIGHT, AND THE HOUR IS DERIVED. All six OpenSEO weekly checks are set to
# Tuesday 04:00 UTC (22:00 Monday Central) and take minutes. 12:00 Central is 14 hours later (the brief
# asks for at least 6), inside the Mac's LIGHT window (10:00-21:59 Central, `npm run mac-day:check`):
# one short read-only session and two small node steps, no render, no build.
#
# MONEY: THE SESSION CAN ONLY READ. scripts/ops/ai-visibility-permissions.json is the whole permission
# list (`--setting-sources=` loads none of her own settings): ten read-only OpenSEO tools, every other
# OpenSEO tool and every file, shell and web tool denied, the claude.ai connectors switched off.
# `npm run validate:claude-runs` fails the build on any other allow entry. The session prints
# OpenSEO's credits before and after; the report refuses a run where they moved. The session's printed
# lines are read from its stream-json event stream (the transcript step), never from its last message.
#
# CODE READS, THE MODEL JUDGES (27 Nov 2026, measured: 3.5M input tokens a run, 82% of them OpenSEO's raw
# results carried turn after turn). The permissions file's one hook, scripts/ops/ai-visibility-hook.mjs, runs
# after every OpenSEO call: it keeps the raw result in $WORK/openseo.jsonl (the stash, gone with $WORK) and
# hands the session a digest of what its next step needs. The post step builds the week from the stash
# (scripts/ops/lib/ai-visibility-digest.mjs); the session prints only each site's lanes.
#
# RULE 0: this may not exit 0 having done nothing. No sentinel with a real number → NAMED STOP exit 9;
# no site read → exit 9 from the report; a money proof missing → exit 10.
# The run date and revision identify stale logs. On 8 and 12 Dec 2026, latest.log still pointed to pre-merge code.

set -uo pipefail

main() {

REPO="${BOSS_OS_REPO:-$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)}"
PROMPT_FILE="${AI_VISIBILITY_PROMPT:-$REPO/scripts/ops/ai-visibility-prompt.md}"
SETTINGS="$REPO/scripts/ops/ai-visibility-permissions.json"
# The model is named (the BRAIN step's model, as every Claude duty): a judgement over answers, not a build.
MODEL="${AI_VISIBILITY_MODEL:-claude-opus-5}"
# Seven sites × (tracker, estimate, Search Console, results and sources pages, the answers that named us) plus two whoami calls.
MAX_TURNS="${AI_VISIBILITY_MAX_TURNS:-160}"
LOG_DIR="$HOME/Library/Logs/ai-visibility"
LOCK="$LOG_DIR/.lock.flock"
RUN_LOG="$LOG_DIR/$(date +%Y-%m-%d-%H%M%S)-$$.log"
WORK="$LOG_DIR/run-$$"

mkdir -p "$LOG_DIR" "$WORK" || { echo "NAMED STOP [AI_VISIBILITY_LOG_UNWRITABLE] cannot create the run directories" >&2; exit 3; }
RUN_CODE="$(git -C "$REPO" rev-parse --short HEAD 2>/dev/null)" || RUN_CODE=unread
printf 'RUN %s code=%s\n' "$(date +%F)" "$RUN_CODE" > "$RUN_LOG" || { echo "NAMED STOP [AI_VISIBILITY_LOG_UNWRITABLE] cannot write the run log" >&2; exit 3; }
say() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$RUN_LOG"; }
# A RESULT, NOT THE PROMPT'S TEMPLATE: the prompt names the sentinel with "<number …>", never a digit.
has_sentinel() { grep -qE 'AI-VISIBILITY-COMPLETE: sites=[0-9]' "$1"; }
usage_exhausted() { grep -qiE "usage limit|limit reached|out of (extra )?usage|rate.?limit|credit balance" "$1"; }

source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/flock.sh"
LOCK_RC=0; hold_lock "$LOCK" || LOCK_RC=$?
case $LOCK_RC in
  0) ;;
  1) say "NAMED STOP [ALREADY_RUNNING] another run holds $LOCK"; exit 0 ;;
  *) say "NAMED STOP [LOCK_FAILED] cannot lock $LOCK"; exit 3 ;;
esac

# The work dir holds the session's raw event stream (OpenSEO's answer text): it never outlives the run,
# on any exit. release_lock is kept inside this trap (lib/flock.sh: a caller's own EXIT trap calls it).
trap 'rm -rf "$WORK"; release_lock' EXIT

AI_RUN="${AI_RUN_BIN:-$HOME/bin/ai-run}"
[ -x "$AI_RUN" ] || { say "NAMED STOP [AI_RUN_MISSING] $AI_RUN is not installed (seq-bin); the next run retries."; exit 13; }
[ -f "$PROMPT_FILE" ] || { say "NAMED STOP [NO_PROMPT_FILE] $PROMPT_FILE"; exit 5; }
HOOK="$REPO/scripts/ops/ai-visibility-hook.mjs"
[ -f "$HOOK" ] || { say "NAMED STOP [NO_HOOK] $HOOK is missing; the session never runs without the code that reads its results."; exit 6; }
[ -s "$SETTINGS" ] || { say "NAMED STOP [NO_PERMISSIONS_FILE] $SETTINGS is missing; the session never runs without its allow list."; exit 6; }
case "$SETTINGS" in *[[:space:]]*) say "NAMED STOP [PERMISSIONS_PATH_SPACE] '$SETTINGS' has a space, which ai-run would split."; exit 6;; esac
[[ "$MAX_TURNS" =~ ^[1-9][0-9]*$ ]] || { say "NAMED STOP [BAD_MAX_TURNS] AI_VISIBILITY_MAX_TURNS='$MAX_TURNS'"; exit 5; }
ROLE="$(node "$REPO/scripts/ops/lib/ai-run.mjs" role ai_visibility.read)" || { say "NAMED STOP [NO_AI_ROLE] ai_visibility.read"; exit 11; }
node "$REPO/scripts/validate/claude-runs-locked.mjs" --ai-visibility >> "$RUN_LOG" 2>&1 || { say "NAMED STOP [PERMISSIONS_NOT_READ_ONLY] the allow list is not the ten read tools; refusing to run."; exit 6; }

# Step 1: the context the session cannot fetch for itself (it has no file or web tools).
(cd "$REPO" && npm run --silent vault:run -- node scripts/ops/ai-visibility-report.mjs context "$WORK/context.txt" "$WORK/state.json") 2>&1 | tee -a "$RUN_LOG"
[ "${PIPESTATUS[0]}" -eq 0 ] && [ -s "$WORK/state.json" ] || { say "NAMED STOP [NO_CONTEXT] the sites' pages and lanes could not be read; the next run retries."; exit 13; }

say "=== AI answers read starting (ai-run --role $ROLE, $MODEL, ≤$MAX_TURNS turns) ==="
cd "$HOME" || { say "NAMED STOP [NO_HOME]"; exit 8; }
PROMPT_TEXT="$(cat "$PROMPT_FILE")

$(cat "$WORK/context.txt")"
: > "$WORK/openseo.jsonl"
AI_VISIBILITY_HOOK="$HOOK" AI_VISIBILITY_STASH="$WORK/openseo.jsonl" \
ENABLE_CLAUDEAI_MCP_SERVERS=false AI_RUN_CLAUDE_MODEL="$MODEL" AI_RUN_NO_CREDIT=1 \
AI_RUN_CLAUDE_ARGS="--max-turns $MAX_TURNS --permission-mode dontAsk --setting-sources= --settings $SETTINGS --output-format stream-json --verbose" \
"$AI_RUN" --role "$ROLE" --network --cwd "$HOME" --out "$WORK/session.jsonl" -- "$PROMPT_TEXT" >> "$RUN_LOG" 2>&1
RC=$?
say "=== ai-run --role $ROLE exited rc=$RC ==="

# THE SESSION'S OWN WORDS, FROM ITS EVENT STREAM (24 Nov 2026). In text mode `claude -p` prints only its
# LAST message, so the site blocks printed in earlier turns never reached this log: 0 sites read on 23 and
# 24 Nov. The stream holds every turn; this writes every assistant text block into the log, verbatim, and
# names OPENSEO_NOT_REACHED when no OpenSEO call succeeded. The raw stream dies with $WORK.
(cd "$REPO" && node scripts/ops/ai-visibility-report.mjs transcript "$WORK/session.jsonl") >> "$RUN_LOG" 2>&1
TRANSCRIPT_RC=$?

# ONLY CLAUDE CAN DO THIS READ, SO A CLAUDE-OUT DAY WAITS (her model plan, 4 Dec 2026). The openseo plugin, the
# ten-tool read-only lock and the result hook load only in a Claude session, so no other lane of the plan can take
# it; AI_RUN_NO_CREDIT=1 keeps the API credit out too (its monthly cap is not built yet). Claude out of usage — read
# from the session's own stream by the transcript step (exit 75), which also holds ai-run's own [CLAUDE_LIMIT] stop — ends
# NAMED WAIT [CLAUDE_OUT], exit 75: duty-run records nothing, so the duty stays due and tomorrow's 12:00 tick retries.
# Never 0 and never a red run. The line is echoed bare: duty-run reads `^NAMED WAIT [` from what this prints.
if ! has_sentinel "$RUN_LOG"; then
  WAIT_LINE=""
  [ "$TRANSCRIPT_RC" -eq 75 ] && WAIT_LINE="$(grep '^NAMED WAIT \[CLAUDE_OUT\]' "$RUN_LOG" | tail -1)"
  if [ -n "$WAIT_LINE" ]; then echo "$WAIT_LINE"; exit 75; fi
  if usage_exhausted "$RUN_LOG"; then say "NAMED STOP [AI_USAGE_EXHAUSTED] the reading session is out of usage; the next run retries."; echo "OUTPUT 0 sites_read"; exit 13; fi
  say "NAMED STOP [AI_VISIBILITY_DID_NOT_COMPLETE] no sentinel: the session never reached its end, so nothing it printed is a week."
  echo "OUTPUT 0 sites_read"
  exit 9
fi
say "sentinel: $(grep -oE 'AI-VISIBILITY-COMPLETE: sites=[0-9]+' "$RUN_LOG" | tail -1)"
ln -sf "$RUN_LOG" "$LOG_DIR/latest.log"

# Step 2: code reads the blocks, checks them against each site's own pages and posts the week.
# Owed: every site the context step set up for this read. A state file with no site in it is unknown, never zero.
SITES="$(node -p 'Object.keys(require(process.argv[1])).length' "$WORK/state.json" 2>/dev/null)"
[ "${SITES:-0}" -gt 0 ] || SITES=unknown
echo "OWED $SITES sites_read"
(cd "$REPO" && npm run --silent vault:run -- node scripts/ops/ai-visibility-report.mjs post "$RUN_LOG" "$WORK/state.json" "$WORK/openseo.jsonl") 2>&1 | tee -a "$RUN_LOG"
REPORT_RC=${PIPESTATUS[0]}
# Unlinked mentions, from the same stash before it goes: its failure is its own NAMED STOP, never this run's exit code.
(cd "$REPO" && npm run --silent vault:run -- node scripts/ops/ai-mentions.mjs "$WORK/openseo.jsonl") 2>&1 | tee -a "$RUN_LOG"
MENTIONS_RC=${PIPESTATUS[0]}
[ "$MENTIONS_RC" -eq 0 ] || say "NAMED STOP [AI_MENTIONS] the unlinked mentions step exited $MENTIONS_RC (see its lines above); the weekly read is unaffected and the next run retries."
rm -rf "$WORK"
[ "$REPORT_RC" -eq 0 ] || { say "NAMED STOP [AI_VISIBILITY_REPORT] rc=$REPORT_RC — see the NAMED STOP lines above."; exit "$REPORT_RC"; }

# Step 3: the monthly were-we-named record (her row z7y3hm, due 22 Dec 2026). Code only: it reads the weeks just posted
# and writes ~/Work/ai-named/<YYYY-MM>.json, once a month (a complete month is never redone). It prints no OUTPUT line
# (the report's `OUTPUT n sites_read` stays the last one duty-run reads) and its failure never changes this exit code:
# the paid reading session above must not run again for it. A failure is its own NAMED STOP in this log and an Open
# Loops row (AI_NAMED_CHECK); the next Tuesday retries.
(cd "$REPO" && npm run --silent vault:run -- node scripts/ops/ai-named-month.mjs) 2>&1 | tee -a "$RUN_LOG"
NAMED_RC=${PIPESTATUS[0]}
[ "$NAMED_RC" -eq 0 ] || say "NAMED STOP [AI_NAMED_CHECK] the monthly were-we-named step exited $NAMED_RC (see its lines above); the weekly read is unaffected and the next run retries."
exit 0
}

main "$@"; exit $?
