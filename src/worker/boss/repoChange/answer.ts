import type { Env } from "../env";
import { newId } from "../lib/id";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { tokenIn, readReply, needsPreview, isForced, canLand, REPO_CHANGE_SEAT, MAX_NOT_TESTED, proofGivenUp, liveCheckRecorded, type ReplyMode } from "../../../shared/boss/repoChange/lane.mjs";
import { logReplyDecision } from "../intake/firstRead";
import { blockReplyDoor } from "../../../shared/boss/service/waits.mjs";
import { businessOfRepo, correctionIn } from "../../../shared/boss/repoChange/corrections.mjs";
import { saveRewriteReason } from "../rewriteReasons/store";

/**
 * THE REPO-CHANGE LANE'S WORKER HALF — the pieces the mail intake and the claim routes share.
 *
 * The rules (which phase may be claimed, when BUILD and LAND are permitted) live in
 * `src/shared/boss/repoChange/lane.mjs` and are imported, never restated. This file is the D1
 * plumbing around them: finding the row her reply answers, recording that answer, and writing the
 * task event that keeps the card's history honest.
 */

export interface RepoChangeRow {
  id: string; task_id: string; mail_id: string | null;
  repo: string | null; property_key: string | null; drive_folder: string | null; drive_url: string | null;
  instruction: string; phase: string; post_land_command?: string | null; post_land_proof?: string | null;
  rework_count?: number | null; rework_note?: string | null; reworked_merge_shas?: string | null;
  proof_check_at?: number | null; proof_not_tested_count?: number | null; proof_note?: string | null;
  plan_text: string | null; decided_json: string | null; asks_json: string | null; planned_at: number | null; plan_written_by: string | null;
  asked_at: number | null; ask_message_id: string | null; answered_at: number | null; answers_text: string | null; answers_mode: string | null; answer_mail_id: string | null;
  held_at: number | null; held_text: string | null;
  branch: string | null; pr_url: string | null; pr_number: number | null; built_at: number | null; build_written_by: string | null; proof_json: string | null;
  checks_state: string | null; checks_detail: string | null; checks_green_at: number | null;
  merge_sha: string | null; landed_at: number | null; live_proof_json: string | null;
  claimed_at: number | null; claimed_by: string | null; claimed_phase: string | null; run_log: string | null;
  done_at: number | null; done_message_id: string | null; failure: string | null;
  created_at: number; updated_at: number;
  publish_ready: number | null; placeholders_json: string | null; preview_forced: number;
  preview_url: string | null; preview_sent_at: number | null; preview_message_id: string | null;
  land_approved_at: number | null; land_approval_text: string | null; land_approval_mail_id: string | null;
  forced_by: string | null; forced_at: number | null; forced_placeholders: string | null; forced_mail_id: string | null;
  pre_approved_phrase: string | null; pre_approved_by: string | null; plan_approved_by: string | null; force_phrase: string | null;
  origin?: string | null; repair_kind?: string | null; superseded_at?: number | null; superseded_reason?: string | null;
}

export async function repoChangeById(env: Env, id: string): Promise<RepoChangeRow | null> {
  return env.DB.prepare(`SELECT * FROM repo_changes WHERE id = ?`).bind(id).first<RepoChangeRow>();
}

