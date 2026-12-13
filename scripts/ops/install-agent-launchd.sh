#!/bin/bash
# Install the launch agent that lets Boss OS reach the owner's Mac.
#
# WHY THIS EXISTS. Boss OS can now dispatch a run to `bk_claude_code` — the consumer creates it, the
# guard admits it, and it sits in `backend_runs` with status 'running', awaiting a claim. Nothing
# claimed it, because nothing on this machine was running the agent. `scripts/sync-agent/runner.mjs`
# has existed for a while and no launchd job, cron entry or login item ever invoked it: "exists but
# nothing invokes it", which is the whole reason the Executive Intelligence Report never appeared.
#
# WHAT IT RUNS, AND WHAT IT EMPHATICALLY DOES NOT. `agent.mjs work-once` — ask the cloud whether a
# run is waiting for this machine, and if one is, execute it through Claude Code and report the
# evidence. If nothing is queued it exits in about a second having done nothing. It does not watch,
# record, screenshot or observe anything; it has no eyes on the machine at all. The only thing it
# reads is a task Boss OS itself dispatched.
#
# One-shot on a timer rather than the `work` daemon: no long-lived process sits holding her session.
#
# THE SKY SNAPSHOT RUNS FIRST, and it is separated by `;` rather than `&&` on purpose: if it fails
# the run must still happen. The first real report filed three gaps because it went to the open web
# for planetary positions this system already computes to about an arcminute, and got 403s. It was
# right to refuse to invent them; it simply had no way to ask. `sky-snapshot.mjs` leaves SKY.json in
# the workspace so it never has to.
#
# THE PASSCODE IS READ FROM THE VAULT AND NEVER WRITTEN ANYWHERE. `vault:run` puts BOSS_PASSCODE in
# the child's environment for the life of the process; the agent exchanges it for a session cookie
# and holds no credential of its own. The plist contains no secret, which is why it is safe to keep
# in version control.

set -euo pipefail

LABEL="com.seq.boss-agent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REPO="${BOSS_OS_RUNTIME:-$HOME/.boss-os/runtime}"  # launchd runs the runtime checkout, never her working one (runtime-sync.sh)
LOGS="$HOME/Library/Logs/boss-agent"

# THE DEVICE ID IS NOT A SECRET AND DOES NOT BELONG IN THE VAULT. It names which machine claimed a
# run so the evidence says where the work happened; anyone reading the audit log sees it anyway.
# `vault:run` carries secrets, this carries an identifier, and keeping them apart is what stops the
# vault turning into a config file. That boundary stands.
#
# WHAT CHANGED IS THAT THIS FILE NO LONGER DEFINES IT. The default lived here, was baked into ONE
# generated plist, and existed nowhere else — so `npm run vault:run -- node scripts/sync-agent/agent.mjs`
# died on every hand-invocation, including the `run-now` path built so a duty could be fired and
# PROVEN rather than promised. The answer was findable only by grepping a generated artefact.
#
# `scripts/ops/device-id.mjs` owns the value now, writes it to ~/.boss-os/device.json beside the rest
# of this system's machine-local state, and every caller resolves from there. This installer READS
# it. One value, one home.
DEVICE_ID="$(node "$REPO/scripts/ops/device-id.mjs" set "${BOSS_OS_DEVICE_ID:-}" >/dev/null 2>&1; node "$REPO/scripts/ops/device-id.mjs")"
if [ -z "$DEVICE_ID" ]; then
  echo "Could not resolve a device id. Run: npm run device:set -- <id>" >&2
  exit 1
fi

mkdir -p "$LOGS"

# ─── EVERY PLIST IS PARSED BEFORE IT IS LOADED ──────────────────────────────
#
# `com.seq.boss-scooter-sheet` ran on Tuesday 15 September and failed in bash with
#   syntax error near unexpected token `&'  ...  `npm run lp:sync -- --commit &amp;& npm run ...'
# The stanza wrote `&amp;&amp;` inside a file whose other lines carried a bare `&&`. That is not
# XML, so launchd's parser fell back to a lenient read and decoded the escaped pair as `&amp;&` —
# half an entity — and handed bash a line no shell can parse. The job "installed", loaded, fired on
# schedule and did nothing for a week. Every `&&` in this file is now written `&amp;&amp;`, and this
# refuses to load a file `plutil` cannot parse, so the class cannot come back through a stanza
# somebody adds later. `scripts/validate/the-installer-writes-well-formed-plists.mjs` proves the
# same thing offline, in CI, over this file's own text.
# EVERY RELOAD IS launchd-reload's (seq-bin, 21 Nov 2026). The old unload+load dropped a PAUSED
# (disabled) job: launchd refuses to load a disabled label, so after the unload it was simply gone and
# the planned enable that ends the pause had nothing to enable. launchd-reload keeps a disabled, running
# or YouTube-held job on its old schedule with its pause untouched and applies the new file later
# (tz-watch, hourly: launchd-reload --pending); a reload that fails loads the last good file again.
RELOAD="${LAUNCHD_RELOAD:-$HOME/bin/launchd-reload}"
[ -x "$RELOAD" ] || { echo "NAMED STOP [NO_LAUNCHD_RELOAD] $RELOAD is missing (seq-bin); nothing installed." >&2; exit 1; }
"$RELOAD" --seed >/dev/null
RELOAD_FAILED=0
reload_plist() { "$RELOAD" "$1" || RELOAD_FAILED=$((RELOAD_FAILED + 1)); }

lint_plist() {
  # Every Hour in this file is Central; move it to the Mac's own zone before launchd reads it (26 Oct 2026).
  node "$REPO/scripts/ops/plist-central.mjs" "$1" || { echo "NAMED STOP [PLIST_TZ] could not move $1 to this Mac's zone; not loaded." >&2; exit 1; }
  if ! plutil -lint "$1" >/dev/null 2>&1; then
    echo "NAMED STOP [PLIST_MALFORMED] $1 is not a valid property list; not loaded." >&2
    plutil -lint "$1" >&2 || true
    exit 1
  fi
}

# SIX TIMES A DAY, MATCHED TO WHEN WORK APPEARS — not a poll.
#
# The first draft ran every fifteen minutes, which is ninety-six process starts a day for a queue
# that receives ONE item on a normal morning. That is the same shape as the 96x/day runaway this
# system already replaced once, and the owner called it out before it ever ran.
#
# THE REPORT DUTY FIRES AT 04:00 CENTRAL (migration 0373, the Mac's day, 21 Nov 2026), and the 04:05 slot
# claims it; 04:35 and 05:05 are the retries, so the report is on her screen long before 06:30. The 04:05
# claim finds the run because the Worker's FIVE-MINUTE tick runs the duty clock and drains the queue
# (27 Nov 2026, src/worker/index.ts). Until then both rode the hourly tick, and the history repeats: in
# October a 06:30 duty fired at 07:00 and the report landed at 07:18-07:25 every day (CONFIRMED against
# fourteen days of backend_runs); on 27 Nov the report missed the 07:45 morning email.
# The midday and evening slots catch anything dispatched by hand during the day. A run dispatched at
# 15:00 waits until 18:35 rather than for ever, and `npm run vault:run -- node
# scripts/sync-agent/agent.mjs work-once` claims it immediately if she does not want to wait.
#
# THE MARKET SNAPSHOT RUNS SECOND, after the sky and before the claim, separated by `;` for the same
# reason the sky is: a feed that is down must not stop the report, it must only make the dashboard
# say "not available". `scripts/ops/market-snapshot.mjs` writes MARKETS.json from Yahoo Finance's
# chart API and the U.S. Treasury's own par-yield CSV — free and keyless, so it runs OUTSIDE
# `vault:run`; nothing in the vault is needed to ask a public feed for a price.
# KDP-RESUME RIDES ON THIS JOB RATHER THAN GETTING ITS OWN.
#
# "if i say apprpved she should continue to finish". Simone's watch runs Mon/Wed/Fri at 09:23, so an
# approval given on Wednesday afternoon would sit until Friday — and approving something and
# watching nothing happen for two days is, from her side, the inbox that applied nothing.
#
# THE CALENDAR SYNC RIDES ON IT TOO, five times a day, which is the right cadence for a diary: a
# meeting moved at 10am should not still read as 9am at 4pm. It is one fetch per configured feed and
# exits in about a second when none is configured, which is the state until she copies the secret
# addresses in.
#
# `task-notices.mjs` drains `boss_task_notices` — the messages the Worker wrote down because it
# CANNOT SEND MAIL ITSELF. Its only outbound capability is `message.reply()` on a live inbound
# Email Routing event, which a queue consumer finishing a task twenty minutes later does not
# have. So an ops task that could not do what she asked is written down there and posted from
# here, through `notify.mjs`, signed by the employee who owned the work. On a normal day it makes
# one request, finds nothing, and exits in about a second.
#
# `kdp-resume.mjs` asks Boss OS whether she has approved a cover batch that has not been acted on
# yet, and starts the watch if so. On a normal day it makes one request, finds nothing, and exits in
# about a second. `;` between the steps, not `&&`: a failing sky snapshot must not stop the resume,
# and a failing resume must not stop the agent claiming work.

cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/sky-snapshot.mjs; cd $REPO &amp;&amp; node scripts/ops/market-snapshot.mjs; cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/gmail-metadata.mjs; cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/calendar-sync.mjs; cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/kdp-resume.mjs; cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/task-notices.mjs; $REPO/scripts/ops/agent-claim.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>4</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Hour</key><integer>4</integer><key>Minute</key><integer>35</integer></dict>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Hour</key><integer>10</integer><key>Minute</key><integer>15</integer></dict>
    <dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>35</integer></dict>
    <dict><key>Hour</key><integer>18</integer><key>Minute</key><integer>35</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_DEVICE_ID</key><string>$DEVICE_ID</string></dict>
  <key>StandardOutPath</key><string>$LOGS/agent.log</string>
  <key>StandardErrorPath</key><string>$LOGS/agent.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
PLISTEOF

lint_plist "$PLIST"
reload_plist "$PLIST"

# ─── The five-minute poll — added 1 Oct 2026 ─────────────────────────────────
#
# "why is there a 18:35 check? if i press the button to run on demand?" — the Run-now button queues a task in the
# cloud and this Mac has to ask for it. The six fixed slots above are when WORK APPEARS on its own schedule; a run
# she asks for by hand appears at any minute, so this job asks every five minutes at the hours her Mac's day allows
# (its Schedule row's class, ANY: every hour but 07:00-10:00, decided by mac-window on the plist, from the one table in
# src/shared/boss/schedule/clock.mjs). It covers 04:00 on purpose: it is the safety net under the briefing's three
# morning slots (27 Nov 2026: as LIGHT it could not run before 10:00, and the report missed the morning email). It
# first PEEKS (one read, nothing fetched); only when a run is waiting does it refresh the
# sky and market files, as the fixed chain does before every claim, and claim. The mail, calendar and notice steps stay on the
# fixed slots.
#
# WHY THIS IS NOT THE RUNAWAY THE COMMENT ABOVE WARNS ABOUT. That was a cron that wrote a snapshot on every tick
# (migration 0172). An idle check here is one unlock and one read, writes nothing and fetches nothing from any feed, it keeps her Mac's rest (07:00-10:00), and
# agent-claim.sh takes a lock shared with the fixed job so two agents never run at once. `StartInterval`, not
# `StartCalendarInterval`: the slot list the screen names (MAC_CLAIM_SLOTS_CT) is the fixed job's and stays so.
POLL_LABEL="com.seq.boss-agent-poll"
POLL_PLIST="$HOME/Library/LaunchAgents/$POLL_LABEL.plist"

cat > "$POLL_PLIST" <<POLLEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$POLL_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>$REPO/scripts/ops/agent-claim.sh --poll</string>
  </array>
  <key>StartInterval</key><integer>300</integer>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_DEVICE_ID</key><string>$DEVICE_ID</string></dict>
  <key>StandardOutPath</key><string>$LOGS/agent-poll.log</string>
  <key>StandardErrorPath</key><string>$LOGS/agent-poll.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
POLLEOF
lint_plist "$POLL_PLIST"
reload_plist "$POLL_PLIST"

# ─── The Wednesday packet reminder — REMOVED 30 Sep 2026 ────────────────────
#
# Her instruction: "take away the wednesday meeting prep packet — it was a stupid ask". The job
# (com.seq.boss-packet, Wednesday 07:00) and its script are gone. This block unloads and deletes the
# plist an earlier install left on the machine, so a re-install removes the job rather than merely
# no longer creating it; on a machine that never had it, it does nothing.
OLD_PACKET_PLIST="$HOME/Library/LaunchAgents/com.seq.boss-packet.plist"
if [ -f "$OLD_PACKET_PLIST" ]; then
  launchctl unload "$OLD_PACKET_PLIST" 2>/dev/null || true
  rm -f "$OLD_PACKET_PLIST"
  echo "Removed the retired Wednesday packet job."
fi

# ─── The weekly network refresh ──────────────────────────────────────────────
#
# The contact extraction was a command she had to remember to type, which means someone silent for
# 200 days stays at 200 in the record until she happens to re-run it. The whole instrument exists to
# catch decay she cannot see, and it was itself decaying between runs.
#
# Sunday 18:00: after the week, before the Monday morning gate reads the touch list. It reads the
# mailbox and syncs the code-named list — the mapping never leaves this machine, and nothing about
# it is sent anywhere.
NETWORK_LABEL="com.seq.boss-network"
NETWORK_PLIST="$HOME/Library/LaunchAgents/$NETWORK_LABEL.plist"

cat > "$NETWORK_PLIST" <<NETEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$NETWORK_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent contacts:extract &amp;&amp; npm run --silent contacts:sync -- --commit</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>18</integer><key>Minute</key><integer>0</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/network.log</string>
  <key>StandardErrorPath</key><string>$LOGS/network.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
NETEOF
lint_plist "$NETWORK_PLIST"
reload_plist "$NETWORK_PLIST"
echo "Installed $NETWORK_LABEL — Sunday 18:00 Central."

