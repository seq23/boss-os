#!/bin/bash
# Run one Boss OS job inside the private Cloudflare Container runner (workers/jobs-runner).
#
# The container's whole life is this one job: the runner Worker starts it with this script as the
# entrypoint and ONLY the env runnerSpec() built (src/shared/boss/schedule/runner.mjs): the job's own
# secrets, its slot key, its optional R2 state dirs + bucket from config, and its command from the
# reviewed Schedule row. When the job ends, this script exits and the container stops (billing stops with it).
#
# PRIVATE: what the job prints goes to this container's stdout, which only the Cloudflare account can
# read (Workers Logs). Nothing here reaches GitHub. That is why the private Mac jobs come here and not
# to cloud-job.yml.
#
# R2 STATE: when STATE_DIRS is set (from trigger.state), scripts/ops/r2-state.mjs pulls each
# ~/.boss-os/<dir> tarball from R2 before the job starts (missing = NAMED STOP [STATE_NOT_SEEDED],
# exit 3, command never run) and pushes it back after (failed save = NAMED STOP [STATE_NOT_SAVED], exit 4).
#
# RULE 0 (rule-zero-shapes): exit 0 only when the job printed its census line `OUTPUT <n> <metric>`
# with n >= the row's output.floor, or a named skip (duty-run.sh: paused, or not due). A job that
# printed nothing is NAMED STOP [NO_OUTPUT_LINE], exit 9, and the slot is reported failed, so Boss
# OS's late-slot notice names it.
#
#   env: JOB SLOT_KEY COMMAND OUTPUT_FLOOR BOSS_PASSCODE (+ the job's secrets; optional STATE_DIRS STATE_BUCKET); BOSS_OS_RUNNER=container
set -uo pipefail

APP="${BOSS_OS_REPO:-/app}"
export BOSS_OS_REPO="$APP"
LOG="$(mktemp -t container-job.XXXXXX)"

stop() { echo "container-job ${JOB:-?}: NAMED STOP [$1] $2" | tee -a "$LOG"; }
# The last named reason this run printed, for the slot's own record: a run that ended badly says why (her words,
# 14 Dec 2026: "stop ... wrong messaging that says failture when its something else").
why_it_stopped() { grep -E 'NAMED STOP' "$LOG" | tail -1; }

if [ "${BOSS_OS_RUNNER:-}" != "container" ] || [ "${BOSS_OS_CLOUD_RUN:-}" != "1" ]; then
  stop NOT_A_CONTAINER_RUN "container-job.sh runs only inside the jobs runner; on the Mac use duty-run.sh."; exit 2
fi
for v in JOB COMMAND OUTPUT_FLOOR; do
  [ -n "${!v:-}" ] || { stop NO_SPEC "$v is empty; the runner Worker builds it from the Schedule row."; exit 2; }
done

# gh reads GH_TOKEN; a job that declares GITHUB_SEQ23_PAT among its secrets gets gh signed in with it.
if [ -z "${GH_TOKEN:-}" ] && [ -n "${GITHUB_SEQ23_PAT:-}" ]; then export GH_TOKEN="$GITHUB_SEQ23_PAT"; fi

cd "$APP" || { stop NO_APP "$APP is missing from the image"; exit 2; }

# The code the Mac runs is main (runtime-sync); so is this. The image holds main as of its build;
# fetch today's main before every run, and reinstall only when the lockfile moved.
if [ "${RUNNER_SKIP_REFRESH:-}" != "1" ]; then
  before="$(sha256sum package-lock.json | cut -c1-64)"
  if ! { git fetch -q --depth 1 origin main && git reset -q --hard FETCH_HEAD; }; then
    stop CODE_NOT_REFRESHED "could not fetch main; not run on stale code."; exit 9
  fi
  after="$(sha256sum package-lock.json | cut -c1-64)"
  if [ "$before" != "$after" ]; then
    npm ci --no-audit --no-fund >/dev/null 2>&1 || { stop DEPS_NOT_INSTALLED "npm ci failed after the lockfile changed."; exit 9; }
  fi
fi

PHASE=start node scripts/ops/cloud-slot.mjs

# ── pull R2 state before running (fail closed: never run on empty state) ──
if [ -n "${STATE_DIRS:-}" ]; then
  PHASE=pull node scripts/ops/r2-state.mjs 2>&1 | tee "$LOG"
  if [ "${PIPESTATUS[0]}" -ne 0 ]; then
    PHASE=end OUTCOME=failure WHY="$(why_it_stopped)" node scripts/ops/cloud-slot.mjs
    rm -f "$LOG"
    exit 3
  fi
fi

bash -c "$COMMAND" 2>&1 | tee "$LOG"
RC=${PIPESTATUS[0]}

OUT="$(grep -E '^OUTPUT [0-9]{1,9} .{1,80}$' "$LOG" | tail -1)"
if [ "$RC" -eq 0 ]; then
  if [ -z "$OUT" ]; then
    if grep -qE '(SKIPPED|NAMED WAIT \[)' <(tail -2 "$LOG"); then
      echo "container-job $JOB: named skip, nothing due"
    else
      stop NO_OUTPUT_LINE "$JOB exited 0 and printed no OUTPUT line, so nothing it did can be seen (Rule 0)."; RC=9
    fi
  else
    n="$(printf '%s' "$OUT" | awk '{print $2}')"
    if [ "$n" -lt "$OUTPUT_FLOOR" ]; then
      stop BELOW_FLOOR "$JOB printed '$OUT', under its floor of $OUTPUT_FLOOR."; RC=9
    fi
  fi
fi

# ── push R2 state back after running (Rule 0: unsaved state is a failure) ──
if [ -n "${STATE_DIRS:-}" ]; then
  PHASE=push node scripts/ops/r2-state.mjs 2>&1 | tee -a "$LOG"
  if [ "${PIPESTATUS[0]}" -ne 0 ]; then
    stop STATE_NOT_SAVED "$JOB ran (exit $RC) but state ($STATE_DIRS) was not saved to R2."
    RC=4
  fi
fi

PHASE=end OUTCOME="$([ "$RC" -eq 0 ] && echo success || echo failure)" WHY="$(why_it_stopped)" RUN_LOG="$LOG" node scripts/ops/cloud-slot.mjs
echo "container-job $JOB: exit $RC${OUT:+; $OUT}"
rm -f "$LOG"
exit "$RC"
