#!/bin/bash
# NOELLE, THE DIRECTOR OF GROWTH (24 Nov 2026, her words: "go - scheduled job that wakes up as a full agent";
# brief ~/Work/tasks/noelle-builds-brief.md). What wakes is full Claude Code as Noelle (scripts/ops/noelle/charter.md
# on top of the whole rules file), working in her own home ~/Work/noelle (her working directory is the run folder:
# the sandbox refuses .git/hooks and .git/config under it, which would stop every clone), with builder-level tools, the skills (read by
# path) and one fresh `reviewer` per PR she opens. Her run is SANDBOXED and LOCKED (redesign 24 Nov 2026: safety by
# taking access away): --permission-mode dontAsk --setting-sources= --settings ~/.boss-os/noelle/settings.json
# (scripts/ops/noelle-permissions.json, filled in by lib/noelle-sandbox.sh), so none of Sequoia's own settings load,
# Claude Code's OS sandbox holds every command she runs (writes only in ~/Work/noelle and her run folder, home and
# shared temp reads denied, network and WebFetch only to her own named hosts), and her GitHub writes go through the
# credentialed broker. Her guard
# (scripts/ops/noelle-guard.mjs) holds only what is judged by name: one reviewer per PR, 3 PRs, the handoff, land.
#
# launchd com.seq.boss-noelle ticks every 30 minutes, 10:00-22:59 Central (mac-window ANY holds 07:00-09:59):
#   - a call from Sequoia (her email to boss@ that passed the owner check, or her message on Noelle's Boss OS
#     page) is claimed on the next tick from 10:00 to 22:59: answered within 30 minutes (H3c). Outside that the
#     Worker has already told her "Noelle is on it at 10:00 Central";
#   - otherwise her own turn starts once every day at the day's slot (slotFor's hour and minute: 10:00-20:58; her
#     ruling 27 Dec 2026), Sunday's planning the week first, never after 21:00. A run that ends with nothing done gets ONE retry the same day (30 minutes
#     on; two hours after a usage limit), told what the last try ended on and what was refused; if that retry
#     also does nothing, or no retry fits before 21:00, Notices tells Sequoia why (her words 28 Nov 2026: "we
#     need to make sure noelles runs dont stop"). A refused tool call never ends a run: it safely did not run,
#     and the run is judged by its real output (noelle.mjs finish).
# One run at a time (the lock); 200 turns across her day's sessions (noelle.mjs plan); at ~200K context she writes her handoff and ends (her guard).
#
# Her model plan (draft 3): ai-run's brain chain, every engine walled by lib/noelle-lane.mjs; a lane that is out hands
# the same prompt to the next. Every lane out stops the run [ALL_LANES_OUT] and the next slot tries again; an owner call
# goes to the existing answer ladder (Workers AI or Gemini).
#
# RULE 0: her last line `OUTPUT: <n> done …` or `NAMED STOP [CODE]` decides (noelle.mjs finish); nothing done is
# never exit 0, except a tick that is not due (WAIT/HELD), which says why.

set -uo pipefail

