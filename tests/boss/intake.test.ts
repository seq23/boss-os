import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { classify } from "../../src/worker/boss/intake/classify";
import { buildEnvelope } from "../../src/worker/boss/intake/envelope";
import { admitTask, guessedRestriction, overruledAxes, overruledGuess } from "../../src/worker/boss/tasks/admit";
import { apiJson, insertTask, row, all } from "./helpers";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";

const post = (path: string, body: unknown) => apiJson(path, { method: "POST", body });

describe("Phase 2 — task intake classification", () => {
  it("routes money to an approval-gated assignment, never to notice", () => {
    const c = classify({ title: "Pay the $400 invoice from the designer" });
    expect(c.risk).toBe("high");
    expect(c.executionAssignment).toBe("AI_EXECUTE_WITH_APPROVAL");
  });

  it("escalates anything that leaves the boundary", () => {
    const c = classify({ title: "Draft and send the reply to the investor" });
    expect(["medium", "high"]).toContain(c.risk);
    expect(c.matched).toContain("outbound");
  });

  it("never lets the trading lane inherit a soft assignment", () => {
    const c = classify({ title: "Write a nice research summary", lane: "trading" });
    expect(c.intakeKind).toBe("trading");
    expect(c.executionAssignment).toBe("USER_ONLY");
    expect(c.sensitivity).toBe("restricted");
  });

  it("treats coaching context as restricted", () => {
    const c = classify({ title: "Help me rebuild my morning practice after burnout" });
    expect(c.intakeKind).toBe("coaching");
    expect(c.sensitivity).toBe("restricted");
  });

  it("honours an explicit override from the caller", () => {
    const c = classify({ title: "Look into the market", intakeKind: "decision_support", risk: "high" });
    expect(c.intakeKind).toBe("decision_support");
    expect(c.risk).toBe("high");
  });
});

describe("Phase 2 — permission envelopes", () => {
  it("denies every outward capability by default", async () => {
    const taskId = await insertTask({ status: "queued" });
    const envelope = await buildEnvelope(env.DB, {
      taskId, lane: "ops", employeeId: null,
      classification: classify({ title: "Draft a note" }), costMode: "NORMAL",
    });
    expect(envelope.external_send_allowed).toBe(0);
    expect(envelope.repo_write_allowed).toBe(0);
    expect(envelope.financial_action_allowed).toBe(0);
    expect(envelope.provider_mutation_allowed).toBe(0);
    expect(envelope.cloud_for_restricted_allowed).toBe(0);
    expect(envelope.evidence_required).toBe(1);
  });

  it("gives a shutdown cost mode no budget at all", async () => {
    const taskId = await insertTask({ status: "queued" });
    const envelope = await buildEnvelope(env.DB, {
      taskId, lane: "ops", employeeId: null,
      classification: classify({ title: "Draft a note" }), costMode: "SHUTDOWN_MANUAL",
    });
    expect(envelope.budget_micros).toBe(0);
  });

  it("caps a task at the employee's remaining daily allowance", async () => {
    await env.DB
      .prepare(`UPDATE employees SET budget_micros_day = 1000, spent_micros_day = 900 WHERE id = 'emp_chief'`)
      .run();
    const taskId = await insertTask({ status: "queued", employee_id: "emp_chief" });
    const envelope = await buildEnvelope(env.DB, {
      taskId, lane: "ops", employeeId: "emp_chief",
      classification: classify({ title: "Draft a note" }), costMode: "HIGH_PERFORMANCE",
    });
    expect(envelope.budget_micros).toBeLessThanOrEqual(100);
  });

  it("requires rollback for high-risk work", async () => {
    const taskId = await insertTask({ status: "queued" });
    const envelope = await buildEnvelope(env.DB, {
      taskId, lane: "ops", employeeId: null,
      classification: classify({ title: "Pay the $900 invoice" }), costMode: "NORMAL",
    });
    expect(envelope.rollback_required).toBe(1);
  });
});

