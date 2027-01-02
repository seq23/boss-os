#!/bin/bash
# The agents' one-minute check on her Mac (scripts/ops/agent-wake.mjs): no model, every 60 seconds, day and night.
# Called by install-agent-launchd.sh; safe to run on its own.
# NEVER AHEAD OF THE DEPLOY: the installer runs from a merged checkout, maybe before the Worker is live. Nothing is
# installed (exit 3) until the live Worker answers the wake check. Run it again after the deploy.
set -euo pipefail
REPO="${BOSS_OS_REPO:-$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)}"  # the checkout this script lives in, symlinks followed (launchd: the runtime)
LABEL="com.seq.boss-agent-wake"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOGS="$HOME/Library/Logs/agent-wake"
if ! (cd "$REPO" && npm run --silent vault:run -- node scripts/ops/agent-wake.mjs --probe); then
  echo "NOT INSTALLED: $LABEL — the live Worker did not answer /wake-check. After the deploy: bash $REPO/scripts/ops/install-agent-wake.sh" >&2
  exit 3
fi
"${LAUNCHD_RELOAD:-$HOME/bin/launchd-reload}" --seed >/dev/null
mkdir -p "$LOGS"

# Not behind mac-window (its Schedule row says why): the job it starts keeps its own guard, and wrapping would write a
# run record to Boss OS 1,440 times a day. No calendar times, so nothing for plist-central to move.
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>-lc</string><string>cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/agent-wake.mjs</string></array>
  <key>StartInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$LOGS/launchd.err</string>
  <key>RunAtLoad</key><true/>
</dict></plist>
EOF

plutil -lint "$PLIST" >/dev/null || { echo "NAMED STOP [PLIST_MALFORMED] $PLIST; not loaded." >&2; exit 1; }
"${LAUNCHD_RELOAD:-$HOME/bin/launchd-reload}" "$PLIST" || exit 1
launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || { echo "NOT INSTALLED: $LABEL"; exit 1; }
echo "Installed $LABEL — every 60 seconds (agent-wake.mjs, no model)."