main() {

REPO="${BOSS_OS_REPO:-$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)}"
NHOME="${NOELLE_HOME:-$HOME/Work/noelle}"
GUARD="$REPO/scripts/ops/noelle-guard.mjs"
# The model is chains.json's `agents` kind (Sonnet first, hostile review 18 Dec 2026), read from it here and never typed;
# NOELLE_MODEL is a one-off override for a test run.
MODEL="${NOELLE_MODEL:-$(node --input-type=module -e 'const { chainFor } = await import(process.argv[1]); console.log(chainFor("agents")[0].modelId)' "$REPO/src/shared/models/chains.mjs" 2>/dev/null)}"
[ -n "$MODEL" ] || { echo "NAMED STOP [AGENTS_MODEL_UNREADABLE] chains.json's agents kind gave no first model; Noelle does not run" >&2; exit 1; }
MAX_TURNS="${NOELLE_MAX_TURNS:-200}"
LOG_DIR="$HOME/Library/Logs/noelle"
RUNS="$HOME/.boss-os/noelle/runs"
LOCK="$LOG_DIR/.lock.flock"

mkdir -p "$LOG_DIR" "$RUNS"
DAY="${NOELLE_DAY:-$(TZ=America/Chicago date +%F)}"
NOW="${NOELLE_NOW:-$(TZ=America/Chicago date +%H:%M)}"
MARK="$RUNS/$DAY.json"
say() { echo "[$(date +%H:%M:%S)] $*" | tee -a "${RUN_LOG:-$LOG_DIR/ticks.log}"; }
# Her recipes file's content hash, or "missing" (her own how-tos, charter "Memory and receipts"). Same content = same hash,
# so a touch or an unchanged rewrite never counts as a change.
recipes_hash() { [ -f "$1" ] || { echo missing; return 0; }; shasum -a 256 < "$1" 2>/dev/null | cut -c1-64; }
step() { (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle.mjs "$@") 2>&1 | tee -a "$RUN_LOG"; return "${PIPESTATUS[0]}"; }
local_step() { node "$REPO/scripts/ops/noelle.mjs" "$@" 2>&1 | tee -a "$RUN_LOG"; return "${PIPESTATUS[0]}"; }

source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/flock.sh"
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/claude-lock.sh"
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/noelle-sandbox.sh"
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/noelle-bridge-run.sh"
LOCK_RC=0; hold_lock "$LOCK" || LOCK_RC=$?
case $LOCK_RC in
  0) ;;
  1) say "WAIT another Noelle run holds $LOCK (one run at a time)"; exit 0 ;;
  *) say "NAMED STOP [LOCK_FAILED] cannot lock $LOCK"; exit 3 ;;
esac

DUE="$(node "$REPO/scripts/ops/noelle.mjs" due "$DAY" "$NOW" "$MARK")" || { say "NAMED STOP [NOELLE_DUE_FAILED] the tick could not read today's slot"; exit 3; }
case "$DUE" in
  HELD*) say "${DUE#HELD }"; exit 0 ;;
  WAIT*|RUN*) ;;
  *) say "NAMED STOP [NOELLE_DUE_FAILED] $DUE"; exit 3 ;;
esac

# A call from Sequoia goes first: one call, one run, one reply. A failed claim never blocks the schedule.
CALL=""
if [ -z "${NOELLE_NO_CALLS:-}" ] && [ "$(node "$REPO/scripts/ops/noelle.mjs" window "$NOW")" = "OPEN" ]; then
  CLAIM="$( (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle.mjs call-claim "$RUNS") 2>&1 | tail -1)"
  case "$CLAIM" in
    CALL\ *) read -r _ SLOT WORK <<< "$CLAIM"; CALL=1; KIND=daily; TRY=1; RESUME=""; LAST_TRY=""; MARK="$WORK/mark.json" ;;
    NONE) ;;
    BUSY) say "her GitHub or container run has her: nothing starts on the Mac until it is done"; exit 0 ;;
    *) say "the call check failed (the schedule carries on): $CLAIM" ;;
  esac
fi
# HER LAUNCH DAY (task 47; her words 11 Dec 2026: "then i can just launch her when im ready"). Her one switch is her
# control on her Boss OS page (noelle_control: stopped while she is off). On the first tick inside her window after it
# reads `run`, any day, she reads the spry brain's "Noelle launch day: pull this first" list and turns every line into a
# plan item she brings to Sequoia, with one card to her (noelle-weekly.mjs launch); the mark makes it once. Off, stopped
# or unreadable: nothing is read and the tick says why. A failed launch read leaves no mark, so the next tick retries.
LAUNCH_MARK="$HOME/.boss-os/noelle/launch-read.json"
if [ ! -f "$LAUNCH_MARK" ] && [ "$(node "$REPO/scripts/ops/noelle.mjs" window "$NOW")" = "OPEN" ]; then
  LCTL="$( (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle.mjs control) 2>/dev/null | tail -1)"
  case "$LCTL" in
    "CONTROL run"*) (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle-weekly.mjs launch) 2>&1 | tee -a "$LOG_DIR/launch.log" | tail -3 | while read -r l; do say "launch day: $l"; done ;;
    *) say "launch day waits: her switch reads '${LCTL:-unread}', not run" ;;
  esac