describe("Phase 2 — intake admits work through the right door", () => {
  it("queues an AI_DRAFT task and attaches an envelope", async () => {
    const { status, body } = await post("/api/tasks", { title: "Draft a summary of the quarter" });
    expect(status).toBe(201);
    expect(body.data.created).toBe(true);
    expect(body.data.task.status).toBe("queued");
    expect(body.data.task.envelope_id).toBeTruthy();
    expect(body.data.envelope.approval_required).toBe(1);
  });

  it("holds USER_ONLY work as a decision rather than running it", async () => {
    const { body } = await post("/api/tasks", { title: "Buy 2 BTC", lane: "trading" });
    expect(body.data.task.status).toBe("awaiting_approval");
    expect(body.data.classification.executionAssignment).toBe("USER_ONLY");
    expect(body.data.task.approval_id).toBeTruthy();
  });

  it("work Boss OS started itself is never parked on a word in its own text; her own work and the trading lane still are (15 Nov 2026)", async () => {
    // The monthly quality read quotes her briefing: "Brokerage sourcing", "sell 2,000 shares".
    const quoted = "Monthly quality read. Newest briefing: Brokerage sourcing — a seller wants to sell 2,000 shares.";
    const duty = await admitTask(env, { title: "Monthly quality read", input: { prompt: quoted, duty_id: "duty_quality_read" } });
    expect(duty.queued).toBe(true);
    const t = await row(`SELECT status, intake_kind, execution_assignment, approval_id, sensitivity, model_access, risk FROM tasks WHERE id = ?`, duty.task_id);
    expect(t).toMatchObject({ status: "queued", intake_kind: "recurring_duty", approval_id: null });
    expect(t!.execution_assignment).not.toBe("USER_ONLY");
    // 16 Nov 2026: the guess's `restricted` is re-read from the text (it asked for a routing card nothing
    // raises), while model access stays tighten-only.
    expect(t).toMatchObject({ sensitivity: "internal", model_access: "public_model_approved" });
    // A sensitivity someone declared is a fact and stays.
    const declaredRestricted = await admitTask(env, { title: "Monthly quality read", sensitivity: "restricted", input: { prompt: quoted, duty_id: "duty_quality_read" } });
    expect((await row(`SELECT sensitivity FROM tasks WHERE id = ?`, declaredRestricted.task_id))!.sensitivity).toBe("restricted");
    expect(overruledAxes({ modelAccess: "private_model_only" }, { sensitivity: "internal", modelAccess: "public_model_approved" }))
      .toEqual({ sensitivity: "internal", modelAccess: "public_model_approved" });
    const events = (await all(`SELECT event FROM task_events WHERE task_id = ?`, duty.task_id)).map((e) => e.event);
    expect(events).toContain("intake_overruled");

    // The same words from her own mail still wait for her.
    const hers = await admitTask(env, { title: "Monthly quality read", input: { prompt: quoted, mail_id: "m1", duty_id: "duty_quality_read" } });
    expect(hers.queued).toBe(false);
    // The trading lane is a fact, never a guess.
    const lane = await admitTask(env, { title: "Monthly quality read", lane: "trading", input: { prompt: quoted, duty_id: "duty_x" } });
    expect(lane.queued).toBe(false);
    // A declared trading kind is a fact too.
    expect(overruledGuess({ lane: "ops", assignment: "USER_ONLY", input: { duty_id: "d" }, declaredKind: "trading" })).toBe(false);
    // Money keeps its approval at delivery: it is never USER_ONLY here, so nothing to overrule.
    expect(overruledGuess({ lane: "ops", assignment: "AI_EXECUTE_WITH_APPROVAL", input: { duty_id: "d" } })).toBe(false);
    expect(overruledGuess({ lane: "ops", assignment: "USER_ONLY", input: { origin: "repair", repair_kind: "fix" } })).toBe(true);
  });

  it("a keyword's guess does not make a repair restricted; her words, a declared sensitivity and the trading lane still do (28 Nov 2026)", async () => {
    // The keyword guess with no read at the task door (every Claude lane down): the case this test pins.
    setFirstReadRungs([]);
    // tsk_m8h0f3jhht7v3s7w's own words: the unread mailbox is named by its label.
    const prompt = "Simone's invitations duty (duty_invitations, src/worker/boss/invitations/run.ts) could not read: West Peek inbox (Gmail answered 403). Find why at source and fix it.";
    const title = "Invitations: an inbox could not be read (2026-11-28)";
    expect(classify({ title, prompt, lane: "ops" }).sensitivity).toBe("restricted");

    const repair = await admitTask(env, { title, lane: "ops", input: { origin: "repair", repair_kind: "invitations_mailbox_unread", prompt } });
    const t = await row<any>(`SELECT sensitivity, intake_kind, risk, status FROM tasks WHERE id = ?`, repair.task_id);
    expect(t.sensitivity).not.toBe("restricted");
    expect(t.risk).toBe("high");
    expect(repair.classification.matched).toContain("inferred_restricted_overruled");
    expect(repair.classification.reason).toMatch(/first read it as west_peek_bridge, restricted/);

    // The same words in HER OWN email keep the West Peek boundary.
    const hers = await admitTask(env, { title, lane: "ops", input: { prompt, mail_id: "m_wp" } });
    expect((await row<any>(`SELECT sensitivity FROM tasks WHERE id = ?`, hers.task_id)).sensitivity).toBe("restricted");
    // So does her own task with no origin (Team → New task).
    const console_ = await admitTask(env, { title, lane: "ops", input: { prompt } });
    expect((await row<any>(`SELECT sensitivity FROM tasks WHERE id = ?`, console_.task_id)).sensitivity).toBe("restricted");
    // An unknown repair kind is her work, so it keeps the rule too.
    const unknown = await admitTask(env, { title, lane: "ops", input: { origin: "repair", repair_kind: "not_a_kind", prompt } });
    expect((await row<any>(`SELECT sensitivity FROM tasks WHERE id = ?`, unknown.task_id)).sensitivity).toBe("restricted");
    // A sensitivity someone declared on a repair is a fact and stands.
    const declared = await admitTask(env, { title, lane: "ops", sensitivity: "restricted", input: { origin: "repair", repair_kind: "invitations_mailbox_unread", prompt } });
    expect((await row<any>(`SELECT sensitivity FROM tasks WHERE id = ?`, declared.task_id)).sensitivity).toBe("restricted");

    // The pure reading, every exit.
    const guess = { sensitivity: "restricted", matched: ["west_peek_bridge"] };
    expect(guessedRestriction({ lane: "ops", isRepair: true, classification: guess })).toBe(true);
    expect(guessedRestriction({ lane: "ops", isRepair: false, classification: guess })).toBe(false);
    expect(guessedRestriction({ lane: "trading", isRepair: true, classification: guess })).toBe(false);
    expect(guessedRestriction({ lane: "ops", isRepair: true, declaredSensitivity: "restricted", classification: guess })).toBe(false);
    expect(guessedRestriction({ lane: "ops", isRepair: true, declaredKind: "coaching", classification: guess })).toBe(false);
    expect(guessedRestriction({ lane: "ops", isRepair: true, classification: { sensitivity: "restricted", matched: ["lane_trading"] } })).toBe(false);
    expect(guessedRestriction({ lane: "ops", isRepair: true, classification: { sensitivity: "private", matched: [] } })).toBe(false);
    // The trading lane still forces restricted on a repair.
    const lane = await admitTask(env, { title, lane: "trading", input: { origin: "repair", repair_kind: "invitations_mailbox_unread", prompt } });
    expect(lane.classification.sensitivity).toBe("restricted");
  });

  it("refuses to cross lanes when assigning an employee", async () => {
    const { status, body } = await post("/api/tasks", {
      title: "A trading note", lane: "trading", employee_id: "emp_chief",
    });
    expect(status).toBe(409);
    expect(body.error).toContain("lane");
  });

  it("renders a template's owner and kind onto the task", async () => {
    const { body } = await post("/api/tasks", {
      title: "Dossier for Tuesday", template_id: "tpl_meeting_dossier", input: { person: "A founder" },
    });
    expect(body.data.task.template_id).toBe("tpl_meeting_dossier");
    expect(body.data.task.employee_id).toBe("emp_relationship");
  });

  it("classifies without creating anything on the preview endpoint", async () => {
    const before = await row(`SELECT COUNT(*) AS n FROM tasks`);
    const { body } = await post("/api/tasks/classify", { title: "Draft a reply to the LP" });
    const after = await row(`SELECT COUNT(*) AS n FROM tasks`);
    expect(body.data.classification.intakeKind).toBe("drafting");
    expect(after!.n).toBe(before!.n);
  });
});