export async function taskEvent(env: Env, taskId: string, event: string, detail: Record<string, unknown>): Promise<void> {
  await env.DB
    .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,?)`)
    .bind(newId("tev"), taskId, Date.now(), event, JSON.stringify(detail))
    .run();
}

/**
 * ─── HER REPLY IS THE PLAN APPROVAL, AND IT RESUMES THE TASK INTO BUILD ────
 *
 * Matched on the `[rc_…]` token the plan email put in its subject — which her mail client keeps in
 * the "Re:" — so the match needs no Message-ID and survives a forward from her phone. Only a row in
 * `asking` can be answered: a reply to a change already building, landed or failed is recorded on
 * the task as a note and changes nothing, because "she wrote again" is not "she approved again".
 *
 * The caller has ALREADY established that the sender is her and DMARC passed — this is called from
 * inside the authorised region of `handleBossInboundMail`, below the refusal. `validate:repo-lane`
 * pins that position, because a plan approval that could be recorded from a stranger's mail would
 * make land-on-green a door anyone who knew the token could open.
 */
export async function answerFromMail(env: Env, input: ChangeReply): Promise<{ changeId: string; resumed: boolean; note: string } | null> {
  const answer = await actOnReply(env, input);
  if (answer) await keepCorrection(env, answer.changeId, input);
  return answer;
}

type ChangeReply = { seatId: string; subject: string; text: string; mailId: string; now: number; sender: string; replyChain?: string[]; read?: ReplyMode | null };

/**
 * HER REASON FEEDS DANIELLE'S NEXT CHANGE (migration 0412): a "changes: …" or a hold that says why, at any phase, is
 * kept for Danielle and that repo's business, and the claim route reads it into her next prompt. It runs after her
 * decision has been acted on and can never undo it: a store that is down is logged and the answer stands.
 */
async function keepCorrection(env: Env, changeId: string, input: ChangeReply): Promise<void> {
  const correction = correctionIn(input.text, readReply(input.text, input.read).mode);
  if (!correction) return;
  try {
    const row = await repoChangeById(env, changeId);
    if (!row) return;
    await saveRewriteReason(env.DB, {
      agent: REPO_CHANGE_SEAT, business: businessOfRepo(row.repo), surface: "repo_change", itemId: row.id, ...correction,
    }, input.now);
  } catch (error) {
    console.error(`NAMED STOP [REWRITE_REASON_UNSAVED] repo_change ${changeId}: ${String(error)}`);
  }
}

async function actOnReply(env: Env, input: ChangeReply): Promise<{ changeId: string; resumed: boolean; note: string } | null> {
  /*
   * THE TOKEN ROUTES, WHATEVER DESK THE TAG LANDED ON. `[rc_…]` names a change only Danielle's lane
   * can have created, so a reply that kept the token but lost the `#danielle` (a phone client that
   * trimmed the subject, a forward) is still her answer to that plan. The seat is recorded on the
   * event so a reply that arrived on another desk is visible as such.
   */
  const token = tokenIn(`${input.subject}\n${input.text}`);
  const row = token ? await repoChangeById(env, token) : await changeFromReplyChain(env, input.replyChain ?? []);
  if (!token && !row) return null;
  const changeId = token ?? row!.id;
  if (!row) return { changeId, resumed: false, note: `Your message names ${changeId}, and no repo change has that id. Nothing was changed.` };
  // Both readings on the record: the first read's (it decides), the keywords' (the last resort). intake/firstRead.ts.
  await logReplyDecision(env, { mailId: input.mailId, what: `the reply to ${changeId}`, firstRead: input.read ?? null, keyword: readReply(input.text).mode });

  /*
   * A REPLY ON A FAILED CHANGE IS A RETRY OF THAT CHANGE. "try again" — or anything that is not a
   * hold — puts the same row back to plan with her original instruction, repo, folder,
   * pre-approval and force phrase intact; a hold leaves it failed with her note. A fresh row from
   * the reply's words is exactly the defect this closes.
   */
  if (row.phase === "failed") {
    const reply = readReply(input.text, input.read);
    if (reply.mode === "empty") return { changeId, resumed: false, note: `Your reply to ${row.id} carried no readable text; it stays stopped.` };
    const dropped = await dropIfAsked(env, row, input, changeId);
    if (dropped) return dropped;
    if (reply.mode === "held") {
      await taskEvent(env, row.task_id, "repo_change_note", { repo_change_id: row.id, mail_id: input.mailId, phase: "failed", text: reply.text.slice(0, 2000) });
      return { changeId, resumed: false, note: `Noted on ${row.id}: "${reply.text.slice(0, 300)}". It stays stopped; reply "try again" when you want it retried.` };
    }
    const retried = await retryRow(env, row, { now: input.now, reason: `her reply on the thread: "${reply.text.trim().slice(0, 200)}"`, mailId: input.mailId, followUp: ["approved", "preview", "forced"].includes(reply.mode) ? null : reply.text, by: input.sender });
    if (!retried) return { changeId, resumed: false, note: `${row.id} changed while your reply was being read, so nothing was retried. Reply "try again" if it is still stopped.` };
    const resumedAt = retried.phase;
    return {
      changeId, resumed: true,
      note: `Retrying ${row.id} (${row.repo ?? "the package"}) from ${resumedAt} with your original instruction${row.pre_approved_phrase ? ` and your pre-approval ("${row.pre_approved_phrase}")` : ""}${row.force_phrase ? ` and your "${row.force_phrase}"` : ""} — it was stopped with: ${(row.failure ?? "").slice(0, 200)}. ` +
        (resumedAt === "plan" ? "Danielle plans it again at the next tick; nothing new was opened." : `Danielle picks it up at ${resumedAt} on the next tick — your approval and everything before that stop are kept; nothing new was opened.`),
    };
  }

  /*
   * ─── HER SECOND WORD, AFTER THE PREVIEW ─────────────────────────────────
   *
   * A change that was not publish-ready (or one she asked to preview) sits in `previewing` with
   * the PR and the preview in her inbox. "approved" here is the LAND approval — recorded with its
   * own timestamp so `canLand` can see it came after the preview email. "preview" here sets
   * nothing: she is already looking at the preview, and the word that asked for one is not the
   * word that approves it. "no" / "changes:" holds, as at the plan.
   */
  if (row.phase === "previewing") {
    const reply = readReply(input.text, input.read);
    if (reply.mode === "empty") return { changeId, resumed: false, note: `Your reply to ${row.id} carried no readable text; the preview is still waiting on you.` };
    if (reply.mode === "approved") {
      const next = row.checks_green_at ? "land" : "landing";
      await env.DB
        .prepare(`UPDATE repo_changes SET phase = ?, land_approved_at = ?, land_approval_text = ?, land_approval_mail_id = ?, updated_at = ? WHERE id = ? AND phase = 'previewing'`)
        .bind(next, input.now, reply.text.slice(0, 20_000), input.mailId, input.now, row.id)
        .run();
      await taskEvent(env, row.task_id, "repo_change_preview_approved", { repo_change_id: row.id, mail_id: input.mailId, next, checks_green: Boolean(row.checks_green_at) });
      await audit(env.DB, { actor: "boss", lane: "ops", entityType: "repo_change", entityId: row.id, action: "preview_approved", detail: { task_id: row.task_id, mail_id: input.mailId, pr_url: row.pr_url } });
      return {
        changeId, resumed: true,
        note: `Got it — your approval of the preview is on the record for ${row.id} (${row.repo ?? "the package"}). ` +
          (row.checks_green_at ? "The checks are already green, so Danielle lands it at the next tick and emails you the merge commit and the live proof." : "Danielle lands it the moment the PR's checks are green, and emails you the merge commit and the live proof."),
      };
    }
    if (reply.mode === "forced") {
      const placeholders = await recordForce(env, row, input, "preview");
      const next = row.checks_green_at ? "land" : "landing";
      await env.DB.prepare(`UPDATE repo_changes SET phase = ?, updated_at = ? WHERE id = ? AND phase = 'previewing'`).bind(next, input.now, row.id).run();
      return {
        changeId, resumed: true,
        note: `Recorded: ${row.id} (${row.repo ?? "the package"}) goes to production BY YOUR INSTRUCTION with ${placeholders.length} placeholder${placeholders.length === 1 ? "" : "s"}${placeholders.length ? `: ${placeholders.join("; ")}` : ""}. ` +
          (row.checks_green_at ? "The checks are green; Danielle lands it at the next tick." : "Danielle lands it the moment the checks are green.") + " The DONE email will say so at the top.",
      };
    }
    if (reply.mode === "preview") {
      await taskEvent(env, row.task_id, "repo_change_note", { repo_change_id: row.id, mail_id: input.mailId, phase: row.phase, text: reply.text });
      return { changeId, resumed: false, note: `${row.id} is already at the preview${row.preview_url ? ` (${row.preview_url})` : ` (${row.pr_url})`}. "preview" does not land it; reply "approved" to land, or "changes: …" to hold.` };
    }
    if (reply.mode === "held") {
      await env.DB.prepare(`UPDATE repo_changes SET held_at = ?, held_text = ?, updated_at = ? WHERE id = ? AND phase = 'previewing'`).bind(input.now, reply.text.slice(0, 20_000), input.now, row.id).run();
      await taskEvent(env, row.task_id, "repo_change_held", { repo_change_id: row.id, mail_id: input.mailId, at: "preview", text: reply.text.slice(0, 2000) });
      return { changeId, resumed: false, note: `Held at the preview. ${row.id} (${row.repo ?? "the package"}) stays open and unlanded; your note is on the record: "${reply.text.slice(0, 300)}". Reply "approved" when it should land.` };
    }
    // Her own words at the preview are a note, not a landing: nothing lands on an ambiguous reply.
    await taskEvent(env, row.task_id, "repo_change_note", { repo_change_id: row.id, mail_id: input.mailId, phase: row.phase, text: reply.text.slice(0, 4000) });
    return { changeId, resumed: false, note: `Noted on ${row.id}'s preview: "${reply.text.slice(0, 300)}". Nothing landed — only the single word "approved" lands a previewed change; "changes: …" holds it.` };
  }

  /*
   * ─── "STOP" BEFORE LAND HOLDS IT, WHEREVER IT IS ─────────────────────────
   *
   * A pre-approved task parks in BUILD with no reply from her; "Reply stop within the build to
   * hold it" has to mean something, so a hold at `build` withdraws the approval (back to
   * `asking`, her note on the record — "approved" re-arms it), and a hold at `landing` parks the
   * PR as a preview she has not approved (`previewing`, with the hold as the preview moment), so
   * `canLand` refuses until she writes "approved". Nothing lands on a hold.
   */
  if ((row.phase === "build" || row.phase === "landing") && readReply(input.text, input.read).mode === "held") {
    const reply = readReply(input.text, input.read);
    if (row.phase === "build") {
      await env.DB
        .prepare(`UPDATE repo_changes SET phase = 'asking', answered_at = NULL, answers_text = NULL, answers_mode = NULL, plan_approved_by = NULL, held_at = ?, held_text = ?, updated_at = ? WHERE id = ? AND phase = 'build'`)
        .bind(input.now, reply.text.slice(0, 20_000), input.now, row.id).run();
    } else {
      await env.DB
        // The hold IS a request to look before landing: `preview_forced` makes `canLand` demand her second word.
        .prepare(`UPDATE repo_changes SET phase = 'previewing', preview_forced = 1, preview_sent_at = ?, preview_message_id = 'held-by-her', held_at = ?, held_text = ?, updated_at = ? WHERE id = ? AND phase = 'landing'`)
        .bind(input.now, input.now, reply.text.slice(0, 20_000), input.now, row.id).run();
    }
    await taskEvent(env, row.task_id, "repo_change_held", { repo_change_id: row.id, mail_id: input.mailId, at: row.phase, text: reply.text.slice(0, 2000) });
    await audit(env.DB, { actor: "boss", lane: "ops", entityType: "repo_change", entityId: row.id, action: "plan_held", detail: { task_id: row.task_id, mail_id: input.mailId, at: row.phase } });
    return {
      changeId, resumed: false,
      note: row.phase === "build"
        ? `Held. ${row.id} (${row.repo ?? "the package"}) will not build; the approval is withdrawn and your note is on the record: "${reply.text.slice(0, 300)}". Reply "approved" to re-arm it.`
        : `Held. ${row.id} (${row.repo ?? "the package"}) will not land${row.pr_url ? ` — the PR stays open at ${row.pr_url}` : ""}; your note is on the record: "${reply.text.slice(0, 300)}". Reply "approved" when it should land.`,
    };
  }

  if (row.phase !== "asking") {
    await taskEvent(env, row.task_id, "repo_change_note", { repo_change_id: row.id, mail_id: input.mailId, phase: row.phase, text: input.text.slice(0, 4000) });
    return {
      changeId, resumed: false,
      note: `Noted on ${row.id} (${row.repo ?? "package"}), which is ${describePhase(row)} — a reply changes nothing at this stage. If you want something different, send a new #danielle instruction.`,
    };
  }

  /*
   * ONE WORD IS THE WHOLE APPROVAL. "approved" (approve / yes / go / land it) means every ask takes
   * the recommended default the plan email printed beside it; a reply that starts "no" / "not
   * approved" / "stop" / "changes:" HOLDS the task exactly where it is; anything else is her
   * answers. `readReply` is the one reader, and the validator runs it over fixtures.
   */
  const reply = readReply(input.text, input.read);
  if (reply.mode === "empty") {
    return { changeId, resumed: false, note: `Your reply to ${row.id} carried no readable text, so nothing was recorded and the change is still waiting on you.` };
  }
  if (reply.mode === "held") {
    await env.DB
      .prepare(`UPDATE repo_changes SET held_at = ?, held_text = ?, updated_at = ? WHERE id = ? AND phase = 'asking'`)
      .bind(input.now, reply.text.slice(0, 20_000), input.now, row.id)
      .run();
    await taskEvent(env, row.task_id, "repo_change_held", { repo_change_id: row.id, mail_id: input.mailId, text: reply.text.slice(0, 2000) });
    await audit(env.DB, { actor: "boss", lane: "ops", entityType: "repo_change", entityId: row.id, action: "plan_held", detail: { task_id: row.task_id, mail_id: input.mailId } });
    return {
      changeId, resumed: false,
      note: `Held. ${row.id} (${row.repo ?? "the package"}) stays where it is and nothing builds. Your note is on the record: "${reply.text.slice(0, 300)}". ` +
        `When you want it to go, reply "approved" to this thread to take every recommended default, or reply with your answers.`,
    };
  }
  const answers = reply.text;
  // "preview" on the plan = approved with every default, AND the landing waits for a second word.
  const forced = reply.mode === "preview" ? 1 : 0;
  await env.DB
    .prepare(`UPDATE repo_changes SET phase = 'build', answered_at = ?, answers_text = ?, answers_mode = ?, answer_mail_id = ?, preview_forced = ?, updated_at = ? WHERE id = ? AND phase = 'asking'`)
    .bind(input.now, answers.slice(0, 20_000), reply.mode, input.mailId, forced, input.now, row.id)
    .run();
  // "approved to production" on a not-ready plan: the plan approval above, plus the force on record.
  let forcedPlaceholders: string[] | null = null;
  if (reply.mode === "forced") forcedPlaceholders = await recordForce(env, row, input, "plan");
  await taskEvent(env, row.task_id, "repo_change_answered", { repo_change_id: row.id, mail_id: input.mailId, mode: reply.mode, chars: answers.length, seat: input.seatId, on_danielles_desk: input.seatId === REPO_CHANGE_SEAT });
  await audit(env.DB, {
    actor: "boss", lane: "ops", entityType: "repo_change", entityId: row.id,
    action: "plan_approved", detail: { task_id: row.task_id, mail_id: input.mailId, repo: row.repo },
  });
  await logEvent(env.DB, {
    level: "info", scope: "intake", event: "repo_change_answered", lane: "ops", entityId: row.id,
    detail: { task_id: row.task_id, repo: row.repo },
  });
  const asks = safeList(row.asks_json).length;
  return {
    changeId, resumed: true,
    note: `Got it — your reply is on the record as the plan approval for ${row.id} (${row.repo ?? "the package"})` +
      `${reply.mode !== "answers" ? (asks ? `, and every one of the ${asks} question${asks === 1 ? "" : "s"} takes the recommended default` : "") : asks ? `, answering ${asks} question${asks === 1 ? "" : "s"}` : ""}. ` +
      (forcedPlaceholders
        ? `TO PRODUCTION BY YOUR INSTRUCTION, with ${forcedPlaceholders.length} placeholder${forcedPlaceholders.length === 1 ? "" : "s"}${forcedPlaceholders.length ? ` (${forcedPlaceholders.join("; ")})` : ""}: Danielle builds it, opens the PR, and lands it once the checks are green — no preview, no second word. The DONE email will say so at the top.`
        : needsPreview({ ...row, preview_forced: forced })
          ? "Danielle builds it on your Mac at the next tick and opens the pull request; you will get the preview by email and it lands only after you reply \"approved\" to that."
          : "Danielle builds it on your Mac at the next tick, opens the pull request, and lands it once the checks are green. You will get one more email with the PR, the merge commit and the live proof."),
  };
}

