/**
 * MONTHLY PER-BUSINESS GOALS & MONEY GRID + KDP-STYLE DISCIPLINE (29 Nov 2026 CoS plan, Step 6).
 *
 * - Divine 9 businesses (per ~/Brains/spry.md): 5 apps (KeepMyProof, ApprovalPrep, Dream Wedding,
 *   A Player Mode, Peace Be Still), 1 paid SaaS (Time-2-Read), 1 lead-gen (Industry Guides),
 *   1 YouTube group (How We Know + Whisper Almanac), and We Keep You Spry — each targeting
 *   $10,000/month by Q4 2027, plus personal.
 * - Unreadable money source -> "not read: <reason>", NEVER $0.
 * - Zero goal rows -> NAMED STOP [GOALS_EMPTY].
 * - Client records NEVER mixed into her own businesses' numbers -> NAMED STOP [CLIENT_DATA_MIXED].
 * - KDP-style keep/change/stop & purpose check per project/channel, hands-off on Sequoia's special items.
 */

export const DIVINE_9_GOAL_MONTHLY_USD = 10_000;
export const DIVINE_9_GOAL_DEADLINE = "2027-10-01";

export const CLIENT_BUSINESS_KEYS = new Set([
  "porch-and-party",
  "dianne",
  "cynthia",
  "westpeek-live",
  "hadiyah",
  "sheila",
  "mercedes",
  "ashly",
  "friends",
]);

export const DIVINE_9_GOALS = Object.freeze([
  { id: "keepmyproof", name: "KeepMyProof", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["revenuecat", "stripe"] },
  { id: "approvalprep", name: "ApprovalPrep", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["stripe", "revenuecat", "gumroad"] },
  { id: "dream-wedding", name: "Dream Wedding", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["stripe", "revenuecat"] },
  { id: "aplayer-mode", name: "A Player Mode", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["stripe", "revenuecat", "gumroad"] },
  { id: "peace-be-still", name: "Peace Be Still", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["revenuecat"] },
  { id: "time-2-read", name: "Time-2-Read", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["stripe"] },
  { id: "industry-guides", name: "Industry Guides", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["stripe"] },
  { id: "youtube-group", name: "YouTube (How We Know + Whisper Almanac)", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["youtube", "affiliates"] },
  { id: "we-keep-you-spry", name: "We Keep You Spry", group: "divine_9", monthlyGoalUsd: DIVINE_9_GOAL_MONTHLY_USD, deadline: DIVINE_9_GOAL_DEADLINE, sources: ["stripe"] },
  { id: "personal", name: "Personal (Boss OS)", group: "personal", monthlyGoalUsd: 0, deadline: DIVINE_9_GOAL_DEADLINE, sources: [] },
]);

function monthsRemaining(nowMs, deadlineIso) {
  const deadlineMs = Date.parse(deadlineIso);
  if (!Number.isFinite(deadlineMs) || deadlineMs <= nowMs) return 1;
  return Math.max(1, Math.ceil((deadlineMs - nowMs) / (30.4375 * 86_400_000)));
}

/**
 * Evaluate monthly goals & read-only money readings for each business.
 * `readings`: `{ [businessId]: { amountUsd?: number | null, error?: string | null, source?: string } }`
 */
export function evaluateBusinessGoals(goals, readings = {}, { now = Date.now() } = {}) {
  if (!Array.isArray(goals) || goals.length === 0) {
    return { ok: false, stop: "NAMED STOP [GOALS_EMPTY] No business goal rows configured.", rows: [] };
  }
  for (const g of goals) {
    if (CLIENT_BUSINESS_KEYS.has(String(g?.id ?? "").toLowerCase())) {
      return {
        ok: false,
        stop: `NAMED STOP [CLIENT_DATA_MIXED] Client business "${g.id}" cannot be mixed into Sequoia's own goals grid.`,
        rows: [],
      };
    }
  }
  for (const key of Object.keys(readings ?? {})) {
    if (CLIENT_BUSINESS_KEYS.has(key.toLowerCase())) {
      return {
        ok: false,
        stop: `NAMED STOP [CLIENT_DATA_MIXED] Client revenue reading "${key}" cannot be mixed into Sequoia's own money grid.`,
        rows: [],
      };
    }
  }

  const rows = goals.map((goal) => {
    const reading = readings?.[goal.id];
    const hasMoneyGoal = Number(goal.monthlyGoalUsd ?? 0) > 0;
    if (!hasMoneyGoal) {
      return {
        id: goal.id,
        name: goal.name,
        monthlyGoalUsd: 0,
        moneyDisplay: "n/a (personal)",
        status: "on_track",
        nextMove: null,
      };
    }
    if (!reading || reading.error || typeof reading.amountUsd !== "number" || !Number.isFinite(reading.amountUsd)) {
      const reason = reading?.error || "money source not read";
      return {
        id: goal.id,
        name: goal.name,
        monthlyGoalUsd: goal.monthlyGoalUsd,
        moneyDisplay: `not read: ${reason}`,
        status: "not_read",
        nextMove: { lever: "team_task", action: `Fix read-only money reader for ${goal.name} (${reason}) before judging revenue.` },
      };
    }

    const monthsLeft = monthsRemaining(now, goal.deadline ?? DIVINE_9_GOAL_DEADLINE);
    // Expected linear milestone along the path to $10K/mo by Q4 2027 (at least 1/monthsLeft of goal).
    const expectedNow = Math.round(goal.monthlyGoalUsd / monthsLeft);
    const onTrack = reading.amountUsd >= expectedNow;
    const gapUsd = Math.max(0, goal.monthlyGoalUsd - reading.amountUsd);

    return {
      id: goal.id,
      name: goal.name,
      monthlyGoalUsd: goal.monthlyGoalUsd,
      amountUsd: reading.amountUsd,
      moneyDisplay: `$${reading.amountUsd.toLocaleString("en-US")}/mo`,
      expectedMilestoneUsd: expectedNow,
      gapUsd,
      status: onTrack ? "on_track" : "behind",
      nextMove: onTrack
        ? null
        : {
            lever: reading.amountUsd === 0 ? "noelle_control" : "change_duty",
            action: `Behind $${expectedNow}/mo milestone ($${reading.amountUsd}/mo now, $${gapUsd}/mo to $10K goal): pause adding new output until conversion is proven, then run KDP-style keep/change/stop review.`,
          },
    };
  });

  return { ok: true, stop: null, rows };
}

