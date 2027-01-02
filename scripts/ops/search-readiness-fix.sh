#!/bin/bash
# The Search Readiness fix queue, worked to EMPTY — one repository at a time (owner, 25 Oct 2026).
#
# Her question: "why can't all 242 be fixed now?" Nothing stopped it but the shape: the queue was
# read once a week by Danielle's Thursday repair run, inside one pass with a turn limit across every
# repo. So this job refreshes the queue, then runs ONE scoped pass of ahrefs-audit-fix.sh per repo
# (SR_SCOPE_REPO), re-audits, and goes round again until no workable brief is left or a round fixes
# nothing. Workable = names a repo and is not on a protected page. The Spry Labs download page
# (protected) and the no_repo briefs are what may be left, and the morning line says so in words.
#
# Weekly, Tuesday 06:30 Central (07:30 until 1 Nov 2026), from Monday's 06:00 audit queue (owner, 25 Oct 2026): the schedule is the
# duty row duty_search_readiness_repair (migration 0305); launchd ticks daily and asks it. The status
# file it writes is what the next Monday email reads. By hand: bash scripts/ops/search-readiness-fix.sh
#
# UP TO THREE REPOS AT ONCE (owner via coordinator, 25 Oct 2026). One pass at a time took ~45 min
# per 10-brief chunk and ~24 chunks, about 18 hours. Different repos never collide: each pass cuts
# its own worktree in its own repo and (scoped) has its own lock and findings file in
# ahrefs-audit-fix.sh. So each round runs a worker per repo, at most SR_PARALLEL (3) at a time, and
# each worker runs that repo's chunks one after another, so one repo never has two passes at once.
# The 10-brief chunk, the per-pass PR and the land are unchanged.
#
# The whole body is a function called on the last line. Bash reads a script as it runs it; a file
# rewritten under a running copy (a pull of main mid-run) shifted the bytes under it. A function is
# parsed whole before it runs, so landing a change mid-run is safe for every copy started after this.
#
# RULE 0: it never exits 0 having done nothing it can explain. Every stop is a NAMED STOP line.
set -u
REPO="${BOSS_OS_REPO:-$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)}"  # the checkout this script lives in, symlinks followed (launchd: the runtime)
# 1 round/week by default (decided 13 Dec 2026): chips away steadily without draining a full weekly quota in one night.
MAX_ROUNDS="${SR_MAX_ROUNDS:-1}"
# Serial by default (her go 13 Dec 2026): avoids parallel Antigravity bursts when Codex is out; set SR_PARALLEL=3 to override.
PARALLEL="${SR_PARALLEL:-1}"
LOG_DIR="$HOME/Library/Logs/boss-sr-fix"
STATE_DIR="$HOME/.boss-os/search-readiness"
STATUS="$STATE_DIR/fix-status.json"
# fix-status.json: the run in progress after each round, and every finished run of the last weeks
# (nextFixStatus, audit.mjs), so the Monday email sums real numbers even when it reads mid-run.
write_status() {
  node -e '
    const [status, started, fixed, left, prot, noRepo, done, waiting] = process.argv.slice(1);
    import(process.cwd() + "/src/shared/boss/searchReadiness/audit.mjs").then(async (m) => {
      const fs = await import("node:fs");
      let prev = null; try { prev = JSON.parse(fs.readFileSync(status, "utf8")); } catch {}
      const next = m.nextFixStatus(prev, { started: +started, fixed: +fixed, left: +left, protectedLeft: +prot, noRepo: +noRepo, waiting: +waiting || 0, done: done === "1" });
      fs.writeFileSync(status, JSON.stringify(next, null, 2));
      if (next.line) console.log(next.line);
    });' "$STATUS" "$@"
}
# AN UNFINISHED RUN IS NEVER RECORDED AS DONE (25 Oct 2026, 23 Dec 2026). A network outage once ended a
# run "fixed=0 left=316" with exit 0, and nothing restarted it until a person did.
# MARK says "a run is unfinished" from the moment one starts until it reaches its end; RUN_LOCK is
# held by the live one (lib/flock.sh: the kernel lets go when the run dies, so there is no stale lock).
# The 15-minute resume job (com.seq.boss-sr-resume) is switched off by her ruling of 14 Dec 2026. A run
# waiting on AI usage or the network ends NAMED WAIT (75), so the duty stays owed, and what tries again
# is the 22:15 Central tick of its OWN night only (the next Wednesday; dutyBrief, maintenance-cadence).
MARK="$STATE_DIR/run-unfinished.json"
RUN_LOCK="$STATE_DIR/run.lock.flock"   # the old directory lock was run.lock (lib/flock.sh honours it while it lives)
AI_SINCE="$STATE_DIR/ai-room-since"   # the first night of this wait for AI room (YYYY-MM-DD)
AI_WARNED="$STATE_DIR/ai-room-warned" # the louder warning reached Boss OS, once per wait
mkdir -p "$LOG_DIR" "$STATE_DIR"
LOG="$LOG_DIR/$(date +%Y-%m-%d-%H%M%S).log"
say() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG"; }
cd "$REPO" || { say "NAMED STOP [NO_REPO] $REPO"; exit 2; }
# shellcheck source=lib/net-wait.sh
source "$REPO/scripts/ops/lib/net-wait.sh"
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib/flock.sh"  # one run at a time, held by the kernel

