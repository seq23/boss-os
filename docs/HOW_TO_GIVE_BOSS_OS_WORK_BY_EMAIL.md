# How to give Boss OS work by email

## The address

Write to **boss@sequoiataylor.com** from one of your approved addresses. Only authenticated owner
mail can start work.

**simone@sequoiataylor.com does exactly the same thing as boss@.** Use whichever you like: it is one
front door.

Simone is your Chief of Staff. She runs your day and is in charge of everything Boss OS runs.
Write to her in your own words. She handles the work or gets it to the colleague who owns it.
If you want a particular person, write to them directly:
danielle@, camille@, monique@, zora@, toni@, imani@, kendra@, noelle@ or constance@sequoiataylor.com, or put their
name with a # in front (#danielle). Simone reads both as part of your request.
Send edits to your deal lists directly to Monique. She confirms the changes on the thread.

**Or use the "Tell Simone" box at the top of Today** or the message box on Simone’s page. Send your
request in your own words. Simone’s reply appears where you sent it.

## Example emails

**1 · Build something**

```
To:      boss@sequoiataylor.com
Subject: studio landing page
Body:    Build a one-page studio-style landing for a sample studio in seq23/creator-studios. Your call.
```

Goes to: **Danielle** (builds and repo changes). "Your call" means she does not wait for your yes on
the plan; you still see a preview before anything goes live.

**2 · Ask a question**

```
To:      boss@sequoiataylor.com
Subject: hosting
Body:    What are the three cheapest ways to host a static site with a custom domain?
```

Goes to: **Camille** (research). You get a research page with sources.

**3 · Change a standing duty**

```
To:      boss@sequoiataylor.com
Subject: studio recount
Body:    For the standing studio recount, include the attic frames from now on.
```

Goes to: **Simone**. She updates the duty’s written instructions. You can undo the edit on the
employee’s page. If its steps live in code, Danielle gets the change. Use **Team → Duties → Add a
duty** to set up a new recurring job.

One email can carry several jobs. A numbered list with a build, a question and a call to schedule
becomes three jobs on three desks, and the reply says who has which.

## Errands Simone runs for you

Ask Simone to book or request something from a business (a restaurant, a club, a salon, a venue, an
appointment) and **give the business's email address in the same email**. Your email is the
approval. She sends the request on your behalf, signed “Simone, Chief of Staff to Sequoia Taylor”.
She follows the venue’s reply and tells you in your morning email what she asked for, what they said,
and what you need to do, if anything.

```
To:      simone@sequoiataylor.com
Subject: Dinner Thursday
Body:    Book me a table for two Thursday after 8pm: reservations@thebistro.example
```

She uses the address you give her. If the business asks for a card or a deposit, she stops that
part and tells you what the business requested.

## What happens after you send

Simone reads your email first, on Claude, before anything is done with it: her read decides who takes
it and which business it is about, from what you wrote (never from your signature or the address you
sent from). If her read has any problem, a plain Claude read takes its place. No free model ever reads
your email. If Claude cannot be reached at all, nothing is done with the email; you get one short note
and Simone reads it on her own Claude seat.
An email that carries a voice note goes straight to Simone: she hears it on her own seat and reads it whole
before anything is done, so a spoken "approved, send it" is never acted on unheard. An email whose only words
are its subject is read by Claude like any other.

Simone answers in the original thread when she has a result. If a colleague takes part of the work,
the reply names who has it. A temporary outage keeps the request queued for another attempt.
The Tell Simone box and Simone’s page show the result where you asked.

## How to approve, change or stop

Reply on the same email thread. Short is fine.

| You want to | Reply |
|---|---|
| Go ahead | `approved` (or yes, go, ok) |
| Change it | `changes: ` then what to change |
| Stop it | `stop` (or no, hold) |
| Retry something that stopped | `try again` |
| Drop something that stopped | `drop it` |

Reply to the message that names the job or the decision. Approval and draft replies already in
flight still reach their original record. If you are continuing an exchange with
Simone, she reads the earlier messages for context.

When something is waiting on you, the email says what is needed in plain English and the exact reply
that clears it.

## How to send a secret (an API key or password)

Put it on its own line in an email to boss@sequoiataylor.com:

```
SECRET VENDOR_API_KEY=the-value
```

The name is the vendor first, in capitals, with underscores (for example `RUNWARE_API_KEY`). Boss OS
stores it encrypted, removes it from the stored email, and your Mac moves it into the vault. It never
appears in a reply, a log or a card. Any job that was waiting for it carries on.