fi
if [ -z "$CALL" ]; then
  case "$DUE" in WAIT*)
    # Nothing of hers is due: the Agent Bridge may take this tick (design 10). The Worker says NONE while it is off,
    # while a call of hers waits, or with nothing waiting for Noelle.
    [ -z "${NOELLE_NO_CALLS:-}" ] && [ "$(node "$REPO/scripts/ops/noelle.mjs" window "$NOW")" = "OPEN" ] && noelle_bridge_turn
    say "$DUE"; exit 0 ;;
  esac
  read -r _ SLOT KIND TRY RESUME LAST_TRY <<< "$DUE"
  WORK="$RUNS/$DAY-${SLOT/:/}"
fi
RUN_LOG="$LOG_DIR/$DAY-${SLOT//:/}-$$.log"
mkdir -p "$WORK"
NOELLE_RUN_ID="noelle-${WORK##*/}-$TRY"; NOELLE_TRY="$TRY"; export NOELLE_RUN_ID NOELLE_TRY

# Every end of a started run is recorded: on this Mac (the next tick reads it) and on Boss OS.
stopped() { # <code> <line> <exit>
  node "$REPO/scripts/ops/noelle.mjs" mark "$MARK" stopped "$1" "$TRY" "$WORK"
  say "$2"
  step stop "$2" "$SLOT" "$KIND" >/dev/null || say "the stop could not be recorded on Boss OS (the 22:05 watch names a day with no run)"
  [ -n "$CALL" ] && { step call-release "$WORK" "$2" || say "the call could not be released; the next claim returns it after 3 hours [CALL_RUN_LOST]"; }
  echo "OUTPUT 0 (stopped: $1)"
  exit "$3"
}

# Simone's control (29 Nov 2026, the approved plan's step 7): run, paused or stopped, and a redirect note she reads
# first. Checked BEFORE the Sunday weekly planner AND the full agent run so paused/stopped always halts both;
# unreadable is stopped (fail closed). The broker reads it again per call.
CONTROL="$( (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle.mjs control "$WORK") 2>>"$RUN_LOG" | tail -1)"
case "$CONTROL" in
  "CONTROL run"*) ;;
  "CONTROL paused"*|"CONTROL stopped"*) say "HELD Simone has Noelle ${CONTROL#CONTROL }; no run until Sequoia turns Noelle on from Noelle's page"; [ -n "$CALL" ] && step call-release "$WORK" "NAMED STOP [NOELLE_PAUSED] Simone has paused Noelle" >/dev/null; exit 0 ;;
  *) stopped NOELLE_CONTROL_UNREAD "NAMED STOP [NOELLE_CONTROL_UNREAD] Simone's control for Noelle could not be read, so she does not run (fail closed)" 6 ;;
esac

# HER WEEK (5 Dec 2026 + 8 Dec 2026 full-agent restoration): on Sundays, first run the panel-reviewed weekly
# planner (scripts/ops/noelle-weekly.mjs) to publish the week's plan to Boss OS (/noelle/plan), then fall through
# into her full Claude Code agent loop below so she executes non-stopped items autonomously under Simone.
if [ -z "$CALL" ] && [ "$KIND" = "week" ]; then
  (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle-weekly.mjs week --date "$DAY") 2>&1 | tee -a "$RUN_LOG"; WRC="${PIPESTATUS[0]}"
  if [ "$WRC" != 0 ]; then
    node "$REPO/scripts/ops/noelle.mjs" mark "$MARK" stopped WEEK_STOPPED "$TRY" "$WORK"
    exit "$WRC"
  fi
  say "=== weekly plan published; continuing into full Claude Code agent execution ==="
