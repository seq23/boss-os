#!/bin/bash
# Run a launchd job, and tell the duty row in D1 that it happened.
#
# ─── The defect this closes, in her words ───────────────────────────────────
#
#   "I DONT CARE IF ITS LAUNCHD OR D1 - THOSE SHOULD BE LINKED ANYWAY."
#
# Monique's duties ran correctly from launchd on her Mac - capital.log shows the buyer work firing
# and emailing her - while standing_duties.last_run_at read NULL, because the D1 cron is not what
# executes them. A session read the null and told her the duties had never run. She caught it.
#
# CONFIRMED against production, 11 September 2026: ten duties carry executor = 'local_job' and only
# THREE had ever recorded a run. Those three are exactly the three whose job happens to post to an
# endpoint that hardcodes their duty id. The other seven ran for days and read as never having run.
#
# ─── Why there is no second list ────────────────────────────────────────────
#
# The obvious fix is a table of "launchd label -> duty id", and it drifts the first time anything is
# renamed - two components each keeping their own list with no link, which is this repository's
# most-produced defect.
#
# THE DUTY ROW ALREADY NAMES ITS SCRIPT, in task_input.$.local_job, and has since 0201. So this
# wrapper reports the SCRIPT NAME - which it must know anyway, because it was told to run it - and
# the server resolves that against the list that already exists. Nothing new is written down.
#
# scripts/validate/a-launchd-run-reaches-its-duty.mjs proves both directions offline: every
# duty-run.sh invocation in the installer names a real duty, and every local_job duty is named by
# exactly one invocation.
#
# ─── What it reports, and what it refuses to ────────────────────────────────
#
# ON SUCCESS: outcome=ok. The server moves last_run_at and advances next_due_at.
# ON FAILURE: outcome=failed, with the last thing the job printed. The server writes last_outcome
#   and last_failure_reason and DOES NOT touch last_run_at or next_due_at - the duty last ran when
#   it last worked, and it is still due, because the work did not happen.
#
# IT NEVER STAMPS ON SCHEDULE. A run that did not happen must still look like it did not happen;
# stamping at launch is what would have hidden the exact confusion this exists to end.
#
# RULE 0: this may not exit 0 having done nothing. If the job cannot even be started, that is a
# failure and it is reported as one.
#
#   bash scripts/ops/duty-run.sh <local_job> [--only-if-due] [--claim <mac|cloud>] -- <command...>

set -uo pipefail

REPO="${BOSS_OS_REPO:-$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)}"  # the checkout this script lives in, symlinks followed (launchd: the runtime)
LOG_DIR="$HOME/Library/Logs/boss-duty"
mkdir -p "$LOG_DIR"

LOCAL_JOB="${1:-}"
if [ -z "$LOCAL_JOB" ]; then
  echo "NAMED STOP [NO_LOCAL_JOB] usage: duty-run.sh <local_job> -- <command...>" >&2
  exit 2
fi
shift

