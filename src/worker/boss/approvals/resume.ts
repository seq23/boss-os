import { newId } from "../lib/id";
import type { Env } from "../env";
import { recordDeliverableActivity } from "../today/deliverables";
import { createDutyFromDraft, DutyCannotRun } from "../duties/create";
import { editDuty } from "../duties/ownerEdits";
import { brokerageMailbox } from "../../../shared/boss/settings/ownerAddresses.mjs";
import { createGmailDraft } from "../wealth/gmailDraft";
import { OUTREACH_MAILBOX } from "../outreach/catalog";
import { bridgeCardResume } from "../agentBridge/cardActions";

/**
 * WHAT HER "APPROVED" ACTUALLY SETS IN MOTION.
 *
 * ─── The defect this is the inverse of ─────────────────────────────────────
 *
 * The approval inbox was emptied on 8 September because approving applied nothing: the docket
 * vanished, the world was unchanged, and `approvals/execute.ts` said so in a comment — "APPROVING
 * APPLIES NOTHING, AND THAT IS THE DESIGN RATHER THAN AN OMISSION."
 *
 * Her instruction now is the opposite end of the same rule: "if i say apprpved she should continue
 * to finish". So a judgement call is only allowed to exist if there is a named thing that happens
 * when she says yes, and that thing has to be recorded as having actually happened. A decision with
 * no resume behind it is the original defect wearing a different hat.
 *
 * ─── Why a registry, and why the endpoint checks it ────────────────────────
 *
 * Identical construction to `TERMINAL_CHECKS` in `today/deliverables.ts`, for an identical reason.
 * `POST /judgement` refuses a `resume_kind` that is not a key here, so a judgement call cannot be
 * created in a shape that looks actionable and is inert. A typo in a resume kind would otherwise
 * produce an item she approves, that reports success, and that starts nothing at all — which is the
 * single defect this repository produces most often, at the one point where it would be least
 * visible.
 *
 * ─── And why a failing resume must not swallow the item ────────────────────
 *
 * If a handler throws, the judgement stays `awaiting` and stays on her screen. The alternative —
 * recording it approved and moving on — means the work quietly stops and the only record is an
 * execution status nobody reads. She said yes; if the yes did not take, she needs to still be
 * looking at it.
 */

export interface JudgementRow {
  id: string;
  approval_id: string;
  employee_id: string;
  deliverable_id: string | null;
  title: string;
  question: string;
  resume_kind: string;
  state: string;
  attempt: number;
  /** The bulk rejection this verdict was part of, when it was one. Carried, never required. */
  batch_id?: string | null;
}

export type Verdict = "approved" | "try_again";

export interface ResumeResult {
  /** One sentence, in her language, about what is now in motion. Shown back to her. */
  detail: string;
  /** For a try-again: whether a rewrite answering her note was queued (true) or nothing could be (false, and `detail` says why). */
  rewrite_queued?: boolean;
  rewrite_id?: string | null;
  /** For an approved letter: what happened in her Gmail. */
  gmail_draft?: { state: string; gmail_draft_id: string | null; failure_code: string | null };
  /** For an approved duty draft: the row that now exists and when it first fires. */
  duty_id?: string;
  first_run_at?: number;
}

export type ResumeHandler = (
  env: Env,
  judgement: JudgementRow,
  verdict: Verdict,
  note: string | null,
  now: number,
) => Promise<ResumeResult>;

