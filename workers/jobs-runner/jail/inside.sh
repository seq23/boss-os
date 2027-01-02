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
# ~/GitHub is not one of them: the runner's own tools run from checkouts there (ai-run's vault, land), so a jailed program
# may not create one with a package.json or a git config of its own.
for folder in /tmp "$home/Work" "$home/.claude" "$home/.codex" "$home/.gemini" "$home/.cache" "$home/.npm" "$home/.boss-os"; do
  keep "$folder"
done
# A CLI's sign-in folder is that CLI's alone: every other program gets an empty, read-only one in its place. The program
# is the real one agent-jail.mjs names ($1). Claude signs in by a variable only its own process has.
program="${1##*/}"
for signin in codex:.codex agy:.gemini; do
  [ "$program" = "${signin%%:*}" ] || mount -t tmpfs -o ro,mode=0755 tmpfs "$home/${signin#*:}"
done
# The runner's own folder (scripts/ops/lib/private-dir.mjs): covered, so a jailed program sees none of it but the folder of
# the turn it was started for, read-only. Only the owner's own run is started with that turn's name (AGENT_TOOLS_TURN);
# the runner starts a helper without it, and the name alone uncovers nothing for a jail already inside a covered one.
private="$home/.agent-private"
[ -d "$private" ] || exit 126
turn="${AGENT_TOOLS_TURN:-}"
case "$turn" in *[!A-Za-z0-9-]*) exit 126 ;; esac
unset AGENT_TOOLS_TURN
# -n: this jail cannot write the mount table under /run, and mount calls a move it could not note there a failure
# (exit 16, seen in the image). https://man7.org/linux/man-pages/man8/mount.8.html
if [ -n "$turn" ] && [ -d "$private/$turn" ]; then
  mount -n --bind "$private/$turn" /mnt
  mount -n -t tmpfs -o mode=0755 tmpfs "$private"
  mkdir "$private/$turn"
  mount -n --move /mnt "$private/$turn"
  mount -n -o remount,bind,ro "$private/$turn"
else
  mount -n -t tmpfs -o mode=0755 tmpfs "$private"
fi
mount -o remount,bind,ro "$private"
mount -o remount,bind,ro /
# The folder we started in was opened before the mounts: open it again.
cd "$here"
uid="$AGENT_JAIL_UID"
gid="$AGENT_JAIL_GID"
unset AGENT_JAIL_UID AGENT_JAIL_GID
exec unshare --user --map-user="$uid" --map-group="$gid" -- "$@"