# One repo's chunks of this round, one pass after another (never two passes on one repo at once).
# Each pass's exit code goes to $RCS, so a pass that lost the network (13) is told apart from one
# that fixed nothing.
repo_worker() {
  local round="$1" r="$2" lines="$3" n ids rr rc pass_started chunk=0
  while read -r rr n ids; do
    [ -n "$rr" ] || continue
    [ -f "$STATE_DIR/retry-after" ] && { say "  $rr skipped: AI usage limit already hit this round"; break; }
    say "round $round: $rr ($n briefs)"
    pass_started="$(node -e 'console.log(Date.now())')"
    SR_SCOPE_REPO="$rr" SR_SCOPE_BRIEFS="$ids" bash scripts/ops/ahrefs-audit-fix.sh >> "$LOG" 2>&1 < /dev/null
    rc=$?
    # Snapshot before the next chunk replaces this repo's findings. Missing output is not a blocker proof.
    # The directory is fresh each round, and the chunk number stays short even for long brief IDs.
    chunk=$((chunk + 1))
    local snapshot="$STATE_DIR/round-rows/$r-$chunk.json"
    if ! node --input-type=module -e '
      import {readFileSync, writeFileSync, renameSync, statSync} from "node:fs";
      const [file, out, started] = process.argv.slice(1);
      let rows; try { if (statSync(file).mtimeMs >= +started) rows = JSON.parse(readFileSync(file, "utf8")).findings; } catch {}
      if (!Array.isArray(rows) || !rows.length) rows = [{disposition:"missing"}];
      writeFileSync(`${out}.tmp`, JSON.stringify(rows));
      renameSync(`${out}.tmp`, out);
    ' "$HOME/.boss-os/site-audit/sr-$rr/findings.json" "$snapshot" "$pass_started" 2>/dev/null; then
      say "NOTE [NO_ROUND_SNAPSHOT] could not write $snapshot"
    fi
    say "  $rr pass exited rc=$rc"
    echo "$rr $rc" >> "$RCS"
    [ -f "$STATE_DIR/retry-after" ] && break
  done <<< "$lines"
}

# A pass from before this runner (one global lock, $AUDIT_LOCK) may still be working some repo.
# Its repo is not recorded, so wait for it rather than risk a second pass on the same repo.
wait_for_unscoped_pass() {
  local lock="$HOME/Library/Logs/ahrefs-audit-fix/.lock.flock" waited=0
  while lock_busy "$lock"; do
    [ "$waited" -eq 0 ] && say "waiting for the pass already running to finish before starting"
    waited=1; sleep 30
  done
}

