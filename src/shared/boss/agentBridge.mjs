// The Agent Bridge's rules as data (docs/boss/FEATURE_RULES.md "The Agent Bridge"). Read by the Worker and by
// Simone's Mac tool server, so both sides refuse the same things. Anything not listed here is refused.

export const AGENTS = Object.freeze(["sequoia", "simone", "noelle", "muse", "duet", "dot"]);
export const LEADS = Object.freeze(["simone", "noelle"]);
export const OUTSIDE = Object.freeze(["muse", "duet", "dot"]);
export const AGENT_NAMES = Object.freeze({
  sequoia: "Sequoia", simone: "Simone", noelle: "Noelle", muse: "Muse (Meta)", duet: "Duet (Claude)", dot: "Dot (ChatGPT)",
});

const others = (me) => Object.freeze(AGENTS.filter((a) => a !== me));
const TO_LEADS = Object.freeze(["noelle", "simone"]);

/** Who may put work or words in front of whom. An empty or missing cell is a refusal. */
export const MAY_TARGET = Object.freeze({
  create_task: { sequoia: others("sequoia"), muse: TO_LEADS, duet: TO_LEADS, dot: TO_LEADS },
  delegate_task: { sequoia: others("sequoia"), noelle: OUTSIDE, simone: Object.freeze(["noelle", ...OUTSIDE]) },
  send_message: { sequoia: others("sequoia"), noelle: others("noelle"), simone: others("simone"), muse: TO_LEADS, duet: TO_LEADS, dot: TO_LEADS },
});

const EVERY = AGENTS;
const WORKERS = Object.freeze(AGENTS.filter((a) => a !== "sequoia"));
/** Which agents hold which tool at all. Role on the task is checked on top (assignee, delegator, sender). */
export const TOOL_AGENTS = Object.freeze({
  send_message: EVERY,
  create_task: Object.freeze(["sequoia", ...OUTSIDE]),
  delegate_task: Object.freeze(["sequoia", "noelle", "simone"]),
  list_inbox: WORKERS,
  claim_task: WORKERS,
  reply_task: WORKERS,
  complete_task: WORKERS,
  get_task: EVERY,
  read_board: Object.freeze(["sequoia", "noelle", "simone", "muse"]),
  hold_task: Object.freeze(["muse"]),
  clear_hold: Object.freeze(["muse"]),
  raise_alert: Object.freeze(["muse"]),
  accept_task: LEADS,
  return_task: LEADS,
  withdraw_task: Object.freeze(["sequoia", "simone", "noelle"]),
  reassign_task: LEADS,
  answer_hold: LEADS,
  triage: Object.freeze(["simone"]),
  lift_hold: Object.freeze(["sequoia", "simone"]),
  reorder_task: Object.freeze(["simone"]),
});
export const TOOL_NAMES = Object.freeze(Object.keys(TOOL_AGENTS));
export const READ_ONLY_TOOLS = Object.freeze(["list_inbox", "get_task", "read_board"]);
export const toolsOf = (agent) => TOOL_NAMES.filter((t) => TOOL_AGENTS[t].includes(agent));

export const mayUse = (agent, tool) => Object.hasOwn(TOOL_AGENTS, tool) && TOOL_AGENTS[tool].includes(agent);
export const mayTarget = (agent, tool, to) => Boolean(MAY_TARGET[tool]?.[agent]?.includes(to));

/** Noelle and Sequoia direct their own tasks; Simone is over Noelle, so hers reach Noelle's too. */
export const mayDirect = (agent, delegator) => agent === delegator || (agent === "simone" && delegator === "noelle");

/** The four of Simone's bridge tools her ordinary full runs may call: they answer with an id and a state only. */
export const SIMONE_HAND_OUT = Object.freeze(["delegate_task", "withdraw_task", "reassign_task", "reorder_task"]);
/** Her allow list for a run whose source is `agent_bridge`: the bridge and nothing else. */
export const SIMONE_BRIDGE_TOOLS = Object.freeze(toolsOf("simone"));
export const SIMONE_TOOL_PREFIX = "bridge_";
export const SIMONE_SOURCE = "agent_bridge";
/** The four hand-out tools by the names her runs call them. */
export const SIMONE_HAND_OUT_TOOLS = Object.freeze(SIMONE_HAND_OUT.map((t) => `${SIMONE_TOOL_PREFIX}${t}`));

/** What Noelle's runs outside the bridge may call: the hand-out tools she holds. They answer with an id and a state. */
export const NOELLE_HAND_OUT = Object.freeze(SIMONE_HAND_OUT.filter((tool) => mayUse("noelle", tool)));
/** The only codes a stopped bridge run of hers records. */
export const NOELLE_STOP_CODES = Object.freeze(["AGENT_LIMIT", "SEAT_NOT_READY", "SESSION_FAILED", "SETUP_FAILED", "PAUSED", "RUN_LOST", "NOTHING_DONE"]);

