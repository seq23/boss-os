# WKYS tool directory: the monthly refresh

`com.seq.boss-wkys-directory-refresh`, the 16th at 23:00 Central, heavy Mac job
(`scripts/ops/wkys-directory-refresh.sh`). The WKYS repo (seq23/WKYS) holds the spec:
`data/directory-refresh/schedule.json`, `data/directory-refresh/PROMPT.md`,
`docs/DIRECTORY-MONTHLY-CHECK.md`. Its monthly check posts an issue on the 15th; this job acts on it.

## What one run does

1. Stops early if this month's pull request (`work/directory-refresh-YYYY-MM`) already exists.
2. Reads the newest refresh page the check's bot posted for the month (the whole page from the run
   artifact when the issue's copy is cut short). Anyone else's text is never read.
3. Makes a fresh worktree of `origin/main` under `~/.boss-os/wkys-directory-refresh/`.
4. Runs the Claude plan seat (model kind `directory_refresh`) with file and web tools only: no shell,
   no key, and only `site/directory-data.mjs` and `server/vendor-prices.mjs` may be edited.
5. Before anything it wrote is run: only those two files changed, and every added line is plain data.
6. Refuses a refresh that leaves less than main has (a page, field, step, source, glossary line or price row).
7. Images, `npm run build`, `directory-test.mjs`, then `directory-refresh-verify.mjs --live`.
   A failure gets one repair run; a second failure stops and names the entry.
8. Opens one pull request and posts its link on the issue. It never merges and never deploys.

## Stops

| Stop | Exit | What to do |
|---|---|---|
| `REFRESH_COULD_NOT_READ` | 75 | GitHub or the repo could not be read. Run it again. |
| `NO_PLAN_SEAT` | 75 | The Claude plan was spent or signed out. Run it again when it is back. |
| `REFRESH_NO_ISSUE` | 2 | Run the "Directory monthly check" workflow in WKYS, then this job. |
| `REFRESH_BRANCH_WITHOUT_PR` | 2 | Open a pull request from the branch, or rename it. |
| `REFRESH_SETUP` | 2 | The WKYS checkout or its `node_modules` is missing. |
| `REFRESH_UNSAFE_CHANGE` | 1 | Read `~/.boss-os/wkys-directory-refresh/last-change.patch`. |
| `REFRESH_THINNER`, the verifier's own `REFRESH_*`, `REFRESH_*_FAILED` | 1 or 9 | The message names the entry or step. |

A stop raises the alarm `output:wkys-directory-refresh` and, once the issue is known, comments on it.
A clean run clears the alarm.

## Run it by hand

`bash scripts/ops/wkys-directory-refresh.sh --dry-run` reads the real spec and issue and calls no model,
pushes nothing, comments nothing. `--issue-file <path>` (dry run only) reads a page from a file instead.