# ─── Monique's weekly people note ────────────────────────────────────────────
#
# "id rather monique just send me deliverables she suggests about people to speak to (no codenames
#  needed)" — 9 September 2026, on scrapping the People tab.
#
# Monday 07:15, fifteen minutes after the property read and thirteen hours after Sunday's contact
# extraction refreshed the file it reads. Monday because a conversation recommended on a Monday can
# still happen inside the same week, and WEEKLY rather than daily because a daily list of people to
# ring is precisely the artefact she deleted.
#
# LOCAL BECAUSE THE NAMES ARE LOCAL. It reads ~/.boss-os/sourcing/CONTACTS.json, which holds real
# names and addresses and never leaves this machine; the email carries the names, and Boss OS gets a
# notice with counts in it and nothing else.
PEOPLE_LABEL="com.seq.boss-people"
PEOPLE_PLIST="$HOME/Library/LaunchAgents/$PEOPLE_LABEL.plist"

cat > "$PEOPLE_PLIST" <<PEOPLEEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$PEOPLE_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh people-worth-a-call.mjs -- npm run --silent people:recommend -- --send</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>55</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/people.log</string>
  <key>StandardErrorPath</key><string>$LOGS/people.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
PEOPLEEOF
lint_plist "$PEOPLE_PLIST"
reload_plist "$PEOPLE_PLIST"
echo "Installed $PEOPLE_LABEL — Monday 10:55 Central (people-worth-a-call.mjs)."

# ─── Monique's brokerage desk: the daily supply watch and the monthly note ───
#
# `duty_inbound_supply` and `duty_interest_nudge`. Both are `local_job` for the same reason, and it
# is the strongest reason in this file: the interest ledger holds NAMED COUNTERPARTIES, the companies
# they trade and the sizes they trade them in, at a FINRA-registered broker-dealer. None of it may
# reach the cloud database — not code-named, not counted — so the reading, the extraction and the
# matching all happen here and only an email leaves the machine.
#
# DAILY AT 07:45, and daily rather than weekly because new supply is perishable in a way nothing else
# in this system is: a block offered on Tuesday is often gone by Friday, and a weekly sweep meets
# half of it after it has filled. It scans only since the last scan, so a normal morning is a few
# hundred messages and a few cents.
#
# `;` NOT `&&` BETWEEN THE THREE STEPS. The scan reads the mailbox, the extract turns candidates into
# ledger rows, the match crosses them. A failing match must not make a completed scan look like a
# failed one — the mail was read either way, and each step says its own named stop in this log.
#
# THE MONTHLY NOTE RIDES ON THE FIRST OF THE MONTH AT 07:30, fifteen minutes before the daily scan,
# so it reasons over yesterday's settled ledger rather than racing a scan that is mid-write.
CAPITAL_LABEL="com.seq.boss-capital"
CAPITAL_PLIST="$HOME/Library/LaunchAgents/$CAPITAL_LABEL.plist"

mkdir -p "$HOME/.boss-os/capital"

cat > "$CAPITAL_PLIST" <<CAPEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$CAPITAL_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent capital:chain -- --start \$\$; cd $REPO &amp;&amp; npm run --silent capital:scan; cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh interest-extract.mjs -- npm run --silent capital:extract; cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh ledger-hunt.mjs -- npm run --silent capital:ledger-hunt -- --send; cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh interest-grid.mjs -- npm run --silent capital:grid -- --daily-check; cd $REPO &amp;&amp; npm run --silent capital:match -- --send --pointer; cd $REPO &amp;&amp; npm run --silent capital:chain -- --done</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>45</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/capital.log</string>
  <key>StandardErrorPath</key><string>$LOGS/capital.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
CAPEOF
lint_plist "$CAPITAL_PLIST"
reload_plist "$CAPITAL_PLIST"
# boss fix D (23 Oct 2026): 05:30, so the deals sections are written before Simone's 06:40 email; the
# hunt runs before the grid so what it finds is in the same morning; no step emails her any more.
# 3 Nov 2026: a kernel panic mid-chain lost the whole day's monique_found section silently, so the
# chain now marks itself unfinished from --start to --done (chainMark.mjs) and interest-grid.mjs runs
# through duty-run.sh so it finally leaves a dated log and a recorded run — see com.seq.boss-capital-resume below.
echo "Installed $CAPITAL_LABEL — daily 03:45 Central (interest-ledger.mjs, interest-extract.mjs, ledger-hunt.mjs, interest-grid.mjs, interest-match.mjs)."

# ─── The capital chain resumes by itself (3 Nov 2026) ───────────────────────────────────────────
#
# A kernel panic (watchdog timeout) rebooted the Mac mid-chain and the day's monique_found section
# never ran; nothing retried it until 24 hours later. Same pattern as com.seq.boss-sr-resume (25 Oct
# 2026): a KeepAlive PathState on the mark chainMark.mjs/capital-chain.mjs writes from --start to
# --done, not a poll — idle (no file) it never runs; while the file exists launchd runs the cheap
# local check at most every 15 minutes (ThrottleInterval), which resumes a chain whose pid is dead
# and does nothing beside a live one. This plist names no duty: the chain it resumes already runs
# through duty-run.sh for interest-grid.mjs, and validate:launchd-duty-link counts that one.
CAPR_LABEL="com.seq.boss-capital-resume"
CAPR_PLIST="$HOME/Library/LaunchAgents/$CAPR_LABEL.plist"
cat > "$CAPR_PLIST" <<CAPREOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$CAPR_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent capital:chain -- --resume-if-unfinished</string>
  </array>
  <key>KeepAlive</key>
  <dict><key>PathState</key><dict><key>$HOME/.boss-os/capital/chain-unfinished.json</key><true/></dict></dict>
  <key>ThrottleInterval</key><integer>900</integer>
  <key>StandardOutPath</key><string>$LOGS/capital-resume.log</string>
  <key>StandardErrorPath</key><string>$LOGS/capital-resume.err</string>
</dict></plist>
CAPREOF
lint_plist "$CAPR_PLIST"
reload_plist "$CAPR_PLIST"
echo "Installed $CAPR_LABEL — resumes an unfinished capital chain within 15 minutes."

# MORNING CATCH-UP (repair rc_m6gtk44dhfjq6rvj, 3 Nov 2026; RunAtLoad added by repair
# rc_m708yvvt99yvy416, 9 Nov 2026): 06:32 Central, eight minutes before Simone's 06:40 email, and
# whenever the Mac comes up. On 9 Nov the Mac was off through 05:30-06:40 and launchd never replays a
# slot missed across a shutdown, so "deals" missed the email. Its own installer, so it can be
# reinstalled alone (install-morning-catchup.sh); scripts/ops/morning-catchup.mjs does the work.
chmod +x "$REPO/scripts/ops/install-morning-catchup.sh"
BOSS_OS_REPO="$REPO" bash "$REPO/scripts/ops/install-morning-catchup.sh"
MORNCATCHUP_LABEL="com.seq.boss-morning-catchup"

NUDGE_LABEL="com.seq.boss-capital-nudge"
NUDGE_PLIST="$HOME/Library/LaunchAgents/$NUDGE_LABEL.plist"

cat > "$NUDGE_PLIST" <<NUDGEEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$NUDGE_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh interest-match.mjs -- npm run --silent capital:match -- --nudge</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Day</key><integer>1</integer><key>Hour</key><integer>11</integer><key>Minute</key><integer>25</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/capital-nudge.log</string>
  <key>StandardErrorPath</key><string>$LOGS/capital-nudge.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
NUDGEEOF
lint_plist "$NUDGE_PLIST"
reload_plist "$NUDGE_PLIST"
echo "Installed $NUDGE_LABEL — the 1st at 11:25 Central (interest-match.mjs --nudge)."

# ─── The weekly buyer hunt, against her live book ────────────────────────────
#
# Nothing in this system had ever hunted buyers for what she is actually trying to SELL.
# `buyer-hunt.mjs` is 369 lines of EDGAR N-PORT work and it was reachable from one place: someone
# typing `npm run capital:buyers`. None of the 14 standing duties named it.
#
# Tuesday 07:00 Central, ahead of the 07:15 and 07:45 jobs, because this is the one whose output is a
# list of people to call. It reads a book filed by email over the weekend against a ledger the Sunday
# mailbox sweep refreshed.
#
# ONE EMAIL (owner, 1 Nov 2026, "the brokerage week"): "Buyers for what you're selling", Tuesday
# 07:00, two calm sections — people in her own mail, and funds that report holding it. Both halves
# still run (and each still reaches its own duty row); only the output merges, in buyer-hunt.mjs
# --email. Thursday's mirror, for her buy orders, is the com.seq.boss-capital-sellers stanza below.
#
# TWO DUTIES, ONE PLIST, AND THE ORDER IS THE ARGUMENT. `filing-hunt.mjs` is Danielle's research half
# and runs FIRST, at 06:50 by its duty row; `buyer-hunt.mjs` is Monique's mailbox half and renders the
# combined email at 07:00. Running them the other way round would put last week's filings in this
# week's email and nothing would say so. Each is wrapped separately so each can go red on its own —
# EDGAR unreachable for a week is Danielle's row failing, and it must not hide behind a mailbox half
# that worked fine.
#
# WRAPPED IN duty-run.sh SO THE RUN REACHES `duty_buyer_hunt` IN D1 — "I DONT CARE IF ITS LAUNCHD OR
# D1 - THOSE SHOULD BE LINKED ANYWAY." The token below and `task_input.$.local_job` in migration 0230
# are the same string, and validate:launchd-duty-link proves it in both directions.
#
# `--from-boss` FIRST, and its failure is not this job's failure. It runs whatever she asked for by
# email ("#monique find me a seller of $1B+ OpenAI"); exit 7 is the NAMED STOP for "nothing queued",
# which is the ordinary week and must not turn the scheduled hunt red. Then the book hunt runs, and
# THAT is the one whose exit code the duty row is told about.
BUYERS_LABEL="com.seq.boss-capital-buyers"
BUYERS_PLIST="$HOME/Library/LaunchAgents/$BUYERS_LABEL.plist"

cat > "$BUYERS_PLIST" <<BUYERSEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$BUYERS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent capital:book -- --pull; cd $REPO &amp;&amp; npm run --silent capital:hunts -- --send; cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh filing-hunt.mjs -- npm run --silent capital:filings; cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh buyer-hunt.mjs -- npm run --silent capital:buyers -- --send --email</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>5</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/capital-buyers.log</string>
  <key>StandardErrorPath</key><string>$LOGS/capital-buyers.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
BUYERSEOF
lint_plist "$BUYERS_PLIST"
reload_plist "$BUYERS_PLIST"
echo "Installed $BUYERS_LABEL — Tuesdays 10:05 Central (buyer-hunt.mjs, duty_buyer_hunt)."

# ─── The on-demand hunter: a hunt she asks for by email, within 5 minutes ────
#
# validate:a-hunt-reaches-the-hunter holds that this job exists and polls every 15 minutes or less. It
# was installed by hand (12 Sep 2026) and no installer wrote it, so the Mac's day could not reach it:
# it was the one LIGHT job left running outside mac-window (21 Nov 2026). Written here, it is guarded
# like the rest; a pause on it (disabled) is kept, the new file waits in launchd-reload's pending list.
HUNT_LABEL="com.seq.boss-hunt-ondemand"
HUNT_PLIST="$HOME/Library/LaunchAgents/$HUNT_LABEL.plist"

cat > "$HUNT_PLIST" <<HUNTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$HUNT_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent vault:run -- node scripts/ops/buyer-hunt.mjs --from-boss --send</string>
  </array>
  <key>StartInterval</key><integer>300</integer>
  <key>StandardOutPath</key><string>$LOGS/hunt-ondemand.log</string>
  <key>StandardErrorPath</key><string>$LOGS/hunt-ondemand.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
HUNTEOF
lint_plist "$HUNT_PLIST"
reload_plist "$HUNT_PLIST"
echo "Installed $HUNT_LABEL — every 5 minutes, 10:00-21:59 Central (buyer-hunt.mjs --from-boss)."

# ─── Thursday: sellers for what her LPs want to buy (owner, 1 Nov 2026) ──────
#
# The mirror of Tuesday for her BUY orders: people in her own mail who hold or can source the
# company, and funds that report holding it, matched on size overlap and price, older orders lower,
# ~6-month lookback. One email from Monique, Thursday 07:00 Central. `seller-hunt.mjs` is the same
# code as buyer-hunt.mjs with the side inverted; its own name is what links this run to
# `duty_seller_hunt` (validate:launchd-duty-link). The book pull first, as on Tuesday, so a book she
# emailed is read; its failure is not this job's failure.
SELLERS_LABEL="com.seq.boss-capital-sellers"
SELLERS_PLIST="$HOME/Library/LaunchAgents/$SELLERS_LABEL.plist"

cat > "$SELLERS_PLIST" <<SELLERSEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SELLERS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent capital:book -- --pull; cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh seller-hunt.mjs -- npm run --silent capital:sellers -- --send --email</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>5</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/capital-sellers.log</string>
  <key>StandardErrorPath</key><string>$LOGS/capital-sellers.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
SELLERSEOF
lint_plist "$SELLERS_PLIST"
reload_plist "$SELLERS_PLIST"
echo "Installed $SELLERS_LABEL — Thursdays 10:05 Central (seller-hunt.mjs, duty_seller_hunt)."