mark_field() { [ -f "$MARK" ] && sed -n "s/.*\"$1\": *\"\{0,1\}\([^\",}]*\).*/\1/p" "$MARK" | head -1; }
mark() {
  printf '{"pid": %s, "started": "%s", "reason": "%s", "reported": "%s", "log": "%s"}\n' \
    "$$" "${RUN_STARTED:-$(date +%Y-%m-%dT%H:%M:%S)}" "$1" "${REPORTED:-}" "$LOG" > "$MARK.tmp" && mv "$MARK.tmp" "$MARK"
}

# The launchd KeepAlive entry point. Cheap and local: a file test and a lock probe, nothing on the network.
resume_if_unfinished() {
  local old rc busy=0
  [ -f "$MARK" ] || { say "resume check: no unfinished Search Readiness run"; return 0; }
  lock_busy "$RUN_LOCK" || busy=$?
  case $busy in
    0) say "resume check: the run is alive (it holds the run lock); not starting a second one"; return 0 ;;
    1) ;;
    *) say "NAMED STOP [NO_RUN_LOCK] cannot read $RUN_LOCK; not resuming blind (the next check retries)"; return 0 ;;
  esac
  # THE AI ALLOWANCE RESETS AT A KNOWN TIME, NOT "NOW" (28 Oct 2026). A pass that hit its usage limit
  # wrote the reset time here; starting a run before then just hits the same limit in seconds.
  if [ -f "$STATE_DIR/retry-after" ]; then
    local retry_at retry_epoch now_epoch
    retry_at="$(cat "$STATE_DIR/retry-after")"
    retry_epoch="$(node -e '
      const fs = require("node:fs");
      const file = process.argv[1], raw = fs.readFileSync(file, "utf8").trim();
      if (/^\d{10,}(?: |$)/.test(raw)) { console.log(raw.split(" ")[0]); process.exit(); }
      const modified = fs.statSync(file).mtimeMs;
      const at = new Date(modified);
      const m = /^(\d{1,2}):(\d{2}) ([AP]M)$/i.exec(raw);
      if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] < 60) {
        at.setHours(+m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0), +m[2], 0, 0);
        if (at.getTime() <= modified) at.setDate(at.getDate() + 1);
        console.log(Math.floor(at.getTime() / 1000));
      } else console.log(Math.floor(modified / 1000) + 1800);
    ' "$STATE_DIR/retry-after")"
    now_epoch="$(date +%s)"
    if [ -n "$retry_epoch" ] && [ "$now_epoch" -lt "$retry_epoch" ]; then
      say "resume check: waiting until $retry_at (the AI allowance resets then)"
      warn_ai_room || true
      return 0
    fi
    rm -f "$STATE_DIR/retry-after"
  fi
  old="$(mark_field pid)"
  say "resume check: unfinished run found (pid ${old:-?} is gone, last state: $(mark_field reason)); resuming it"
  # Through duty-run.sh, so her pause on the employee page is honoured and D1 hears the outcome.
  bash scripts/ops/duty-run.sh search-readiness-fix.sh -- bash scripts/ops/search-readiness-fix.sh --resume
  rc=$?
  if [ -f "$MARK" ] && [ "$(mark_field pid)" = "$old" ]; then
    # The run never started (the duty is paused or removed): stop asking, say so once.
    say "NAMED STOP [RESUME_NOT_STARTED] duty-run did not start the run (rc=$rc; the duty may be paused); the unfinished mark is cleared so this does not repeat. See $LOG_DIR/../boss-duty/."
    rm -f "$MARK" "$STATE_DIR/retry-after" "$AI_SINCE" "$AI_WARNED"
  fi
  return "$rc"
}

