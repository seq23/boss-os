#!/usr/bin/env bash
# Is the backup runner's image fit to run a turn (1 Jan 2027)? Run by .github/workflows/agent-image.yml.
# The image carries main's copy of this repo; this checkout's scripts are laid over it so a pull request tries its own.
set -uo pipefail
image="${1:?image}"
failed=0
say() { if [ "$2" = 0 ]; then echo "ok $1"; else echo "FAILED $1"; failed=1; fi; }

# Docker's default profile blocks the user namespaces the CLI jail and Claude Code's sandbox need; a Cloudflare container is
# its own machine with no such profile. Every check that starts an agent CLI is given this.
# Ubuntu's own profile for bwrap follows it into a container and strips what it starts, so it is unloaded on this
# thrown-away test machine, exactly as agent-turn.yml does for a real GitHub turn.
if [ -f /etc/apparmor.d/bwrap-userns-restrict ]; then sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict || true; fi
if command -v sudo > /dev/null; then sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0 2> /dev/null || true; fi
own=(-v "$PWD/scripts:/app/scripts:ro" -v "$PWD/src:/app/src:ro")
open=(--security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt systempaths=unconfined)
inside() { docker run --rm --entrypoint bash "$@"; }

[ "$(inside "$image" -c 'id -u')" = 1000 ]; say "runs without root" $?
inside "$image" -c 'for t in node npm git claude codex bwrap socat jq curl python3 gh; do command -v "$t" > /dev/null || { echo "  missing: $t"; exit 1; }; done'; say "has every tool a GitHub turn has" $?
inside "$image" -c 'for t in node claude codex; do [ -x "/usr/local/bin/$t" ] || { echo "  not on the fixed path: $t"; exit 1; }; done'; say "node, claude and codex are on the launcher's fixed path" $?
for tool in claude codex; do
  pin="$(sed -n "s/^$([ "$tool" = claude ] && echo claude-code || echo codex)=//p" scripts/ops/runner.pin)"
  [ -n "$pin" ] && inside "${open[@]}" "$image" -c "$tool --version" | grep -qF "$pin"; say "$tool is the pinned $pin" $?
done
agy="$(sed -n 's/^antigravity=//p' scripts/ops/runner.pin)"
[ -n "$agy" ] && inside "${open[@]}" "$image" -c 'agy --version' 2>&1 | grep -qF "$agy"; say "Antigravity is the pinned $agy" $?
inside "$image" -c '[ -x /usr/local/bin/agy ] && [ ! -w /usr/local/bin/agy ] && [ ! -w /usr/local/bin ] && [ ! -w /usr/local/lib/agent-jail ] && [ ! -w /usr/local/lib/agent-jail/agent-jail.mjs ] && [ ! -w /usr/local/lib/agent-jail/real/agy ]'; say "a turn cannot replace Antigravity or the CLI jail" $?
inside "$image" -c '[ -x "$HOME/bin/ai-run" ] && [ ! -w "$HOME/bin" ] && [ ! -w "$HOME/bin/ai-run" ]'; say "the runner cannot rewrite the tools it starts outside every jail" $?
echo "image size: $(docker image inspect --format '{{.Size}}' "$image") bytes"
! docker history --no-trunc --format '{{.CreatedBy}}' "$image" | grep -qE 'sk-ant-|gh[pousr]_[A-Za-z0-9]{20}|(TOKEN|SECRET|API_KEY)='; say "no key in the image's layers" $?
! docker inspect --format '{{json .Config.Env}}' "$image" | grep -qE 'TOKEN|SECRET|API_KEY'; say "no key in the image's settings" $?
inside "${own[@]}" "$image" -c 'node --input-type=module -e "const { agentsChain } = await import(process.env.HOME + \"/.boss-os/runtime/src/shared/models/chains.mjs\"); process.exit(agentsChain().steps.length ? 0 : 1)"'; say "reads the one model order" $?

# The real entry with no key and no lease: it must end by itself, by name, and quickly.
out="$(timeout 120 docker run --rm "${own[@]}" -e AGENT_NAME=simone "$image" 2>&1)"; code=$?
echo "$out" | head -5 | cut -c1-200 | sed 's/^/  /'
[ "$code" != 0 ] && [ "$code" != 124 ] && echo "$out" | grep -q 'NAMED STOP \['; say "a turn with no keys ends by name" $?

# The sandbox by itself first, so a failure below names its cause.
inside "${open[@]}" "$image" -c '/usr/local/lib/agent-jail/agent-jail.mjs bwrap --ro-bind / / --dev /dev --proc /proc --unshare-user --unshare-pid --unshare-net true'; say "the CLI jail and the sandbox inside it can start" $?

# The hole of run 53273042577, with made-up keys: before the jail the agent's shell finds them, through it 0.
inside "${open[@]}" "${own[@]}" -e CI=1 "$image" -c 'node scripts/ops/jail-proof.mjs'; say "an agent's shell cannot read the runner's keys" $?

# Her real launcher, sandbox and tools, with a stand-in model. CI=1: the launcher's own fixed PATH and home.
inside "${open[@]}" "${own[@]}" -e CI=1 "$image" -c 'node scripts/ops/lane-tools-proof.mjs'; say "her turn reaches her tools inside the image" $?

# One whole harmless turn through the image's own entry. This checkout is committed into a local repo the image
# fetches from, so the entry's refresh brings this code. Boss OS and the model are stand-ins inside the container, and
# the real Boss OS address points nowhere.
stand="$(mktemp -d)"
printf '%s\n' '#!/bin/sh' 'unset CLAUDE_CODE_OAUTH_TOKEN' 'ANTHROPIC_BASE_URL=http://127.0.0.1:8765 ANTHROPIC_API_KEY=sk-ant-stand-in CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 exec /usr/local/bin/claude "$@"' > "$stand/claude"
chmod 755 "$stand" "$stand/claude"
turn='set -eo pipefail
git config --global --add safe.directory "*"
mkdir /tmp/pr && git -C /pr archive HEAD | tar -x -C /tmp/pr
git -C /tmp/pr init -q -b main && git -C /tmp/pr add -A && git -C /tmp/pr -c user.name=proof -c user.email=proof@example.invalid commit -qm proof
git remote set-url origin /tmp/pr && git fetch -q origin main && git reset -q --hard origin/main
npm ci --no-audit --no-fund > /dev/null
node scripts/ops/lane-tools-proof.mjs --turn'
timeout 600 docker run --rm "${open[@]}" -v "$PWD:/pr:ro" -v "$stand/claude:/opt/homebrew/bin/claude:ro" --add-host boss.sequoiataylor.com:127.0.0.1 -e CI=1 --entrypoint bash "$image" -c "$turn"; say "one whole turn finishes in the image" $?

[ "$failed" = 0 ] && echo "the image is fit to run a turn" || echo "NAMED STOP [AGENT_IMAGE_UNFIT] the backup runner's image failed the checks above"
exit "$failed"