# ─── The weekly property read ────────────────────────────────────────────────
#
# Camille's Search Console analysis and Danielle's shipping heartbeat, in one job because they answer
# halves of the same question: are her assets shipping, and is anyone finding them.
#
# BOTH ARE LOCAL JOBS AND NEITHER CAN BE AN AGENT. The Claude Code runner strips every credential
# from its environment on purpose, so it cannot reach Search Console and cannot use her `gh` auth.
# Agents research the open web; local jobs read her accounts. That split is the architecture.
#
# Monday 07:00, before the week: a performance read on Friday is one she cannot act on until Monday
# anyway, and by then it is stale.
# ─── Danielle's daily pass over the grid ────────────────────────────────────
#
# 06:20, ahead of the 06:45 sourcing sweep and well ahead of anything she reads. The side-hustle slot
# in today's contract reads what this found; an examination that ran after the contract was built
# would put yesterday's news in front of her every morning.
#
# WRAPPED IN duty-run.sh SO THE RUN REACHES `duty_grid_watch` IN D1 — "I DONT CARE IF ITS LAUNCHD OR
# D1 — THOSE SHOULD BE LINKED ANYWAY." The token here and the token in the duty row's
# task_input.$.local_job are the same string, and `validate:launchd-duty-link` proves it in both
# directions, offline.
#
# READ-ONLY. It opens no branch, no PR and no commit in any grid repository, and it never touches a
# west-peek repo — the exclusions are named in src/shared/boss/grid.mjs and applied by the run.
GRID_LABEL="com.seq.boss-grid"
cat > "$HOME/Library/LaunchAgents/$GRID_LABEL.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>$GRID_LABEL</string>
    <key>ProgramArguments</key>
    <array>
      <string>/bin/bash</string>
      <string>-lc</string>
      <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh grid-watch.mjs -- npm run --silent grid:post</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>55</integer></dict>
    <key>StandardOutPath</key><string>$LOGS/grid.log</string>
    <key>StandardErrorPath</key><string>$LOGS/grid.log</string>
    <key>RunAtLoad</key><false/>
</dict>
</plist>
PLIST
lint_plist "$HOME/Library/LaunchAgents/$GRID_LABEL.plist"
lint_plist "$HOME/Library/LaunchAgents/$GRID_LABEL.plist"
reload_plist "$HOME/Library/LaunchAgents/$GRID_LABEL.plist"

# Archive a job that now runs in the cloud (GitHub Actions or workers/jobs-runner): unload it and move
# its plist to ~/Archive/launchagents-retired-2026-11-01 (never deleted), so Mac and cloud are never both live.
cloud_moved() {
  local label="$1" plist="$HOME/Library/LaunchAgents/$1.plist" archive="$HOME/Archive/launchagents-retired-2026-11-01"
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  if [ -f "$plist" ]; then mkdir -p "$archive" && mv "$plist" "$archive/" && echo "Moved $label to the cloud; plist archived."; fi
}

# Boot out and archive every Mac plist retired in launchd/retired.txt (one runner per job).
if [ -f "$REPO/launchd/retired.txt" ]; then
  while IFS=$'\t' read -r retired_label _; do
    case "$retired_label" in ''|'#'*) continue ;; esac
    cloud_moved "$retired_label"
  done < "$REPO/launchd/retired.txt"
fi

PROPS_LABEL="com.seq.boss-properties"
PROPS_PLIST="$HOME/Library/LaunchAgents/$PROPS_LABEL.plist"

# MOVED TO THE CLOUD (1 Nov 2026): .github/workflows/job-properties.yml, Wednesday 06:45 Central.
cloud_moved "$PROPS_LABEL"

# ─── The Spry Labs weekly — one email, a short section per side business (owner, 1 Nov 2026) ────
#
# Wednesday 08:15 Central. The five weekly reports (A Player Mode, Creator Network, the portfolio's
# search outcomes, the Spry Labs site, the local guides) each compute on Wednesday 07:03-07:43 and
# upload a `spry-weekly-summary` artifact instead of emailing; scripts/ops/spry-weekly.mjs reads the
# newest of each through `gh`, waits up to 25 minutes for a late one, and sends ONE email from
# Camille. A report that never came is a plain line in that email and a fix job, never silence.
SPRYWK_LABEL="com.seq.boss-spry-weekly"
SPRYWK_PLIST="$HOME/Library/LaunchAgents/$SPRYWK_LABEL.plist"

cat > "$SPRYWK_PLIST" <<SPRYWKEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SPRYWK_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent spry:weekly</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>25</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/spry-weekly.log</string>
  <key>StandardErrorPath</key><string>$LOGS/spry-weekly.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
SPRYWKEOF
lint_plist "$SPRYWK_PLIST"
reload_plist "$SPRYWK_PLIST"
echo "Installed $SPRYWK_LABEL — Wednesday 10:25 Central (spry-weekly.mjs: the one Spry Labs weekly email)."

# ─── The Search Readiness audit — every checklist item on every grid repo site, weekly ───────────
#
# Owner, 25 Oct 2026: her pinned checklist enforces itself. Monday 06:00, before Simone's 06:40
# morning email, so the "grid repos" section lands in that Monday's email (it is told once, then
# cleared). It writes the fix queue Danielle's repair run reads; it fixes nothing itself. Through the
# vault (npm run sites:audit) for the read-only Search Console key. By hand: npm run sites:audit.
SR_LABEL="com.seq.boss-sites-audit"
SR_PLIST="$HOME/Library/LaunchAgents/$SR_LABEL.plist"
cat > "$SR_PLIST" <<SREOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SR_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent sites:audit -- --morning</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>5</integer><key>Minute</key><integer>40</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/sites-audit.log</string>
  <key>StandardErrorPath</key><string>$LOGS/sites-audit.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
SREOF
lint_plist "$SR_PLIST"
reload_plist "$SR_PLIST"
echo "Installed $SR_LABEL — Monday 05:40 Central."

# ─── The brains: the hourly local copy, and the Monday cohesion check ───────────────────────────
#
# Owner, 31 Oct 2026 (Company Brains plan). The pull writes ~/Brains/<slug>.md every hour at :23
# (npm run brains:pull); it was installed by hand first and is written here so this file stays the one
# list. The cohesion check (step 10) runs SUNDAY 18:45 Central (owner's rebalanced week, 1 Nov 2026;
# it was Monday 07:05, which lint_plist then moved to 08:05 Eastern = 07:05 Central, AFTER the 06:40
# email it was meant to feed). A Sunday record counts for the week that starts next morning
# (macCheckWeek), so Monday's email carries this week's line. It moves
# memory strays to the archive, restarts a stale pull, and posts what it found to Boss OS
# (scripts/ops/cohesion-check.mjs). Both through the vault for BOSS_PASSCODE.
BRAINS_LOGS="$HOME/Library/Logs/boss-brains"
mkdir -p "$BRAINS_LOGS"
BRAINS_PULL_LABEL="com.seq.boss-brains-pull"
BRAINS_PULL_PLIST="$HOME/Library/LaunchAgents/$BRAINS_PULL_LABEL.plist"
cat > "$BRAINS_PULL_PLIST" <<BPEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$BRAINS_PULL_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent vault:run -- npm run --silent brains:pull</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>0</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>1</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>4</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>6</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>11</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>13</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>14</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>15</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>16</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>17</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>18</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>19</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>20</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>21</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>22</integer><key>Minute</key><integer>23</integer></dict>
    <dict><key>Hour</key><integer>23</integer><key>Minute</key><integer>23</integer></dict>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$BRAINS_LOGS/pull.log</string>
  <key>StandardErrorPath</key><string>$BRAINS_LOGS/pull.err</string>
</dict></plist>
BPEOF
lint_plist "$BRAINS_PULL_PLIST"
reload_plist "$BRAINS_PULL_PLIST"
echo "Installed $BRAINS_PULL_LABEL — hourly at :23, except 07:00-10:59 (the Mac is off until 10:00; its RunAtLoad pulls at boot)."

# THE SUCCESSION BOOK (owner ruling 19 Nov 2026): Scooter's emergency book, rebuilt the 1st of
# every month at 11:10 Central from the brains, HANDOFF and GitHub; stored behind the Boss OS
# passcode and copied to her Drive (scripts/ops/succession-book.mjs). No model reads it.
# Zora's duty_succession_book since 12 Dec 2026 (0410): this one plist, through duty-run.sh, records each run.
SUCCESSION_LOGS="$HOME/Library/Logs/boss-succession"
mkdir -p "$SUCCESSION_LOGS"
SUCCESSION_LABEL="com.seq.boss-succession-book"
SUCCESSION_PLIST="$HOME/Library/LaunchAgents/$SUCCESSION_LABEL.plist"
cat > "$SUCCESSION_PLIST" <<SUCCEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SUCCESSION_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh succession-book.mjs -- npm run --silent vault:run -- npm run --silent succession:build</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Day</key><integer>1</integer><key>Hour</key><integer>11</integer><key>Minute</key><integer>10</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$SUCCESSION_LOGS/build.log</string>
  <key>StandardErrorPath</key><string>$SUCCESSION_LOGS/build.err</string>
</dict></plist>
SUCCEOF
lint_plist "$SUCCESSION_PLIST"
reload_plist "$SUCCESSION_PLIST"
echo "Installed $SUCCESSION_LABEL — the 1st at 11:10 Central."

# ZORA'S WHERE-THINGS-LIVE CHECK (overhaul task 10, 12 Dec 2026; duty_where_map, 0411): every path, runbook and
# command on src/shared/boss/maps/where.json is looked for on the Mac each Sunday 18:30 Central, and ~/README.md is
# rewritten as the pointer to the map (scripts/ops/where-map.mjs). Plain code, no model, no vault.
WHERE_MAP_LABEL="com.seq.boss-where-map"
WHERE_MAP_PLIST="$HOME/Library/LaunchAgents/$WHERE_MAP_LABEL.plist"
cat > "$WHERE_MAP_PLIST" <<WHEREEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$WHERE_MAP_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh where-map.mjs -- npm run --silent where:map</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>18</integer><key>Minute</key><integer>30</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$BRAINS_LOGS/where-map.log</string>
  <key>StandardErrorPath</key><string>$BRAINS_LOGS/where-map.err</string>
</dict></plist>
WHEREEOF
lint_plist "$WHERE_MAP_PLIST"
reload_plist "$WHERE_MAP_PLIST"
echo "Installed $WHERE_MAP_LABEL — Sunday 18:30 Central."

# ZORA'S OPEN LOOPS OWNERS (overhaul task 14, 12 Dec 2026; duty_open_loops_owners, 0411): every open row owned by a
# tool or by a seat that no longer works is given the seat whose job it is, daily 19:47 Central
# (scripts/ops/open-loops-owners.mjs). Through the vault for BOSS_PASSCODE and the readers' keys.
OWNERS_LABEL="com.seq.boss-open-loops-owners"
OWNERS_PLIST="$HOME/Library/LaunchAgents/$OWNERS_LABEL.plist"
cat > "$OWNERS_PLIST" <<OWNERSEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$OWNERS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh open-loops-owners.mjs -- npm run --silent vault:run -- npm run --silent open-loops:owners</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>19</integer><key>Minute</key><integer>47</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$BRAINS_LOGS/open-loops-owners.log</string>
  <key>StandardErrorPath</key><string>$BRAINS_LOGS/open-loops-owners.err</string>
</dict></plist>
OWNERSEOF
lint_plist "$OWNERS_PLIST"
reload_plist "$OWNERS_PLIST"
echo "Installed $OWNERS_LABEL — daily 19:47 Central."

# THE QUARTERLY AI KEYS CHECK (her ask, 11 Dec 2026: "u can check 1 per qtr not weekly"). One free,
# read-only call per AI key on the AI keys map; last 4 characters and results go to Boss OS's private
# store (npm run ai-keys:check, POST /api/boss/ai-keys/check). launchd has no month in the
# Schedule's slots, so it wakes 10:15 Central on the 1st-5th of every month and the script acts only
# on the first business day of Jan, Apr, Jul and Oct (or a later wake that quarter with no check yet).
AIKEYS_LOGS="$HOME/Library/Logs/boss-ai-keys"
mkdir -p "$AIKEYS_LOGS"
AIKEYS_LABEL="com.seq.boss-ai-keys"
AIKEYS_PLIST="$HOME/Library/LaunchAgents/$AIKEYS_LABEL.plist"
cat > "$AIKEYS_PLIST" <<AIKEYSEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$AIKEYS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent ai-keys:check</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Day</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>15</integer></dict>
    <dict><key>Day</key><integer>2</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>15</integer></dict>
    <dict><key>Day</key><integer>3</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>15</integer></dict>
    <dict><key>Day</key><integer>4</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>15</integer></dict>
    <dict><key>Day</key><integer>5</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>15</integer></dict>
  </array>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$AIKEYS_LOGS/check.log</string>
  <key>StandardErrorPath</key><string>$AIKEYS_LOGS/check.err</string>
</dict></plist>
AIKEYSEOF
lint_plist "$AIKEYS_PLIST"
reload_plist "$AIKEYS_PLIST"
echo "Installed $AIKEYS_LABEL — the 1st-5th at 10:15 Central; checks on a quarter's first business day."

# THE COHESION CHECK: Zora's duty_cohesion since 12 Dec 2026 (0410). This one plist, through duty-run.sh, records each run.
COHESION_LABEL="com.seq.boss-cohesion"
COHESION_PLIST="$HOME/Library/LaunchAgents/$COHESION_LABEL.plist"
cat > "$COHESION_PLIST" <<COHEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$COHESION_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh cohesion-check.mjs -- npm run --silent vault:run -- npm run --silent brains:cohesion</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>18</integer><key>Minute</key><integer>45</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$BRAINS_LOGS/cohesion.log</string>
  <key>StandardErrorPath</key><string>$BRAINS_LOGS/cohesion.err</string>
</dict></plist>
COHEOF
lint_plist "$COHESION_PLIST"
reload_plist "$COHESION_PLIST"
echo "Installed $COHESION_LABEL — Sunday 18:45 Central (counts for the week that starts Monday)."

# Time-2-Read's money numbers (owner's approval, 1 Nov 2026): paying subscribers, MRR, trial starts,
# trial -> paid rate and free signups, read from the dailystory Supabase tables (and live Stripe once a
# Time-2-Read restricted key is in the vault) into the time-2-read brain's Numbers rows, which the
# Scoreboard reads. Wednesday 07:30 Central, ahead of the Wednesday Spry Labs weekly email. One vault
# read per run (vault:run) carries BOSS_PASSCODE and DAILYSTORY_SUPABASE_SERVICE_ROLE_KEY. A source it
# cannot read is a named "not read: <reason>" in the cell (scripts/brains/t2r-numbers.mjs).
T2R_NUMBERS_LABEL="com.seq.boss-t2r-numbers"
T2R_NUMBERS_PLIST="$HOME/Library/LaunchAgents/$T2R_NUMBERS_LABEL.plist"
# MOVED TO THE CLOUD (1 Nov 2026): .github/workflows/job-t2r-numbers.yml, Wednesday 07:30 Central.
cloud_moved "$T2R_NUMBERS_LABEL"