describe("Phase 2 — No Agent Sprawl", () => {
  it("resolves ordinary work to an employee or template that already exists", async () => {
    const { body } = await post("/api/intake/assessments", {
      request: "Prepare meeting briefs before every call", recurring: true,
    });
    expect(body.data.outcome).not.toBe("new_agent_justified");
    expect(["use_existing_employee", "use_template", "new_duty"]).toContain(body.data.outcome);
  });

  it("blocks a proposal whose assessment did not justify a new employee", async () => {
    const assessment = await post("/api/intake/assessments", {
      request: "Write me weekly research summaries", recurring: true,
    });
    const assessmentId = assessment.body.data.id;

    const { status, body } = await post("/api/intake/proposals", {
      name: "Research Bot", role: "Research", purpose: "Summaries",
      duties: ["summarise"], permissions: { department: "Knowledge + Memory" },
      memory_boundary: "ops only", approval_rules: "always", model_policy: "route default",
      success_criteria: "useful summaries", retirement_criteria: "unused for 30 days",
      assessment_id: assessmentId,
    });

    expect(status).toBe(409);
    expect(body.error).toContain("No Agent Sprawl");
    const blocked = await row(`SELECT status FROM agent_proposals WHERE assessment_id = ?`, assessmentId);
    expect(blocked!.status).toBe("blocked");
  });

  it("refuses a proposal that is missing its governance fields", async () => {
    const { status, body } = await post("/api/intake/proposals", { name: "Half Bot", role: "Something" });
    expect(status).toBe(400);
    expect(body.hint).toContain("missing");
  });

  it("refuses a proposal with no assessment at all", async () => {
    const { status, body } = await post("/api/intake/proposals", {
      name: "Ghost", role: "R", purpose: "P", duties: ["d"], permissions: {},
      memory_boundary: "m", approval_rules: "a", model_policy: "mp",
      success_criteria: "s", retirement_criteria: "r",
    });
    expect(status).toBe(400);
    expect(body.error).toContain("Agent Need Assessment");
  });

  it("raises an approval only when every criterion genuinely holds", async () => {
    // Imani answers for coaching (the department map), so no new agent is justified while she is here.
    const need = {
      request: "Rebuild my recovery practice for low energy days",
      recurring: true, distinct_domain: true, permission_sensitive: true,
      memory_boundary: true, risk_bearing: true,
    };
    const covered = (await post("/api/intake/assessments", need)).body.data;
    expect(covered.outcome).toBe("use_existing_employee");
    expect(covered.rationale).toContain("Imani");

    // With that desk empty, the five criteria decide it.
    await env.DB.prepare("UPDATE employees SET status = 'paused' WHERE id = 'emp_practice'").run();
    const assessment = await post("/api/intake/assessments", need);
    await env.DB.prepare("UPDATE employees SET status = 'active' WHERE id = 'emp_practice'").run();
    const a = assessment.body.data;
    expect(a.classification.intakeKind).toBe("coaching");
    expect(a.outcome).toBe("new_agent_justified");

    const { status, body } = await post("/api/intake/proposals", {
      name: "Recovery Coach", role: "Coaching", purpose: "Recovery and energy coaching",
      duties: ["coach"], permissions: { department: "Coaching Faculty" },
      memory_boundary: "ops only", approval_rules: "always", model_policy: "route default",
      cost_limit_micros: 250000,
      success_criteria: "The Boss walks into raises prepared",
      retirement_criteria: "No sessions for 60 days",
      assessment_id: a.id,
    });
    expect(status).toBe(201);
    expect(body.data.approval_id).toBeTruthy();

    const approval = await row(`SELECT kind, risk FROM approvals WHERE id = ?`, body.data.approval_id);
    expect(approval!.kind).toBe("agent_creation");
    expect(approval!.risk).toBe("high");
  });
});