/**
 * KDP-style keep/change/stop & purpose check per project/channel.
 * Every project/channel must declare a purpose ("sales" or "growth_for:<business>"),
 * read a real number (broken read -> fix_read_first, never treated as 0), pause adding
 * more until it works, and leave Sequoia's special items strictly hands-off.
 */
export function evaluateProjectDiscipline(projects) {
  if (!Array.isArray(projects) || projects.length === 0) {
    return { ok: false, stop: "NAMED STOP [PROJECTS_EMPTY] No projects supplied for discipline review.", results: [] };
  }
  const results = projects.map((p) => {
    if (p.specialItem) {
      return {
        id: p.id,
        name: p.name,
        purpose: p.purpose ?? "special",
        decision: "hands_off",
        pauseAddingMore: false,
        reason: "Sequoia's special item: hands-off, never auto-stopped.",
      };
    }
    const validPurpose = p.purpose === "sales" || (typeof p.purpose === "string" && p.purpose.startsWith("growth_for:") && p.purpose.length > "growth_for:".length);
    if (!validPurpose) {
      return {
        id: p.id,
        name: p.name,
        purpose: null,
        decision: "change",
        pauseAddingMore: true,
        reason: "Missing named purpose (must be sales or growth_for:<business>); pause adding more until purpose is set.",
      };
    }
    if (p.metricError || typeof p.metricValue !== "number" || !Number.isFinite(p.metricValue)) {
      return {
        id: p.id,
        name: p.name,
        purpose: p.purpose,
        decision: "fix_read_first",
        pauseAddingMore: true,
        reason: `not read: ${p.metricError || "metric unavailable"} — fix the reader first, never treat as 0.`,
      };
    }
    const weeksMeasured = Number(p.weeksMeasured ?? 0);
    const stopAfterWeeks = Number(p.stopAfterWeeks ?? 8);
    const changeAfterWeeks = Number(p.changeAfterWeeks ?? 4);
    const floor = Number(p.floor ?? 1);

    if (p.metricValue >= floor) {
      return {
        id: p.id,
        name: p.name,
        purpose: p.purpose,
        decision: "keep",
        pauseAddingMore: false,
        reason: `Meets floor (${p.metricValue} >= ${floor}).`,
      };
    }
    if (weeksMeasured >= stopAfterWeeks) {
      return {
        id: p.id,
        name: p.name,
        purpose: p.purpose,
        decision: "stop",
        pauseAddingMore: true,
        reason: `Below floor (${p.metricValue} < ${floor}) for ${weeksMeasured} weeks (>= ${stopAfterWeeks}w stop rule).`,
      };
    }
    if (weeksMeasured >= changeAfterWeeks) {
      return {
        id: p.id,
        name: p.name,
        purpose: p.purpose,
        decision: "change",
        pauseAddingMore: true,
        reason: `Below floor (${p.metricValue} < ${floor}) at ${weeksMeasured} weeks: pause adding more and change format/offer.`,
      };
    }
    return {
      id: p.id,
      name: p.name,
      purpose: p.purpose,
      decision: "keep",
      pauseAddingMore: false,
      reason: `Within initial ${changeAfterWeeks}-week measurement window (${weeksMeasured}w measured).`,
    };
  });

  return { ok: true, stop: null, results };
}