export const RESUME_HANDLERS: Record<string, ResumeHandler> = {
  /** An outside agent's task that needs her. Wrapped because the bridge's own modules reach this file. */
  agent_bridge_task: (env, j, verdict, note, now) => bridgeCardResume(env, j, verdict, note, now),

  /**
   * The letter to a buyer she reviewed — and the hard line about what "approved" means here.
   *
   *   "i reviewed them ....now what? it doesn't suggest an email already crafted to send to them?"
   *
   * ─── APPROVE DOES NOT SEND. IT CANNOT, AND IT MUST NOT ────────────────────
   *
   * Boss OS has no path to a third party's inbox. `gmail.send` was deliberately never granted, the
   * Worker cannot reach a mailbox, and this handler does not create the first exception — a system
   * that could email a counterparty on a button press is a different product with a different risk
   * profile, and she has not asked for it.
   *
   * So APPROVED means: the letter is finished, it is hers, and it is on the desk ready to send from
   * her own address. `sent_at` is stamped by HER pressing "I sent it", never by anything here, and
   * the candidate only reaches `contacted` at that same moment — so the buyer list and the letter
   * can never disagree about whether an approach actually happened.
   *
   * TRY AGAIN IS THE HALF THAT DOES WORK. Her sentence is stored on the attempt and a NEW letter is
   * composed with it attached, superseding this one. A second attempt that does not visibly answer
   * the reason for the first is a second attempt she has no way to evaluate.
   */
  buyer_outreach_email: async (env, j, verdict, note, now) => {
    const draft = await env.DB
      .prepare(`SELECT id, candidate_id, attempt FROM buyer_outreach_drafts WHERE judgement_id = ?`)
      .bind(j.id)
      .first<{ id: string; candidate_id: string; attempt: number }>();
    if (!draft) {
      /*
       * THROWS RATHER THAN SHRUGGING, which leaves the item awaiting on her screen. Recording an
       * approval over a letter nothing can find would be the original defect — a decision with no
       * work behind it — rebuilt inside the mechanism that exists to prevent it.
       */
      throw new Error(
        "The letter this approval was for is missing, so there is nothing to approve. It stays on your screen rather than recording a verdict over work that is not there.",
      );
    }

    const candidate = await env.DB
      .prepare(`SELECT name FROM sourcing_candidates WHERE id = ?`)
      .bind(draft.candidate_id)
      .first<{ name: string }>();
    const who = candidate?.name ?? "that firm";

    if (verdict === "approved") {
      await env.DB
        .prepare(
          `UPDATE buyer_outreach_drafts SET state = 'approved', approved_at = ?, her_note = COALESCE(?, her_note), updated_at = ?
            WHERE id = ?`,
        )
        .bind(now, note, now, draft.id)
        .run();

      /*
       * ─── THE GREEN BUTTON MAKES A DRAFT. IT NEVER SENDS. ─────────────────
       *
       * Owner, 19 September 2026: "it should never send — the green button should be to create
       * the draft." The approval above is the authorization; the draft is created in HER mailbox
       * (`wealth/gmailDraft.ts`, one scope, one endpoint, no transport), and the outcome — created,
       * or a NAMED STOP — is written to `gmail_drafts` and said back here. A blocked draft never
       * undoes the approval: the letter is on the desk with a "Create the draft" button that tries
       * again.
       */
      const { createDraftForOutreach } = await import("../wealth/gmailDraft");
      const gmail = await createDraftForOutreach(env, draft.id);
      return {
        detail:
          gmail.state === "created"
            ? `Approved. The letter to ${who} is in your Gmail drafts under ${brokerageMailbox()} — read it once more there, add the address, and send it yourself. Nothing here has sent it and nothing here can.`
            : `Approved, and the letter to ${who} is on the desk under Capital. ${gmail.detail}`,
        gmail_draft: {
          state: gmail.state,
          gmail_draft_id: gmail.gmail_draft_id,
          failure_code: gmail.failure_code,
        },
      };
    }

    await env.DB
      .prepare(`UPDATE buyer_outreach_drafts SET state = 'try_again', her_note = ?, updated_at = ? WHERE id = ?`)
      .bind(note, now, draft.id)
      .run();

    if (!note) {
      return {
        detail:
          `Sent back with no reason, so the next letter to ${who} would be a guess. Say what was wrong and ` +
          "mark them reviewed again; nothing was sent to anybody.",
        rewrite_queued: false,
        rewrite_id: null,
      };
    }

    /*
     * ─── THE REWRITE ANSWERS HER NOTE, AND IT STARTS NOW ─────────────────────
     *
     * 19 September 2026, twice. The first batch of thirteen came back word-for-word (fixed in #27
     * by refusing the twin). The second batch — "I just rejected the 13 again and gave it my notes
     * and I don't see it working on re-writing them" — came back as thirteen honest refusals:
     * `draftOutreachFor` composes from the row and cannot read a note, so the only letter it could
     * write was the one she rejected. CONFIRMED on production: every one of the thirteen
     * `approval_events.executed` rows for apb_m2x9y0t8yq0tfpe0 says "No new letter … word-for-word".
     *
     * So a send-back with a note no longer calls the composer. It queues a REWRITE
     * (`wealth/rewrite.ts`): a model on the Worker's own queue, given the letter
     * she sent back and every note she has written on the firm, checked against the rules in code,
     * and raised as attempt N+1 with her note beside it. The request that recorded her verdict
     * drains the queue after the response, so it lands in minutes rather than on the Mac's next
     * slot — and the desk and the Inbox both print its progress from the same row.
     */
    const { queueRewrite } = await import("../wealth/rewrite");
    const batchId = typeof j.batch_id === "string" ? j.batch_id : null;
    const queued = await queueRewrite(env, draft.id, { batchId }, now);
    return {
      detail: queued.queued
        ? `Sent back with your note. ${queued.detail}`
        : `Sent back and your reason is on the record. ${queued.detail}`,
      rewrite_queued: queued.queued,
      rewrite_id: queued.rewrite_id,
    };
  },

  /**
   * The seven blocked Kindle titles, and the covers that unblock them.
   *
   * Amazon support's diagnosis is that Cover Creator images fail server-side processing and that
   * uploading finished covers directly is the fix. Seven were generated at 1600x2560. She looks at
   * them, and:
   *
   *   APPROVED — the verdict is written where Simone's watcher reads it. `GET /api/boss/kdp`
   *   answers `covers.state = 'approved'`, `scripts/ops/kdp-resume.mjs` sees that on the next Mac
   *   tick and starts the watch immediately rather than waiting for Friday, and the prompt's
   *   publish path opens. ONE TITLE FIRST — that rule is older than this feature and it stays: if
   *   something is still wrong it is wrong on one book rather than on her whole shelf.
   *
   *   TRY AGAIN — her reason is written to the same place, the covers are not uploaded, and the
   *   work goes back to whoever generates them with the sentence she wrote attached.
   *
   * IN BOTH CASES THE DELIVERABLE'S CURRENT STATUS IS REWRITTEN, so Today stops saying the books
   * are waiting on a verdict the moment they are not. That is the whole of the alert-goes-stale
   * defect, applied to the new mechanism before it has a chance to reproduce it.
   */
  /*
   * ── THE RUN THIS PROMISES IS `kdp-publish.sh`, AND IT NOW EXISTS ──────────
   *
   * WHAT WENT WRONG HERE, WRITTEN DOWN SO IT CANNOT QUIETLY RECUR.
   *
   * She approved this batch on 9 September at 14:30. This handler fired, `executed_at` was stamped,
   * `execution_status` read `executed`, and the ENTIRE EFFECT was the status sentence below — a
   * description of work "Simone uploads on her next run". No run did it. The two KDP jobs are
   * `claude -p` processes that read Amazon and report, and a scheduled `claude -p` has no browser
   * tools at all, so nothing in the system could upload a cover or press Publish. Seven books sat
   * blocked for two more days while every screen said her decision had been executed.
   *
   * That is the defect in its most dangerous form: not an approval nobody consumed, but one
   * consumed by a handler that recorded an intention and stamped a receipt. The receipt is what
   * stopped anyone looking.
   *
   * So the promise now names the job that keeps it — `kdp-publish.sh`, owned by `duty_kdp_publish`,
   * installed by `install-agent-launchd.sh` at 09:45 daily — and
   * `validate:approval-promise` fails the build if any resume handler ever again promises future
   * work without naming a script that exists, is installed, and is owned by a standing duty.
   *
   * THIS HANDLER STILL DOES NOT PUBLISH ANYTHING, AND THAT IS RIGHT. A Worker cannot drive a
   * browser holding her Amazon session. What changed is that the thing it hands to is real.
   */
  kdp_cover_upload: async (env, j, verdict, note, now) => {
    /*
     * THE RUN THIS HANDS TO IS `kdp-publish.sh`, owned by `duty_kdp_publish`, installed by
     * install-agent-launchd.sh at 09:45 daily. Named here, inside the handler, because
     * `validate:approval-promise` reads each handler's own body — and because the thing that went
     * wrong was precisely that the promise below named nobody.
     */
    if (verdict === "approved") {
      await recordDeliverableActivity(env, {
        id: j.deliverable_id ?? "del_kdp_publication",
        blocked: true,
        status:
          `Covers approved by you on ${new Date(now).toISOString().slice(0, 10)}. ` +
          "Simone uploads them, publishes ONE title first, confirms it actually reaches Live on the bookshelf, " +
          "and only then does the remaining six. She reports back here when they are Live — not when Publish is clicked." +
          (note ? ` Your note: ${note}` : ""),
        statusKind: "determined",
        now,
      });
      return {
        detail:
          "Approved. Simone uploads the covers on her next run, publishes one title, checks it reaches Live, then does the rest. " +
          "Nothing is reported done until the bookshelf says Live.",
      };
    }

    await recordDeliverableActivity(env, {
      id: j.deliverable_id ?? "del_kdp_publication",
      blocked: true,
      status:
        `You sent the covers back on ${new Date(now).toISOString().slice(0, 10)} (attempt ${j.attempt}). ` +
        (note
          ? `Your reason: ${note} New covers are being made to that; nothing has been uploaded to Amazon.`
          : "No reason was given, so the next attempt is a guess. Nothing has been uploaded to Amazon."),
      statusKind: "determined",
      now,
    });
    return {
      detail: note
        ? "Sent back with your reason attached. Nothing was uploaded to Amazon."
        : "Sent back. No reason was recorded, so say what was wrong and the next set will be closer.",
    };
  },

  /**
   * A completion, put in front of her — and her answer if it is not actually done.
   *
   * ─── Her words, correcting a scope that was too narrow ────────────────────
   *
   *   "Simone reports completion. ----> why only Simone! EVERY FUCKING EMPLOYEE I GIVE A TASK
   *    SHOULD REPORT COMPLETION!!"
   *
   * So it is built once, at the mechanism, and every owned deliverable gets it. Not in Simone's
   * prompt: an instruction that lives in one employee's brief is one the next employee does not
   * have, which is fixing the instance instead of the class.
   *
   * ─── Detected, never claimed ───────────────────────────────────────────────
   *
   * The report fires off `TERMINAL_CHECKS` — real rows counted in the Worker — so an employee
   * announcing success cannot produce one. "Publish clicked" and "the title is Live" are different
   * facts and this case has already produced one confident answer that changed nothing.
   *
   * ─── Which makes TRY AGAIN the load-bearing half ──────────────────────────
   *
   * APPROVED is an acknowledgement and changes nothing — the world was already true. TRY AGAIN
   * REOPENS THE DELIVERABLE, because a completion she disputes is a completion the records got
   * wrong, and the alternative is a commitment closed against her judgement with no way back. It
   * returns to `blocked`, with her sentence as its current status, and starts escalating again.
   */
  /**
   * A business answered Monique's outreach with interest (9 Oct 2026). The card carries the
   * suggested reply; approving puts it in st@time-2-read.com's DRAFTS, addressed to them. Like every
   * other green button here it makes a draft and never sends.
   */
  /**
   * A NEW KINDLE BOOK, DRAFTED ON HER MAC, PUT ON AMAZON ONLY ON HER YES (owner, 7 Nov 2026: a
   * KeepMyProof front-door book per folder, drafts only, nothing publishes without her approval).
   *
   * THE RUN THIS HANDS TO IS `kdp-publish.sh`, owned by `duty_kdp_publish`, installed by
   * install-agent-launchd.sh: it runs `kdp-new-title.mjs`, which reads `GET /api/boss/kdp/new-titles`
   * (approved and not yet Live), creates the title in ONE pass (never Save as Draft: it drops the AI
   * disclosure), checks the disclosure on the last step, presses Publish and reports the BOOKSHELF's
   * state to `POST /api/boss/kdp/new-titles/:id/attempt`. Amazon asks for a fresh sign-in on every
   * title-setup page, so the run is a visible one she is present for; it never types her password.
   */
  kdp_new_title: async (env, j, verdict, note, now) => {
    const day = new Date(now).toISOString().slice(0, 10);
    if (verdict === "approved") {
      await recordDeliverableActivity(env, {
        id: j.deliverable_id ?? "del_kdp_new_titles",
        blocked: true,
        status: `${j.title}: approved by you on ${day}. kdp-publish.sh creates it on Kindle in one pass with the AI disclosure on, presses Publish and reports what the bookshelf says.` + (note ? ` Your words: ${note}` : ""),
        statusKind: "determined",
        now,
      });
      return { detail: "Approved. Simone puts the book on Kindle on her next Kindle run, opening Chrome at once, with the AI disclosure checked before Publish; it is reported Live only when the bookshelf says so." };
    }
    await recordDeliverableActivity(env, {
      id: j.deliverable_id ?? "del_kdp_new_titles",
      blocked: true,
      status: `${j.title}: sent back on ${day}. ` + (note ? `Your reason: ${note} It is redrafted to that; nothing was uploaded.` : "No reason was given; nothing was uploaded."),
      statusKind: "determined",
      now,
    });
    return { detail: note ? "Sent back with your reason. Nothing was uploaded to Amazon." : "Sent back. Nothing was uploaded to Amazon." };
  },

  outreach_interested: async (env, j, verdict, note, now) => {
    const row = await env.DB.prepare(`SELECT resume_detail FROM judgement_calls WHERE id = ?`).bind(j.id).first<{ resume_detail: string | null }>();
    let d: { from?: string; to?: string; cc?: string[]; subject?: string; body?: string; prospect_id?: string } | null = null;
    try { d = row?.resume_detail ? JSON.parse(row.resume_detail) : null; } catch { d = null; }
    if (verdict === "try_again") {
      return { detail: note ? `Left with you. Monique will not write to them again; your note is on the card: ${note}` : "Left with you. Monique will not write to them again." };
    }
    if (!d?.to || !d.body) throw new Error("This card carries no reply to draft. It stays on your screen rather than recording a decision over nothing.");
    const outcome = await createGmailDraft(env, { from: d.from, subject: d.subject ?? "Re:", body: d.body, to: d.to, cc: Array.isArray(d.cc) ? d.cc : [] }, fetch, OUTREACH_MAILBOX);
    return {
      detail: outcome.state === "created" ? `The reply to ${d.to} is in your drafts in ${OUTREACH_MAILBOX}${d.from ? `, written from ${d.from}` : ""}.` : outcome.detail,
      gmail_draft: { state: outcome.state, gmail_draft_id: outcome.gmail_draft_id, failure_code: outcome.failure_code },
    };
  },

  /**
   * EMAILS 3 AND 4 OF A SEQUENCE (owner, 6 Nov 2026). Approving IS the release: the engine reads this
   * card's approval (engine.ts `laterWordsApproved`) before every email 3 or 4. Try again leaves every
   * sequence at two emails; new words come back as a new card.
   */
  outreach_copy: async (env, j, verdict, note, now) => {
    if (verdict === "try_again") {
      return { detail: note ? `Not sent. Sequences stay at two emails; your note is on the card for the redraft: ${note}` : "Not sent. Sequences stay at two emails until new words are approved." };
    }
    return { detail: "Approved. Emails 3 and 4 now go on day 7 and day 14 to anyone due them, then never again." };
  },

  /** One month's affiliate payouts. Nothing is ever paid by code; approving records that she saw it. */
  outreach_first_payout: async (env, j, verdict, note, now) => {
    if (verdict === "try_again") {
      return { detail: note ? `Noted on the run: ${note}. Nothing was paid.` : "Nothing was paid. The ledger stays as computed." };
    }
    return { detail: "Recorded as reviewed. Nothing was paid by Boss OS; pay partners from the business account." };
  },

  completion_acknowledged: async (env, j, verdict, note, now) => {
    if (verdict === "approved") {
      return { detail: "Acknowledged. It stays finished, and the record of it stays in the register." };
    }

    const id = j.deliverable_id;
    if (!id) {
      throw new Error(
        "This completion names no deliverable, so there is nothing to reopen. It stays on your screen rather than recording a decision over work nothing can find.",
      );
    }
    await env.DB
      .prepare(
        `UPDATE owned_deliverables
            SET state = 'blocked', done_at = NULL,
                blocked_since = COALESCE(blocked_since, ?),
                current_status = ?, current_status_at = ?, current_status_kind = 'determined',
                last_activity_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .bind(
        now,
        `You said this is not actually done, on ${new Date(now).toISOString().slice(0, 10)}. ` +
          (note ? `Your reason: ${note}` : "No reason was given, so whoever picks it up is guessing."),
        now, now, now, id,
      )
      .run();
    return {
      detail: "Reopened. It is blocked again, with your reason on it, and it escalates from here like any other owned work.",
    };
  },

  /**
   * A duty she drafted, created exactly as she saw it.
   *
   *   "i can add duties? and maybe the system can help me prompt that."
   *
   * ─── IT CREATES WHAT SHE APPROVED, NOT WHAT IT WOULD DRAFT NOW ────────────
   *
   * The draft is stored on the judgement row when it is raised, and this reads it back rather than
   * re-deriving. Re-deriving would be shorter and would let an approval produce something different
   * from what was on the screen when she pressed it — which is the one thing an approval must never
   * do, and it would be undetectable.
   *
   * ─── AND THE INVARIANTS ARE CHECKED AGAIN AT THE MOMENT OF CREATION ───────
   *
   * They were checked when the draft was raised. Between then and now, a handler could have been
   * removed or the schedule could have grown. Checking once is how a validator becomes a formality.
   */
  /*
   * HER RULING ON AN EXISTING DUTY, APPROVED (1 Nov 2026, duties/editByMail.ts). The instructions
   * she read on the card are applied through `editDuty`, the employee page's own path, so the
   * change is a `duty_versions` row and Undo on the page puts it back.
   */
  duty_edit: async (env, j, verdict, note, now) => {
    if (verdict === "try_again") {
      return { detail: note ? "Sent back. The duty is unchanged, and your note is on the record." : "Sent back. The duty is unchanged." };
    }
    const row = await env.DB.prepare(`SELECT resume_detail FROM judgement_calls WHERE id = ?`).bind(j.id).first<{ resume_detail: string | null }>();
    let detail: { duty_id?: string; instructions?: string } | null = null;
    try { detail = row?.resume_detail ? JSON.parse(row.resume_detail) : null; } catch { detail = null; }
    if (!detail?.duty_id || !detail.instructions) {
      throw new Error("The change this approval was for is missing, so nothing was applied. It stays on your screen.");
    }
    const r = await editDuty(env, detail.duty_id, { instructions: detail.instructions }, now);
    return { detail: r.changed.length ? "Applied now. The duty carries your change; Undo on the employee page puts it back." : "The duty already says this; nothing needed changing.", duty_id: detail.duty_id };
  },
  /**
   * THE GROWTH DIRECTOR'S CARD (21 Nov 2026, src/worker/boss/growth/run.ts). Something new she was
   * asked about: a channel or format not on the roster, a product, a price, a list. Her YES opens the
   * follow-on to-do for the agent sessions (owner "claude", one row per card), carrying exactly what
   * she approved; anything that needs money, or an account an agent would open, is never a card
   * (refused before it is raised). One exception, the AI answers loop's CLAIM card
   * (src/worker/boss/growth/aiAnswers.ts): a listing she does not hold is HERS to open, so the card
   * asks her to, and her yes opens only the to-do to fill it once she has.
   * Noelle raises no new cards since 24 Nov 2026 (she is full Claude Code); this resolves the ones still
   * on her screen and the AI answers claim cards. Nothing is posted, sent or bought here.
   */
  growth_proposal: async (env, j, verdict, note, now) => {
    if (verdict === "try_again") {
      return { detail: note ? "Noted: not now. Your note is on the record." : "Noted: not now." };
    }
    const row = await env.DB.prepare(`SELECT resume_detail FROM judgement_calls WHERE id = ?`).bind(j.id).first<{ resume_detail: string | null }>();
    let d: any = null;
    try { d = row?.resume_detail ? JSON.parse(row.resume_detail) : null; } catch { d = null; }
    if (!d?.business || !(d.item || d.proposal)) throw new Error("The idea this approval was for is missing, so nothing was started. It stays on your screen.");
    const what = d.item ? `add ${d.item.format} on ${d.item.channel} to ${d.label}'s Growth roster entry, then post this draft through that pipeline: ${d.item.draft}` : `${d.proposal.what}`;
    // One follow-on per card she said yes to (the per-pipeline growth# rows are retired with the rebuild):
    // the agent session adds the roster line, and Noelle publishes on it once it is there.
    const key = `growth-yes#${d.business}#${j.id}`;
    const id = newId("olp");
    await env.DB.prepare(
      `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, source_key, created_at, updated_at)
       VALUES (?,?,?,?,'claude',?,?,'not_finished','open','agent_report',?,?,?) ON CONFLICT(source_key) WHERE source_key IS NOT NULL DO NOTHING`,
    ).bind(id, `Growth Director: ${j.title} (she said yes)`.slice(0, 200), `Done as she approved it`, `She approved: ${what}${note ? ` Her note: ${note}` : ""}`.slice(0, 400), new Date(now).toISOString().slice(0, 10), d.brain ?? "spry", key, now, now).run();
    return { detail: "Approved. It is on the Growth to-do list now; nothing is posted or bought without the approved pipeline." };
  },
  duty_created: async (env, j, verdict, note, now) => {
    if (verdict === "try_again") {
      await env.DB
        .prepare(`UPDATE duty_drafts SET state = 'held', held_note = ?, updated_at = ? WHERE judgement_id = ? AND state = 'drafted'`)
        .bind(note ?? null, now, j.id)
        .run()
        .catch(() => undefined);
      return {
        detail: note
          ? "Sent back. Nothing was added to the schedule, and your note is on the draft for the next attempt."
          : "Sent back. Nothing was added to the schedule.",
      };
    }

    const row = await env.DB
      .prepare(`SELECT resume_detail FROM judgement_calls WHERE id = ?`)
      .bind(j.id)
      .first<{ resume_detail: string | null }>();

    let draft: any = null;
    try { draft = row?.resume_detail ? JSON.parse(row.resume_detail) : null; } catch { draft = null; }
    if (!draft?.employee_id) {
      throw new Error(
        "The draft this approval was for is missing, so there is nothing to create. It stays on your screen rather than recording a decision over a duty that was never written.",
      );
    }
    /*
     * THE ONE WRITER. `duties/create.ts` re-runs the owner ↔ executor ↔ script check at this moment
     * — a handler removed or a script unwired since the draft was raised is caught here, and the
     * item stays on her screen with the reason rather than recording a yes over a duty that would
     * never run. `validate:duty-birth` pins that this handler and the recorded pre-approval are
     * the only two roads to that function.
     */
    // Who decided is on the approval row by now — the claim UPDATE wrote it before this ran. Her
    // address when the yes came by mail, "boss" from the Inbox button.
    const decided = await env.DB
      .prepare(`SELECT decided_by FROM approvals WHERE id = ?`).bind(j.approval_id)
      .first<{ decided_by: string | null }>();
    let created: { id: string; first_run_at: number };
    try {
      created = await createDutyFromDraft(env, draft, {
        approved_by: decided?.decided_by ?? "boss",
        via: draft.door === "mail" ? "mail" : "inbox",
        judgement_id: j.id,
        draft_id: draft.draft_id ?? null,
        mail_id: draft.mail_id ?? null,
      }, now);
    } catch (err) {
      if (err instanceof DutyCannotRun) throw new Error(`This draft cannot be created: ${err.problems.join(" ")}`);
      throw err;
    }

    return {
      detail:
        `Created. ${draft.employee_name} runs it ${draft.cadence} at ` +
        `${String(draft.local_hour).padStart(2, "0")}:${String(draft.local_minute).padStart(2, "0")} ${draft.timezone}; first run ${new Date(created.first_run_at).toISOString()} (${created.id}). ` +
        `About $${draft.estimated_per_month_usd} a month, taking the schedule to $${draft.monthly_total_after_usd} of $${draft.ceiling_usd}.`,
      duty_id: created.id,
      first_run_at: created.first_run_at,
    };
  },
};

/**
 * Run the resume for a verdict.
 *
 * THROWS RATHER THAN RETURNING A SHRUG when the kind is unknown. The caller turns that into a
 * failed execution and leaves the item awaiting, which is the only safe direction: an approval that
 * silently started nothing is indistinguishable, from her side, from one that worked.
 */
export async function runResume(
  env: Env,
  judgement: JudgementRow,
  verdict: Verdict,
  note: string | null,
  now = Date.now(),
): Promise<ResumeResult> {
  const handler = RESUME_HANDLERS[judgement.resume_kind];
  if (!handler) {
    throw new Error(
      `"${judgement.resume_kind}" is not a resume kind this system has, so approving it would start nothing. ` +
      "The item stays on your screen rather than recording a decision over work that never restarted.",
    );
  }
  return handler(env, judgement, verdict, note, now);
}