take_run_lock() {
  local rc=0
  hold_lock "$RUN_LOCK" || rc=$?
  case $rc in
    0) ;;
    1) say "NAMED STOP [ALREADY_RUNNING] another run holds $RUN_LOCK"; exit 0 ;;
    *) say "NAMED STOP [NO_RUN_LOCK] $RUN_LOCK"; exit 3 ;;
  esac
  trap 'release_lock; [ -n "${RCS:-}" ] && rm -f "$RCS"' EXIT   # keeps hold_lock's own release
}

# Each stop is reported once across resumes. Notes use a distinct receipt so an old repair
# receipt cannot suppress the new Open Loops note after upgrading.
report_stop() {
  local code="$1" sentence="$2" receipt="$1"
  case "$code" in AI_USAGE_EXHAUSTED|NETWORK_UNREACHABLE) receipt="NOTE:$code";; esac
  if [ "${REPORTED:-}" = "$receipt" ]; then say "  (already reported: $code)"; return 0; fi
  if npm run --silent vault:run -- node scripts/ops/sr-run-stopped.mjs "$code" "$sentence" >> "$LOG" 2>&1; then
    REPORTED="$receipt"
    case "$code" in
      AI_USAGE_EXHAUSTED|NETWORK_UNREACHABLE) say "  NOTE: $code — an Open Loops row; the next Wednesday night run tries again";;
      SR_AWAITING_HOST_PUBLISH) say "  NOTE: $code — an Open Loops row for her publish, not a repair";;
      *) say "  reported to Danielle's repair desk: $code";;
    esac
  else
    say "  NAMED STOP [SR_STOP_NOT_REPORTED] Boss OS was not told about $code; the next resume tries again (see log)."
  fi
}

# SEVERAL NIGHTS OUT OF AI ROOM IS LOUDER THAN ONE (24 Dec 2026, PR 1101's gap). The first night is a
# quiet Open Loops note. From the third it is a NAMED STOP on Danielle's repair desk, reported once, and
# never worded as a usage limit, so the What's broken and Simone checks do not file it as one more wait.
# Counted by date, so nights the resume tick only waited for a far-off reset count too.
warn_ai_room() {
  local n since sentence
  [ -f "$AI_SINCE" ] || return 1
  since="$(cat "$AI_SINCE")"
  n="$(node -e 'const d=(x)=>Date.parse(x+"T00:00:00Z"); console.log(Math.round((d(process.argv[2])-d(process.argv[1]))/864e5)+1)' "$since" "$(date +%F)")"
  [ "${n:-0}" -ge 3 ] 2>/dev/null || return 1
  sentence="The Search Readiness fix is not finished: it has been waiting for the AI plans since $since ($n nights)."
  say "NAMED STOP [SR_AI_ROOM_OUT] $sentence"
  [ -f "$AI_WARNED" ] && return 0
  if npm run --silent vault:run -- node scripts/ops/sr-run-stopped.mjs SR_AI_ROOM_OUT "$sentence" >> "$LOG" 2>&1; then
    : > "$AI_WARNED"
  else
    say "  Boss OS was not told about SR_AI_ROOM_OUT; the next night tries again (see log)."
  fi
  return 0
}

# Out of AI usage, or the network stayed down past the whole wait: the run is UNFINISHED, not over.
# The mark stays and the stop is reported. Exit 0 told duty-run the week's repair had run, so nothing
# tried again for seven days; 75 with NAMED WAIT records nothing and leaves the duty due.
stop_unfinished() {
  say "NAMED STOP [$1] $2"
  mark "$1"
  report_stop "$1" "$2"
  mark "$1"
  if [ "$1" = AI_USAGE_EXHAUSTED ]; then
    [ -f "$AI_SINCE" ] || date +%F > "$AI_SINCE"
    # Recorded as a failed run (13), so it shows as broken; the mark stays and the next night still tries.
    warn_ai_room && exit 13
  fi
  case "$1" in
    AI_USAGE_EXHAUSTED|NETWORK_UNREACHABLE)
      # Unprefixed: duty-run.sh reads only a line that starts with NAMED WAIT.
      echo "NAMED WAIT [$1] the repair is not finished and nothing is recorded as done; the next Wednesday night run tries again." | tee -a "$LOG"
      exit 75;;
    *) exit 13;;
  esac
}
clear_waiting_notes() {
  local code
  # SR_AWAITING_HOST_PUBLISH too: a queue at zero means the publish happened (7 Nov 2026).
  for code in AI_USAGE_EXHAUSTED NETWORK_UNREACHABLE SR_AWAITING_HOST_PUBLISH; do
    npm run --silent vault:run -- node scripts/ops/sr-run-stopped.mjs --cleared "$code" >> "$LOG" 2>&1 || say "NOTE: could not clear $code in Open Loops (see log)"
  done
}
net_gate() {
  wait_for_network "$1" || stop_unfinished NETWORK_UNREACHABLE "api.github.com did not answer for ${SR_NET_WAIT_MAX_S:-7200}s ($1). This is the network, not the gh login; the next Wednesday night run tries again."
}

