# HER AGENT BRIDGE TURN (design 10). Sourced by scripts/ops/noelle.sh, which calls noelle_bridge_turn on a tick inside
# her window with no call of hers and no slot due, under her one run lock. Its own claim, prompt, session and end
# (scripts/ops/noelle-bridge.mjs). It writes no mark, run row, notice or handoff: a bridge run is recorded in the
# bridge tables only. Claude only, 15 turns, 10 minutes (the longest a call of hers can wait behind one).
# Uses noelle.sh's REPO, NHOME, RUNS, LOG_DIR, MODEL, GUARD, say, noelle_prepare and claude_lock_args.

bridge_step()    { (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle-bridge.mjs "$@") 2>&1 | tail -1; }
bridge_control() { (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/noelle.mjs control "$1") 2>&1 | tail -1; }

noelle_bridge_turn() { (
  RUN_LOG="$LOG_DIR/bridge.log"
  export NOELLE_GUARD_DIR="$HOME/.boss-os/noelle/guard"
  claim="$(bridge_step claim "$RUNS")"
  case "$claim" in
    BRIDGE\ *) read -r _ rid work <<< "$claim" ;;
    NONE\ *) exit 0 ;;
    *) say "the Agent Bridge check failed (the schedule carries on): $claim"; exit 0 ;;
  esac
  { [[ "$rid" =~ ^[A-Za-z0-9_-]+$ ]] && [ "$work" = "$RUNS/bridge-$rid" ]; } || { say "the Agent Bridge claim named no run folder of hers: $claim"; exit 0; }

  ending="stopped SESSION_FAILED"; broker=""; sock=""
  bridge_close() {
    # Nothing of this run outlives it: its process group, anything else carrying its id, its broker, socket and secret.
    noelle_end_group
    [ -z "${NOELLE_RUN_ID:-}" ] || noelle_end_marked "$NOELLE_RUN_ID"
    [ -z "$broker" ] || kill "$broker" 2>/dev/null
    [ -z "$sock" ] || rm -f "$sock" "$work/.broker-key"
    local out
    # shellcheck disable=SC2086 # two words at most, both from the fixed list above
    out="$(bridge_step end "$rid" $ending)"
    case "$out" in "ENDED "*) say "Agent Bridge run $rid: $ending" ;; *) say "Agent Bridge run $rid could not be ended (Boss OS marks it lost after 30 minutes): $out" ;; esac
  }
  NOELLE_RUN_ID=""
  trap bridge_close EXIT
  trap 'exit 143' TERM HUP; trap 'exit 130' INT
  bridge_stop() { ending="stopped $1"; say "NAMED STOP [$1] Agent Bridge run $rid: $2"; exit 0; }

  ctl="$(bridge_control "$work")"
  case "$ctl" in
    "CONTROL run"*) ;;
    "CONTROL paused"*|"CONTROL stopped"*) bridge_stop PAUSED "Simone has her ${ctl#CONTROL }" ;;
    *) bridge_stop SETUP_FAILED "Simone's control for her could not be read, so she does not run" ;;
  esac

  ai_run="${AI_RUN_BIN:-$HOME/bin/ai-run}"
  [ -x "$ai_run" ] || bridge_stop SETUP_FAILED "$ai_run is not installed"
  case "$NHOME$work" in *[[:space:]]*) bridge_stop SETUP_FAILED "her home or run folder has a space" ;; esac
  node "$GUARD" --self-test >> "$RUN_LOG" 2>&1 || bridge_stop SETUP_FAILED "her guard's self-test failed"
  export NOELLE_RUN_ID="noelle-bridge-$rid" NOELLE_TRY=1 NOELLE_HOME="$NHOME" NOELLE_REPO="$REPO"
  settings="$(noelle_prepare "$REPO" "$NHOME" "$work" "$NOELLE_RUN_ID" agent_bridge 2>>"$RUN_LOG")" || bridge_stop SETUP_FAILED "her bridge settings could not be written"
  lockargs="$(claude_lock_args "$settings" 2>>"$RUN_LOG")" || bridge_stop SETUP_FAILED "her permissions file could not be used"
  keep="$NOELLE_GUARD_DIR/runs/${work##*/}"
  [ -s "$keep/bridge/prompt.md" ] || bridge_stop SETUP_FAILED "her bridge prompt was not written"
  ntmp="$work/tmp"
  { [ ! -L "$ntmp" ] && mkdir -p -m 700 "$ntmp"; } || bridge_stop SETUP_FAILED "her run folder's tmp could not be made"
  cc_root="$NHOME/claude-$(id -u)"
  [ "${#cc_root}" -le 44 ] || bridge_stop SETUP_FAILED "$cc_root is past 44 bytes, so her temp would be the shared /tmp"
  unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN

  sock="$(noelle_sock agent_bridge "$work")" || bridge_stop SETUP_FAILED "her broker socket could not be named"
  /usr/bin/env -i HOME="$HOME" USER="$USER" PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin TMPDIR="${TMPDIR:-/tmp}" \
    NOELLE_HOME="$NHOME" NOELLE_RUNS="$RUNS" NOELLE_RUN_ID="$NOELLE_RUN_ID" NOELLE_GUARD_DIR="$NOELLE_GUARD_DIR" \
    NOELLE_BROKER_LOG="$LOG_DIR/broker.log" NOELLE_CALL_DIR="" NOELLE_BRIDGE_RUN="$rid" NOELLE_BROKER_KEY_FILE="$work/.broker-key" "$(command -v node)" "$REPO/scripts/ops/noelle-broker.mjs" serve "$sock" >> "$RUN_LOG" 2>&1 &
  broker=$!
  for _ in $(seq 1 50); do [ -S "$sock" ] && break; /bin/sleep 0.2; done
  [ -S "$sock" ] || bridge_stop SETUP_FAILED "her broker did not start"

  sid="$(uuidgen | tr 'A-Z' 'a-z')" || bridge_stop SETUP_FAILED "uuidgen failed"
  lanes="$REPO/scripts/ops/lib/noelle-lane"
  kick="Work the items named at the end of your system prompt, then reply with the task ids and what you did."
  say "=== Noelle Agent Bridge run $rid ==="
  # AI_RUN_NO_CREDIT with no plan fallback leaves the brain role one lane: her Claude seat. No free or API lane.
  noelle_own_group env -u AI_RUN_TAIL -u AI_RUN_PLAN_FALLBACK -u AI_RUN_CLAUDE_ARGS \
    NOELLE_SETTINGS="$settings" NOELLE_CLAUDE_ARGS="$lockargs --strict-mcp-config --session-id $sid --max-turns 15 --append-system-prompt-file $keep/bridge/prompt.md" \
    AI_RUN_CLAUDE_BIN="$lanes/claude.mjs" AI_RUN_AGY_BIN="$lanes/agy.mjs" AI_RUN_CODEX_BIN="$lanes/codex.mjs" \
    AI_RUN_CALLER=noelle AI_RUN_MAX_RUNS=0 AI_RUN_MAX_SECS=600 AI_RUN_NO_CREDIT=1 AI_RUN_CLAUDE_MODEL="$MODEL" \
    TMPDIR="$ntmp" CLAUDE_CODE_TMPDIR="$NHOME" ENABLE_CLAUDEAI_MCP_SERVERS=false \
    "$ai_run" --role brain --kind agents --network --cwd "$work" --out "$keep/bridge/session.log" -- "$kick" >> "$RUN_LOG" 2>&1
  rc=$?
  case "$rc" in
    0) ending="done" ;;
    76) ending="stopped AGENT_LIMIT" ;;
    *) ending="stopped SESSION_FAILED"; say "NAMED STOP [SESSION_FAILED] Agent Bridge run $rid: the session ended $rc" ;;
  esac
) }