fi

AI_RUN="${AI_RUN_BIN:-$HOME/bin/ai-run}"
[ -x "$AI_RUN" ] || stopped AI_RUN_MISSING "NAMED STOP [AI_RUN_MISSING] $AI_RUN is not installed (seq-bin)" 13
[[ "$MAX_TURNS" =~ ^[1-9][0-9]*$ ]] || stopped BAD_MAX_TURNS "NAMED STOP [BAD_MAX_TURNS] NOELLE_MAX_TURNS='$MAX_TURNS'" 5
case "$NHOME$WORK" in *[[:space:]]*) stopped PATH_SPACE "NAMED STOP [PATH_SPACE] her home or run folder has a space, which ai-run would split" 6;; esac
ROLE="$(node "$REPO/scripts/ops/lib/ai-run.mjs" role growth.noelle)" || stopped NO_AI_ROLE "NAMED STOP [NO_AI_ROLE] growth.noelle" 11
[ "$ROLE" = "brain" ] || stopped NOT_CLAUDE "NAMED STOP [NOT_CLAUDE] growth.noelle must be the brain role (Claude), got $ROLE" 11
# Her guard proves itself before every run: a guard that lets a hard stop through means no run.
node "$GUARD" --self-test >> "$RUN_LOG" 2>&1 || stopped GUARD_BROKEN "NAMED STOP [GUARD_BROKEN] her guard's self-test failed; she does not run without it" 6

# Her sandbox, rebuilt from the repo every run, in ~/.boss-os/noelle where her run can neither write nor read it
# (lib/noelle-sandbox.sh): the settings with the sandbox block, her gitconfig, her two brokers and her guard's state.
SETTINGS="$(noelle_prepare "$REPO" "$NHOME" "$WORK" "$NOELLE_RUN_ID" ordinary 2>>"$RUN_LOG")" || stopped NO_SETTINGS "NAMED STOP [NO_SETTINGS] her sandboxed settings could not be written; $(grep -h 'NAMED STOP' "$RUN_LOG" | tail -1)" 6
# The live proof (Outcome of the #574 safety fix): what her rendered settings hold, one line in her run log.
say "$(node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")), a=s.permissions.allow, d=s.sandbox.filesystem.denyRead; console.log(`her sandbox: ${s.sandbox.network.allowedDomains.length} named hosts, WebFetch ${a.includes("WebFetch") ? "BARE (every host)" : `${a.filter((x) => x.startsWith("WebFetch(domain:")).length} named hosts`}, temp reads denied: ${["/tmp", "/private/tmp", "/private/var/folders"].every((p) => d.includes(p))}`)' "$SETTINGS" 2>&1)"
say "her git ignores node_modules: $(noelle_git_ignores_node_modules)"
CLAUDE_LOCK="$(claude_lock_args "$SETTINGS" 2>>"$RUN_LOG")" || stopped NO_PERMISSIONS_FILE "NAMED STOP [NO_PERMISSIONS_FILE] her permissions file could not be used; she never runs unlocked" 6
# No GitHub credential reaches her run (owner, 24 Nov 2026: "u do it why do u need me for any of this?"): inside her
# sandbox git and gh are logged out. She pushes and opens PRs only through noelle-tool push-branch / open-pr (the broker).
unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN

# Her broker, outside the sandbox, for this run only (the approved plan's step 4): her noelle-tool and land-after are
# clients inside the sandbox that talk to it over one Unix socket. Started from an empty environment; stopped on exit.
BROKER_SOCK="$(noelle_sock ordinary "$WORK")"
/usr/bin/env -i HOME="$HOME" USER="$USER" PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin TMPDIR="${TMPDIR:-/tmp}" \
  NOELLE_HOME="$NHOME" NOELLE_RUNS="$RUNS" NOELLE_RUN_ID="$NOELLE_RUN_ID" NOELLE_GUARD_DIR="$HOME/.boss-os/noelle/guard" \
  NOELLE_BROKER_LOG="$LOG_DIR/broker.log" NOELLE_CALL_DIR="${CALL:+$HOME/.boss-os/noelle/guard/runs/${WORK##*/}}" NOELLE_BRIDGE_RUN="" NOELLE_BROKER_KEY_FILE="$WORK/.broker-key" node "$REPO/scripts/ops/noelle-broker.mjs" serve "$BROKER_SOCK" >> "$RUN_LOG" 2>&1 &