# ─── Marketplace listings: real job photos first (owner ruling, 1 Nov 2026) ───────────────────────
#
# "Before each refresh or new listing, first use real P&P job photos and clips … newest first.
# Prefer real work over stock or AI images. When there's nothing new from the last 2 weeks, ask ME
# … at most once a week." The listings job itself (com.seq.boss-fb-renew) only fires on renewal
# days, so a weekly ask tied to it could be missed for weeks; this runs daily, independently, at
# 06:20 — before Simone's 06:40 morning email — so a due ask is never later than the next morning.
PNP_PHOTOS_LABEL="com.seq.boss-pnp-photos"
PNP_PHOTOS_PLIST="$HOME/Library/LaunchAgents/$PNP_PHOTOS_LABEL.plist"
PNP_PHOTOS_LOGS="$HOME/Library/Logs/boss-pnp-photos"
mkdir -p "$PNP_PHOTOS_LOGS"
cat > "$PNP_PHOTOS_PLIST" <<PNPPEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$PNP_PHOTOS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent pnp:photo-ask</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>11</integer><key>Minute</key><integer>15</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$PNP_PHOTOS_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$PNP_PHOTOS_LOGS/launchd.err</string>
</dict></plist>
PNPPEOF
lint_plist "$PNP_PHOTOS_PLIST"
reload_plist "$PNP_PHOTOS_PLIST"
echo "Installed $PNP_PHOTOS_LABEL — daily 11:15 Central."

# ─── The Scorecard — daily 06:10 Central; Mondays it judges (owner ruling, 1 Nov 2026) ───────────────
#
# "Nothing runs unmeasured": every initiative's real number is read through the vault and judged on
# Mondays (version B once, then pause; no number = repairs), and the section lands in Simone's 06:40
# email. Other days it only switches back on what she restarted with the one-tap link. On the Mac
# because every reader's key lives in the vault here. scripts/ops/scorecard-monday.mjs.
SCORECARD_LABEL="com.seq.boss-scorecard"
SCORECARD_PLIST="$HOME/Library/LaunchAgents/$SCORECARD_LABEL.plist"
SCORECARD_LOGS="$HOME/Library/Logs/boss-scorecard"
mkdir -p "$SCORECARD_LOGS"
cat > "$SCORECARD_PLIST" <<SCOREEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SCORECARD_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent scorecard:monday</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>50</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$SCORECARD_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$SCORECARD_LOGS/launchd.err</string>
</dict></plist>
SCOREEOF
lint_plist "$SCORECARD_PLIST"
reload_plist "$SCORECARD_PLIST"
echo "Installed $SCORECARD_LABEL — daily 05:50 Central (judges on Mondays)."

# ─── Kendra's stray sweep — the 1st of each month, 09:45 Central (owner ruling, 1 Nov 2026) ─────────
#
# Compares everything running (the Schedule, this Mac's launchd jobs, every repo's GitHub and Worker
# crons) with the Scorecard; anything running with no row gets a default row in Boss OS, logged.
# scripts/ops/scorecard-sweep.mjs.
SCSWEEP_LABEL="com.seq.boss-scorecard-sweep"
SCSWEEP_PLIST="$HOME/Library/LaunchAgents/$SCSWEEP_LABEL.plist"
SCSWEEP_LOGS="$HOME/Library/Logs/boss-scorecard-sweep"
mkdir -p "$SCSWEEP_LOGS"
cat > "$SCSWEEP_PLIST" <<SCSWEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SCSWEEP_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent scorecard:sweep</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Day</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>50</integer></dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$SCSWEEP_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$SCSWEEP_LOGS/launchd.err</string>
</dict></plist>
SCSWEOF
lint_plist "$SCSWEEP_PLIST"
reload_plist "$SCSWEEP_PLIST"
echo "Installed $SCSWEEP_LABEL — the 1st of each month, 10:50 Central."

# ─── The Search Readiness repair pass — weekly, Tuesday; the DUTY ROW is the clock ────────────────
#
# Owner, 25 Oct 2026: the queue was worked to empty that day; after that it runs WEEKLY, Tuesday 06:30
# Central (07:30 until the approved week of 1 Nov 2026) (Monday is crowded), working from Monday's 06:00 audit queue; the audit stays Monday. The
# schedule lives on duty_search_readiness_repair (migration 0305); launchd ticks daily and asks the row
# (--only-if-due), the same shape as the Thursday Ahrefs pass. By hand: bash scripts/ops/search-readiness-fix.sh
SRF_LABEL="com.seq.boss-sr-fix"
SRF_PLIST="$HOME/Library/LaunchAgents/$SRF_LABEL.plist"
cat > "$SRF_PLIST" <<SRFEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SRF_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh search-readiness-fix.sh --only-if-due -- bash $REPO/scripts/ops/search-readiness-fix.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>22</integer><key>Minute</key><integer>15</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_AI_RUNNER</key><string>auto</string></dict>
  <key>StandardOutPath</key><string>$LOGS/sr-fix.log</string>
  <key>StandardErrorPath</key><string>$LOGS/sr-fix.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
SRFEOF
lint_plist "$SRF_PLIST"
reload_plist "$SRF_PLIST"
echo "Installed $SRF_LABEL — daily 22:15 Central tick (heavy: night only, 21 Nov 2026), weekly Tuesday-night work (asks the duty row)."

# ─── The Search Readiness run resumes by itself (25 Oct 2026) ─────────────────────────────────────
#
# A network outage stopped every pass of that day's run and nothing restarted it. The runner keeps
# ~/.boss-os/search-readiness/run-unfinished.json from start to end. This job is a KeepAlive on that
# PATH, not a poll: idle (no file) it never runs; while the file exists launchd runs the cheap local
# check at most every 15 minutes (ThrottleInterval), which resumes a run whose pid is dead and does
# nothing beside a live one. The resume goes through duty-run.sh inside the runner, so this plist
# names no duty (validate:launchd-duty-link counts the one daily tick above).
SRR_LABEL="com.seq.boss-sr-resume"
SRR_PLIST="$HOME/Library/LaunchAgents/$SRR_LABEL.plist"
mkdir -p "$HOME/.boss-os/search-readiness"
cat > "$SRR_PLIST" <<SRREOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SRR_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/search-readiness-fix.sh --resume-if-unfinished</string>
  </array>
  <key>KeepAlive</key>
  <dict><key>PathState</key><dict><key>$HOME/.boss-os/search-readiness/run-unfinished.json</key><true/></dict></dict>
  <key>ThrottleInterval</key><integer>900</integer>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_AI_RUNNER</key><string>auto</string></dict>
  <key>StandardOutPath</key><string>$LOGS/sr-resume.log</string>
  <key>StandardErrorPath</key><string>$LOGS/sr-resume.err</string>
</dict></plist>
SRREOF
lint_plist "$SRR_PLIST"
reload_plist "$SRR_PLIST"
echo "Installed $SRR_LABEL — resumes an unfinished Search Readiness run within 15 minutes."

# ─── Simone's publication chase — RETIRED 14 September 2026 ─────────────────
#
# `duty_kdp_publication` chased KDP case #51496198 until the books were Live. Six of the seven went
# Live on 12 September; she stopped the commitment by email on the 14th ("please close out the kdp
# upload issue"). Migration 0244 retires the duty. This block used to write `com.seq.kdp-watch`
# (Mon/Wed/Fri 09:23); it now makes sure that job is gone, because on 14 September it fired for a
# duty production no longer had and emailed her about a case that had closed two days earlier.
#
# The script and prompt stay in the repo as history and can still be run by hand (`npm run
# kdp:check`); they read `chase.open` from Boss OS first and stop when there is nothing to chase.
# The standing surface duty below is what she asked for going forward.
KDP_LABEL="com.seq.kdp-watch"
KDP_PLIST="$HOME/Library/LaunchAgents/$KDP_LABEL.plist"
if [ -f "$KDP_PLIST" ]; then
  launchctl unload "$KDP_PLIST" 2>/dev/null || true
  mv "$KDP_PLIST" "$KDP_PLIST.retired-2026-09-14"
  echo "Retired $KDP_LABEL — the case is closed; the plist is kept beside its old name."
fi
launchctl bootout "gui/$(id -u)/$KDP_LABEL" 2>/dev/null || true
rm -f "$HOME/bin/kdp-watch.sh" "$HOME/bin/kdp-watch-prompt.md"

# ─── Simone's standing KDP triage ────────────────────────────────────────────
#
# "u need to make sure simone has a dedicated task for handling anything related to KDP so she needs
# to check for any KDP emails and read them and determine if she needs to take action."
#
# THE CASE WATCH ABOVE ENDED; THIS IS PERMANENT. A title taken down on a Saturday should not wait
# until Monday to be noticed, so it is daily.
#
# 09:30 — the slot it has always had.
SURFACE_LABEL="com.seq.kdp-surface"
SURFACE_PLIST="$HOME/Library/LaunchAgents/$SURFACE_LABEL.plist"
SURFACE_LOGS="$HOME/Library/Logs/kdp-surface"

mkdir -p "$SURFACE_LOGS"
chmod +x "$REPO/scripts/ops/kdp-surface.sh"
ln -sfn "$REPO/scripts/ops/kdp-surface.sh" "$HOME/bin/kdp-surface.sh"
ln -sfn "$REPO/scripts/ops/kdp-surface-prompt.md" "$HOME/bin/kdp-surface-prompt.md"

cat > "$SURFACE_PLIST" <<SURFEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SURFACE_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/duty-run.sh kdp-surface.sh -- bash $REPO/scripts/ops/kdp-surface.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Day</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>30</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$SURFACE_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$SURFACE_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
SURFEOF
lint_plist "$SURFACE_PLIST"
reload_plist "$SURFACE_PLIST"
echo "Installed $SURFACE_LABEL — the 1st at 10:30 Central."

# ─── Simone ACTING: the covers she approved, put up, and Publish pressed ─────
#
# THE JOB THAT DID NOT EXIST, AND ITS ABSENCE COST TWO DAYS.
#
# On 9 September at 14:00 seven replacement covers were raised in her Inbox. At 14:30 she approved
# them. `approvals/resume.ts` fired its `kdp_cover_upload` handler, stamped `executed_at`, wrote
# `execution_status = 'executed'` — and its entire effect was a sentence on the deliverable saying
# what Simone would do on her NEXT RUN. No run does it. The two KDP jobs above are `claude -p`
# processes that read Amazon and report, and a scheduled `claude -p` has no browser tools at all.
#
# So this is not a missing approval or a missing consumer. It is a consumer that recorded an
# intention, stamped a receipt, and handed off to a scheduled run THAT WAS NEVER SCHEDULED. This
# stanza is that run, and `validate:approval-promise` now fails the build if a resume handler ever
# again promises work to a job nothing installs.
#
# 09:45, after the case watch (09:23) and the triage (09:30), so the three never race for a session
# and this one runs with the day's determination already filed.
#
# IT ASKS HER FOR NOTHING. Her approval is found and acted on; no judgement call is raised and
# nothing she has not approved is ever published. WEEKLY, Monday 09:45, since 8 Nov 2026 (migration 0358;
# owner: "simone kdp needs to be weekly or less"): daily signed in to Amazon ~30 times a month for a line
# with no sales, and every sign-in risks a picture check that lands on her.
PUBLISH_LABEL="com.seq.kdp-publish"
PUBLISH_PLIST="$HOME/Library/LaunchAgents/$PUBLISH_LABEL.plist"
PUBLISH_LOGS="$HOME/Library/Logs/kdp-publish"
mkdir -p "$PUBLISH_LOGS" "$HOME/bin"
chmod +x "$REPO/scripts/ops/kdp-publish.sh" 2>/dev/null || true
ln -sfn "$REPO/scripts/ops/kdp-publish.sh" "$HOME/bin/kdp-publish.sh"

cat > "$PUBLISH_PLIST" <<PUBEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$PUBLISH_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/duty-run.sh kdp-publish.sh -- bash $REPO/scripts/ops/kdp-publish.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>22</integer><key>Minute</key><integer>15</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$PUBLISH_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$PUBLISH_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
PUBEOF
lint_plist "$PUBLISH_PLIST"
reload_plist "$PUBLISH_PLIST"
echo "Installed $PUBLISH_LABEL — Sundays 22:15 Central (heavy: a browser run, at night)."

# ─── Monique's mailbox sweep ─────────────────────────────────────────────────
#
# The "missed connections" feature that has been the first outstanding item in OPERATIONS.md since
# it was written: an old buyer asked about a company, recent mail shows somebody has access to it,
# and nothing ever connected the two. `duty_mailbox_sweep` names Monique as the owner and this job
# as the executor, for the same reason Simone's does — matching a past enquiry against present
# supply needs SUBJECTS AND BODIES, and the Claude Code runner strips every credential from an
# agent's environment on purpose.
#
# SUNDAY 18:30, HALF AN HOUR AFTER THE NETWORK REFRESH AT 18:00, and the order is the whole reason
# for the gap. The refresh rebuilds the touch list and the code-name map from mail metadata; the
# sweep names every person by code name and reasons about who has gone quiet. Running the meaning
# pass against a week-old map would produce findings about people who wrote on Friday and would have
# no code name at all for anyone new.
MAILBOX_LABEL="com.seq.boss-mailbox"
MAILBOX_PLIST="$HOME/Library/LaunchAgents/$MAILBOX_LABEL.plist"
MAILBOX_LOGS="$HOME/Library/Logs/mailbox-sweep"

mkdir -p "$MAILBOX_LOGS" "$HOME/.boss-os/mailbox"
chmod +x "$REPO/scripts/ops/mailbox-sweep.sh"

