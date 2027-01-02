#!/bin/sh
# Inside the jail agent-jail.mjs made, still holding that namespace's rights: make everything read-only except the folders
# an agent works in, then give the rights up and start the program. A step that fails ends it here: nothing runs.
# Docs: https://man7.org/linux/man-pages/man8/mount.8.html, https://man7.org/linux/man-pages/man7/mount_namespaces.7.html
# (a later, less privileged namespace cannot undo these mounts).
set -eu
here="$(pwd)"
# The account's own home, not $HOME: a lane gives a program a HOME of its own, inside one of these folders or /tmp.
home="$(getent passwd "$AGENT_JAIL_UID" | cut -d: -f6)"
[ -n "$home" ] || exit 126
keep() { mkdir -p "$1" && mount --bind "$1" "$1"; }
# /tmp first: a home under it keeps its own mounts on top.
for folder in /tmp "$home/GitHub" "$home/Work" "$home/.claude" "$home/.codex" "$home/.gemini" "$home/.cache" "$home/.npm"; do
  keep "$folder"
done
# The runner's run folders (never the link to the code).
for folder in "$home"/.boss-os/*; do
  if [ -d "$folder" ] && [ ! -L "$folder" ]; then mount --bind "$folder" "$folder"; fi
done
mount -o remount,bind,ro /
# The folder we started in was opened before the mounts: open it again.
cd "$here"
uid="$AGENT_JAIL_UID"
gid="$AGENT_JAIL_GID"
unset AGENT_JAIL_UID AGENT_JAIL_GID
exec unshare --user --map-user="$uid" --map-group="$gid" -- "$@"