/**
 * ─── THE FORCE, RECORDED AND NAMED ──────────────────────────────────────
 *
 * Her verified address is the only place this can be called from (the mailbox refuses before
 * routing), and the row carries who, when, what shipped, and which mail said so. The finding is a
 * `warn` event plus an audit row — a force that nobody could later find is a bypass, not a decision.
 */
export async function recordForce(env: Env, row: RepoChangeRow, input: { mailId: string | null; now: number; sender: string }, at: "plan" | "preview" | "request"): Promise<string[]> {
  const placeholders = safeList(row.placeholders_json).map(String);
  await env.DB
    .prepare(`UPDATE repo_changes SET forced_by = ?, forced_at = ?, forced_placeholders = ?, forced_mail_id = ?, updated_at = ? WHERE id = ?`)
    .bind(input.sender, input.now, JSON.stringify(placeholders), input.mailId, input.now, row.id)
    .run();
  await taskEvent(env, row.task_id, "repo_change_forced", { repo_change_id: row.id, mail_id: input.mailId, by: input.sender, at, placeholders, publish_ready: row.publish_ready });
  await audit(env.DB, { actor: "boss", lane: "ops", entityType: "repo_change", entityId: row.id, action: "forced_to_production", detail: { task_id: row.task_id, mail_id: input.mailId, by: input.sender, at, placeholders } });
  await logEvent(env.DB, { level: "warn", scope: "intake", event: "repo_change_forced_to_production", lane: "ops", entityId: row.id, detail: { by: input.sender, at, placeholders, repo: row.repo } });
  return placeholders;
}