# One copy of each, and the repo holds it.
ln -sfn "$REPO/scripts/ops/mailbox-sweep.sh" "$HOME/bin/mailbox-sweep.sh"
ln -sfn "$REPO/scripts/ops/mailbox-sweep-prompt.md" "$HOME/bin/mailbox-sweep-prompt.md"

cat > "$MAILBOX_PLIST" <<MBXEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$MAILBOX_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/duty-run.sh mailbox-sweep.sh -- bash $REPO/scripts/ops/mailbox-sweep.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>18</integer><key>Minute</key><integer>30</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$MAILBOX_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$MAILBOX_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
MBXEOF
lint_plist "$MAILBOX_PLIST"
reload_plist "$MAILBOX_PLIST"
echo "Installed $MAILBOX_LABEL — Sunday 18:30 Central."

# ─── Danielle's weekly Ahrefs audit pass ─────────────────────────────────────
#
# WEEKLY ON THURSDAY, per her instruction of 17 Sep 2026: "fix danielle so she fixes the shit and
# does it on a schedule that makes sense". That supersedes "1x per month is fine" of 13 Sep, which
# was a fair trade made before any arrival data existed. The data now does: the first pass ever to
# complete reported 48 Site Audit mails across 23 projects in 14 days, and error counts that move
# week on week (porchandparty901: 331 -> 118). A monthly pass grades a crawl already superseded
# three times.
#
# THE DUTY ROW CARRIES THE CADENCE (migration 0246, which replaced 0232's monthly). This plist
# fires the DAILY tick that asks whether it is due - and that is the part that must not be read as
# the schedule. The cadence lives in one place, next_due_at, so there is no second clock here to
# fall out of step with it.
#
# 06:00 CENTRAL, AND THE HOUR IS DERIVED. Every Site Audit mail from sa@ahrefs.com was timed before
# this was chosen: Thu 27 Aug 02:20-02:31 UTC, Thu 3 Sep 01:07-03:58, Thu 10 Sep 01:07-02:42.
# Ahrefs recrawls the account and delivers overnight UTC, which is the previous evening here. 06:00
# Central is 11:00 UTC - seven hours after the latest arrival ever observed, and the start of her
# day, so a PR she has to merge is waiting when she opens the machine. Running BEFORE the batch
# lands would grade the previous crawl.
#
# ─── DAILY TICK, MONTHLY WORK, AND WHY IT IS NOT A WIDER SCHEDULE ────────────
#
# MEASURED 13 Sep 2026: this job was LOADED with runs = 0 and last exit code "(never exited)". It
# had never fired once, and the log directory was empty. The cause is benign - the plist file is
# dated 11 Sep 18:06, AFTER that week's Thursday 06:00 window, so its first occurrence had simply
# not come round - and that is exactly why the design had to change rather than the schedule widen.
#
# A StartCalendarInterval naming ONE moment a week had one chance to fire, and it looks identical
# whether it is waiting or dead. She runs a laptop that sleeps on battery. launchd does re-fire a
# missed calendar entry when the machine WAKES, so ordinary sleep was already covered - but a
# machine shut down through the moment loses the whole period, from a job whose whole value is that
# it keeps happening. That was a month under 0232's monthly cadence and is a week under 0246's; the
# hazard is the ONE-CHANCE-TO-FIRE SHAPE, not the length of the period, which is why returning to
# weekly does not bring it back.
#
# So the entry fires EVERY DAY at 06:00 and `duty-run.sh --only-if-due` asks the duty row whether
# there is work. `next_due_at` is the only clock, so there is no second schedule to drift. On
# six days out of seven the tick exits 0 in under a second having deliberately done nothing AND
# SAID SO in its log; on the day the work is due, it runs. A missed day now costs a DAY instead of
# the whole period, and a day that launchd misses entirely is picked up by tomorrow's.
#
# AN UNREACHABLE BOSS OS IS A FAILURE, NOT A SKIP - duty-due.mjs exits 10 for "not due" and
# something else for "could not tell", and the wrapper keeps them apart. Conflating them would let
# an outage on the 1st retire the job in silence.
#
# THE FLAG COMES AFTER THE SCRIPT NAME so validate:launchd-duty-link still reads the local_job
# immediately after `duty-run.sh` and the launchd-to-duty link stays provable offline.
#
# A LOCAL JOB AND NOT AN AGENT, for three separate reasons: it reads the contents of her mailbox,
# which the Claude Code runner cannot; it needs working copies, git and gh, which a Worker has none
# of; and it proves each fix with that repository's own validators, which means running them.
AHREFS_LABEL="com.seq.boss-ahrefs-audit"
AHREFS_PLIST="$HOME/Library/LaunchAgents/$AHREFS_LABEL.plist"
AHREFS_LOGS="$HOME/Library/Logs/ahrefs-audit-fix"

mkdir -p "$AHREFS_LOGS" "$HOME/.boss-os/site-audit"
chmod +x "$REPO/scripts/ops/ahrefs-audit-fix.sh"

ln -sfn "$REPO/scripts/ops/ahrefs-audit-fix.sh" "$HOME/bin/ahrefs-audit-fix.sh"
ln -sfn "$REPO/scripts/ops/ahrefs-audit-fix-prompt.md" "$HOME/bin/ahrefs-audit-fix-prompt.md"

cat > "$AHREFS_PLIST" <<AHREOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$AHREFS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/duty-run.sh ahrefs-audit-fix.sh --only-if-due -- bash $REPO/scripts/ops/ahrefs-audit-fix.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>22</integer><key>Minute</key><integer>15</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$AHREFS_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$AHREFS_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
AHREOF
lint_plist "$AHREFS_PLIST"
reload_plist "$AHREFS_PLIST"
echo "Installed $AHREFS_LABEL — daily 22:15 Central tick (heavy: night only, 21 Nov 2026), weekly Thursday-night work (asks the duty row)."

# ─── The AI answers loop's weekly read (her ask, 22 Nov 2026; weekly by her yes) ──
#
# `duty_ai_visibility` (migration 0377), executor scripts/ops/ai-visibility.sh: a locked Claude session
# reads OpenSEO's six weekly runs through the openseo plugin (nine read-only tools,
# scripts/ops/ai-visibility-permissions.json) and code posts the week to Boss OS Growth.
# DAILY 12:00 CENTRAL TICK, WEEKLY TUESDAY WORK (the duty row decides through --only-if-due). All six
# OpenSEO checks run Tuesday 04:00 UTC; 12:00 Central is 14 hours later and LIGHT (10:00-21:59).
AIV_LABEL="com.seq.boss-ai-visibility"
AIV_PLIST="$HOME/Library/LaunchAgents/$AIV_LABEL.plist"
AIV_LOGS="$HOME/Library/Logs/ai-visibility"

mkdir -p "$AIV_LOGS"
chmod +x "$REPO/scripts/ops/ai-visibility.sh"
ln -sfn "$REPO/scripts/ops/ai-visibility.sh" "$HOME/bin/ai-visibility.sh"

cat > "$AIV_PLIST" <<AIVEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$AIV_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/duty-run.sh ai-visibility.sh --only-if-due -- bash $REPO/scripts/ops/ai-visibility.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>0</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$AIV_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$AIV_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
AIVEOF
lint_plist "$AIV_PLIST"
reload_plist "$AIV_PLIST"
echo "Installed $AIV_LABEL — daily 12:00 Central tick (LIGHT), weekly Tuesday read (asks the duty row)."

# ─── Noelle, the Director of Growth (full Claude Code with her persona; her go 24 Nov 2026) ─────────────
#
# scripts/ops/noelle.sh starts Claude Code as Noelle in ~/Work/noelle (builder tools, the rules file, skills) inside
# Claude Code's OS sandbox (scripts/ops/lib/noelle-sandbox.sh); her guard scripts/ops/noelle-guard.mjs holds the
# checks judged by name. A TICK EVERY 30 MINUTES, ANY: each tick claims a call
# from Sequoia (10:00-22:59 Central, answered within 30 minutes) or asks `noelle.mjs due` and runs only on Sundays at the
# day's slot (10:00-20:58, never on the hour; no daily run since 5 Dec 2026), or two hours after a stopped run. No duty
# row: the Worker's 22:05 watch (duty_growth_director) names a Sunday with no recorded run. Free ladder: Claude, then Codex (ai-run); with both
# out, her call is answered by the Boss OS ladder (Workers AI, then Gemini).
NOELLE_LABEL="com.seq.boss-noelle"
NOELLE_PLIST="$HOME/Library/LaunchAgents/$NOELLE_LABEL.plist"
NOELLE_LOGS="$HOME/Library/Logs/noelle"

mkdir -p "$NOELLE_LOGS"
chmod +x "$REPO/scripts/ops/noelle.sh"
ln -sfn "$REPO/scripts/ops/noelle.sh" "$HOME/bin/noelle.sh"

cat > "$NOELLE_PLIST" <<NOELLEEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$NOELLE_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/noelle.sh</string>
  </array>
  <key>StartInterval</key><integer>1800</integer>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$NOELLE_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$NOELLE_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
NOELLEEOF
lint_plist "$NOELLE_PLIST"
reload_plist "$NOELLE_PLIST"
echo "Installed $NOELLE_LABEL — a tick every 30 minutes (ANY): her calls 10:00-22:59, her weekly run Sundays at its slot (no daily run)."

# ─── Danielle's on-demand repo-change lane ───────────────────────────────────
#
# Plan B, approved 20 September 2026. She emails boss@ with `#danielle`, a grid repo and/or a Drive
# folder, and instructions; this job does the rest on her Mac — plan (Opus), ask her, build on her
# answers (Sonnet), PR, land on green through ~/bin/land, prove it live, email the proof. Task kind
# `repo_change`, executor `repo-change.sh`; `validate:duty-delivery` and `validate:repo-lane` pin
# the pair and the landing rule.
#
# EVERY 20 MINUTES, 06:00–22:00 CENTRAL, AND WHY THAT IS NOT THE POLL SHE OBJECTED TO. The 96x/day
# runaway she stopped was a Worker waking itself to drain a queue that receives one item a morning.
# This is her Mac making ONE authenticated GET (~1 ms of Worker CPU) and exiting in about a second
# when nothing is claimable — and the lane is a conversation: she emails, the plan comes back, she
# replies, the build starts. A six-times-a-day cadence would make each of those legs wait hours;
# twenty minutes is the longest wait that still feels like an employee answering. 49 ticks a day;
# nothing at night, because a plan email at 03:00 is not a plan she reads at 03:00.
#
# IT IS NOT A STANDING DUTY AND NOT WRAPPED IN duty-run.sh, deliberately. A standing duty has a
# cadence and goes stale against it; this lane has work only when she sends some, and its runs are
# recorded on the task and the `repo_changes` row it claimed — the D1 link is per task, which is
# the finer record. A duty row here would read "overdue" every quiet week and cry wolf.
#
# ONE LIVE RUN PER TASK is the Worker's rule at the claim; the lock in repo-change.sh is the
# machine's — two ticks cannot overlap, and a build in progress makes the next tick step aside.
RC_LABEL="com.seq.boss-repo-change"
RC_PLIST="$HOME/Library/LaunchAgents/$RC_LABEL.plist"
RC_LOGS="$HOME/Library/Logs/repo-change"

mkdir -p "$RC_LOGS" "$HOME/.boss-os/repo-change"
chmod +x "$REPO/scripts/ops/repo-change.sh" "$REPO/scripts/ops/repo-change.mjs" "$REPO/scripts/ops/drive-pull.mjs"
ln -sfn "$REPO/scripts/ops/repo-change.sh" "$HOME/bin/repo-change.sh"
ln -sfn "$REPO/scripts/ops/repo-change-prompt.md" "$HOME/bin/repo-change-prompt.md"

RC_INTERVALS=""
for H in 10 11 12 13 14 15 16 17 18 19 20 21; do
  for M in 0 20 40; do
    RC_INTERVALS="$RC_INTERVALS    <dict><key>Hour</key><integer>$H</integer><key>Minute</key><integer>$M</integer></dict>
"
  done
done

cat > "$RC_PLIST" <<RCEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$RC_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/repo-change.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
$RC_INTERVALS  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string><key>BOSS_OS_DEVICE_ID</key><string>$DEVICE_ID</string></dict>
  <key>StandardOutPath</key><string>$RC_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$RC_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
RCEOF
lint_plist "$RC_PLIST"
reload_plist "$RC_PLIST"
echo "Installed $RC_LABEL — every 20 minutes 10:00–21:40 Central (on-demand heavy work, never in the Mac's rest) (repo-change.sh, task kind repo_change)."

# ─── Simone does it by email (25 Oct 2026): lookups, drafts, bounce checks, notices ──
chmod +x "$REPO/scripts/ops/install-simone-commands.sh"
BOSS_OS_REPO="$REPO" bash "$REPO/scripts/ops/install-simone-commands.sh"
SIMONE_CMD_LABEL="com.seq.boss-simone-commands"

# ─── The tail on her Boss OS mail ────────────────────────────────────────────
#
# Owner, 22 Oct 2026: every job she emails Boss OS gets one bounded tail agent that follows it to
# done, fixes friction at the root, and emails her a report from Simone. Its own installer, so it can
# be (re)installed alone without reloading the lanes above.
MAILTAIL_LABEL="com.seq.boss-mail-tail"
# Camille's research pages run in their own folder (RESEARCH_PAGE_DIR in src/shared/boss/research/page.mjs).
mkdir -p "$HOME/.boss-os/research"
# Her Chrome jobs too (CHROME_JOB_DIR in src/shared/boss/intake/chromeJob.mjs).
mkdir -p "$HOME/.boss-os/chrome-jobs"
BOSS_OS_REPO="$REPO" bash "$REPO/scripts/ops/install-boss-mail-tail.sh"

