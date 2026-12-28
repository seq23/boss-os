import { actionNotTaken } from "../../../shared/boss/research/page.mjs";
import { startedBySystem } from "../../../shared/boss/mail/noticeGate.mjs";
/**
 * WHAT THE INBOX IS FOR, AND WHY THE EXECUTIVE REPORT WAS NEVER IT.
 *
 * ─── The owner's words, 8 September 2026 ──────────────────────────────────────
 *
 *   "when i click on inbox i have all these executive intelligence reports to 'approve' then they
 *    disappear after hitting the button. then in the 'today' screen i dont see any hting WTF? they
 *    are to be delivered to the today screen automatically. i shouldnt have to fucking approve it."
 *
 * Every part of that is accurate, and the code agreed with her in writing. `approvals/execute.ts`
 * carried the comment "APPROVING APPLIES NOTHING, AND THAT IS THE DESIGN RATHER THAN AN OMISSION."
 * It was right that nothing is applied and wrong that this should therefore be an approval. A
 * control whose two outcomes differ only in whether the card is still on screen is not a decision;
 * it is a chore, dressed as governance, on the one screen that exists to remove chores.
 *
 * ─── The rule ────────────────────────────────────────────────────────────────
 *
 * AN APPROVAL EXISTS WHEN HER ANSWER CHANGES WHAT HAPPENS NEXT. That is the whole test, and it is
 * the reason this file is one function rather than a policy table: if approving and rejecting lead
 * to the same world, there was no question.
 *
 * So a succeeded run raises an approval only when one of these is true:
 *
 *   · **It touched files.** A run that wrote to her disk is proposing a change to her machine, and
 *     accepting or discarding it is a real fork in the road. This is the Stage 2 repository lane
 *     the plan was actually written for.
 *   · **It was contracted to deliver nothing.** A task with no `delivers` key is ad-hoc work she
 *     dispatched by hand; its output has nowhere to land on its own, so the docket IS the delivery.
 *   · **A guard fired.** Violations already force the run to `failed` upstream, but the check is
 *     repeated here rather than assumed, because a rule enforced in one place is a rule that
 *     survives exactly one refactor.
 *   · **The run says it needs her.** §79.8's evidence packet has always carried
 *     `approval_needed`; nothing read it. A runner that has found something it will not decide on
 *     its own is the one voice that should always reach this list.
 *
 * Everything else — the daily report, the buyer list, the backlink prospects, the tool scan, the
 * week's practice — is DELIVERED WORK. It already has a table, a handler and a screen; the run
 * wrote it there before this function was ever called. Asking her to approve it afterwards adds a
 * click and removes nothing.
 *
 * ─── What this does NOT weaken ───────────────────────────────────────────────
 *
 * **Nothing commits, merges, pushes or deploys.** That is enforced by the forbidden-actions list in
 * `execution_backends` and by `guard.ts`, at the boundary, before a run starts — not by whether a
 * card appeared on a screen afterwards. An approval that arrives after the work is finished never
 * protected anything; it recorded her having seen it. Acceptance is still recorded, by
 * `backend_run_auto_accepted` in the audit log, naming the run, the backend and the reason.
 *
 * **A failure or a refusal still closes with its reason** and still shows up as a Critical Alert on
 * Today. Silence is not what replaces the docket.
 */

export interface DecisionVerdict {
  needed: boolean;
  /** Said on the docket, or in the audit record when it is accepted without one. */
  reason: string;
  /** The delivery contract this task carried, if any. Null for ad-hoc dispatched work. */
  delivers: string | null;
  /** Set when work Boss OS started itself cannot be accepted: the task ends failed under this name, never parked. */
  stop?: string;
}

/** Delivery keys `routes/backends.ts` has a handler for. A key with no handler is not a delivery. */
export const DELIVERY_KINDS = [
  "executive_reports",
  "weekly_briefings",
  "sourcing_candidates",
  "link_prospects",
  "tool_suggestions",
  "practice_week",
  "mailbox_findings",
  // Camille's research page (src/shared/boss/research/page.mjs), filed by routes/backends.ts on
  // delivery. Missing from this list, the first emailed research page (22 Oct 2026) was DELIVERED
  // and then sent to her Inbox as "its output landed nowhere".
  "research_page",
  // The monthly quality read (duties/drift.ts), filed by routes/backends.ts `deliverQualityReads`.
  // Missing from this list, a delivered read was failed as "landed nowhere" (15 Nov 2026).
  "quality_reads",
] as const;