BROKER_PID=$!
# The action log (goal 1.5): her hooks spool each tool call on this Mac; every exit sends what is waiting. A failed send is
# named in the run log (the rows stay on disk for the next run) and never changes this run's exit code.
flush_actions() { step flush-actions >/dev/null 2>&1 || say "NAMED STOP [ACTION_FLUSH_FAILED] Noelle's action-log rows could not be sent; they stay on this Mac and go with the next run"; }
trap 'noelle_end_group; kill "$BROKER_PID" 2>/dev/null; rm -f "$BROKER_SOCK" "$WORK/.broker-key"; flush_actions; release_lock' EXIT
trap 'exit 143' TERM HUP; trap 'exit 130' INT
for _ in $(seq 1 50); do [ -S "$BROKER_SOCK" ] && break; /bin/sleep 0.2; done
[ -S "$BROKER_SOCK" ] || stopped NO_BROKER "NAMED STOP [NO_BROKER] her broker did not start; she does not run without it" 6

say "=== Noelle ${CALL:+called }$KIND run, slot $SLOT, try $TRY${RESUME:+ (resume)} ==="
export NOELLE_HOME="$NHOME" NOELLE_REPO="$REPO" NOELLE_GUARD_DIR="$HOME/.boss-os/noelle/guard"
# The guard's copy of her run folder (noelle.mjs keepDir; the #707 review): her plan, prompt files, reviewer agent and
# each session's marks and logs live here, where her sandbox cannot write; nothing this script hands Claude or judges
# is read from $WORK, which she can.
KEEP="$NOELLE_GUARD_DIR/runs/${WORK##*/}"
if ! local_step persona "$WORK" "${LAST_TRY:-}"; then
  WHY="$(grep -h 'NAMED STOP' "$RUN_LOG" | tail -1)"
  case "$WHY" in
    *'[OWNER_NOTES_UNREAD]'*) stopped OWNER_NOTES_UNREAD "$WHY" 6 ;;
    *) stopped NO_PERSONA "$WHY" 6 ;;
  esac
fi

if [ -z "$CALL" ]; then
  step reads "$WORK" || stopped NO_READS "NAMED STOP [NO_READS] her reads could not be gathered; $(grep -h 'NAMED STOP' "$RUN_LOG" | tail -1)" 13
fi

# Her temp is hers (the #574 review's S2, 27 Nov 2026): her sandbox denies reads of /tmp, /private/tmp and
# /private/var/folders (other sessions' scratch, ai-run's raw outputs). Claude Code itself and ai-run get TMPDIR in her
# run folder; Claude Code's temp root (CLAUDE_CODE_TMPDIR) is her home, so her commands' $TMPDIR is
# ~/Work/noelle/claude-<uid> (seen in the locked TEST run of 27 Nov 2026). Claude Code keeps <root>/claude-<uid> to
# 44 bytes and past that falls back, silently, to the shared /tmp/claude-<uid>: that is a stop, never a quiet fallback.
NTMP="$WORK/tmp"
# Claude Code itself (outside her walls) writes its temp files here, so a link her last try planted is never followed.
[ ! -L "$NTMP" ] || stopped RUN_FILE_REFUSED "NAMED STOP [RUN_FILE_REFUSED] her run folder's tmp is a link; Claude Code's own temp files would follow it" 6
mkdir -p -m 700 "$NTMP" || stopped NO_TMPDIR "NAMED STOP [NO_TMPDIR] her run folder's tmp could not be made" 6
CC_TMP_ROOT="$NHOME/claude-$(id -u)"
[ "${#CC_TMP_ROOT}" -le 44 ] || stopped TMPDIR_TOO_LONG "NAMED STOP [TMPDIR_TOO_LONG] $CC_TMP_ROOT is ${#CC_TMP_ROOT} bytes; past 44 Claude Code puts her temp in the shared /tmp" 6

