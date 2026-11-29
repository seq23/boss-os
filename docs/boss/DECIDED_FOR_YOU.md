# Decided for you

Her ask, 28 Nov 2026: "an central place to look for all decisions you made for me (that are
consequential in any way)". Her yes: "yes and yes".

One page in Boss OS, ☰ More → **Decided for you** (`/?tab=decided`), lists every consequential decision
any agent made for her: what, why, who, when, what else was possible, how to undo it, and a link. Each
row has **Keep**, **Change** and **Undo**. Her morning email carries the count since the last email and
the newest five.

## What counts as consequential

Log it when the decision touches any of these:

| Kind (chip) | Means | Examples |
|---|---|---|
| `money` (Money) | anything that costs, earns, prices or refunds | a price shown on a page, a free tier's limit, a plan picked for her to pay |
| `public` (Public) | anything people outside Boss OS can see | a post, a page, a listing, an email or invite in her name, a bio |
| `data` (People's data) | anyone's personal data: kept, moved, shown, deleted | a new field collected, a retention window, a list imported |
| `account` (Account) | an account, sign-in, access code or permission | an access code made, a login added, a permission widened |
| `business-rule` (Business rule) | how a business or job behaves from now on | a job paused, a model changed for a kind of work, a standing rule recorded, a brain edited |
| `hard-to-undo` (Hard to undo) | anything a later "undo" cannot fully reverse | a commitment stopped, something sent, a migration |
| `her-taste` (Your taste) | a choice she would have an opinion on | a name, a colour, a time slot, a tone, which option of three |

## What does not count

Routine engineering choices with no effect she would notice: a function's name, a refactor, a library
version, test layout, retries, a log line, a bug fixed back to how it was meant to work. Work she
explicitly decided herself (she said exactly what to do) is hers, not decided for her; the choices an
agent made while doing it still count.

## How a decision gets on the page

- **By hand or from a session:** `npm run decided -- --by coordinator --what "…" --why "…" --undo "…" --kind her-taste [--alt "…"] [--business <brain slug>] [--link https://…] [--ref <id>]`.
  It runs through the vault and exits non-zero with a NAMED STOP when Boss OS refuses it or cannot be
  reached; it never exits 0 without the stored row. The same `--ref` twice is one row (the default ref is
  who + what + today).
- **Simone:** a successful consequential tool (pausing a failed job, changing a job or a model choice,
  editing a brain, recording a rule, an access code, stopping a commitment, a partner campaign reply, a
  calendar invite, an errand) is also a row, why = the message she was answering.
- **Noelle:** every "Noelle published: …" notice (something went public) is also a row, keyed on the
  notice's own key.
- **West Peek Ventures (the fund):** refused by name (`FUND_DECISION_REFUSED`). Boss OS has no masking and
  fund text (LP names, deal terms) must stay masked, so fund decisions stay in West Peek OS.

## What her answer does

- **Keep:** recorded; the row stays standing, so she can still change or undo it later.
- **Change** ("What should it be instead?") or **Undo:** first a dated line goes into that business's
  brain, Settled decisions (an "all" decision goes into the personal brain), through the brains' own save
  path. Then the row is marked changed or undone and ONE Open Loops row opens for Claude to do the work
  (nothing in Boss OS reverses a decision by itself). If the brain cannot be written, nothing changes:
  the decision stays unanswered and the page shows why.
- Nothing is ever deleted.

## Where it lives

- Table `decision` (migration 0386), never sent to a model (`LOCAL_ONLY`).
- Rules: `src/shared/boss/decisions/decisions.mjs`. API: `src/worker/boss/routes/decisions.ts`
  (`/api/boss/decisions`, behind the session). Page: `src/client/boss/pages/DecidedForYou.tsx`.
- Morning section `decided`, written once a day from 05:00 Central by the Worker's hourly tick
  (`runDecidedDaily`). Expected every day: an empty day says "Nothing decided for you yesterday"; a store
  that cannot be read says "couldn't read decisions"; a copy that never came shows in the email's
  "Not in today's email" line.
- Command: `scripts/ops/decided.mjs` (`npm run decided`).