export function runNeedsHerDecision(
  taskInput: string | null,
  evidence: Record<string, unknown> | null | undefined,
  violations: unknown[],
  opts: { dutyRun?: boolean; cardRun?: boolean } = {},
): DecisionVerdict {
  let input: Record<string, unknown> = {};
  try { input = taskInput ? (JSON.parse(taskInput) as Record<string, unknown>) : {}; } catch { input = {}; }

  const declared = typeof input.delivers === "string" ? input.delivers : null;
  const delivers = declared !== null && (DELIVERY_KINDS as readonly string[]).includes(declared) ? declared : null;

  if (violations.length > 0) {
    return { needed: true, reason: "A forbidden action was detected in this run", delivers };
  }

  /*
   * WORK BOSS OS STARTED ITSELF NEVER PARKS WAITING ON HER (owner, 2 Nov and 13 Nov 2026; Wave 1 only
   * hid these from her email). A duty's own run and a repair have no question of hers in them, and
   * approving applies nothing, so the result is accepted where it lands, or the task ends under a
   * named stop the team repairs. Two things still reach her: a guard that fired (above), and a duty's
   * run that itself says a decision is hers (`approval_needed`: money, her account, legal, a send that
   * cannot be undone). A repair never asks (noticeGate.mjs `needsHer`): its finding goes to the team.
   */
  const self = startedBySystem(input, { dutyRun: opts.dutyRun === true });
  const repair = input.origin === "repair" && input.repair_kind !== "waiting_on";

  if (evidence?.approval_needed === true && !repair) {
    return { needed: true, reason: "The run asked for your decision before this is used", delivers };
  }

  if (self) {
    if (declared !== null && delivers === null) {
      const reason = `This run was contracted to deliver "${declared}", and nothing in Boss OS handles that — so its output landed nowhere`;
      return { needed: false, reason, delivers: null, stop: `NAMED STOP [DELIVERY_UNHANDLED] ${reason}` };
    }
    return { needed: false, reason: "Boss OS started this itself, so its result is accepted where it landed and nothing waits on you", delivers };
  }

  /*
   * A DELIVERY DUTY WRITES ITS OWN WORKSPACE, AND THAT IS NOT A PROPOSAL.
   *
   * FOUND BY USING IT. The first version of this rule raised an approval on any `files_touched`,
   * and the very next morning's Executive Intelligence Report still appeared in the Inbox — because
   * the way a run delivers is by writing `~/.boss-os/reports/delivers.json`. The mechanism by which
   * the report reaches her was being counted as a proposal to change her machine, so the fix for
   * "I should not have to approve my own briefing" would have shipped and changed nothing. Reading
   * the code would not have caught it; opening the Inbox did.
   *
   * So the question is not "did it touch a file" but "did it touch a file OUTSIDE the workspace it
   * was given". `~/.boss-os/` is the agent's own scratch directory — the sky snapshot, the sourcing
   * output, the packets, the findings. Writing there is how delivery happens. Writing anywhere else
   * — a repository, a document, anything of hers — is a change she should see before it stands.
   */
  const files = Array.isArray(evidence?.files_touched) ? (evidence!.files_touched as unknown[]) : [];
  const outside = files.filter((f) => !String(f).includes("/.boss-os/"));
  if (outside.length > 0) {
    return {
      needed: true,
      reason:
        `This run changed ${outside.length} file${outside.length === 1 ? "" : "s"} outside its own workspace ` +
        `(${String(outside[0])})`,
      delivers,
    };
  }

  /*
   * A DECLARED KEY WITH NO HANDLER IS NOT A DELIVERY, and this is the branch that catches the exact
   * failure `0200` was written for: `duty_practice_week` declared `delivers: 'practice_week'` for
   * eleven weeks with nothing handling it, and every run reported success. If a duty names a
   * delivery this file does not know about, its output landed nowhere — so it comes to her, loudly,
   * instead of being quietly accepted.
   */
  if (declared !== null && delivers === null) {
    return {
      needed: true,
      reason: `This run was contracted to deliver "${declared}", and nothing in Boss OS handles that — so its output landed nowhere`,
      delivers: null,
    };
  }

  /*
   * A RESEARCH PAGE WHOSE OWN GAPS SAY THE CHANGE WAS NOT MADE IS NOT DONE (1 Nov 2026). Accepting it
   * closed her ruling as "done" while nothing changed. It comes to her with the gap as the reason.
   */
  const notTaken = delivers === "research_page" ? actionNotTaken(evidence?.delivers) : null;
  if (notTaken) {
    return { needed: true, reason: `The page says the change you asked for was not made: ${notTaken}`, delivers };
  }

  // A card run was routed here by Boss OS, locked: nobody dispatched it by hand and it could not act.
  if (delivers === null && opts.cardRun === true) {
    return { needed: true, reason: "This card has no repository, so it was only drafted: nothing was sent or changed", delivers: null };
  }

  if (delivers === null) {
    return {
      needed: true,
      reason: "You dispatched this by hand and it delivers into no table, so this docket is the result",
      delivers: null,
    };
  }

  return {
    needed: false,
    reason: `Delivered to ${delivers}; nothing was changed on your machine and accepting would apply nothing`,
    delivers,
  };
}