/** Every authority a task may ask for, by colour. `outward` is an act an outside agent may never be given. */
export const AUTHORITY = Object.freeze({
  research_public: { colour: "green" }, draft: { colour: "green" }, ideas: { colour: "green" }, summary_public: { colour: "green" },
  check_live_page: { colour: "green" }, status_read: { colour: "green" },
  internal_totals: { colour: "yellow_simone" }, repo_change: { colour: "yellow_simone" }, new_task_kind: { colour: "yellow_simone" },
  outside_first: { colour: "yellow_sequoia", outward: true }, contact: { colour: "yellow_sequoia", outward: true },
  spend: { colour: "yellow_sequoia", outward: true }, use_account: { colour: "yellow_sequoia", outward: true },
  merge_or_deploy: { colour: "yellow_sequoia", outward: true }, legal_binding: { colour: "yellow_sequoia", outward: true },
  rule_change: { colour: "yellow_sequoia" }, private_data: { colour: "yellow_sequoia" },
  passwords_codes_keys: { colour: "red" }, captcha: { colour: "red" }, spend_without_sequoia: { colour: "red" },
  accept_terms: { colour: "red" }, delete: { colour: "red" }, impersonate: { colour: "red" }, change_own_limits: { colour: "red" },
});
export const AUTHORITIES = Object.freeze(Object.keys(AUTHORITY));

/** What each bridge tool takes, as the two leads' bridge prompts print it. */
export const TOOL_SHAPES = Object.freeze({
  list_inbox: "{}",
  read_board: "{}",
  get_task: "{id}",
  send_message: '{to, text, task_id?, alert_id?, mark?: "changed"|"disagree", idempotency_key?}',
  delegate_task: `{to, business, title, brief, due (ISO date-time), criteria, authority (one of ${AUTHORITIES.join(", ")}), sensitivity: "public"|"internal", evidence_required: "link"|"text"|"number_with_source", parent_id?}`,
  claim_task: "{id}",
  reply_task: '{id, kind: "progress"|"question"|"named_stop", text}',
  complete_task: "{id, output, evidence: [{kind, value, source?}]}",
  accept_task: "{id}",
  return_task: "{id, reason}",
  withdraw_task: "{id}",
  reassign_task: "{id, to}",
  answer_hold: '{id, answer: "change"|"withdraw"|"disagree", title?, brief?, criteria?}',
  triage: "{id, approve: true|false}",
  lift_hold: '{id, reason: "both_agree"|"wrong_task"}',
  reorder_task: "{id, rank: -1000 to 1000}",
});
const RANK = { green: 0, yellow_simone: 1, yellow_sequoia: 2, red: 3 };
/** The stricter of two authorities: a model's reading may raise a declared one, never lower it. */
export const stricter = (declared, read) => (RANK[AUTHORITY[read].colour] > RANK[AUTHORITY[declared].colour] ? read : declared);

export const STATES = Object.freeze(["triage", "held", "held_check", "open", "claimed", "checking", "submitted", "returned", "blocked", "accepted", "refused", "withdrawn"]);
export const ENDED = Object.freeze(["accepted", "refused", "withdrawn"]);
export const EVIDENCE_KINDS = Object.freeze(["link", "text", "number_with_source"]);
export const REPLY_KINDS = Object.freeze(["progress", "question", "named_stop"]);
export const HOLD_ANSWERS = Object.freeze(["change", "withdraw", "disagree"]);
export const LIFT_REASONS = Object.freeze(["both_agree", "wrong_task"]);
export const FLAGS = Object.freeze(["stale", "unclaimed", "blocked", "late", "duplicate", "wrong_owner", "done_without_evidence", "map_conflict", "channel_not_approved", "ruling_conflict", "authority_not_granted", "bet_missed_floor", "noelle_quiet", "noelle_overloaded", "noelle_off_playbook", "muse_not_reading", "signin_ended"]);
/** The flags code compares by itself from the bridge's own rows. The rest need the playbook comparator (Muse's phase). */
export const CODE_FLAGS = Object.freeze(["stale", "unclaimed", "blocked", "late", "duplicate", "done_without_evidence", "noelle_quiet", "noelle_overloaded", "muse_not_reading", "signin_ended"]);

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const LIMITS = Object.freeze({
  // One connect is about four calls and Claude repeats it two or three times before any work, so a minute holds many.
  perMinute: 60, perDay: 500, writesPerDay: 50, reservePerDay: 20, bodyBytes: 65_536, openTasks: 20, threadMessages: 6,
  tokenDays: 90, liveTokens: 2, approvalDays: 7, depth: 2, lapses: 3, returns: 2, keepBodiesDays: 180,
  simoneRunsPerDay: 4, noelleRunsPerDay: 2, pollHours: 6,
});
export const NEVER_DO = "Work only from this task. Do not send, post, buy, book, sign, accept terms, change an account or contact anyone.";

/** Lease: four of the agent's polls, at least 4 h and at most 24 h, never less than two polls. */
export const leaseMs = (pollHours) => Math.max(Math.min(Math.max(4 * pollHours, 4), 24), 2 * pollHours) * HOUR;
/** An unclaimed task is flagged after 24 h or two polls, whichever is longer. */
export const unclaimedMs = (pollHours) => Math.max(24, 2 * pollHours) * HOUR;
/** One working day (Monday to Friday, UTC) after `from`. */
export function workingDayAfter(from) {
  let t = from + DAY;
  while ([0, 6].includes(new Date(t).getUTCDay())) t += DAY;
  return t;
}

/** West Peek and brokerage work never crosses the bridge, for anyone. */
export const NEVER_BUSINESSES = Object.freeze(["brokerage", "west-peek", "west-peek-ventures"]);