/**
 * A DECLARED KIND BEATS AN INFERRED ONE — INCLUDING ITS VERDICT.
 *
 * `classify` already said "explicit caller overrides win — intake is a default, not a cage", and
 * applied that to the kind alone: the caller's kind was recorded while the keyword rule's risk and
 * assignment stayed in force. A task its owner had named `research` could still come out USER_ONLY
 * because of one word in its prompt.
 *
 * FOUND THE HARD WAY. The trading rule matches `position`; the Executive Intelligence Report's
 * instruction gained "every planetary position". The duty declared `research` and intake returned
 * high-risk trading work assigned USER_ONLY — so the report would have sat awaiting an approval
 * nobody knew to give, at 06:30, unattended, every morning.
 */
describe("a declared kind is not outvoted by a keyword", () => {
  it("does not read a planetary position as a trading position", () => {
    const prompt = "SKY.json holds every planetary position, computed to about one arcminute.";
    // 13 Nov 2026: one ordinary word is no longer trading, declared or not.
    const inferred = classify({ title: "Executive Intelligence Report", prompt, lane: "ops" });
    expect(inferred.intakeKind).not.toBe("trading");
    expect(inferred.executionAssignment).not.toBe("USER_ONLY");

    // Real trading wording still infers trading; a declared kind still wins, verdict included.
    const real = "Close the short position in the fund's portfolio before the open.";
    expect(classify({ title: "Monday note", prompt: real, lane: "ops" }).intakeKind).toBe("trading");
    const declared = classify({ title: "Monday note", prompt: real, lane: "ops", intakeKind: "research" });
    expect(declared.intakeKind).toBe("research");
    expect(declared.executionAssignment).not.toBe("USER_ONLY");
    expect(declared.risk).not.toBe("high");
    // The override is recorded rather than silent: a reader can see what was outvoted.
    expect(declared.matched).toContain("inferred_trading_overridden");
  });

  /*
   * THE REAL SHAPE (13 Nov 2026): her instruction to change a Porch & Party duty was classified
   * trading / restricted / USER_ONLY / private_model_only, refused a route, and came back to her as a
   * second approval. Everyday business words are not a market.
   */
  it("an ordinary business duty is not trading: her Marketplace listings instruction", () => {
    const title = 'Change how Camille duty "Porch & Party Marketplace listings: renew, post for the season, keep them true to the site" works';
    const prompt = "The listings work well and bring steady leads, so keep them. In short: renew each one before it lapses, post the new ones in order for the season, and do not sell anything the site no longer offers. Buyers ask for long weekends; trade nothing off the price, and keep each listing's position near the top by renewing it. People buy, sell and exchange in those groups every day.";
    const c = classify({ title, prompt, lane: "ops" });
    expect(c.intakeKind).not.toBe("trading");
    expect(c.sensitivity).not.toBe("restricted");
    expect(c.executionAssignment).not.toBe("USER_ONLY");
    expect(c.modelAccess).not.toBe("private_model_only");
    expect(c.matched).not.toContain("private_kind_trading");
  });
  it("negative: words that are about a market are still trading", () => {
    for (const p of ["Buy 200 shares of the ticker at the open", "Place a limit order and set a stop-loss", "Rebalance the portfolio and trim the position", "Sell the calls before expiry", "Ask the broker to execute the trade"]) {
      const c = classify({ title: "A note", prompt: p, lane: "ops" });
      expect(c.intakeKind, p).toBe("trading");
      expect(c.executionAssignment, p).toBe("USER_ONLY");
    }
  });

  it("still refuses to soften the trading LANE, which is a fact and not a guess", () => {
    /*
     * The line that must not move. A caller naming a kind may stop a keyword outvoting it; it may
     * not take work out of the trading lane, because the lane is a property of the work rather than
     * of its wording.
     */
    const c = classify({ title: "Summarise the week", prompt: "Nothing risky here.", lane: "trading", intakeKind: "research" });
    expect(c.executionAssignment).toBe("USER_ONLY");
    expect(c.risk).toBe("high");
    expect(c.intakeKind).toBe("trading");
  });

  it("still escalates money and outbound over a declared kind", () => {
    const money = classify({ title: "Pay the invoice", prompt: "Wire the payment and transfer the funds.", lane: "ops", intakeKind: "research" });
    expect(money.risk).toBe("high");
    expect(money.executionAssignment).not.toBe("AI_DRAFT");
    expect(money.matched).toContain("spend");
  });

  it("reads buyers as people, not spending, and still catches the verb", () => {
    // 5 Nov 2026: a request to find the buyers of a company in her inbox was ranked high risk as
    // "money" and failed on every cloud model.
    const find = classify({ title: "I need to find all buyers of Moonshot AI", prompt: "Go into my inbox and find any buyers for Moonshot. Give me their emails.", lane: "ops" });
    expect(find.matched).not.toContain("spend");
    expect(find.risk).not.toBe("high");
    const buyer = classify({ title: "Who is the buyer here?", prompt: "Name the buyer on this order.", lane: "ops" });
    expect(buyer.matched).not.toContain("spend");
    for (const words of ["Buy the domain", "We are buying more seats", "She buys the plan"]) {
      const spend = classify({ title: words, prompt: words, lane: "ops" });
      expect(spend.matched).toContain("spend");
      expect(spend.risk).toBe("high");
    }
  });

  it("leaves an undeclared task exactly as it was classified before", () => {
    // The whole change is scoped to callers who name a kind. Everything else must be untouched.
    const c = classify({ title: "Draft a note", prompt: "Write something short.", lane: "ops" });
    expect(c.matched).not.toContain("explicit_kind");
  });
});