main() {
  if [ "${1:-}" = "--resume-if-unfinished" ]; then resume_if_unfinished; return $?; fi
  # A RUN THAT ALREADY ENDED WITH WORK LEFT CAN BE MARKED UNFINISHED BY HAND (28 Oct 2026), in the shape
  # --resume-if-unfinished expects. Nothing runs that by itself while the resume job is switched off.
  if [ "${1:-}" = "--rearm" ]; then
    RUN_STARTED="$(date +%Y-%m-%dT%H:%M:%S)"
    mark "rearmed"
    say "REARMED"
    return 0
  fi
  take_run_lock
  # No pass of this run has started yet, so a usage-limit note found here is an earlier run's. Left in
  # place it ended the 16 Dec 2026 run before its first pass (the note had expired on 14 Dec). If the
  # limit still holds, the first pass writes a new note within seconds and the round stops on that.
  if [ -f "$STATE_DIR/retry-after" ]; then
    say "cleared an earlier run's usage-limit note ($(cat "$STATE_DIR/retry-after"))"
    rm -f "$STATE_DIR/retry-after"
  fi
  REPORTED="$(mark_field reported)"
  [ "${1:-}" = "--resume" ] && say "resuming an unfinished run (last state: $(mark_field reason))"
  RUN_STARTED="$(date +%Y-%m-%dT%H:%M:%S)"
  mark running
  RCS="$LOG_DIR/.rcs-$$"

  audit() { net_gate "the audit"; npm run --silent sites:audit >> "$LOG" 2>&1 || say "audit pass returned non-zero (see log); planning from the queue it left"; }
  plan() { node scripts/ops/search-readiness-audit.mjs --plan 2>>"$LOG"; }
  field() { sed -n "s/.*$1=\([0-9]*\).*/\1/p"; }

  wait_for_unscoped_pass
  audit
  P="$(plan)" || { say "NAMED STOP [NO_QUEUE] the audit left no fix queue to plan from"; report_stop NO_QUEUE "the audit left no fix queue to plan from."; rm -f "$MARK" "$STATE_DIR/retry-after" "$AI_SINCE" "$AI_WARNED"; exit 3; }
  START="$(echo "$P" | grep '^QUEUE' | field workable)"
  # The queue as it was read. No QUEUE count means the queue was not read: what is owed stays unknown, never zero.
  QUEUED="$START"; START="${START:-0}"
  say "queue: $(echo "$P" | grep '^QUEUE')"
  LEFT="$START"; STALLED=0; ROUND=0; REFUSED=0; WAITING=0; WAIT_PRS=""
  for ROUND in $(seq 1 "$MAX_ROUNDS"); do
    # One pass per CHUNK (at most 10 briefs of one repo), so no pass runs out of turns before it lands.
    CHUNKS="$(echo "$P" | awk '/^CHUNK /{print $2" "$3" "$4}')"
    # The weekly briefs (outcome alarm, quality sample, fold queue) get one pass, in the first round
    # only: they are not counted as workable, so they can never stall the loop (2 Nov 2026).
    if [ "$ROUND" -eq 1 ]; then
      ONCE="$(echo "$P" | awk '/^ONCE /{print $2" "$3" "$4}')"
      [ -n "$ONCE" ] && CHUNKS="$(printf '%s\n%s' "$CHUNKS" "$ONCE" | sed '/^$/d')"
    fi
    [ -n "$CHUNKS" ] || break
    BEFORE="$LEFT"
    : > "$RCS"
    rm -rf "$STATE_DIR/round-rows"
    mkdir -p "$STATE_DIR/round-rows"
    # One worker per repo, in the plan's order (largest first, so the longest repo starts first),
    # at most $PARALLEL at a time. `jobs -rp` and a short sleep, not `wait -n`: /bin/bash on macOS
    # is 3.2, which has no `wait -n`.
    WPIDS=()
    for R in $(echo "$CHUNKS" | awk '!seen[$1]++{print $1}'); do
      [ -f "$STATE_DIR/retry-after" ] && { say "stopping round $ROUND early: AI usage limit hit"; break; }
      while [ "$(jobs -rp | wc -l | tr -d ' ')" -ge "$PARALLEL" ]; do sleep 5; done
      [ -f "$STATE_DIR/retry-after" ] && { say "stopping round $ROUND early: AI usage limit hit"; break; }
      repo_worker "$ROUND" "$R" "$(echo "$CHUNKS" | awk -v r="$R" '$1==r')" &
      WPIDS+=("$!")
    done
    [ "${#WPIDS[@]}" -gt 0 ] && wait "${WPIDS[@]}"
    NET_HIT="$(awk '$2==13' "$RCS" | wc -l | tr -d ' ')"
    # A pass that ends 14 had a command refused by its allow list (ahrefs-audit-fix.sh, 23 Nov 2026).
    REFUSED=$(( REFUSED + $(awk '$2==14' "$RCS" | wc -l | tr -d ' ') ))
    # Stop immediately on the first AI usage limit (retry-after written) instead of launching more passes or another round.
    if [ -f "$STATE_DIR/retry-after" ]; then
      RETRY_AT="$(cat "$STATE_DIR/retry-after")"
      stop_unfinished AI_USAGE_EXHAUSTED "AI usage limit hit this round (back at $RETRY_AT); stopping immediately and resuming after reset."
    fi
    audit
    P="$(plan)" || break
    LEFT="$(echo "$P" | grep '^QUEUE' | field workable)"; LEFT="${LEFT:-$BEFORE}"
    # A FINISHED FIX STAYS IN THE QUEUE UNTIL ITS PR IS LANDED (the live site still has the defect), so the briefs whose
    # PR waits for the hand read are counted and named apart from what is left to do (13 Dec 2026).
    WAIT_LINE="$(node --input-type=module -e '
      import {readdirSync,readFileSync} from "node:fs";
      import {isWaiting,waitingPrs} from "./src/shared/boss/searchReadiness/orphanPr.mjs";
      const dir=process.argv[1];
      const rows=readdirSync(dir).filter(f=>f.endsWith(".json")).flatMap(f=>JSON.parse(readFileSync(`${dir}/${f}`,"utf8")));
      console.log(`${Math.min(rows.filter(isWaiting).length,+process.argv[2])}\t${waitingPrs(rows).join(", ")}`);
    ' "$STATE_DIR/round-rows" "$LEFT")" || say "NOTE [WAITING_UNREAD] could not read which fixes wait for the hand read; the rows are in $STATE_DIR/round-rows"
    WAITING="$(printf '%s' "$WAIT_LINE" | cut -f1)"; WAITING="${WAITING:-0}"; WAIT_PRS="$(printf '%s' "$WAIT_LINE" | cut -f2-)"
    say "after round $ROUND: $LEFT workable left (was $BEFORE), $WAITING of them fixed and waiting for the hand read"
    # The run in progress is on the status file too, so a morning read mid-run says the real number.
    write_status "$START" "$(( START - LEFT ))" "$LEFT" 0 0 0 "$WAITING"
    if [ "$NET_HIT" -gt 0 ]; then
      say "round $ROUND: $NET_HIT pass(es) lost the network or hit a usage limit; that is not \"fixed nothing\", so the next round re-runs them"
      continue
    fi
    # Everything left is finished and waiting: another round has nothing to work.
    if [ "$LEFT" -ge "$BEFORE" ] || { [ "$WAITING" -gt 0 ] && [ "$WAITING" -ge "$LEFT" ]; }; then
      STALLED=1
      # WHY IT FIXED NOTHING, NAMED (7 Nov 2026): "CODE<TAB>SENTENCE" from fixedNothingCause, empty
      # for a genuine stall. Open PRs still blocking -> SR_BLOCKED_BY_OPEN_PRS; every fix merged but the
      # live host not yet republished -> SR_AWAITING_HOST_PUBLISH (her Open Loops note, never a repair);
      # a fixed PR a named gate refused -> SR_LAND_GATE_UNMET (17 and 25 Nov 2026); every fix green and
      # complete -> SR_WAITING_HAND_READ (13 Dec 2026), which is the round's work done: no stop, no repair.
      CAUSE="$(node --input-type=module -e '
        import {readdirSync,readFileSync} from "node:fs";
        import {fixedNothingCause} from "./src/shared/boss/searchReadiness/orphanPr.mjs";
        const dir=process.argv[1];
        const c=fixedNothingCause(readdirSync(dir).filter(f=>f.endsWith(".json")).flatMap(f=>JSON.parse(readFileSync(`${dir}/${f}`,"utf8"))));
        if (c.code) console.log(`${c.code}\t${c.sentence}`);
      ' "$STATE_DIR/round-rows")"
      CAUSE_CODE="$(printf '%s' "$CAUSE" | cut -f1)"; BLOCKERS="$(printf '%s' "$CAUSE" | cut -f2-)"
      if [ "$CAUSE_CODE" = SR_BLOCKED_BY_OPEN_PRS ]; then say "round $ROUND blocked by open PRs: $BLOCKERS";
      elif [ "$CAUSE_CODE" = SR_AWAITING_HOST_PUBLISH ]; then say "round $ROUND: $BLOCKERS";
      elif [ "$CAUSE_CODE" = SR_LAND_GATE_UNMET ]; then say "round $ROUND: the fixes are made but a land gate refused them: $BLOCKERS";
      elif [ "$CAUSE_CODE" = SR_WAITING_HAND_READ ]; then say "round $ROUND: the fixes are finished and wait for the hand read: $BLOCKERS";
      else say "round $ROUND fixed nothing; stopping until next Wednesday rather than spinning"; fi
      break
    fi
  done

  Q="$(echo "$P" | grep '^QUEUE')"
  PROT="$(echo "$Q" | field protected)"; NOREPO="$(echo "$Q" | field no_repo)"
  FIXED=$(( START - LEFT )); [ "$FIXED" -ge 0 ] || FIXED=0
  write_status "$START" "$FIXED" "$LEFT" "${PROT:-0}" "${NOREPO:-0}" 1 "$WAITING" | tee -a "$LOG"
  say "SR-QUEUE-COMPLETE: started=$START fixed=$FIXED left=$LEFT waiting=$WAITING protected=${PROT:-0} no_repo=${NOREPO:-0}"
  # The census line duty-run.sh reads (no line = NOTE [NO_OUTPUT_LINE], counted below the floor).
  # Owed: that queue, less the fixes built and waiting for the hand read.
  OWED=unknown
  [ -z "$QUEUED" ] || OWED=$(( START > WAITING ? START - WAITING : 0 ))
  echo "OWED $OWED search fixes" | tee -a "$LOG"
  [ "$OWED" != "0" ] || echo "NOTHING OWED because the audit's fix queue holds nothing left to build" | tee -a "$LOG"
  echo "OUTPUT $FIXED search fixes live, $WAITING waiting for the hand read" | tee -a "$LOG"
  # A REFUSED COMMAND IS NEVER A QUIET END (23 Nov 2026). The worker's allow list refused it, the
  # model worked around it, and a stalled or finished queue ended 0 with nobody told. Named, on
  # Danielle's repair desk, non-zero, whatever the queue says: the list is fixed, not waited out.
  if [ "$REFUSED" -gt 0 ]; then
    say "NAMED STOP [PERMISSION_DENIED] $REFUSED pass(es) had a command refused by scripts/ops/sr-fix-permissions.json (DENIED lines in $LOG); $LEFT workable left, $FIXED fixed of $START."
    report_stop PERMISSION_DENIED "$REFUSED pass(es) had a command refused by the worker's allow list; $LEFT workable left, $FIXED fixed of $START."
    rm -f "$MARK" "$STATE_DIR/retry-after" "$AI_SINCE" "$AI_WARNED"
    exit 14
  fi
  # RULE 0, WITH WORK LEFT: never a quiet exit 0. Named, on Danielle's repair desk, and non-zero unless
  # the queue stalled (see below). The run did reach its end, so the mark is cleared.
  if [ "$LEFT" -gt 0 ]; then
    if [ "$STALLED" -eq 1 ]; then CODE=SR_QUEUE_STALLED; WHY="round $ROUND fixed nothing"; else CODE=SR_ROUNDS_SPENT; WHY="all $MAX_ROUNDS rounds ran"; fi
    if [ "$STALLED" -eq 1 ] && [ -n "${CAUSE_CODE:-}" ]; then CODE="$CAUSE_CODE"; WHY="$BLOCKERS"; fi
    # FINISHED WORK IS NOT A STOP (13 Dec 2026): the coordinator hand-reads and lands it (the 06:25 list names every
    # waiting PR), so nothing goes on Danielle's repair desk and the run ended well.
    if [ "$CODE" = SR_WAITING_HAND_READ ]; then
      say "$WAITING of the $LEFT briefs left are fixed; their pull requests wait for the hand read: $WAIT_PRS. Nothing stalled and nothing was refused."
      rm -f "$MARK" "$STATE_DIR/retry-after" "$AI_SINCE" "$AI_WARNED"
      exit 0
    fi
    [ "$WAITING" -eq 0 ] || WHY="$WHY; $WAITING of them fixed and waiting for the hand read"
    say "NAMED STOP [$CODE] $LEFT workable briefs left ($WHY; $FIXED fixed of $START). See $LOG."
    report_stop "$CODE" "$LEFT workable briefs left ($WHY; $FIXED fixed of $START)."
    rm -f "$MARK" "$STATE_DIR/retry-after" "$AI_SINCE" "$AI_WARNED"
    # A STALLED QUEUE IS THE DUTY'S OWN END STATE, NOT A FAILED RUN (31 Oct 2026). The duty's success
    # criterion (migration 0305) is "round after round, until none is left OR A ROUND FIXES NOTHING".
    # Exiting 14 here recorded every such run as failed, so last_run_at never moved, the weekly duty
    # stayed due and re-ran EVERY morning on the same briefs (28-31 Oct, burning her AI seat), each
    # failure opened a "find why it failed" fix job, and Today said "never fired". The leftover is
    # already named above and on Danielle's repair desk (report_stop); the duty is done until Tuesday.
    # SR_ROUNDS_SPENT (every round still fixing when the rounds ran out) stays 14: that run is unfinished.
    [ "$STALLED" -eq 1 ] && exit 0
    exit 14
  fi
  clear_waiting_notes
  rm -f "$MARK" "$STATE_DIR/retry-after" "$AI_SINCE" "$AI_WARNED"
  [ "$START" -gt 0 ] || say "NAMED STOP [QUEUE_EMPTY] nothing workable in the queue today; that is a result, not a skip."
  exit 0
}

main "$@"; exit $?
