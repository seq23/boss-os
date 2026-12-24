#!/bin/bash
#
# Installs launchd com.seq.boss-switch-report: every 10 minutes, tells "On and off" which Mac jobs are loaded and which
# Cloudflare timers exist, and does what the page asked for through pause-job (switch-report.mjs). Called by install-agent-launchd.sh, and runnable alone.
set -euo pipefail
"${LAUNCHD_RELOAD:-$HOME/bin/launchd-reload}" --seed >/dev/null
REPO="${BOSS_OS_REPO:-$(cd "$(dirname "$0")/../.." && pwd)}"
SW_LABEL="com.seq.boss-switch-report"
SW_PLIST="$HOME/Library/LaunchAgents/$SW_LABEL.plist"
SW_LOGS="$HOME/Library/Logs/boss-switch-report"
mkdir -p "$SW_LOGS"
cat > "$SW_PLIST" <<SWEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SW_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/switch-report.mjs</string>
  </array>
  <key>StartInterval</key><integer>600</integer>
  <key>StandardOutPath</key><string>$SW_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$SW_LOGS/launchd.err</string>
  <key>RunAtLoad</key><true/>
</dict></plist>
SWEOF
node "$REPO/scripts/ops/plist-central.mjs" "$SW_PLIST" || { echo "NAMED STOP [PLIST_TZ] could not move $SW_PLIST to this Mac's zone; not loaded." >&2; exit 1; }
plutil -lint "$SW_PLIST" >/dev/null
"${LAUNCHD_RELOAD:-$HOME/bin/launchd-reload}" "$SW_PLIST" || exit 1   # the one reload (seq-bin): pauses kept
echo "Installed $SW_LABEL: every 10 minutes (switch-report.mjs: reads, then pauses or resumes only what On and off asked for)."
