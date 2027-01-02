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
# ~/.boss-os is writable only while it is sticky and another account's: then the link to the code in it stays put.
[ -k "$home/.boss-os" ] && [ ! -O "$home/.boss-os" ] || exit 126
for folder in /tmp "$home/GitHub" "$home/Work" "$home/.claude" "$home/.codex" "$home/.gemini" "$home/.cache" "$home/.npm" "$home/.boss-os"; do
  keep "$folder"
done
mount -o remount,bind,ro /
# The folder we started in was opened before the mounts: open it again.
cd "$here"
uid="$AGENT_JAIL_UID"
gid="$AGENT_JAIL_GID"
unset AGENT_JAIL_UID AGENT_JAIL_GID
exec unshare --user --map-user="$uid" --map-group="$gid" -- "$@"