# ─── Monique's comment watch ─────────────────────────────────────────────────
#
# Owner, 21 Sep 2026. Weekly: read every new comment on the YouTube channel, propose what to do
# about the negative ones and the questions, email her the numbered digest from monique@, and act
# ONLY on her reply (`1 delete`, `2 reply as drafted`, `3 reply: <words>`, `4 ignore`, or `your
# call`). The sweep and the act run in ~/GitHub/how-we-know (`loop/comments.py`) with that
# channel's own credential; this job is the wrapper, the digest and the instruction record live in
# Boss OS (`duty_youtube_comment_watch`, `comment_watch_items`).
#
# WEDNESDAY 14:00 CENTRAL, NOT 08:00. Her correction the same day: too much already fires at 08:00.
# The inventory has this Mac busy 06:00–09:45, 10:07, 11:11, 12:35, 18:07–18:35 and 23:00, and
# Wednesday carries only the 07:00 packet reminder; nothing fires 12:35–18:00 on any weekday. The
# hourly tick marks the duty due at 14:00; this slot claims it at 14:05.
#
# TWO SLOTS A DAY. The runner asks the duty row whether the sweep is due (it is, on Wednesdays),
# and runs the ACT half on every slot — so her reply to the digest is applied the same day, at
# 14:05 or 19:05 (nothing else on the Mac at 19:xx), never a week later. A slot with nothing
# pending prints NOTHING_PENDING and exits 0. `validate:launchd-duty-link` ties this token to the
# duty row; `validate:comment-act-instructed` pins that act reads only instructed rows.
CW_LABEL="com.seq.boss-comment-watch"
CW_PLIST="$HOME/Library/LaunchAgents/$CW_LABEL.plist"
CW_LOGS="$HOME/Library/Logs/youtube-comment-watch"

mkdir -p "$CW_LOGS"
chmod +x "$REPO/scripts/ops/youtube-comment-watch.sh"
ln -sfn "$REPO/scripts/ops/youtube-comment-watch.sh" "$HOME/bin/youtube-comment-watch.sh"

cat > "$CW_PLIST" <<CWEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$CW_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>bash $REPO/scripts/ops/duty-run.sh youtube-comment-watch.sh -- bash $REPO/scripts/ops/youtube-comment-watch.sh</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>14</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Hour</key><integer>19</integer><key>Minute</key><integer>5</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$CW_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$CW_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
CWEOF
lint_plist "$CW_PLIST"
reload_plist "$CW_PLIST"
echo "Installed $CW_LABEL — daily 14:05 and 19:05 Central slots; the sweep runs when the duty is due (Wednesday 14:00), the act half every slot."

# ─── boss fix L: Monique's morning LP run (replaces the connector digest) ────────
#
# Owner, 23 Oct 2026, ruling 10: every positive LP reply gets a reply held in its own thread, and
# the morning email carries Send as is / Edit, then send / Skip. lp-daily.mjs reads
# sequoia@westpeek.ventures through the delegation. It REPLACES lp-replies.sh, which read the
# mailbox through the claude.ai Gmail connector — bound to her PERSONAL account — and reported zero
# replies every morning while 50+ arrived. Same label, so the readiness check below still finds it.
#
# Due-gated retries at 06:30 and 08:45 recover a reboot or failure without repeating success.
# 06:15: before Simone's 06:40 morning email reads ~/.boss-os/morning/lp.json.
LP_LABEL="com.seq.boss-lp"
LP_PLIST="$HOME/Library/LaunchAgents/$LP_LABEL.plist"
LP_LOGS="$HOME/Library/Logs/lp-daily"

mkdir -p "$LP_LOGS" "$HOME/.boss-os/lp" "$HOME/.boss-os/morning"
rm -f "$HOME/bin/lp-replies.sh" "$HOME/bin/lp-replies-prompt.md"

cat > "$LP_PLIST" <<LPEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LP_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh lp-daily.mjs --only-if-due -- npm run --silent lp:daily</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>45</integer></dict>
    <dict><key>Hour</key><integer>6</integer><key>Minute</key><integer>0</integer></dict>
    <dict><key>Hour</key><integer>10</integer><key>Minute</key><integer>45</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LP_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$LP_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
LPEOF
lint_plist "$LP_PLIST"
reload_plist "$LP_PLIST"
echo "Installed $LP_LABEL — daily 05:45, 06:00 and 10:45 Central (lp-daily.mjs: held LP replies for the morning email)."

# ─── Simone's daily inbox clean-out (owner, 29 Nov 2026) ─────────────────────────
#
# "she should also clean out my inbox daily and divide things into labels and keep the things she thinks i will
# read". inbox-tidy.mjs --auto archives only when ~/.boss-os/inbox-tidy/LIVE exists; until then a dry run. 05:55
# is a due-gated retry (it ends by 06:25, before the Mac-day cutoff at 06:30) for a reboot or failure; it never repeats a success.
TIDY_LABEL="com.seq.boss-inbox-tidy"
TIDY_PLIST="$HOME/Library/LaunchAgents/$TIDY_LABEL.plist"
TIDY_LOGS="$HOME/Library/Logs/inbox-tidy"
mkdir -p "$TIDY_LOGS" "$HOME/.boss-os/inbox-tidy"
chmod 700 "$HOME/.boss-os/inbox-tidy"
cat > "$TIDY_PLIST" <<TIDYEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$TIDY_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh inbox-tidy.mjs --only-if-due -- npm run --silent inbox-tidy -- --auto</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>55</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$TIDY_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$TIDY_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
TIDYEOF
lint_plist "$TIDY_PLIST"
reload_plist "$TIDY_PLIST"
echo "Installed $TIDY_LABEL — daily 05:30 and 05:55 Central (inbox-tidy.mjs: dry run until the LIVE file exists)."

# The business kit's daily loops (4 Dec 2026): one duty per business on src/shared/boss/businesses/roster.mjs,
# owned by its seat, each through its own duty-run.sh token (business-loop-<key>.mjs), run one after another
# (";" so one business's stop never skips the next). Read-only; writes the morning sections businesses and
# business_status. 05:45 is a due-gated retry.
LOOPS_LABEL="com.seq.boss-business-loops"
LOOPS_PLIST="$HOME/Library/LaunchAgents/$LOOPS_LABEL.plist"
LOOPS_LOGS="$HOME/Library/Logs/business-loops"
mkdir -p "$LOOPS_LOGS"
cat > "$LOOPS_PLIST" <<LOOPSEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LOOPS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh business-loop-wkys.mjs --only-if-due -- node scripts/vault/vault.mjs run -- node scripts/ops/business-loop-wkys.mjs ; bash $REPO/scripts/ops/duty-run.sh business-loop-time-2-read.mjs --only-if-due -- node scripts/vault/vault.mjs run -- node scripts/ops/business-loop-time-2-read.mjs ; bash $REPO/scripts/ops/duty-run.sh business-loop-industry-guides.mjs --only-if-due -- node scripts/vault/vault.mjs run -- node scripts/ops/business-loop-industry-guides.mjs ; bash $REPO/scripts/ops/duty-run.sh business-loop-youtube.mjs --only-if-due -- node scripts/vault/vault.mjs run -- node scripts/ops/business-loop-youtube.mjs ; bash $REPO/scripts/ops/duty-run.sh business-loop-kdp.mjs --only-if-due -- node scripts/vault/vault.mjs run -- node scripts/ops/business-loop-kdp.mjs</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>20</integer></dict>
    <dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>45</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOOPS_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$LOOPS_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
LOOPSEOF
lint_plist "$LOOPS_PLIST"
reload_plist "$LOOPS_PLIST"
echo "Installed $LOOPS_LABEL — daily 05:20 and 05:45 Central (five business-loop-<key>.mjs duties)."

# boss fix L: prospects (09:30 weekdays-in-window, the brakes decide), discovery (Monday 07:00),
# catch-ups (06:20), 8Raise balance (06:25). One plist each, all through duty-run.sh.
install_l_job() {
  # $2 is the literal "duty-run.sh <token> -- <command>", so validate:launchd-duty reads the token here.
  local label="$1" cmd="$2" when="$3" logs="$HOME/Library/Logs/$4"
  local plist="$HOME/Library/LaunchAgents/$label.plist"
  mkdir -p "$logs"
  cat > "$plist" <<LJEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/$cmd</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    $when
  </array>
  <key>StandardOutPath</key><string>$logs/launchd.log</string>
  <key>StandardErrorPath</key><string>$logs/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
LJEOF
  lint_plist "$plist"
  reload_plist "$plist"
  echo "Installed $label (${cmd%% --*})."
}
# WEEKDAYS ONLY (owner, 1 Nov 2026): no prospect email goes on a Saturday or Sunday, Central. A
# follow-up due at the weekend is simply still due on Monday (dueTouch counts days since the first
# email, so nothing is lost). lp-prospects.mjs refuses a weekend --live run as well.
install_l_job com.seq.boss-prospects "duty-run.sh lp-prospects.mjs -- npm run --silent lp:prospects -- --live" '<dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>40</integer></dict><dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>40</integer></dict><dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>40</integer></dict><dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>40</integer></dict><dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>40</integer></dict>' lp-prospects
# THE ONE-LIST LP EMAILS (owner, 15 Nov 2026). Weekdays 09:30 Central: four emails per person on the
# private list in ~/.boss-os/lp/8fund/plan.json, only while its approved flag is true. Reports to duty_lp8_drip.
install_l_job com.seq.boss-lp8-drip "duty-run.sh lp8-drip.mjs -- npm run --silent vault:run -- npm run --silent lp8:drip" '<dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>45</integer></dict><dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>45</integer></dict><dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>45</integer></dict><dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>45</integer></dict><dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>45</integer></dict>' lp8-drip
# Two Monday slots, one job (16 Nov 2026: 18 lookups were kept and nothing polled them for a week): the
# 07:00 run searches; the 09:15 run sees today's full run on file and only collects (spends nothing).
install_l_job com.seq.boss-prospect-discovery "duty-run.sh lp-prospect-discovery.mjs -- npm run --silent vault:run -- npm run --silent lp:discover -- --live" '<dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>35</integer></dict><dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>11</integer><key>Minute</key><integer>35</integer></dict>' lp-discovery
# MONIQUE: TIME-2-READ GROUPS & INSTITUTIONS (owner, 31 Oct 2026). Weekdays 08:15 Central, before the
# 09:00 outreach window: research, NeverBounce, each group's own code, queue. Reports to duty_t2r_groups (0324).
install_l_job com.seq.boss-t2r-groups "duty-run.sh t2r-groups.mjs -- npm run --silent t2r:groups -- --live" '<dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>55</integer></dict><dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>55</integer></dict><dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>55</integer></dict><dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>55</integer></dict><dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>55</integer></dict>' t2r-groups
# KENDRA: EMAILS TO HER THAT FAIL, IN EVERY APP (owner, 6 Nov 2026). 07:50 and 15:50 Central, daily.
# Reads West Peek OS and Boss OS failed owner-bound sends, raises a Kendra alarm on 2 in a row. Reports
# to duty_owner_mail_watch (0350).
install_l_job com.seq.boss-owner-mail-watch "duty-run.sh owner-mail-watch.mjs -- npm run --silent owner-mail:watch" '<dict><key>Hour</key><integer>10</integer><key>Minute</key><integer>25</integer></dict><dict><key>Hour</key><integer>15</integer><key>Minute</key><integer>50</integer></dict>' owner-mail-watch
# IMANI: THE SUNDAY LIFE REVIEW (4 Dec 2026). Sundays 05:30 Central, 05:55 a due-gated retry; reports to
# duty_legal_watch (0406). Constance's monthly legal watch: the risk brain re-counted, every open gap and every
# legal date inside 45 days a dated Open Loops row. Claude routes only. The 12:15 tick is a due-gated retry.
install_l_job com.seq.boss-legal-watch "duty-run.sh legal-watch.mjs --only-if-due -- npm run --silent legal-watch" '<dict><key>Day</key><integer>1</integer><key>Hour</key><integer>11</integer><key>Minute</key><integer>45</integer></dict><dict><key>Day</key><integer>1</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>15</integer></dict>' legal-watch
# duty_life_review (0392). Reads her calendars and personal mail through the private reader only; writes the
# life_review morning section.
install_l_job com.seq.boss-life-review "duty-run.sh life-review.mjs --only-if-due -- npm run --silent life-review" '<dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>5</integer><key>Minute</key><integer>30</integer></dict><dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>5</integer><key>Minute</key><integer>55</integer></dict>' life-review
# SIMONE: THE MONDAY HOURS RE-MEASURE (4 Dec 2026). Mondays 05:20 Central, 05:55 a due-gated retry (done by 06:30 with twice its worst); reports to
# duty_hours_measure (0392); writes the hours morning section before the 06:40 email.
install_l_job com.seq.boss-hours-measure "duty-run.sh hours-measure.mjs --only-if-due -- npm run --silent hours:measure" '<dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>5</integer><key>Minute</key><integer>20</integer></dict><dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>5</integer><key>Minute</key><integer>55</integer></dict>' hours-measure
# THE REST GUARD (4 Dec 2026). Hourly at :50 from 12:50 to 23:50 Central: 12 active hours cannot be reached
# earlier. Imani's daily duty_rest_guard since 12 Dec 2026 (0410): every hourly tick goes through duty-run.sh (no
# --only-if-due: the guard must look every hour), so each run is recorded and the day is measured; rest-guard.mjs
# exits non-zero on a named stop. Light: it reads today's Claude Code logs and counts hours.
REST_LABEL="com.seq.boss-rest-guard"
REST_PLIST="$HOME/Library/LaunchAgents/$REST_LABEL.plist"
REST_LOGS="$HOME/Library/Logs/rest-guard"
mkdir -p "$REST_LOGS"
cat > "$REST_PLIST" <<RESTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$REST_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh rest-guard.mjs -- npm run --silent rest-guard</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>13</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>14</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>15</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>16</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>17</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>18</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>19</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>20</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>21</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>22</integer><key>Minute</key><integer>50</integer></dict>
    <dict><key>Hour</key><integer>23</integer><key>Minute</key><integer>50</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$REST_LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$REST_LOGS/launchd.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