SESSION_LOG="$KEEP/session.log"
RECIPES_BEFORE="$(recipes_hash "$NHOME/plays/recipes.md")"
# HER DAY AS SHORT SESSIONS (phase 3, step 5; her yes 4 Dec 2026): her playbooks are issued their versions and her
# day planned (noelle.mjs plan: triage, the 4-week judging, the Monday review as a draft for Simone, the 3 focus
# bets, autopilot businesses whose trigger fired; a session that does not fit her turn budget is a named stop). Then
# one session at a time (noelle.mjs next): each its own session id, its own turn cap, and its own system prompt
# (her charter plus that business's playbook and version). A row whose lanes are all out stops there; combine
# judges every session and finish judges the day.
step plan "$WORK" "$MAX_TURNS" || stopped NO_PLAN "NAMED STOP [NO_PLAN] her day could not be planned; $(grep -h 'NAMED STOP' "$RUN_LOG" | tail -1)" 13
# THE AGENTS' ORDER (her ask 9 Dec 2026: "now they should have claude first , agy second and codex 3rd"): ai-run walks
# chains.json's `agents` kind, the one order Simone shares: Claude Sonnet -> Antigravity Claude Sonnet -> Antigravity Gemini
# 4 Neon -> Codex, then the free lanes, the capped Claude API last. A free lane cannot act, so it only drafts when the four seats are out (below). Each hand-off is ai-run's own logged named stop. Each engine is her walled lane (lib/noelle-lane.mjs): her locked flags and Claude's sandbox, her
# walls around agy, her Codex profile, each probed before it starts; her commands never see the API key.
LANES="$REPO/scripts/ops/lib/noelle-lane"
KICK="Do the session named at the end of your system prompt (THIS SESSION), using the owner notes, handoff, latest note and that session's playbook. Rewrite the handoff when you end."
for _ in $(seq 1 20); do
  NEXT="$(node "$REPO/scripts/ops/noelle.mjs" next "$WORK" 2>>"$RUN_LOG")"; NRC=$?
  [ "$NRC" = 1 ] && break
  [ "$NRC" = 0 ] || { say "NAMED STOP [PLAN_NEXT_FAILED] the next session could not be set up: $(echo "$NEXT" | grep 'NAMED STOP' | tail -1)"; break; }
  # Exactly "<id> <turns>" or the row stops (noelle_session_line): a line that could carry a path or a flag never runs.
  LINE="$(noelle_session_line "$NEXT")" || { say "$LINE"; break; }
  read -r SESS STURNS <<< "$LINE"
  SID="$(uuidgen | tr 'A-Z' 'a-z')" || { say "NAMED STOP [NO_SESSION_ID] uuidgen failed"; break; }
  say "=== session $SESS ($STURNS turns) ==="
  noelle_own_group env NOELLE_SETTINGS="$SETTINGS" NOELLE_CLAUDE_ARGS="$CLAUDE_LOCK --strict-mcp-config --session-id $SID --max-turns $STURNS --agents $KEEP/agents.json --append-system-prompt-file $KEEP/$SESS/persona-full.md" \
  AI_RUN_CLAUDE_BIN="$LANES/claude.mjs" AI_RUN_AGY_BIN="$LANES/agy.mjs" AI_RUN_CODEX_BIN="$LANES/codex.mjs" \
  AI_RUN_CALLER=noelle AI_RUN_MAX_RUNS=0 TMPDIR="$NTMP" CLAUDE_CODE_TMPDIR="$NHOME" ENABLE_CLAUDEAI_MCP_SERVERS=false AI_RUN_CLAUDE_MODEL="$MODEL" \
  "$AI_RUN" --role "$ROLE" --kind agents --network --cwd "$WORK" --out "$KEEP/$SESS/session.log" -- "$KICK" >> "$RUN_LOG" 2>&1
  RC=$?
  echo "$RC" > "$KEEP/$SESS/rc"
  # Her transcript: finish lists each refused call from it (DENIED lines) for the run's line and the retry.
  claude_transcript "$SID" > "$KEEP/$SESS/transcript.path"
  say "=== session $SESS (first lane Claude $MODEL) exited rc=$RC ==="
  # THE FREE DRAFT (her ask 14 Dec 2026, every job gets a free fallback): the lanes that can act are out, so ONE free
  # read writes this session's drafts and plan as text beside it, pointed at from her handoff. Nothing is done or sent;
  # the day still ends ALL_LANES_OUT.
  case "$RC" in 75|76) say "every lane that can act is out; a free model drafts this session's plan, the rest of today's sessions wait"; step free-draft "$WORK" "$SESS" || say "the free draft was not written"; break ;; esac