/**
 * ─── A RETRY IS A RESUME OF HER ORIGINAL INSTRUCTION, NEVER A NEW ONE ─────
 *
 * 21 Sep 2026, verified in production: her "try again" on the ORIGINAL threads of two failed
 * changes was read as a fresh instruction — new rows from the reply text alone, so her "your call /
 * pick everything / no options" pre-approval was gone and the plan stopped to ask three questions
 * she had already waved through. The reply is a resume. So a retry keeps the row: the instruction,
 * the repo, the Drive folder, the pre-approval and the force phrase are the original's; everything
 * the failed run produced is cleared; her reply, if it said more than "try again", is appended to
 * the instruction as her follow-up so the fresh plan reads it. The route and the mailbox both come
 * through here — one retry, one meaning.
 */
export async function retryRow(
  env: Env, row: RepoChangeRow, input: { now: number; reason: string | null; mailId?: string | null; followUp?: string | null; by: string; guard?: { sql: string; binds: unknown[] } },
): Promise<{ phase: string } | null> {
  const followUp = (input.followUp ?? "").trim();
  const instruction = followUp && !/^(try again|retry|again|go again|resume|run it again|please try again)[.!]?$/i.test(followUp)
    ? `${row.instruction}\n\nHer follow-up on retry (${new Date(input.now).toISOString().slice(0, 10)}): ${followUp}`.slice(0, 20_000)
    : row.instruction;
  /*
   * RESUME WHERE IT STOPPED, NOT AT THE BEGINNING. A build that stopped on a dirty checkout has an
   * approved plan on the record; a land that stopped on its post-land step has a merged PR. Putting
   * either back to `plan` would throw away her approval (and, on a row with no pre-approval, ask
   * her the same questions again — 21 Sep 2026, rc_m32h946mv0eybxhj). So the phase to resume is
   * read from what the row already holds, and only what that phase produced is cleared.
   */
  const phase = resumePhase(row);
  const clear = phase === "plan"
    ? `plan_text = NULL, decided_json = NULL, asks_json = NULL, planned_at = NULL, plan_written_by = NULL, publish_ready = NULL, placeholders_json = NULL,
       asked_at = NULL, ask_message_id = NULL, answered_at = NULL, answers_text = NULL, answers_mode = NULL, answer_mail_id = NULL, plan_approved_by = NULL,
       held_at = NULL, held_text = NULL, post_land_command = NULL, post_land_proof = NULL,
       branch = NULL, pr_url = NULL, pr_number = NULL, built_at = NULL, build_written_by = NULL, proof_json = NULL,
       checks_state = NULL, checks_detail = NULL, checks_green_at = NULL, preview_url = NULL, preview_sent_at = NULL, preview_message_id = NULL,
       land_approved_at = NULL, land_approval_text = NULL, land_approval_mail_id = NULL, done_message_id = NULL,`
    : phase === "build"
      ? `branch = NULL, pr_url = NULL, pr_number = NULL, built_at = NULL, build_written_by = NULL, proof_json = NULL,
         checks_state = NULL, checks_detail = NULL, checks_green_at = NULL, preview_url = NULL, preview_sent_at = NULL, preview_message_id = NULL,
         land_approved_at = NULL, land_approval_text = NULL, land_approval_mail_id = NULL, done_message_id = NULL,`
      : `done_message_id = NULL, proof_check_at = NULL, proof_not_tested_count = 0,`;
  /*
   * COMPARE AND SET: the row is moved only while it is still the one that was read, and the card only
   * if the row moved (the batch is one transaction). `guard` is a caller's own walls, checked in the
   * same statement, so a hold written after the read still wins. null = nothing was changed.
   */
  const retryDetail = {
    repo_change_id: row.id, resumed_at: phase, previous_failure: row.failure, reason: input.reason,
    mail_id: input.mailId ?? null, by: input.by, pre_approved_phrase: row.pre_approved_phrase,
    follow_up: followUp ? followUp.slice(0, 2000) : null,
  };
  const [moved] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE repo_changes SET phase = ?, instruction = ?, failure = NULL, claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, ${clear} updated_at = ?
        WHERE id = ? AND phase = 'failed' AND updated_at = ?${input.guard ? ` AND ${input.guard.sql}` : ""}`,
    ).bind(phase, instruction, input.now, row.id, row.updated_at, ...(input.guard?.binds ?? [])),
    // Written with the phase change: a build claim reads who retried as soon as the row can run.
    env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail)
      SELECT ?, ?, ?, 'repo_change_retried', ? WHERE changes() = 1`)
      .bind(newId("tev"), row.task_id, input.now, JSON.stringify(retryDetail)),
    env.DB.prepare(
      `UPDATE tasks SET status = 'queued', error = NULL, finished_at = NULL WHERE id = ?
        AND EXISTS (SELECT 1 FROM repo_changes WHERE id = ? AND phase = ? AND updated_at = ?)`,
    ).bind(row.task_id, row.id, phase, input.now),
  ]);
  if (!moved?.meta?.changes) return null;
  await audit(env.DB, { actor: "boss", lane: "ops", entityType: "repo_change", entityId: row.id, action: "retried", detail: { task_id: row.task_id, resumed_at: phase, previous_failure: row.failure, reason: input.reason, by: input.by } });
  return { phase };
}

