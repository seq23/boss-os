# Cloudflare backup: the TEST turns before it is switched on

Plan only, written 2 Jan 2027. None of it has been run. The backup is the private Cloudflare container that
takes a Simone turn when neither her Mac nor GitHub can (`src/worker/boss/agents/cloud/`). It stays off
until `agents_container` is "on". Her ruling of 1 Jan 2027: it is switched on only after these turns pass,
and her Codex and Antigravity sign-ins never go to GitHub.

## Before the first turn

1. This change is landed and the jobs runner is deployed from main.
2. The runner has `BOSS_OPEN_LOOPS_TOKEN` and `ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN`
   (`npm run vault:sync:runner`). The first is Boss OS's one machine token; there is no narrower one.
3. The Worker has `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_ANALYTICS_READ_TOKEN`, and its month reading is
   fresh. With no reading the backup refuses to start.
4. Noelle stays off.
5. No container turn runs a Codex helper until the helper's Codex gap is closed or refuted (boss-os #1355 verdict, item 5; builder abf61dbee68a97d0f has it).

## The switch

There is no button for it. It is `PUT /api/boss/system/settings/agents_container` with
`{"value":"on"}` from her signed-in session; any other caller is refused (403). The TEST turns need it
on, so turn 1 starts with her sign-in, and it goes back to `"off"` as soon as a turn is over.

## Making a turn reach the container

Her Mac takes an ask first and GitHub second. For each turn:

1. Her Mac's Simone job is off, long enough for the Mac to read as missing.
2. `gh workflow disable agent-turn.yml -R seq23/boss-os`, so the GitHub start is refused
   ([GitHub docs](https://docs.github.com/en/actions/managing-workflow-runs/disabling-and-enabling-a-workflow)).
3. File an ask whose text starts `TEST` and asks for nothing that sends, pays or changes a record.
4. After the turn: `gh workflow enable agent-turn.yml -R seq23/boss-os`, her Mac's job back on, the
   setting `"off"`.

That a disabled workflow hands the ask to the container is read from the code, not seen. Turn 1 is also
its proof; if no `container_turn` row appears in 10 minutes, stop, undo steps 1 to 4 and fix that first.

## Reading a turn

```sql
SELECT ts, event, detail FROM task_events
 WHERE task_id = '<id of the TEST ask>' ORDER BY ts
```

Run it read-only against `boss-os-db` (`wrangler d1 execute boss-os-db --remote`).

## Turn 1: one ask, one answer, one cost row

Passes only if all are true:

- the sandbox started inside Cloudflare: no `SANDBOX_UNAVAILABLE` (this is the only proof of it there;
  CI proves it on GitHub's machine, not on Cloudflare's);
- the answer is on the ask, and it answers what was asked;
- one `container_turn` row and one `container_run` row with `answered` 1 and a dollar figure above 0;
- no lane other than Claude was used, and each skipped sign-in lane says `AGENT_LANE_SKIPPED`;
- Kendra's "Cloudflare backup" first-run row is closed at her next pass.

## Turn 2: the code fetch blocked

The container must answer from the image's own commit (up to 14 days old), and the answer must end with
the note that nothing was pushed or landed and that anything needing GitHub is not done.

**There is no lever for this yet.** The runner starts the container with the internet on and the entry
strips the environment down to `PATH` and `HOME`, so nothing outside can block the fetch. It needs a
temporary change on main, reviewed and reverted after the turn.

## Turn 3: a second ask waiting, timed

File two TEST asks a few seconds apart. Write down: when each was filed, when each turn started and ended,
and when each answer arrived. Passes if the second is answered after the first, neither is lost or
answered twice, and the second waits no longer than the 20-minute cap of the ask ahead plus its own turn.

## After

- Set `agents_container` to `"off"` and confirm a new TEST ask starts no container turn.
- Check the month's Cloudflare reading moved by about the `container_run` dollars, and stays inside $30.
- Codex and Antigravity: either she signs each into the container or they stay plainly absent (Claude
  only). Signing one in also means taking it out of `SIGN_IN_LANES` in `scripts/ops/agent-turn.mjs`;
  until then the container skips it.
- Only when turns 1 to 3 pass is it left `"on"`.

## What it costs

- **Running:** Cloudflare's per-second container prices
  ([pricing](https://developers.cloudflare.com/containers/platform/pricing/)), counted per turn in
  `cloud/meter.ts`.
- **Storing the image:** Cloudflare lists no image storage price, so $0.00 today. An account may hold
  50 GB of images ([limits](https://developers.cloudflare.com/containers/platform/limits/)); they are kept
  in R2 ([image management](https://developers.cloudflare.com/containers/guides/image-management/)).
  Billed at R2's $0.0185 a GB-month ([R2 pricing](https://developers.cloudflare.com/r2/pricing/)), a full
  50 GB would be **$0.93 a month at most, against the $30 a month cap**.
- The backup image with Antigravity in it is 1.22 GB (CI's image proof, 2 Jan 2027). On its own that is about
  $0.02 a month at the R2 price.
- On 2 Jan 2027 the registry held 62 images (61 of the jobs runner, 1 of the backup) and nothing removes old ones. The 50 GB limit, not the money,
  is what this runs into first.
