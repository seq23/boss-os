---
name: new-job
description: Checklist for any new or changed scheduled job, duty, sender, agent loop or pipeline (launchd, Worker cron, an OS's scheduled duty, GitHub Action, outreach sender), including a change to an existing job's days or times such as the What's broken jobs (her Mac and repo jobs, not cloud scheduled tasks). Use before building or landing one, in any repo.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/new-job at 1c1a137d3210). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. --># New job
Rules: follow the repo's `AGENTS.md` and the OS's own rules file (proving: Rule 0, see `rule-zero-shapes`; merging: no email to her on tests alone); this skill is only the how-to. Enforcement lives in the OS's own code (its add-on below says where); this is the checklist so a job is born right. WHY: 2–5 Nov 2026 a corporate outreach job ran green 4 days and sent 0; 2–6 Nov an agent's emails to her failed 236 times silently; 6 Nov a research task sat "running" 2½ h on a spent seat.
1. **Name the result and its floor**: what counts (emails sent, pages published, rows written) and the minimum per run. Check-only jobs say floor 0 and why.
2. **Print `OUTPUT <n> <metric>` as the census line** every run (`rule-zero-shapes`).
3. **Zero is a NAMED STOP, never a green exit**: `NAMED STOP [<REASON>]` with the counts that explain it.
4. **Every model step names a KIND from the OS's one model order file, never a model or a ladder of its own** (`repo-conventions` → Model routing). The order file holds each kind's full ladder; the job ends in a named stop when every lane is spent, never on one seat. A job that reads her mail, calendar or chat names a paid kind (paid lanes only; LP search and brokerage mail always, her words 17 Dec 2026: "for LP search and brokerage i do care and want private"; `private-data-routing`).
5. **Every send to her or an outsider has a failure path she or the OS's monitoring agent sees** (not just a log line).
6. **First-run row**: on the OS's open-items list, "Check <job> produced <metric> by <created + 2 days>", owner the OS's monitoring agent.
7. **Read one REAL output before calling it done** (the real email, page, row), as the person who receives it.
8. **Cite it in the Schedule/Email Map manifest** (`living-map`); times in Central (`repo-conventions`).

## Working rules
The working rules (her rulings) live in ONE place: the OS's own rules file, named in its add-on below. This skill holds only its own craft. The text that used to be copied here is archived in `~/.claude/skills-archive/2026-12-06/`.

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

## Boss OS add-on: new-job

These are the Boss OS specifics for this method: where enforcement lives here, and the incidents behind it.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- In Boss OS, the OS's open-items list is Open Loops, and the OS's monitoring agent is the systems agent.
- Checklist for any new or changed scheduled job, duty, sender, agent loop or pipeline (launchd, Worker cron, Boss OS duty, GitHub Action, outreach sender), including a change to an existing job's days or times such as the nightly whats-broken jobs, which replaced the retired CI sweep (her Mac and repo jobs, not cloud scheduled tasks).
- Enforcement lives in code (Boss OS output floors + the systems agent alarms, first-run Open Loops row); this is the checklist so a job is born right. WHY: 2–5 Nov 2026 party-rental corporate outreach ran green 4 days and sent 0; 2–6 Nov the sponsorship agent's emails to her failed 236 times silently; 6 Nov a research task sat "running" 2½ h on a spent seat.
- **Every send to her or an outsider has a failure path she or the systems agent sees** (not just a log line).
- **First-run row**: Open Loops "Check <job> produced <metric> by <created + 2 days>", owner the systems agent.