/** The phase a failed row resumes at: land if it has a green PR and everything landing needs (else back to her preview), landing if it has a PR, build if her reply is on the record, else plan. */
export function resumePhase(row: RepoChangeRow): "plan" | "build" | "preview" | "previewing" | "landing" | "land" {
  if (row.pr_url && row.pr_number && row.checks_green_at && row.answered_at) {
    // A change that still owes her the preview, or her answer to it, goes back there: `land` without
    // that is claimed by nothing and would sit for ever.
    if (canLand({ ...row, phase: "land" }).ok) return "land";
    return row.preview_sent_at ? "previewing" : "preview";
  }
  if (row.pr_url && row.pr_number) return "landing";
  if (row.plan_text && row.answered_at && row.answers_text) return "build";
  return "plan";
}

/**
 * The change a REPLY belongs to when it carries no `[rc_…]` token: the message it answers is one of
 * hers that opened a change (`boss_inbound_mail.message_id` ↔ `repo_changes.mail_id`), or an
 * earlier reply on that change. Her mail client keeps the chain in References, so "try again" on
 * the original thread lands on the original row.
 */
export async function changeFromReplyChain(env: Env, messageIds: string[], sender?: string): Promise<RepoChangeRow | null> {
  if (messageIds.length === 0) return null;
  const marks = messageIds.map(() => "?").join(",");
  const { results } = await env.DB
    .prepare(
      `SELECT DISTINCT r.* FROM repo_changes r
         JOIN boss_inbound_mail m ON m.id = r.mail_id OR m.id = r.answer_mail_id OR m.id = r.forced_mail_id OR m.id = r.land_approval_mail_id
        WHERE m.message_id IN (${marks}) ${sender ? "AND m.authorised = 1 AND m.from_addr = ?" : ""}
        ORDER BY r.created_at DESC LIMIT ?`,
    )
    .bind(...messageIds, ...(sender ? [sender, 2] : [1]))
    .all<RepoChangeRow>();
  return results.length === 1 ? results[0]! : null;
}

