---
name: fix-and-report
description: Anything found broken — failing job, red check, dead link, bounce, stale validator, wrong data. Use whenever a defect is found, in any repo or agent output.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/fix-and-report at 5536e2cd9845). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. --># Fix and report
Rules: follow the repo's `AGENTS.md` and the OS's own rules file (repairs need no yes; deciding, proving, merging and deploying); this skill is only the how-to.
0. Before the fix, write three answers for the finding, however small and whoever found it: **why it happened** (the cause, read from the code, log or page, never guessed; write "unknown" when it cannot be read), **fixed before?** (`git log -L` / `git log -S` on the code), **where else** the same cause lives (search the whole repo, and the other repos that share the code). Fixed before for the same kind of problem → rebuild that design, not another patch (`ship-ready` engineering.md: "built from scratch today, would it look like this?").
1. Fix that cause at its source, in every place it lives; a patch over the symptom is not the fix. Add the guard (validator/test), break it once to watch it fail, restore. This adds no approval: the fix still runs without asking.
2. Check green yourself: `gh pr checks <pr>` / `gh run list -b main --limit 5`.
3. Report in plain English, three lines: **What broke, and why** · **What we did** · **Status** (verified how).
4. A named stop (secret/account only she holds): one paste-ready line on what she must do and why only she can.

<!-- methods-sync: this repo's add-on starts here (skills/addons/). Everything above is the shared method. -->

## Boss OS add-on

- This is Boss OS: her personal system. Work here serves her own life and her side businesses. West Peek's own
  business runs in West Peek OS, and nothing from here is copied into it. The Fund I LP jobs (the LP drip and
  the LP follow-ups) stay in Boss OS by her ruling (15 Dec 2026); they are not moved to West Peek OS.
- Facts come from `~/Brains/personal.md` and `~/Brains/team.md`, plus the brain of whichever business the work
  serves. `~/Brains` is on her Mac only, and no copy is in this repo (it is public): a cloud session says which
  brain it could not read and works from this repo's docs, never from memory. A new fact or ruling is saved in Boss OS's Brains screen, never in this repo and never in a shared method.
- Keys live only in the vault. Never write one into a file, a skill or a log.
- This repo is public. What goes into a commit is visible to anyone.

## Boss OS add-on: fix-and-report

These are the Boss OS specifics for this method.

- Anything found broken — failing job, red check, dead link, bounce, stale validator, wrong data. Use whenever a defect is found, in any repo or Boss OS agent output.
