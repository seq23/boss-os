# shellcheck shell=bash
# NOELLE'S SANDBOXED RUN, WRITTEN FRESH EVERY RUN (redesign 24 Nov 2026: safety by taking access away). Sourced by
# scripts/ops/noelle.sh (and by the TEST run that proves it). Everything here lives in ~/.boss-os/noelle, which her
# sandbox neither writes nor (except the gitconfig and gitignore) reads:
#   settings.json   scripts/ops/noelle-permissions.json with __HOME__, __REPO__ and __RUN__ filled in
#   gitconfig       her git's only config (GIT_CONFIG_GLOBAL; GIT_CONFIG_NOSYSTEM drops the system osxkeychain
#                   helper): no credential helper at all, so her git inside the sandbox is logged out
#   gitignore       her git's ignore list (core.excludesFile): node_modules, a folder or a symlink, in every clone
#   bin/noelle-tool her broker client (scripts/ops/noelle-broker-client.mjs), and bin/land-after the same file: both run
#                   INSIDE her sandbox and only send {argv, files} to the broker daemon's socket (bin/../broker.sock,
#                   scripts/ops/noelle-broker.mjs, started by noelle.sh from an empty environment). Nothing she types
#                   runs outside the sandbox.
#   guard/          her guard's state (PR count, reviewers, the compaction mark), out of her reach
#
#   noelle_prepare <repo> <noelle-home> <run-folder> <run-id> <source>   prints the settings path; non-zero on any failure
#   <source> is "ordinary" for her own work; anything else, or nothing, is an Agent Bridge run (design 10): narrowed
#   settings (lib/noelle-bridge-settings.mjs) and the broker's green list.
#   noelle_her_repos <repo> [sep]   her business repos (the guard's HER_REPOS), joined by sep (default a space)
#   noelle_git_ignores_node_modules   yes when HER git (her gitconfig only) ignores a node_modules symlink under a
#                   repo's "node_modules/" rule, tried for real in a scratch repo; NO on any failure (never a guess)

# The path goes in through the environment, never argv: `node -e 'import(argv[1])' <guard>` makes the guard its own main
# script, so it runs as a hook and prints GUARD_UNREAD instead of the list.
noelle_her_repos() {
  NOELLE_GUARD_FILE="$1/scripts/ops/noelle-guard.mjs" NOELLE_SEP="${2:- }" node -e 'import(process.env.NOELLE_GUARD_FILE).then((m) => console.log(m.HER_REPOS.join(process.env.NOELLE_SEP)))' </dev/null
}