# ─── --only-if-due: a daily tick on a duty that is not daily ────────────────
#
# WHY A DAILY TICK AT ALL. `com.seq.boss-ahrefs-audit` named ONE moment a week and, measured on
# 13 Sep 2026, had runs = 0 and "(never exited)" — the plist was written on 11 Sep at 18:06, after
# that week's Thursday window, so its first occurrence had simply not come round. Nothing was
# broken, and that is the problem: a schedule with one chance to fire looks identical whether it is
# waiting or dead, and she runs on a laptop that sleeps on battery. A machine shut down through the
# one moment loses the whole period.
#
# So such a job's calendar entry becomes DAILY and cheap, and this gate asks the duty row whether
# there is work. `next_due_at` is the only clock — no second schedule to drift. A missed day then
# costs a day rather than a month.
#
# THE FLAG COMES AFTER THE LOCAL_JOB, not before it, so `validate:launchd-duty-link` still reads the
# script name immediately following `duty-run.sh` and the launchd-to-duty link stays provable.
#
# AN UNREACHABLE BOSS OS IS A FAILURE, NEVER A SKIP. duty-due.mjs exits 10 for "not due" and
# something else for "could not tell"; conflating the two would let an outage retire the job in
# silence, which is the defect class this wrapper exists to close.
#
# ─── --claim <mac|cloud>: one errand, one runner (her decision, 16 Dec 2026) ─
#
# "Cloud first, with the Mac job kept as backup ... a per-errand claim, so the Mac and the cloud never both run
# the same errand." A duty whose Schedule row runs in the cloud AND keeps its Mac plist as backup_launchd runs
# with --claim on both sides (validate:launchd-duty-link and runner.mjs backupPairProblems insist on it). After the
# brief says it is due, duty-claim.mjs takes this due period for this runner (POST /api/boss/duties/claim):
#   - the other runner holds it, or did it → NAMED SKIP [CLAIMED_BY_<RUNNER>], exit 0, nothing recorded;
#   - the claim cannot be asked            → NAMED STOP [CLAIM_UNKNOWN], not run, exit non-zero;
#   - claimed                              → run; duty-ran.mjs carries the key so the report settles it
#                                            (ok ends the period, failed gives it back for the other runner);
#   - the job says NAMED WAIT              → the claim is given back (the period is still open).
ONLY_IF_DUE=0
CLAIM_RUNNER=""
CLAIM_KEY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --only-if-due) ONLY_IF_DUE=1; shift ;;
    --claim)
      CLAIM_RUNNER="${2:-}"
      if [ "$CLAIM_RUNNER" != "mac" ] && [ "$CLAIM_RUNNER" != "cloud" ]; then
        echo "NAMED STOP [BAD_CLAIM_RUNNER] duty-run.sh $LOCAL_JOB --claim needs mac or cloud, got \"$CLAIM_RUNNER\". Not run." >&2
        exit 2
      fi
      shift 2 ;;
    *) break ;;
  esac
done

