#!/bin/bash
# The monthly We Keep You Spry tool directory refresh. launchd runs it on the 16th at 23:00 Central.
# Everything it does is in wkys-directory-refresh.mjs (docs/runbooks/wkys-directory-refresh.md).
exec node "$(dirname "$0")/wkys-directory-refresh.mjs" "$@"