/**
 * HANDING WORK TO A COLLEAGUE — through the endpoint, on demand.
 *
 * Before this route existed, the only statement in the repository that changed `tasks.employee_id`
 * was inside employee merge. "Route this to whomever should handle this" had no mechanism behind it.
 */
describe("a task can change hands, and the change is on the record", () => {
  it("moves it to an active seat and writes the audit row", async () => {
    const id = await insertTask({ employee_id: "emp_chief", lane: "ops", status: "queued" });
    const { status, body } = await post(`/api/tasks/${id}/handoff`, {
      employee_id: "emp_relationship",
      reason: "it names a counterparty and a size — that is the Relationships desk",
    });
    expect(status).toBe(200);
    expect(body.data.employee_id).toBe("emp_relationship");

    const task = await row(`SELECT employee_id FROM tasks WHERE id = '${id}'`);
    expect(task!.employee_id).toBe("emp_relationship");
    const aud = await row(`SELECT detail FROM audit_log WHERE entity_id = '${id}' AND action = 'handed_off'`);
    expect(JSON.parse(aud!.detail).from).toBe("emp_chief");
    expect(JSON.parse(aud!.detail).reason).toContain("Relationships");
    const ev = await row(`SELECT event FROM task_events WHERE task_id = '${id}' AND event = 'handed_off'`);
    expect(ev!.event).toBe("handed_off");
  });

  it("REFUSES a handoff with no reason — an unexplained reassignment cannot be accounted for", async () => {
    const id = await insertTask({ employee_id: "emp_chief", lane: "ops", status: "queued" });
    const { status } = await post(`/api/tasks/${id}/handoff`, { employee_id: "emp_relationship" });
    expect(status).toBe(400);
    const task = await row(`SELECT employee_id FROM tasks WHERE id = '${id}'`);
    expect(task!.employee_id).toBe("emp_chief");
  });

  it("REFUSES a retired seat — handing work to a desk nobody sits at looks exactly like it worked", async () => {
    const id = await insertTask({ employee_id: "emp_chief", lane: "ops", status: "queued" });
    const { status } = await post(`/api/tasks/${id}/handoff`, { employee_id: "emp_intake", reason: "why not" });
    expect(status).toBe(400);
    const task = await row(`SELECT employee_id FROM tasks WHERE id = '${id}'`);
    expect(task!.employee_id).toBe("emp_chief");
  });
});