RESTEOF
lint_plist "$REST_PLIST"
reload_plist "$REST_PLIST"
echo "Installed $REST_LABEL — hourly 12:50 to 23:50 Central (rest-guard.mjs)."
# Seasonal corporate outreach. The renderer shares the checked-in plist template, and only writes.
# The template runs duty-run.sh pnp-corporate-outreach.mjs -- npm run --silent pnp:outreach -- --live
PNP_PLIST="$HOME/Library/LaunchAgents/com.seq.boss-pnp-outreach.plist"
BOSS_OS_REPO="$REPO" node "$REPO/scripts/ops/render-pnp-outreach-plist.mjs" --out "$PNP_PLIST"
lint_plist "$PNP_PLIST"
reload_plist "$PNP_PLIST"
# SIMONE'S MEETING PREP (owner-approved 26 Oct 2026): every hour at :05. The script decides by
# Central time (from 18:00 Central, tomorrow's meetings; any hour, a meeting added for later today),
# so the Mac's own zone (Eastern) cannot move it. Reports to duty_meeting_prep (migration 0312).
install_l_job com.seq.boss-meeting-prep "duty-run.sh meeting-prep.mjs -- npm run --silent meeting-prep" '<dict><key>Hour</key><integer>0</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>1</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>4</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>6</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>10</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>11</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>13</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>14</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>15</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>16</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>17</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>18</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>19</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>20</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>21</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>22</integer><key>Minute</key><integer>5</integer></dict><dict><key>Hour</key><integer>23</integer><key>Minute</key><integer>5</integer></dict>' meeting-prep
# 26 Oct 2026 (owner-approved, "build it all"): Zora's register daily 07:00, Kendra's Mac clean-up
# Sundays 09:00, Monique's pre-seed watch Tuesdays 07:30 (all Central; lint_plist moves them to the Mac's zone).
# MOVED TO THE CLOUD (1 Nov 2026): .github/workflows/job-waiting-on.yml, daily 07:00 Central, same duty.
cloud_moved com.seq.boss-waiting-on
# SIMONE'S "DO YOU STILL WANT TO GO?" (owner, 26 Oct 2026: "a reminder 28 hrs before"): every 10
# minutes, every hour, so the email lands within ten minutes of 28 hours before the booking. Reports
# to duty_errand_reminders (migration 0315).
# MOVED TO THE CLOUD (owner-approved 1 Nov 2026): errand reminders run on GitHub Actions,
# .github/workflows/job-errand-reminders.yml, same ten-minute tick, same duty. The Mac copy is unloaded
# and its plist archived (never deleted), so the two can never both be live; verified gone below.
ERRAND_LABEL="com.seq.boss-errand-reminders"
cloud_moved "$ERRAND_LABEL"
# Daily since 3 Nov 2026 (was Sundays): a week of render working folders filled the disk and the Mac panicked on low swap.
install_l_job com.seq.boss-mac-cleanup "duty-run.sh mac-cleanup.mjs -- npm run --silent mac:cleanup" '<dict><key>Hour</key><integer>11</integer><key>Minute</key><integer>5</integer></dict>' mac-cleanup
# KENDRA'S RED MAC JOBS, 06:25 Central daily (4 Dec 2026, the 30-day plan gap 4): every com.seq job whose last run
# exited nonzero, with its named stop, into the morning email's red_jobs section before the 06:40 email (duty_red_jobs, migration 0390).
install_l_job com.seq.boss-red-jobs "duty-run.sh red-jobs.mjs -- npm run --silent red:jobs" '<dict><key>Hour</key><integer>6</integer><key>Minute</key><integer>25</integer></dict>' red-jobs
# MOVED TO THE CLOUD (1 Nov 2026): .github/workflows/job-preseed-watch.yml, Tuesday 07:30 Central, state preseed.
cloud_moved com.seq.boss-preseed-watch
# MOVED TO THE CLOUD (1 Nov 2026): .github/workflows/job-catchups.yml, daily 06:20 Central, same duty.
cloud_moved com.seq.boss-catchups
install_l_job com.seq.boss-eightraise "duty-run.sh lp-eightraise.mjs -- npm run --silent lp:eightraise" '<dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>58</integer></dict>' lp-eightraise
# end boss fix L

# ─── The two things Scooter reads on a Wednesday ─────────────────────────────
#
# "i want positive replies to be weekly before wednesday and LP replies can happen daily and she
#  needs to update the google sheet for scooter weekly before wednesday"
#
# BOTH WERE BUILT AND SCHEDULED BY NOTHING. `lp-positive.mjs` and `lp-tracker-sync.mjs` are committed,
# registered as npm scripts, and ran only when a human typed the command — "exists but nothing
# invokes it", the defect class this repository names by name. His tab fell 29 rows behind within
# 48 hours of being brought current by hand.
#
# TUESDAY, NOT WEDNESDAY. The Sequoia // Scooter Sync is Wednesdays at 11:00 Central, so "before
# Wednesday" means "with time to read it before that meeting". A job that fires at 07:45 on Wednesday
# and fails leaves her walking into the 11:00 with nothing and no time to fix it; Tuesday leaves a
# whole day to notice and re-run by hand.
#
# 07:15 THEN 08:15, AROUND THE DAILY LP READ AT 07:45. The sheet goes first because its deadline
# belongs to somebody else's calendar. The positive-replies note goes after the daily read, so it
# works on a mailbox whose daily pass is finished rather than racing it for the same Gmail session.
#
# `&&` INSIDE THE SHEET JOB, NOT `;`. Outcomes grade the rows the append just added, so an append
# that failed must not be followed by a run that writes a Status across a sheet still missing rows.
SHEET_LABEL="com.seq.boss-scooter-sheet"
SHEET_PLIST="$HOME/Library/LaunchAgents/$SHEET_LABEL.plist"

cat > "$SHEET_PLIST" <<SHEETEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SHEET_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh lp-tracker-sync.mjs -- bash -c 'npm run --silent lp:sync -- --commit &amp;&amp; npm run --silent lp:outcomes -- --commit'</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>15</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/scooter-sheet.log</string>
  <key>StandardErrorPath</key><string>$LOGS/scooter-sheet.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
SHEETEOF
lint_plist "$SHEET_PLIST"
reload_plist "$SHEET_PLIST"
echo "Installed $SHEET_LABEL — Tuesday 10:15 Central (lp-tracker-sync.mjs then lp-outcomes.mjs)."

# boss fix L: the Tuesday 08:15 reminder email (lp-positive.mjs --email --followups) is RETIRED —
# owner, 23 Oct 2026: "the weekly Tuesday reminder email goes away". Held replies are in the morning
# email now (com.seq.boss-lp above). Unloaded and removed, so an old install stops sending it.
POSITIVE_LABEL="com.seq.boss-lp-positive"
POSITIVE_PLIST="$HOME/Library/LaunchAgents/$POSITIVE_LABEL.plist"
launchctl unload "$POSITIVE_PLIST" 2>/dev/null || true
rm -f "$POSITIVE_PLIST"
echo "Removed $POSITIVE_LABEL — the weekly LP reminder email is retired."

# ─── The LP / buyer crossmatch — firms on both the Fund I LP list and the brokerage buyer list ─────
#
# Owner, 1 Nov 2026 ("record it somewhere the brain and the system doesn't forget"). `npm run
# crossmatch` (lp-buyer-crossmatch.mjs) was committed and ran only when someone typed it: "exists but
# nothing invokes it". TUESDAY 07:45 CENTRAL, capital day: after the buyer hunt (07:00) and Scooter's
# LP sheet (07:15) have brought both lists current. It posts firms and counts only; LP individuals
# stay in ~/.boss-os/crossmatch on this Mac. No email.
XMATCH_LABEL="com.seq.boss-crossmatch"
XMATCH_PLIST="$HOME/Library/LaunchAgents/$XMATCH_LABEL.plist"
cat > "$XMATCH_PLIST" <<XMATCHEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$XMATCH_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent crossmatch</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>11</integer><key>Minute</key><integer>35</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/crossmatch.log</string>
  <key>StandardErrorPath</key><string>$LOGS/crossmatch.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
XMATCHEOF
lint_plist "$XMATCH_PLIST"
reload_plist "$XMATCH_PLIST"
echo "Installed $XMATCH_LABEL — Tuesday 11:35 Central (lp-buyer-crossmatch.mjs; firms only, no email)."

# ─── Toni's credential prober ────────────────────────────────────────────────
#
# She changed her Google password. Google revokes every OAuth refresh token the instant that
# happens, so the claude.ai Gmail connector died silently and Simone's KDP watch ran blind for days
# before a human noticed. There is no gradual signal to watch for and no renewal window to
# anticipate — the only thing that catches it is something that USES each credential on a schedule
# and says what it found.
#
# 06:15, TWENTY MINUTES BEFORE THE FIRST AGENT TICK AND THREE HOURS BEFORE THE KDP WATCH. The point
# is that a dead login is on her screen BEFORE the duty that needs it fails, rather than being
# inferred afterwards from a job that produced nothing.
#
# It costs about a cent a day: the connector cannot be checked from Node at all — it is an OAuth
# grant held by claude.ai, not a secret on this machine — so one very short Haiku run makes one
# Gmail call and prints one word. Named rather than hidden, and cheap against days of blind running.
# WRAPPED IN duty-run.sh SO THE RUN REACHES `duty_credentials` IN D1.
#
# This job ran daily for a week with NO duty row anywhere on the roster. Nine credentials were being
# probed by something nobody owned — so if it had stopped, every probe would have gone on reading
# `live` from its last answer and the screen would have said the logins were fine because nothing
# was watching the watcher. That is the exact failure the register was built after.
#
# It was also invisible to `a-launchd-run-reaches-its-duty.mjs`, which proves every local_job duty is
# named by exactly one invocation — it could not see this job because there was no duty to link it
# to. Migration 0241 creates the duty and gives it to Toni, whose remit is risk; this is the other
# half of that link.
CRED_LABEL="com.seq.boss-credentials"
CRED_PLIST="$HOME/Library/LaunchAgents/$CRED_LABEL.plist"

cat > "$CRED_PLIST" <<CREDEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$CRED_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh credential-check.mjs -- npm run --silent credentials:check</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>40</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$LOGS/credentials.log</string>
  <key>StandardErrorPath</key><string>$LOGS/credentials.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
CREDEOF
lint_plist "$CRED_PLIST"
reload_plist "$CRED_PLIST"
echo "Installed $CRED_LABEL — daily 03:40 Central, reporting to duty_credentials (Toni)."

# ─── Zora's archive audit and Toni's two risk duties (22 Oct 2026) ─────────────
#
# Owner-approved: Zora, weekly on Friday, checks the living documents against the code and files
# every delivered piece on one list; Toni, daily and quiet unless something moves, watches money
# (OpenRouter, bills, renewals) and mail health (bounces, complaints, unsubscribes, DKIM), and weekly
# reads for outside locks. Each is WRAPPED IN duty-run.sh so its run reaches its duty row
# (duty_archive_audit, duty_risk_watch, duty_outside_locks, migration 0288). Toni's duties are in the
# ops lane; her trading lane is untouched. The risk watch and archive audit run at 10:35 Central. Outside locks runs Fridays at 11:35.
ARCHIVE_LABEL="com.seq.boss-archive-audit"
ARCHIVE_PLIST="$HOME/Library/LaunchAgents/$ARCHIVE_LABEL.plist"

cat > "$ARCHIVE_PLIST" <<ARCHIVEEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$ARCHIVE_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh archive-audit.mjs -- npm run --silent archive:audit</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>35</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$LOGS/archive-audit.log</string>
  <key>StandardErrorPath</key><string>$LOGS/archive-audit.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
ARCHIVEEOF
lint_plist "$ARCHIVE_PLIST"
reload_plist "$ARCHIVE_PLIST"
echo "Installed $ARCHIVE_LABEL — Friday 10:35 Central, reporting to duty_archive_audit (Zora)."

RISK_LABEL="com.seq.boss-risk-watch"
RISK_PLIST="$HOME/Library/LaunchAgents/$RISK_LABEL.plist"

cat > "$RISK_PLIST" <<RISKEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$RISK_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh risk-watch.mjs -- npm run --silent risk:watch</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>10</integer><key>Minute</key><integer>35</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$LOGS/risk-watch.log</string>
  <key>StandardErrorPath</key><string>$LOGS/risk-watch.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
RISKEOF
lint_plist "$RISK_PLIST"
reload_plist "$RISK_PLIST"
echo "Installed $RISK_LABEL — daily 10:35 Central, reporting to duty_risk_watch (Toni)."

# SEARCH FOR AGENTS: WORTH IT? MONDAY 06:05 (her ask 5 Dec 2026). One Notices line per site with Search for
# Agents on (searches served, what re-reading cost, ChatGPT that week), before the 06:40 email; read-only on
# Cloudflare. ANY class: a light read that must land before the morning email.
AISEARCH_LABEL="com.seq.boss-ai-search-week"
AISEARCH_PLIST="$HOME/Library/LaunchAgents/$AISEARCH_LABEL.plist"

cat > "$AISEARCH_PLIST" <<AISEARCHEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$AISEARCH_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; npm run --silent ai-search:week</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>6</integer><key>Minute</key><integer>5</integer></dict>
  </array>
  <key>StandardOutPath</key><string>$LOGS/ai-search-week.log</string>
  <key>StandardErrorPath</key><string>$LOGS/ai-search-week.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
AISEARCHEOF
lint_plist "$AISEARCH_PLIST"
reload_plist "$AISEARCH_PLIST"
echo "Installed $AISEARCH_LABEL — Monday 06:05 Central (ai-search-week.mjs)."

# SIMONE'S "YOUR DAY", EVERY MORNING AT 06:40 (owner-approved 22 Oct 2026; Mondays add "Your week").
# After the 06:05 briefing claim and before Valerie's 7 AM list, so the Porch & Party box matches what
# she is about to read. duty-run.sh reports each run to duty_your_day (migration 0291).
# MOVED TO THE CLOUD (1 Nov 2026, after a cloud-assembled morning matched the Mac's line for line):
# .github/workflows/job-your-day.yml, daily 06:40 Central plus a 07:50 safety tick (the day's sent
# marker makes the second a no-op), same duty. Sections come from the Boss OS morning sections store.
YOURDAY_LABEL="com.seq.boss-your-day"
cloud_moved "$YOURDAY_LABEL"