# Her broker's socket: broker.sock for her own runs. A bridge run gets its own, named from its run folder, and its sandbox
# may dial that one only, so nothing an earlier run left behind can reach a later broker (Agent Bridge review 2).
noelle_sock() { # <source> <run folder>
  if [ "$1" = ordinary ]; then printf '%s/broker.sock' "$HOME/.boss-os/noelle"
  else printf '%s/b-%s.sock' "$HOME/.boss-os/noelle" "$(printf '%s' "${2##*/}" | shasum | cut -c1-10)"; fi
}

# Her session runs in its own process group, so ending the run ends everything left in that group. Waited on, not run in
# the foreground, so a TERM from launchd reaches the caller's trap at once.
noelle_own_group() { # <command...>
  local rc
  set -m
  "$@" </dev/null &
  NOELLE_GROUP=$!
  set +m
  wait "$NOELLE_GROUP"; rc=$?
  noelle_end_group
  return "$rc"
}

noelle_end_group() {
  [ -n "${NOELLE_GROUP:-}" ] || return 0
  if kill -TERM -- "-$NOELLE_GROUP" 2>/dev/null; then
    for _ in $(seq 1 20); do kill -0 -- "-$NOELLE_GROUP" 2>/dev/null || break; /bin/sleep 0.1; done
    kill -KILL -- "-$NOELLE_GROUP" 2>/dev/null
  fi
  NOELLE_GROUP=""
}

# Claude gives each command of hers a process group of its own, which the group above misses: end whatever else still
# carries this run's id. One that cleared its environment is left; the sandbox, its socket and its secret hold it.
noelle_end_marked() { # <NOELLE_RUN_ID>
  local mine pid pgid rest
  mine="$(ps -o pgid= -p $$ | tr -d ' ')"
  [ -n "$mine" ] || return 0
  ps axeww -o pid=,pgid=,command= 2>/dev/null | while read -r pid pgid rest; do
    if [ "$pgid" != "$mine" ] && [[ "$rest " == *" NOELLE_RUN_ID=$1 "* ]]; then kill -KILL "$pid" 2>/dev/null; fi
  done
}

noelle_prepare() {
  local repo="$1" nhome="$2" work="$3" run_id="$4" source="${5:-agent_bridge}" settings
  [ "$source" = ordinary ] || source=agent_bridge
  local lock="$HOME/.boss-os/noelle" runs="$HOME/.boss-os/noelle/runs" run sock
  [ "$nhome" = "$HOME/Work/noelle" ] || { echo "NAMED STOP [NOELLE_HOME_MOVED] her sandbox is written for ~/Work/noelle, not $nhome" >&2; return 6; }
  case "$work" in "$runs"/*) run="${work#"$runs"/}" ;; *) echo "NAMED STOP [RUN_FOLDER] $work is not under $runs" >&2; return 6 ;; esac
  [[ "$run" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "NAMED STOP [RUN_FOLDER] run folder name '$run'" >&2; return 6; }
  mkdir -p "$nhome/notes" "$nhome/tasks" "$nhome/plays" "$nhome/repos" "$nhome/wt" "$nhome/.config/gh" "$lock/bin" "$lock/guard" "$work" || return 6

  sed -e "s#__HOME__#$HOME#g" -e "s#__REPO__#$repo#g" -e "s#__RUN__#$run#g" "$repo/scripts/ops/noelle-permissions.json" > "$lock/settings.json.tmp" || return 6
  node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(!s.sandbox||s.sandbox.enabled!==true) process.exit(1)' "$lock/settings.json.tmp" \
    || { echo "NAMED STOP [NO_SANDBOX] her settings carry no sandbox; she never runs without it" >&2; return 6; }
  settings="$lock/settings.json"
  if [ "$source" = ordinary ]; then
    mv "$lock/settings.json.tmp" "$settings" || return 6
  else
    settings="$lock/bridge-settings.json"
    node "$repo/scripts/ops/lib/noelle-bridge-settings.mjs" "$lock/settings.json.tmp" "$run" "$(noelle_sock "$source" "$work")" > "$settings" \
      || { echo "NAMED STOP [NO_SANDBOX] her bridge settings could not be narrowed; she never runs without them" >&2; return 6; }
    rm -f "$lock/settings.json.tmp"
  fi
  chmod 644 "$settings" || return 6

  cat > "$lock/gitconfig" <<EOF || return 6
# Noelle's git config, written by scripts/ops/lib/noelle-sandbox.sh every run. No other config loads in her run.
[user]
	name = Noelle (growth)
	email = noelle@users.noreply.github.com
[credential]
	helper =
[init]
	defaultBranch = main
[core]
	excludesFile = $lock/gitignore
EOF
  # HER GIT IGNORES node_modules IN EVERY CLONE AND WORKTREE (28 Nov 2026: her 19:13 run stopped on PERMISSION_DENIED
  # trying to write a worktree's .git/info/exclude). A worktree shares its clone's install as a node_modules SYMLINK, and
  # a repo's "node_modules/" (trailing slash) matches only a folder, so the link showed as unsaved work. No slash here
  # matches the link and the folder; the file is hers to read, never to write, and no .git write is opened for it.
  printf '%s\n' "# Noelle's git ignore list, written by scripts/ops/lib/noelle-sandbox.sh every run (core.excludesFile)." node_modules > "$lock/gitignore" || return 6

  # Her broker client, INSIDE her sandbox (29 Nov 2026, the approved plan's step 4): one file, run as noelle-tool or
  # land-after, that sends {argv, files} over the broker's socket (scripts/ops/noelle-broker.mjs, started by noelle.sh).
  # Copied, not linked: her sandbox cannot read this repo. Nothing she types runs outside the sandbox any more.
  sock="$(noelle_sock "$source" "$work")" || return 6
  sed -e "s#__SOCK__#$sock#g" -e "s#__KEYFILE__#$work/.broker-key#g" "$repo/scripts/ops/noelle-broker-client.mjs" > "$lock/bin/noelle-tool.tmp" || return 6
  mv "$lock/bin/noelle-tool.tmp" "$lock/bin/noelle-tool" && cp "$lock/bin/noelle-tool" "$lock/bin/land-after" || return 6
  chmod 755 "$lock/bin/noelle-tool" "$lock/bin/land-after" || return 6
  printf '{"prs":0,"reviewers":0,"run":"%s","source":"%s"}' "$run_id" "$source" > "$lock/guard/run.json" || return 6
  rm -f "$lock/guard/compacted" "$lock/guard/open-pr.lock"
  printf '%s' "$settings"
}

noelle_git_ignores_node_modules() {
  local cfg="$HOME/.boss-os/noelle/gitconfig" t ok=NO
  t="$(mktemp -d "${TMPDIR:-/tmp}/noelle-gitcheck.XXXXXX")" || { echo NO; return 0; }
  if GIT_CONFIG_GLOBAL="$cfg" GIT_CONFIG_NOSYSTEM=1 git init -q "$t/r" 2>/dev/null && printf 'node_modules/\n' > "$t/r/.gitignore" \
    && mkdir "$t/nm" && ln -s "$t/nm" "$t/r/node_modules" \
    && GIT_CONFIG_GLOBAL="$cfg" GIT_CONFIG_NOSYSTEM=1 git -C "$t/r" check-ignore -q node_modules 2>/dev/null; then ok=yes; fi
  rm -rf "$t"
  echo "$ok"
}

# noelle_session_line <next's output>: prints it back when it is exactly "<id> <turns>" (one line, two fields, the id
# s<n>-<kind>[-<business>], the turns a whole number under 1000), else one NAMED STOP [SESSION_LINE_REFUSED] line and
# returns 1. The #707 review: a forged plan made `next` print "../escaped-dir 40 --mcp-config …", and the old
# `read -r SESS STURNS` put the extra words into her Claude flags.
noelle_session_line() {
  local line="$1" re='^(s[0-9]{1,2}-[a-z]+(-[a-z0-9-]{1,60})?) ([1-9][0-9]{0,2})$'
  if [[ "$line" =~ $re ]]; then printf '%s %s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[3]}"; return 0; fi
  printf 'NAMED STOP [SESSION_LINE_REFUSED] the next session line was not exactly "<id> <turns>": %s\n' "$(printf '%s' "$line" | tr '\n' ' ' | cut -c1-120)"
  return 1
}