/**
 * Changes that are merged and whose post-land check gave up untested, in plain words for her Today. Read from the
 * rows themselves, so a line goes when its change is closed and nothing has to clear it.
 */
export async function notProvenChanges(db: D1Database): Promise<{ id: string; text: string }[]> {
  const { results } = await db.prepare(`SELECT id, repo, pr_url, proof_not_tested_count FROM repo_changes
      WHERE phase = 'land' AND proof_not_tested_count >= ? ORDER BY updated_at DESC`)
    .bind(MAX_NOT_TESTED).all<{ id: string; repo: string | null; pr_url: string | null; proof_not_tested_count: number }>();
  return results.map((r) => ({ id: r.id, text: `NOT PROVEN: the ${r.repo ?? "package"} change is merged, but its check after going live could not run in ${r.proof_not_tested_count} tries, so it is not tested. Ask Claude to check it and close the change${r.pr_url ? `: ${r.pr_url}` : "."}` }));
}

export function describePhase(row: { phase: string; live_proof_json?: string | null; pr_url?: string | null; preview_url?: string | null; proof_check_at?: number | null; proof_not_tested_count?: number | null; superseded_at?: number | null }): string {
  if (proofGivenUp(row)) return "merged; NOT PROVEN: its post-land check was never able to run";
  switch (row.phase) {
    case "plan": return "waiting for the Mac to write the plan";
    case "asking": return "waiting for your reply to the plan";
    case "build": return "approved and waiting for the Mac to build it";
    case "preview": return `built${row.pr_url ? ` (${row.pr_url})` : ""}; the Mac is sending you the preview`;
    case "previewing": return `previewed${row.pr_url ? ` (${row.pr_url})` : ""} and waiting for your second "approved"`;
    case "landing": return `built${row.pr_url ? ` (${row.pr_url})` : ""} and waiting for the checks to go green`;
    case "land": return row.proof_check_at ? "merged; its post-land check is not tested yet and will run again" : "green and waiting for the Mac to land it";
    case "done":
      // Closed by hand is never proof: only a change that finished on its own passed its live check.
      if (!row.superseded_at) return liveCheckRecorded(parsed(row.live_proof_json)) ? "landed and proven live" : "landed, not yet proven: no live check was recorded";
      return row.proof_check_at || row.proof_not_tested_count ? "merged and closed by hand; its live check was never run" : "closed; the work was done another way";
    case "failed": return "stopped with a named reason";
    default: return row.phase;
  }
}