if [ "${1:-}" = "--" ]; then shift; fi
if [ $# -eq 0 ]; then
  echo "NAMED STOP [NO_COMMAND] duty-run.sh $LOCAL_JOB was given nothing to run." >&2
  exit 2
fi

RUN_LOG="$LOG_DIR/$LOCAL_JOB-$(date +%Y-%m-%d-%H%M%S)-$$.log"
STARTED_AT=$(( $(date +%s) * 1000 ))

echo "[$(date +%H:%M:%S)] duty-run: $LOCAL_JOB" | tee -a "$RUN_LOG"

# THE OWNER'S WORD, ASKED EVERY RUN (Builder U, 23 Oct 2026). duty-brief.mjs reads
# /api/duties/brief/<job>: paused or removed on the employee page → named skip; days she changed (or
# --only-if-due) and not due → named skip; her own instructions → BOSS_DUTY_PROMPT_FILE, which each
# prompt-file script reads before its repo default. An unreadable brief fails because the owner's
# stop switch could be on.
BRIEF_OUT="$LOG_DIR/$LOCAL_JOB-brief-$$.md"
rm -f "$BRIEF_OUT"
# THE BUSINESS MAP FIRST (her ruling 5 Dec 2026, KDP paused and handed to Noelle). A job whose Schedule row a
# paused map entry lists under jobs.rows skips here, named, before anything opens a browser or asks Boss OS;
# flipping the entry back to live resumes it. Exit 10 is the same named skip as the owner's pause below.
# A map that cannot be read is a failure: the job is not run blind.
if [ -d "$REPO" ]; then
  ( cd "$REPO" && node scripts/ops/map-gate.mjs "$LOCAL_JOB" >> "$RUN_LOG" 2>&1 )
  MRC=$?
  if [ "$MRC" -eq 10 ]; then
    tail -1 "$RUN_LOG"
    exit 0
  fi
  if [ "$MRC" -ne 0 ]; then
    echo "NAMED STOP [MAP_UNREAD] rc=$MRC — could not read whether the business map pauses $LOCAL_JOB. Not run. See $RUN_LOG." | tee -a "$RUN_LOG" >&2
    exit "$MRC"
  fi
fi
if [ ! -d "$REPO" ]; then
  echo "NAMED STOP [NO_REPO] $REPO — could not read the owner's settings for $LOCAL_JOB." | tee -a "$RUN_LOG" >&2
  exit 2
else
  ( cd "$REPO" && LOCAL_JOB="$LOCAL_JOB" ONLY_IF_DUE="$ONLY_IF_DUE" BRIEF_OUT="$BRIEF_OUT" \
    npm run --silent vault:run -- node scripts/ops/duty-brief.mjs >> "$RUN_LOG" 2>&1 )
  DRC=$?
  if [ "$DRC" -eq 10 ]; then
    # The one permitted "exit 0 having done nothing": it is named, dated, and in the log.
    tail -1 "$RUN_LOG"
    exit 0
  fi
  if [ "$DRC" -ne 0 ]; then
    echo "NAMED STOP [DUE_UNKNOWN] rc=$DRC — could not establish whether $LOCAL_JOB is due. Not run, and NOT recorded as a skip. See $RUN_LOG." | tee -a "$RUN_LOG" >&2
    exit "$DRC"
  fi
  tail -1 "$RUN_LOG"
  if [ -n "$CLAIM_RUNNER" ]; then
    CLAIM_OUT="$LOG_DIR/$LOCAL_JOB-claim-$$.key"
    rm -f "$CLAIM_OUT"
    ( cd "$REPO" && LOCAL_JOB="$LOCAL_JOB" CLAIM_RUNNER="$CLAIM_RUNNER" CLAIM_OUT="$CLAIM_OUT" \
      npm run --silent vault:run -- node scripts/ops/duty-claim.mjs >> "$RUN_LOG" 2>&1 )
    CRC=$?
    if [ "$CRC" -eq 10 ]; then
      # The other runner has this period: a named skip, counted as one, nothing recorded.
      tail -1 "$RUN_LOG"
      exit 0
    fi
    if [ "$CRC" -ne 0 ] || [ ! -s "$CLAIM_OUT" ]; then
      [ "$CRC" -ne 0 ] || CRC=6
      echo "NAMED STOP [CLAIM_UNKNOWN] rc=$CRC — could not claim $LOCAL_JOB for $CLAIM_RUNNER. Not run, so the two runners cannot both do it. See $RUN_LOG." | tee -a "$RUN_LOG" >&2
      exit "$CRC"
    fi
    CLAIM_KEY="$(cat "$CLAIM_OUT")"
    rm -f "$CLAIM_OUT"
    tail -1 "$RUN_LOG"
  fi
  # --only-if-due always ran its job from the repo (the old due check cd'd there); keep that.
  [ "$ONLY_IF_DUE" -eq 1 ] && cd "$REPO"
fi
if [ -s "$BRIEF_OUT" ]; then
  export BOSS_DUTY_PROMPT_FILE="$BRIEF_OUT"
fi

"$@" 2>&1 | tee -a "$RUN_LOG"
RC=${PIPESTATUS[0]}
FINISHED_AT=$(( $(date +%s) * 1000 ))

# ─── "NOT YET" IS NOT A RUN (13 Nov 2026) ───────────────────────────────────
#
# A job that exits 75 has said, by name, that its moment has not come and its next tick will ask
# again (the morning email while the briefing is still being written). Nothing is recorded: it neither
# ran nor failed, so the duty's clock, its output floor and its last outcome stay as they were. The
# named line is required; a 75 without one is an ordinary failure below.
if [ "$RC" -eq 75 ] && grep -q '^NAMED WAIT \[[A-Z_]*\]' "$RUN_LOG"; then
  grep '^NAMED WAIT \[[A-Z_]*\]' "$RUN_LOG" | tail -1
  # A claimed period that is still open goes back, so the other runner's tick can take it.
  if [ -n "${CLAIM_KEY:-}" ]; then
    ( cd "$REPO" && LOCAL_JOB="$LOCAL_JOB" CLAIM_RUNNER="$CLAIM_RUNNER" CLAIM_KEY="$CLAIM_KEY" CLAIM_ACTION=release \
      npm run --silent vault:run -- node scripts/ops/duty-claim.mjs >> "$RUN_LOG" 2>&1 ) \
      || echo "NAMED STOP [CLAIM_NOT_RELEASED] $LOCAL_JOB waited and its claim was not given back; it frees itself when it expires. See $RUN_LOG." | tee -a "$RUN_LOG" >&2
  fi
  exit 0
fi

if [ "$RC" -eq 0 ]; then
  OUTCOME="ok"
  # The deal-grid duty records its daily readback on the same run row the Scorecard reads.
  REASON=""
  if [ "$LOCAL_JOB" = "interest-grid.mjs" ]; then
    REASON="$(grep '^MONIQUE DAILY CHECK: ' "$RUN_LOG" | tail -1)"
  fi
else
  OUTCOME="failed"
  # THE LAST THING IT PRINTED, which is what makes a red row actionable rather than merely red.
  # Named stops are preferred over the final line, because a named stop is the sentence the job
  # wrote for exactly this moment.
  REASON="$(grep -o 'NAMED STOP \[[A-Z_]*\].*' "$RUN_LOG" | tail -1)"
  [ -n "$REASON" ] || REASON="$(tail -3 "$RUN_LOG" | tr '\n' ' ')"
  [ -n "$REASON" ] || REASON="the job exited $RC and printed nothing."
fi

# ─── WHAT IT PRODUCED (0350, owner 5 Nov 2026: stop "green but did nothing") ──
#
# The job's census line `OUTPUT <n> <metric>` (the last one it printed). No line = unknown, sent as
# nothing, which Kendra's floor check counts as below the floor: P&P outreach ran green 2-5 Nov and
# sent 0, and only whether it ran was ever recorded. src/shared/boss/alarms/rules.mjs parseOutputLine
# is the same pattern.
OUTPUT_LINE="$(grep -E '^OUTPUT [0-9]{1,9} .{1,80}$' "$RUN_LOG" | tail -1)"
OUTPUT_COUNT=""
OUTPUT_METRIC=""
if [ -n "$OUTPUT_LINE" ]; then
  OUTPUT_COUNT="$(printf '%s' "$OUTPUT_LINE" | awk '{print $2}')"
  OUTPUT_METRIC="$(printf '%s' "$OUTPUT_LINE" | cut -d' ' -f3-)"
else
  echo "NOTE [NO_OUTPUT_LINE] $LOCAL_JOB printed no OUTPUT line, so what it produced is unknown (counts below its floor)." | tee -a "$RUN_LOG"
fi

# ─── REPORTED SECOND, AND ITS FAILURE IS ITS OWN ────────────────────────────
#
# `;` not `&&`, and the exit code below is the JOB'S. A Boss OS that is unreachable at 09:23 must
# not turn a completed run into a failed one - the work happened either way. The report is a
# separate claim and it fails separately and loudly, in this log.
# BY HAND IS NOT THE SCHEDULE. On GitHub the clock starts a job by repository_dispatch and a person by
# workflow_dispatch; on the Mac only launchd names the service com.seq.*. A run by hand is recorded as "manual"
# and never counts as the job's scheduled run.
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  [ "${GITHUB_EVENT_NAME:-}" = "workflow_dispatch" ] && RAN_BY="--manual" || RAN_BY=""
else
  case "${XPC_SERVICE_NAME:-}" in com.seq.*) RAN_BY="" ;; *) RAN_BY="--manual" ;; esac
fi

if [ -d "$REPO" ]; then
  cd "$REPO" && LOCAL_JOB="$LOCAL_JOB" OUTCOME="$OUTCOME" REASON="$REASON" EXIT_CODE="$RC" \
    STARTED_AT="$STARTED_AT" FINISHED_AT="$FINISHED_AT" OUTPUT_COUNT="$OUTPUT_COUNT" OUTPUT_METRIC="$OUTPUT_METRIC" RUN_LOG="$RUN_LOG" \
    CLAIM_KEY="${CLAIM_KEY:-}" CLAIM_RUNNER="$CLAIM_RUNNER" npm run --silent vault:run -- node scripts/ops/duty-ran.mjs $RAN_BY >> "$RUN_LOG" 2>&1
  RRC=$?
  [ $RRC -eq 0 ] || echo "NAMED STOP [RUN_NOT_RECORDED] rc=$RRC - $LOCAL_JOB ran and D1 was not told. See $RUN_LOG." | tee -a "$RUN_LOG" >&2
else
  echo "NAMED STOP [NO_REPO] $REPO - $LOCAL_JOB ran and D1 was not told." | tee -a "$RUN_LOG" >&2
fi

exit $RC
