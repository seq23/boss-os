---
name: shared-methods
description: Use before editing any skill under .claude/skills in this repo, or when a skill seems wrong or a new reusable method is needed. Explains which skills are shared methods copied in from the library, which part is this repo's own add-on, and where each kind of change goes.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/shared-methods at fae1cc018564). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. -->
# Shared methods: what to edit, and where

Some skills in this repo's `.claude/skills/` folder are shared methods. They are copied in from one public library
of plain method text that more than one system uses. Each one ends with an add-on that belongs to this repo alone.

## Tell them apart

- A shared method's `SKILL.md` has a note right under its front matter that says it was copied from the methods
  library. Everything above the add-on marker is the shared method. Everything below it is this repo's add-on.
- A skill without that note belongs to this repo only. Edit it here as usual.

## Where each change goes

1. **A fact, a name, a client, a voice or a rule for this repo only:** write it in this repo's add-on file, named in
   the note under the copied skill's front matter. Never in the shared method.
2. **A better way of working that every system should use:** change the method in the library itself, by a PR
   there. Then run this repo's sync to copy the new version in.
3. **Never edit a copied skill by hand.** The next sync overwrites it, and this repo's check fails until the
   copy matches the library again.

## What the library refuses

The library is public, and its check allows only plain method text. A method holds no names of people, clients,
funds, deals or businesses, no amounts, no contact details, no keys and no links into private systems. If a method
needs any of those to work, the method stays generic and the specific part goes in each repo's add-on.

## Before you call a sync done

- Run the sync's check. It must report every method it copied and every one still waiting for the library.
- A check that reads nothing is never a pass.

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
