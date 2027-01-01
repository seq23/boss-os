#!/usr/bin/env bash
# Installs the one Claude Code version scripts/ops/runner.pin names, and stops by name when the pin is not an exact
# version or the CLI that answers is not that version. Nothing here falls back to "latest".
# Docs: https://code.claude.com/docs/en/setup#install-with-npm
set -euo pipefail

pin_file="${RUNNER_PIN_FILE:-$(dirname "$0")/runner.pin}"
version="$(sed -n 's/^claude-code=//p' "$pin_file" 2>/dev/null | head -n 1 | tr -d '[:space:]')" || version=""
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "NAMED STOP [RUNNER_PIN_INVALID] claude-code is not an exact version in scripts/ops/runner.pin" >&2; exit 2; }

npm install -g "@anthropic-ai/claude-code@$version" > /dev/null

# An npm install updates itself in the background unless told not to. Managed settings reach every launch, whatever
# environment or --setting-sources it is given: https://code.claude.com/docs/en/managed-settings
managed="${CLAUDE_MANAGED_DIR:-/etc/claude-code}"
sudo mkdir -p "$managed"
echo '{"env":{"DISABLE_AUTOUPDATER":"1"}}' | sudo tee "$managed/managed-settings.json" > /dev/null

found="$(claude --version 2>/dev/null | head -n 1 | cut -d' ' -f1)" || found=""
[ "$found" = "$version" ] || { echo "NAMED STOP [RUNNER_PIN_MISMATCH] claude answers ${found:-nothing}, the pin says $version" >&2; exit 2; }
echo "claude-code $version, as pinned"
