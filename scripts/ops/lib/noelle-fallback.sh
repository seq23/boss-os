#!/bin/bash
# Sourced by scripts/ops/noelle.sh. Tested by tests/noelleFallback.test.ts.
#
# HER MODEL PLAN (4 Dec 2026: builds Codex -> Gemini -> Claude; "one busy week never stops her"). When Claude is out
# (ai-run exit 76, or Claude's own limit notice as the session's whole result, which ai-run misses under
# --output-format json: 1 Dec 2026), the limit is named by its own words and the same run goes on on Codex.
# The Codex lane keeps her walls: Codex runs through scripts/ops/lib/noelle-codex.mjs, which puts every command the
# model runs under a Codex permission profile built from her own Claude settings ($SETTINGS): it reads only
# ~/Work/noelle, this run folder and the system files Codex needs, writes only where Claude lets her, and has no
# network (her reads are already gathered into today.md); her broker is stopped first. What the model reads is sent
# to OpenAI, as with any Codex run; nothing else leaves this lane. She writes and commits her pieces in her clones,
# and the next Claude run pushes them through the broker. Antigravity lanes are not used: they
# cannot honour her sandbox. Codex out too: the usage-limited finish as before.
#
# Reads: RC SESSION_LOG REPO WORK NHOME NTMP KICK AI_RUN BROKER_PID BROKER_SOCK CLAUDE_LOCK SETTINGS and say(). Codex alone
# (AI_RUN_NO_CLAUDE_FALLBACK=1); her locked Claude flags ride along so no path of ai-run could ever start Claude unlocked.
# Sets: SESSION_LOG (the Codex answer when that lane answered), RC, FINISH_MODE (codex-lane: finish judges plain text;
# usage-limited: Codex out too), LIMIT_LINE.
noelle_codex_lane() {
  LIMIT_LINE=""
  if [ "$RC" -eq 76 ] || LIMIT_LINE="$(node "$REPO/scripts/ops/noelle.mjs" limit "$SESSION_LOG" 2>/dev/null)"; then
    [ -n "$LIMIT_LINE" ] || LIMIT_LINE="CLAUDE_LIMIT ai-run exit 76"
    say "NAMED STOP [CLAUDE_LIMIT] ${LIMIT_LINE#CLAUDE_LIMIT } · her model plan's next lane: Codex (her walls, no network, no broker)"
    kill "$BROKER_PID" 2>/dev/null; rm -f "$BROKER_SOCK"
    CODEX_LOG="$WORK/session-codex.log"
    {
      cat "$WORK/persona-full.md"
      printf '\n\n## This run is on Codex (Claude is out of usage)\n%s\n\n%s\n' \
        "Your model plan's next lane. It has no network and no broker, and its walls let you read only ~/Work/noelle and this run folder. What you read here goes to OpenAI's model, as on any Codex run; nothing else leaves this run, so do the work that needs neither network nor broker. Work from today.md and your notes in this folder, write and commit your pieces in your clones on noelle/* branches, read nothing outside ~/Work/noelle and this run folder, rewrite HANDOFF.md as always and list in it what the next Claude run must push or publish. End with your OUTPUT line." \
        "$KICK"
    } > "$WORK/codex-prompt.md"
    AI_RUN_CODEX_BIN="$REPO/scripts/ops/lib/noelle-codex.mjs" NOELLE_CODEX_SETTINGS="$SETTINGS" \
      AI_RUN_NO_CLAUDE_FALLBACK=1 AI_RUN_CLAUDE_ARGS="$CLAUDE_LOCK" AI_RUN_ADD_DIRS="$NHOME" TMPDIR="$NTMP" \
      "$AI_RUN" --role worker --routine --cwd "$WORK" --out "$CODEX_LOG" < "$WORK/codex-prompt.md" >> "$RUN_LOG" 2>&1
    CRC=$?
    say "=== her session (Codex, fallback lane) exited rc=$CRC ==="
    if [ "$CRC" -eq 0 ] && [ -s "$CODEX_LOG" ]; then SESSION_LOG="$CODEX_LOG"; RC=0; FINISH_MODE="codex-lane"; else FINISH_MODE="usage-limited"; fi
  fi
}