done
COMBINED="$(local_step combine "$WORK")" || stopped NO_COMBINE "NAMED STOP [NO_COMBINE] her sessions could not be judged together; $(grep -h 'NAMED STOP' "$RUN_LOG" | tail -1)" 13
# RECIPES_CHANGED only when her session really changed plays/recipes.md (the #622 Outcome reads recipes.log, which every
# run's latest.log would not keep): the content hash before and after, never "it ran".
RECIPES_AFTER="$(recipes_hash "$NHOME/plays/recipes.md")"
[ "$RECIPES_BEFORE" = "$RECIPES_AFTER" ] || say "RECIPES_CHANGED plays/recipes.md ${RECIPES_BEFORE:0:12} -> ${RECIPES_AFTER:0:12} ($(wc -l < "$NHOME/plays/recipes.md" 2>/dev/null | tr -d ' ') lines)" | tee -a "$LOG_DIR/recipes.log" >/dev/null
TRANSCRIPT="$KEEP/transcript.jsonl"

# Every lane out and nothing done (combine says LANES_OUT): ALL_LANES_OUT, the day's work waits for the next slot.
FINISH_MODE=""
case "$COMBINED" in *LANES_OUT*) FINISH_MODE="lanes-out" ;; esac
step finish "$WORK" "$SESSION_LOG" "$SLOT" "$KIND" "$FINISH_MODE" "$TRANSCRIPT"; FRC=$?
ln -sf "$RUN_LOG" "$LOG_DIR/latest.log"
# EVERY FINISHED RUN, ONE LINE, NEVER OVERWRITTEN (the root fix for #625's Outcome FAIL "saw 0": its check read
# latest.log, a link the next run of any kind repoints, so a healthy day could read 0). runs.log only ever grows:
# day, slot, kind, try, finish's exit code and her closing OUTPUT / NAMED STOP line (rc=0 is a run finish judged done).
printf '%s %s %s try%s rc=%s %s\n' "$DAY" "$SLOT" "$([ -n "$CALL" ] && echo call || echo "$KIND")" "$TRY" "$FRC" "$(grep -h -E '^(OUTPUT|NAMED STOP)' "$RUN_LOG" | tail -1 | tr -d '\n' | cut -c1-300)" >> "$LOG_DIR/runs.log"
[ -n "$CALL" ] && exit "$FRC"
case "$FRC" in
  0) node "$REPO/scripts/ops/noelle.mjs" mark "$MARK" "done" "" "$TRY" "$WORK"; exit 0 ;;
  6) node "$REPO/scripts/ops/noelle.mjs" mark "$MARK" stopped NO_RETRY_LEFT 2 "$WORK"; exit 6 ;;
  *) node "$REPO/scripts/ops/noelle.mjs" mark "$MARK" stopped "$([ "$FINISH_MODE" = lanes-out ] && echo ALL_LANES_OUT || echo RUN_STOPPED)" "$TRY" "$WORK"; exit "$FRC" ;;
esac
}

main "$@"; exit $?