LOCKS_LABEL="com.seq.boss-outside-locks"
LOCKS_PLIST="$HOME/Library/LaunchAgents/$LOCKS_LABEL.plist"

cat > "$LOCKS_PLIST" <<LOCKSEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LOCKS_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd $REPO &amp;&amp; bash $REPO/scripts/ops/duty-run.sh outside-locks.mjs -- npm run --silent risk:locks</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>11</integer><key>Minute</key><integer>35</integer></dict>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>BOSS_OS_REPO</key><string>$REPO</string></dict>
  <key>StandardOutPath</key><string>$LOGS/outside-locks.log</string>
  <key>StandardErrorPath</key><string>$LOGS/outside-locks.err</string>
  <key>RunAtLoad</key><false/>
</dict></plist>
LOCKSEOF
lint_plist "$LOCKS_PLIST"
reload_plist "$LOCKS_PLIST"
echo "Installed $LOCKS_LABEL — Friday 11:35 Central (the Mac's day, 21 Nov 2026), reporting to duty_outside_locks (Toni)."

echo "Installed $LABEL — fetches the sky and the market, then checks for queued work at 04:05, 04:35, 05:05, 10:15, 12:35 and 18:35 Central."
echo "Device: $DEVICE_ID · logs: $LOGS/agent.log"
echo
# RULE 0: an installer that installed nothing must not exit 0 looking pleased. launchctl load is
# silent on success AND on several kinds of failure, so the jobs are read back rather than assumed.
#
# RETRIED, BECAUSE THE FIRST VERSION LIED IN THE OTHER DIRECTION. `launchctl list` did not yet show
# a job a fraction of a second after `launchctl load` returned, so the installer announced NOT
# INSTALLED for an agent that was in fact loaded — and a false alarm from a verifier is worse than
# no verifier, because it sends someone chasing a problem that does not exist and teaches them to
# ignore the next one.
# `launchctl print` asks about ONE service rather than scanning a list, and answers as soon as the
# job is registered. `launchctl list | grep` lagged by more than five seconds when both jobs were
# cycled in the same run — long enough for the installer to declare a correctly loaded agent missing.
# A job on her one paused list (~/bin/paused-jobs, 4 Dec 2026) counts as installed: launchd-reload kept its
# file out of LaunchAgents on purpose, so a reboot cannot load it. Only "held" (exit 0) counts; a list that
# cannot be read (exit 3) does not, so the job is reported missing rather than passed.
PAUSED_JOBS="${PAUSED_JOBS_BIN:-$HOME/bin/paused-jobs}"
held() { [ -x "$PAUSED_JOBS" ] && "$PAUSED_JOBS" held "$1" >/dev/null 2>&1; }
loaded() { launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1 || held "$1"; }

for _ in $(seq 1 20); do
  if loaded "$LABEL" && loaded "$NETWORK_LABEL" && loaded "$MAILBOX_LABEL" && loaded "$CRED_LABEL" && loaded "$LP_LABEL" && loaded "$SURFACE_LABEL" && loaded "$GRID_LABEL" && loaded "$BUYERS_LABEL"; then break; fi
  sleep 1
done

# ─── ONE LIST, BUILT AS IT IS CHECKED ────────────────────────────────────────
#
# This verifier used to keep THREE lists: the `loaded &&` wait above, these checks, and a hardcoded
# sentence at the bottom naming the labels. Adding com.seq.kdp-publish exposed it immediately — the
# job installed, the check passed, and the summary did not mention it, which is the "two components
# each keeping their own list" defect inside the very script that installs the fix for it.
#
# `want` is now the single list. Every label checked is appended, and the summary prints what was
# checked rather than what somebody remembered to type.
missing=""
checked=""
require_loaded() { checked="$checked $1"; loaded "$1" || missing="$missing $1"; }
# A retired job is verified ABSENT the same way (the validator reads `require_gone` as retired).
require_gone() { checked="$checked !$1"; loaded "$1" && missing="$missing $1(should-be-retired)"; return 0; }
require_loaded "$LABEL"
require_loaded "$POLL_LABEL"
require_loaded "$NETWORK_LABEL"
require_gone "$PROPS_LABEL"
require_gone "$T2R_NUMBERS_LABEL"
require_loaded "$SPRYWK_LABEL"
require_loaded "$XMATCH_LABEL"
require_loaded "$SR_LABEL"
require_loaded "$SRF_LABEL"
require_loaded "$SRR_LABEL"
# ADDED WITH THE JOB, NOT AFTERWARDS. The first run installed com.seq.boss-people and then printed a
# "Verified" line that did not mention it — the installer and its own verifier each keeping their own
# list of jobs, which is the defect this file's comments warn about, inside this file.
require_loaded "$PEOPLE_LABEL"
require_loaded "$ARCHIVE_LABEL"
require_loaded "$MAILTAIL_LABEL"
require_loaded "$RISK_LABEL"
require_loaded "$LOCKS_LABEL"
# THE RETIRED CASE WATCH MUST BE ABSENT, and its absence is checked the same way its presence was.
# `require_loaded "$KDP_LABEL"` survived the retirement stanza above, so from 14 September every run
# of this installer ended "NOT INSTALLED: com.seq.kdp-watch" and exit 1 — after it had already
# written the other plists — which is how a verifier that lies teaches people to stop reading it.
checked="$checked !$KDP_LABEL"
loaded "$KDP_LABEL" && missing="$missing $KDP_LABEL(should-be-retired)"
require_gone "$ERRAND_LABEL"
require_loaded "$MAILBOX_LABEL"
require_loaded "$CRED_LABEL"
require_loaded "$LP_LABEL"
require_loaded "$SURFACE_LABEL"
# The acting KDP job. Added here at the same time as its stanza, because this verifier keeps its own
# list and a job installed but unverified is the half-wired state that lets an absence go unnoticed —
# which is how kdp-publish came not to exist for two days in the first place.
require_loaded "$PUBLISH_LABEL"
# ADDED WITH THE JOBS, NOT AFTERWARDS — for the second time, and the note above is why. Four jobs
# were installed on 9 September and the "Verified" line named none of them: it loaded them, said
# nothing about them, and would have kept reporting a clean install if any had failed to load.
require_loaded "$CAPITAL_LABEL"
require_loaded "$MORNCATCHUP_LABEL"
require_loaded "$NUDGE_LABEL"
# ADDED WITH THE JOB (3 Nov 2026): the capital chain's own resume, same reason as every job above it.
require_loaded "$CAPR_LABEL"
require_loaded "$SHEET_LABEL"
# RETIRED BY #116 (boss fix L, 23 Oct 2026): the Tuesday reminder email. Its absence is checked the
# way kdp-watch's is, because a `require_loaded` left behind made every run end "NOT INSTALLED".
require_gone "$POSITIVE_LABEL"
# ADDED WITH THE JOB, FOR THE THIRD TIME, AND THE TWO NOTES ABOVE ARE WHY.
require_loaded "$GRID_LABEL"
# AND A FOURTH TIME. The Tuesday buyers job and the daily audit gate were written on 12 and 13
# September and neither was ever on this list; the grid job was on the list and had never been
# installed at all, because nobody ran the installer after writing it. Measured on 15 September.
require_loaded "$BUYERS_LABEL"
require_loaded "$HUNT_LABEL"
require_loaded "$SELLERS_LABEL"
require_loaded "$AHREFS_LABEL"
require_loaded "$AIV_LABEL"
require_loaded "$NOELLE_LABEL"
# A FIFTH TIME, on 21 September: the repo-change lane was installed, loaded, and the "Verified" line
# did not name it. `validate:plists-well-formed` now fails the build when a label the installer
# defines is missing from this list, so a sixth time cannot happen through this file.
require_loaded "$RC_LABEL"
# WITH THE JOB, 21 September: the comment watch.
require_loaded "$CW_LABEL"
# WITH THE JOB, 22 October: Simone's Your day.
require_gone "$YOURDAY_LABEL"
require_loaded com.seq.boss-meeting-prep
require_gone com.seq.boss-waiting-on
require_loaded com.seq.boss-mac-cleanup
require_loaded com.seq.boss-red-jobs
require_gone com.seq.boss-preseed-watch
# WITH THE JOB, 25 October: Simone does it by email.
require_loaded "$SIMONE_CMD_LABEL"
# WITH THE JOBS, 31 October: the brains copy and the Monday cohesion check.
require_loaded "$BRAINS_PULL_LABEL"
require_loaded "$COHESION_LABEL"
require_loaded "$SUCCESSION_LABEL"
require_loaded "$WHERE_MAP_LABEL"
require_loaded "$OWNERS_LABEL"
require_loaded "$AIKEYS_LABEL"
# WITH THE JOB, 1 November: real job photos first, before the Marketplace listings run.
require_loaded "$PNP_PHOTOS_LABEL"
require_loaded "$SCORECARD_LABEL"
require_loaded "$SCSWEEP_LABEL"
# WITH THE JOB, 6 November: Kendra's owner-mail watch.
require_loaded com.seq.boss-owner-mail-watch
require_loaded "$TIDY_LABEL"
require_loaded "$LOOPS_LABEL"
require_loaded com.seq.boss-life-review
require_loaded com.seq.boss-legal-watch
require_loaded com.seq.boss-hours-measure
require_loaded "$REST_LABEL"
require_loaded "$AISEARCH_LABEL"

# THE SYMLINKS ARE VERIFIED TOO. An installer that loaded a job pointing at a prompt that is not
# there would exit 0 having installed something inert, which is Rule 0's exact prohibition.
# kdp-watch's symlinks are gone on purpose — the job is retired above. A retired job that still
# passed the verifier would be the installer vouching for something it no longer installs.
[ -L "$HOME/bin/kdp-watch-prompt.md" ] && missing="$missing ~/bin/kdp-watch-prompt.md(should-be-retired)"
[ -L "$HOME/bin/mailbox-sweep-prompt.md" ] || missing="$missing ~/bin/mailbox-sweep-prompt.md(symlink)"
[ -f "$REPO/scripts/ops/mailbox-sweep-prompt.md" ] || missing="$missing scripts/ops/mailbox-sweep-prompt.md"
[ -L "$HOME/bin/ahrefs-audit-fix.sh" ] || missing="$missing ~/bin/ahrefs-audit-fix.sh(symlink)"
[ -L "$HOME/bin/ahrefs-audit-fix-prompt.md" ] || missing="$missing ~/bin/ahrefs-audit-fix-prompt.md"
[ -f "$REPO/scripts/ops/ahrefs-audit-fix-prompt.md" ] || missing="$missing scripts/ops/ahrefs-audit-fix-prompt.md"
[ -L "$HOME/bin/ai-visibility.sh" ] || missing="$missing ~/bin/ai-visibility.sh(symlink)"
[ -L "$HOME/bin/noelle.sh" ] || missing="$missing ~/bin/noelle.sh(symlink)"
[ -f "$REPO/scripts/ops/noelle/charter.md" ] || missing="$missing scripts/ops/noelle/charter.md"
[ -f "$REPO/scripts/ops/noelle/standing.md" ] || missing="$missing scripts/ops/noelle/standing.md"
[ -f "$REPO/scripts/ops/noelle-guard.mjs" ] || missing="$missing scripts/ops/noelle-guard.mjs"
[ -f "$REPO/scripts/ops/ai-visibility-prompt.md" ] || missing="$missing scripts/ops/ai-visibility-prompt.md"
[ -s "$REPO/scripts/ops/ai-visibility-permissions.json" ] || missing="$missing scripts/ops/ai-visibility-permissions.json"
# lp-replies is retired (boss fix L): lp-daily reads the LP mailbox through the delegation instead.
[ -e "$HOME/bin/lp-replies-prompt.md" ] && missing="$missing ~/bin/lp-replies-prompt.md(should-be-retired)"
[ -e "$HOME/bin/lp-replies.sh" ] && missing="$missing ~/bin/lp-replies.sh(should-be-retired)"
[ -L "$HOME/bin/repo-change.sh" ] || missing="$missing ~/bin/repo-change.sh(symlink)"
[ -L "$HOME/bin/youtube-comment-watch.sh" ] || missing="$missing ~/bin/youtube-comment-watch.sh(symlink)"
[ -L "$HOME/bin/repo-change-prompt.md" ] || missing="$missing ~/bin/repo-change-prompt.md(symlink)"
[ -f "$REPO/scripts/ops/repo-change-prompt.md" ] || missing="$missing scripts/ops/repo-change-prompt.md"
[ -L "$HOME/bin/kdp-surface-prompt.md" ] || missing="$missing ~/bin/kdp-surface-prompt.md(symlink)"
[ -f "$REPO/scripts/ops/kdp-surface-prompt.md" ] || missing="$missing scripts/ops/kdp-surface-prompt.md"

[ "$RELOAD_FAILED" = 0 ] || { echo "NAMED STOP [RELOAD_FAILED] $RELOAD_FAILED job(s) would not load their new file and kept the OLD schedule (RELOAD_FAILED lines above)."; exit 1; }
if [ -z "$missing" ]; then
  echo "Verified: launchd lists$checked."
else
  echo "NOT INSTALLED:$missing — launchd does not list these after load."
  exit 1
fi

# HER ZONE, TOLD TO BOSS OS (6 Nov 2026). Times shown to her follow the Mac's zone (ownerTime.mjs);
# tz-watch re-runs this installer when the zone changes, and also runs owner-zone.mjs on its own
# ("boss-owner-zone") so a failure here is retried within the hour. Not fatal: the jobs are installed.
(cd "$REPO" && npm run --silent vault:run -- node scripts/ops/owner-zone.mjs) \
  || echo "NOTE [OWNER_ZONE_NOT_SET] Boss OS was not told the Mac's zone; tz-watch retries within the hour."
