#!/usr/bin/env bash
# The site-audit worker closes ONLY its own superseded PRs (engineering check on #601: a bare `gh pr close *`
# allow reached any PR in any repo). Usage: sr-close-own-pr.sh <owner/repo> <number>
set -euo pipefail
repo="${1:?usage: sr-close-own-pr.sh <owner/repo> <number>}"; n="${2:?usage: sr-close-own-pr.sh <owner/repo> <number>}"
[[ "$repo" =~ ^seq23/[A-Za-z0-9._-]+$ && "$n" =~ ^[0-9]+$ ]] || { echo "REFUSED: bad repo or number" >&2; exit 2; }
head=$(gh pr view "$n" --repo "$repo" --json headRefName,state --jq '.state + " " + .headRefName')
case "$head" in
  "OPEN danielle/site-audit-"*) gh pr close "$n" --repo "$repo" --comment "Superseded by a newer site-audit pass." ;;
  *) echo "REFUSED: $repo#$n is not an open danielle/site-audit-* PR ($head)" >&2; exit 2 ;;
esac