/** The recorded live check, or nothing: a value that cannot be read is no proof. */
function parsed(json: string | null | undefined): unknown {
  try { return json ? JSON.parse(json) : null; } catch { return null; }
}

export function safeList(json: string | null | undefined): unknown[] {
  if (!json) return [];
  try { const v = JSON.parse(json); return Array.isArray(v) ? v : []; } catch { return []; }
}

/**
 * "DROP IT" CLOSES A STOPPED CHANGE (R8, docs/SERVICE_RULES.md; 6 Oct 2026). Every stop email offers
 * "try again", "changes: …" or "drop it"; until now "drop it" read as an answer and RETRIED the
 * change — the opposite of what she said. It now cancels the task for good; the row stays failed
 * with her words on it.
 */
async function dropIfAsked(
  env: Env,
  row: RepoChangeRow,
  input: { text: string; mailId: string; now: number },
  changeId: string,
): Promise<{ changeId: string; resumed: boolean; note: string } | null> {
  if (blockReplyDoor(input.text) !== "DROP") return null;
  await env.DB.prepare(`UPDATE tasks SET status = 'cancelled', finished_at = ? WHERE id = ? AND status <> 'done'`).bind(input.now, row.task_id).run();
  await taskEvent(env, row.task_id, "repo_change_dropped", { repo_change_id: row.id, mail_id: input.mailId, text: input.text.trim().slice(0, 500) });
  return { changeId, resumed: false, note: `Dropped ${row.id} (${row.repo ?? "the package"}) on your word. Nothing more will be tried or sent about it.` };
}
