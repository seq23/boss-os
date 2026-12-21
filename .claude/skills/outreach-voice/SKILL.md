---
name: outreach-voice
description: Any outbound email for the owner's businesses — prospects, LPs, sellers, brands, offices, partners. Use when drafting, templating or reviewing outreach or follow-ups.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/outreach-voice at 525344d863f6). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. --># Outreach voice
Rules: follow the repo's `AGENTS.md` and the OS's own rules file (credentials and confidential data, NeverBounce and outreach defaults) and the business brain's Voice + Settled decisions (`~/Brains/<slug>.md`); this skill is only the how-to.
- Where each voice lives: the brain of the business the email is for, as the OS's add-on below maps it.
- Draft order: read that brain's Voice and Settled decisions → draft → check every line against them → NeverBounce the address → show her the exact words before any first send.
- Close on a soft, human line; signature per the brain's sign-off ruling.

## Outreach defaults
- **Outreach**: NeverBounce before a first send, never a guessed address, first email + up to 3 follow-ups (day 0/3/7/14) then never again (any reply, bounce or opt-out stops it; a spam complaint pauses the sequence; her call 6 Nov 2026, research-backed), no money in a first email (risk brain). Agents never suggest a call; if the other person asks for one, say yes and schedule it. Exception: the emails the OS's add-on below names, prospects included, may ask for a call (her call 4 Nov 2026).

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

## Boss OS add-on: outreach-voice

These are the Boss OS specifics for this method: which brain holds each voice, and which emails may ask for a call.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- Where each voice lives: LP / seller / secondaries prospecting → `brokerage`; the community event / Rooms brand emails → `west-peek` (and the `brand-pitch` skill); party-rental corporate → `porch-and-party`; guides / Spry outreach → `spry`; Fund I LP drip → `west-peek-ventures`.
- Exception: brokerage and the fund LP emails, prospects included, may ask for a call (her call 4 Nov 2026; risk R-AI-04).
