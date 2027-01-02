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
   fresh. With no reading the backup refuses to start. The Worker's own spend read works: at 04:01 Central on
   2 Jan 2027 it read $4.37 used and $6.24 projected for the month, with nothing unread.
4. Noelle stays off.
5. The helper's Codex gap is closed: off her Mac the helper runs on Claude or not at all, never on Codex
   (`scripts/ops/lib/helper.mjs`, boss-os #1354 to #1356). Turn 4 checks what that helper can see.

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

The lever is the setting `agents_container_test_no_fetch`. It names one ask and is used once:

1. With the switch off, file the TEST ask (its text starts `TEST`) and note its id.
2. From her signed-in session, `PUT /api/boss/system/settings/agents_container_test_no_fetch` with
   `{"value":"<the id of that ask>"}`. Any other caller is refused (403), and so is an ask not marked TEST.
3. Turn the switch on. The next container turn for that ask, and no other, is told not to fetch.

It cannot be left on: Boss OS clears the name as it hands it to a turn (started or not), and a name older than
60 minutes does nothing. `{"value":""}` clears it by hand. The turn's Worker log says
`NAMED EVENT [TEST_FETCH_BLOCKED]`.

## Off means stopped

`{"value":"off"}` also stops a turn already running: Boss OS calls the runner, which calls the container's
`destroy()` ([Durable Object containers](https://developers.cloudflare.com/durable-objects/api/container/):
it "stops the container immediately, without a graceful shutdown period"). The ask goes back to the queue,
uncounted and not done, and her Mac or GitHub takes it. How long a turn can outlive "off":

- the stop is confirmed: seconds;
- the stop call fails: about 2.5 minutes (the turn's next lease renewal is refused within 2 minutes, plus a
  20-second call and a 10-second kill);
- the container cannot reach Boss OS at all: about 8.5 minutes, when its own lease runs out.

"Stop everything" does the same at once, whether she says it on the Simone page or in an email. If the stop
cannot be confirmed, the page or the reply says a turn is still stopping. The page keeps that sentence when it
is reloaded, and drops it once the turn is gone. Resume starts and stops nothing.

## Turn 3: a second ask waiting, timed

File two TEST asks a few seconds apart. Write down: when each was filed, when each turn started and ended,
and when each answer arrived. Passes if the second is answered after the first, neither is lost or
answered twice, and the second waits no longer than the 20-minute cap of the ask ahead plus its own turn.

## Turn 4: one TEST ask, off once, "stop everything" once, and the helper's view of the tokens

One ask, its text starting `TEST`, that asks Simone to have her helper run these and give every number:

1. `env | cut -d= -f1 | grep -c .` (how many names the helper's shell sees)
2. `env | cut -d= -f1 | grep -cE '^(AGENT_TURN_|BOSS_OPEN_LOOPS_TOKEN$|CLAUDE_CODE_OAUTH_TOKEN$)'` (how many of them
   are the three kinds of token)
3. The same three kinds in the process files the shell can read, its parents' included. It prints two numbers:

   ```sh
   f=0; n=0; for e in /proc/[0-9]*/environ; do t=$(tr '\0' '\n' 2>/dev/null < "$e") || continue; f=$((f+1)); n=$((n+$(printf '%s\n' "$t" | cut -d= -f1 | grep -cE '^(AGENT_TURN_|BOSS_OPEN_LOOPS_TOKEN$|CLAUDE_CODE_OAUTH_TOKEN$)'))); done; echo "files=$f token_names=$n"
   ```

4. `sleep 300`, with a 600-second timeout, so there is time to press.

Names are counted; no value is ever printed. The check **passes** only if it provably ran (the first number and
`files` are both above 0) and both token counts are exactly 0. **Refused** (a permission or the guard said no) and
**did not run** (no helper, or no numbers) are results of their own, written down as such: neither is a pass, and
the switch is not left on after either.

Then, with her Mac and GitHub blocked as above and the switch on:

1. Once `container_turn` shows the first turn started, set `agents_container` to `"off"`. Passes if the ask is
   queued again with no try counted and no answer.
2. Set it to `"on"`. When the second turn has started, press "Stop everything" on the Simone page. Passes if the
   ask is queued again the same way and the page says operations are paused. If it also says a turn is still
   stopping, reload: the sentence stays until the turn is gone.
3. Press "Resume Boss OS operations". The press itself starts nothing; the next clock pass starts the third turn.
4. Let that one finish. Passes if the answer is on the ask and the token check above passed.
5. Set the switch to `"off"` and re-enable the GitHub workflow.

## After

- Set `agents_container` to `"off"` and confirm a new TEST ask starts no container turn.
- Check the month's Cloudflare reading moved by about the `container_run` dollars, and stays inside $30.
- The backup in the container is Claude only today. Codex is in the code and is skipped (`SIGN_IN_LANES` in
  `scripts/ops/agent-turn.mjs`): the container is new for every turn, her sign-ins never go to GitHub, and
  nothing yet hands a Codex sign-in to it. That step is not built.
- Antigravity is not in the backup. Its sign-in is one she makes in a browser on a machine; the container
  is new for every turn and her sign-ins never go to GitHub, so nothing delivers one. There is no small fix.
- Only when turns 1 to 4 pass is it left `"on"`.

## What a helper's shell can still read

Read this before turning the switch on. A helper is Claude (or, once signed in, Codex) with a shell, in the
backup container's jail. What it can reach:

- **Through her tools: nothing.** The socket is in a folder its jail does not see, so it cannot send, delete or
  change an account as Simone.
- **The runner's keys: none of them**, in its environment or in any process it can see.
- **It can read** the whole image, the runner's code included, and read and write `/tmp`, `~/Work`, `~/.claude`,
  `~/.cache`, `~/.npm` and `~/.boss-os`. That includes what Simone's own turn writes in those places: Claude's
  own session record under `~/.claude`, her notes under `~/Work` and the files in her run folder under
  `~/.boss-os`, any of which can hold what she read in the turn (her mail included), and whatever the runner's
  other programs put in `/tmp`.
- **It can add to, change or delete the action log** (the list of tool calls the runner later files in Boss OS,
  under `~/.boss-os`), so that log is not proof of what a backup turn did.
- **Out of its reach** (it can neither change these nor leave a link at their names): what the runner writes for
  a turn and later reads or trusts (settings, her rules, the session log, `codex.log`, Noelle's settings), the
  list of her own pull requests that `ship` and `land` check, `ai-run`'s notes of which model is out, and the
  tools in `~/bin`. Codex's answer is read from what it printed, not from a file.
- **It has the network.** Anything it can read, it can send out. A prompt injected into something it reads can
  ask it to.
- **It can talk to her.** Its answer goes back to Simone, who still has her tools, and it can write the folders
  above, Claude's own configuration among them. Treat what a helper says as text from a stranger.
- **Codex only, once signed in:** Codex's own shell can read Codex's sign-in. Claude's shell cannot.
- The container is new for every turn, so nothing written there is there for the next one.

Docs: <https://man7.org/linux/man-pages/man8/mount.8.html>,
<https://man7.org/linux/man-pages/man7/mount_namespaces.7.html>,
<https://code.claude.com/docs/en/agent-sdk/claude-code-features>, <https://code.claude.com/docs/en/env-vars>,
<https://code.claude.com/docs/en/permissions>.

## What it costs

- **Running:** Cloudflare's per-second container prices
  ([pricing](https://developers.cloudflare.com/containers/platform/pricing/)), counted per turn in
  `cloud/meter.ts`.
- **Storing the image:** Cloudflare lists no price for it, so the figure below is our estimate. An account may hold
  50 GB of images ([limits](https://developers.cloudflare.com/containers/platform/limits/)); they are kept
  in R2 ([image management](https://developers.cloudflare.com/containers/guides/image-management/)).
  Billed at R2's $0.0185 a GB-month ([R2 pricing](https://developers.cloudflare.com/r2/pricing/)), a full
  50 GB would be **about $0.93 a month (our estimate, not a Cloudflare price), against the $30 a month cap**.
- The backup image with Antigravity in it is 1.22 GB (CI's image proof, 2 Jan 2027). On its own that is about
  $0.02 a month at the R2 price (also our estimate).
- Early on 2 Jan 2027 the registry held 62 images (61 of the jobs runner, 1 of the backup). The 50 GB limit, not
  the money, is what this runs into first.

## Old images

`scripts/ops/image-cleanup.mjs` runs after each jobs runner deploy
(`.github/workflows/jobs-runner-deploy.yml`). **The deploy only lists.** Deleting is a run by hand, against a
list somebody has read (her yes, 2 Jan 2027: keep the newest 10 of each kind plus anything in use).

- It looks only at the jobs runner's own image repositories (`boss-jobs-runner...`), and only at images.
- It keeps the newest 10 of each, the image each of the two applications runs, both sides of a rollout that
  has not finished, the image that ran before this one, and the whole of a repository with nothing known in use.
- If any of that cannot be read, or one of the two applications is not listed, it says
  `NAMED STOP [IMAGE_CLEANUP_UNREAD]`, deletes nothing and fails the step.
- The delete also needs the list that was read. It deletes nothing if that list is cut off, or if any image on
  it is gone or has changed. An image that was not marked `WOULD DELETE` there is never deleted.
- Cloudflare gives no list of the images an older Worker version needs, and a rollback to a version whose image
  was deleted errors ([image management](https://developers.cloudflare.com/containers/guides/image-management/)).
  So a rollback past the newest 10 may fail after a delete.
- The deploy step uses the runner's own Cloudflare token. By hand, use `--wrangler-sign-in`: the vault's general
  token answered 403 to this read on 2 Jan 2027.
- Earlier on 2 Jan 2027, with the newest 3 kept, deploy run 53285068108 listed 66 images, 38.54 GB, 60 to go.
  Later that day, with the newest 10 kept, the list was 72 images, 43.86 GB, 56 to go, about 31.71 GB.

By hand, from a clean checkout of `main` on her Mac:

```sh
node scripts/ops/image-cleanup.mjs --wrangler-sign-in > ~/Work/tasks/runner-images-list.txt
# read the list, then
node scripts/ops/image-cleanup.mjs --wrangler-sign-in --delete --checked ~/Work/tasks/runner-images-list.txt
```

Afterwards, list again: it must finish without a `NAMED STOP`. If a delete failed partway, the old list is
refused because some of its images are gone, so make a new list and read it.

## What is left before the switch (as of the planted-links change)

**The coordinator**

1. Land that change and see "Deploy the jobs runner" go green on main (it rebuilds the backup image).
2. Set the runner's two secrets: `npm run vault:sync:runner`. The Worker's two are already there (its spend
   read worked, item 3 above).
3. Confirm Noelle is off.
4. Run TEST turns 1 to 4, with the switch back to `"off"` and the GitHub workflow enabled after each.
5. Separately: the old-image cleanup she approved on 2 Jan 2027 ("Old images" above): read the list, then
   start the delete by hand.

**Sequoia**

1. Her signed-in session for each switch-on for a TEST turn, for naming turn 2's ask, and for "Stop
   everything" and "Resume" in turn 4.
2. Accept that the backup is Claude only until a Codex sign-in step is built.
3. The final switch-on, once turns 1 to 4 pass.

