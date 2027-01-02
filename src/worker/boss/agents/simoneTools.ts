import type { Env } from "../env";
import { NOELLE_CONTROL_KEY, readControl, applyControl } from "../../../shared/boss/growth/noelleControl.mjs";
import { getSetting, setSetting } from "../lib/settings";
import { newId, sha256Hex } from "../lib/id";
import { AppError } from "../lib/http";
import { SIMONE, SIMONE_AVAILABLE, type SimoneMessage } from "./simone";
import { herWords, ownWords } from "../../../shared/boss/intake/messageBody.mjs";
import { accessCodeIn, addressesIn, bookingWhen, confirmLine, errandDateIn, errandProblems, freeErrandRecipient, DEFAULT_MAILBOX, OWNER_TZ } from "../../../shared/boss/commands/parse.mjs";
import { audit, auditOfPrevious } from "../lib/audit";
import { answerMeetingPrep, getCommand, runInvite, sendAsSimoneCommand, sendTestRing, showHeldDraft, verifiedBookingChannels } from "../commands/run";
import { calendarAgenda, calendarFreeBusy, calendarReadWindow, cancelCalendarBlock, clashes, dateOnly, editCalendarBlock, mailboxAllowed, newBlockPeriod,
  OFFSET_TIMESTAMP, putOnCalendar, type CalendarBlockPeriod, type CalendarBlockVersion } from "../commands/google";
import { completeAsk, listOpenAsks, logAsk, setReminder } from "./simoneAsks";
import { hasPlaceholder, placeholder } from "./mailNames";
import { validateSimoneOwnSend, simoneSendDecision, validateDraftForHer, SIMONE_OWN_SEND_DAILY_CAP } from "../../../shared/boss/commands/simoneMail.mjs";
import { classifySearchAlert, routeSearchAlert } from "../../../shared/boss/growth/searchAlertChain.mjs";
import { recordAgentDecision } from "../routes/decisions";
import { parseMail } from "../../../shared/mail/parseMail.mjs";
import { readEverything, readWorkspaceDriveFile, searchWorkspaceDrive } from "../intake/readFiles";
import { headline, MAX_BODY_BYTES } from "../intake/inboundMail";
import { partiesAnswer } from "../capital/grid";
import { amendLiveBook, removeFromLiveBook, storeLiveBook } from "../capital/book";
import { readJsonObject } from "../router/types";
import { scheduleWork } from "./simoneSchedule";
import { stopDeliverable } from "../today/deliverables";
import { OUTREACH_MAILBOX } from "../outreach/catalog";
import { optedOut } from "../outreach/suppression";
import { simoneAccountGate, simoneAccounts, simoneWorkspace } from "./simoneAccounts";
import { DAILY_FACT_TOOLS, DAILY_HIDDEN_COLUMNS, DAILY_TOOLS } from "../../../shared/boss/simoneDaily.mjs";
import { ALERT_TOOLS, ALERTS_UNIT, BOOKED_SOURCE, HANDS_SOURCES, HANDS_TOOLS, STUCK_SOURCE } from "../../../shared/boss/simoneStuck.mjs";
import { SIMONE_SOURCE, SIMONE_TOOL_PREFIX } from "../../../shared/boss/agentBridge.mjs";
import { simoneBridgeTool } from "../agentBridge/simoneDoor";
import { GmailSession } from "../outreach/gmail";
import { brainEditsFromMail, oneBrain } from "../brains/store";
import { saveNote } from "../growth/playbookNotes";
import { DISMISS_CODE_RE, dismissMatch, tapByCode } from "../capital/dismiss";
import { recordConstraints } from "../service/constraints";
import { commandOf } from "../../../shared/boss/mail/morningReply.mjs";
import { morningReplyFromMail } from "../intake/morningReply";
import { campaignFromMail } from "../outreach/campaign";
import { stripConfidential } from "../../../shared/boss/brains/brain.mjs";
import { steerRound } from "../service/round";
import { claimSend } from "./cloud/receipts";
import { appendDutyInstruction, repoInstructions, saveDutyPause, SIMONE_DUTY_PAUSE_REASON, type OwnedDuty } from "../duties/ownerEdits";
import { routeFixedDutyChange } from "../duties/editByMail";
import { dayOf, startOfDay } from "../../../shared/boss/schedule/clock.mjs";
import { readKdpCaseChecks, readKdpPublishAttempts } from "../kdp/history";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { addedLines, copyLedger } from "../../../shared/boss/service/copiedText.mjs";
import { quoteStands } from "../../../shared/boss/text/wholeSentence.mjs";
import { OPERATIONS_ENABLED, operatingStopped } from "../lib/operatingStop";
import { techToolAllowed } from "../../../shared/boss/techDoor.mjs";
import { needsAttention, operatingReport } from "./simoneOperations";
import { isSimoneCardTool, simoneCardTool } from "./simoneCards";
import { addRecord } from "./liveDataAdds";
import { sendOutreach, type GateAnswer } from "./gatedSend";
import { publishPost, type PublishGate } from "./gatedPublish";
import { reviewedFreeDrafts } from "../router/experience";
import { OWNER_ASKED, needsHerWords } from "../../../shared/boss/agents/ownerAuthority.mjs";
import { isIntakeKind } from "../../../shared/boss/governance";
import { jobClassOf, SHORT } from "../../../shared/boss/aiRoles.mjs";
import { SIMONE_MANAGED_SEATS, SIMONE_TOOL_STEPS, simoneRoutePreference } from "./simoneAuthority";
import { OPERATIONS_ATTENTION_ROWS, OPERATIONS_PAGE_ROWS, OPERATIONS_SUMMARY_ISSUES } from "../../../shared/boss/simoneBudget.mjs";
import { restartRepoCard } from "../repoChange/agentRestart";

export const SIMONE_RECORD_READS = {
  morning: `SELECT day, updated_at, sent_at FROM morning_digests ORDER BY day DESC LIMIT 3`,
  invitations: `SELECT id, title, starts_at, ends_at, status FROM owner_invitations ORDER BY starts_at DESC LIMIT 30`,
  errands: `SELECT id, state, updated_at FROM boss_commands WHERE kind = 'errand' ORDER BY updated_at DESC LIMIT 30`,
  meeting_prep: `SELECT id, state, updated_at, json_extract(spec, '$.who') AS attendee,
    json_extract(spec, '$.event.title') AS title, json_extract(spec, '$.event.start') AS start
    FROM boss_commands WHERE kind = 'meeting_prep' ORDER BY updated_at DESC LIMIT 30`,
  // Business emails and where each stands: 'waiting_check' and 'checking' are waiting for a plan to read the
  // send checks, 'failed' stopped with `why` (agents/waitingSend.ts).
  email_sends: `SELECT id, state, coalesce(json_extract(spec, '$.sender'), json_extract(spec, '$.from_mailbox')) AS written_by,
    json_extract(spec, '$.business') AS business, json_extract(spec, '$.to') AS recipient,
    json_extract(result, '$.draft_subject') AS subject, json_extract(result, '$.why') AS why, updated_at,
    json_extract(spec, '$.expires') AS expires
    FROM boss_commands WHERE kind = 'email' AND json_extract(spec, '$.business') IS NOT NULL ORDER BY updated_at DESC LIMIT 30`,
  kdp: `SELECT title_ref, label, state, updated_at FROM kdp_titles ORDER BY updated_at DESC LIMIT 30`,
  kdp_watch: readKdpCaseChecks,
  kdp_publish_attempts: (db: D1Database) => readKdpPublishAttempts(db, 12),
  // An outsider's subject is not shown (Simone parity, 28 Nov 2026): it was how an outsider's words reached a run
  // that can open a public PR. The row, its outcome and her own subjects stay; the mailbox tools still read mail.
  mail_tail: `SELECT id, received_at, authorised, CASE WHEN authorised = 1 THEN subject END AS subject, outcome, reply_state
    FROM boss_inbound_mail ORDER BY received_at DESC LIMIT 30`,
  duties: (db: D1Database) => db.prepare(`SELECT d.id, d.name, e.name AS employee, d.executor, d.suspended,
    d.suspended_reason IS ? AS paused_by_simone, d.last_outcome, d.last_outcome_at FROM standing_duties d
    JOIN employees e ON e.id = d.employee_id WHERE d.removed_at IS NULL ORDER BY e.name, d.name`)
    .bind(SIMONE_DUTY_PAUSE_REASON).all().then(({ results }) => results),
  commitments: `SELECT id, name, state, current_status FROM owned_deliverables
    WHERE employee_id = 'emp_chief' AND state IN ('open','blocked') ORDER BY updated_at DESC LIMIT 50`,
  team: `SELECT t.id, t.title, t.status, t.started_at, t.finished_at, e.name AS employee FROM tasks t
    JOIN employees e ON e.id = t.employee_id WHERE t.lane = 'ops' AND t.employee_id <> 'emp_chief'
      AND t.status IN ('failed','running','queued') ORDER BY t.created_at DESC LIMIT 30`,
  scorecard: (db: D1Database) => getSetting(db, "scorecard_state").then((raw) => {
    if (!raw) return [{ status: "not_read", note: "No scorecard run recorded yet." }];
    // Her tap links stay out of Simone's read: a link is her decision, never something an agent holds.
    try { return [JSON.parse(raw, (k, v) => (/^(decision|restart)Token$/.test(k) ? undefined : v))]; } catch { return [{ status: "not_read", note: "Scorecard state unreadable." }]; }
  }),
} as const;

/**
 * A TASK'S STORED TITLE AND ERROR CAN BE ANOTHER PERSON'S WORDS (a mail's subject becomes a title, and travels on into
 * a handoff). A daily run therefore never sees a stored title: a task that came from mail is "Mail task", a standing
 * duty's task carries the duty's own name, anything else is "Task". Only a duty's task keeps its error text.
 */
async function dailyTaskFacts(db: D1Database, ids: string[]) {
  const input = "CASE WHEN json_valid(t.input) THEN t.input END";
  const { results } = await db.prepare(`SELECT t.id,
      (json_extract(${input}, '$.mail_id') IS NOT NULL OR json_extract(${input}, '$.source') IS 'boss_inbound_mail') AS mail,
      (SELECT d.name FROM standing_duties d WHERE d.id = json_extract(${input}, '$.duty_id')) AS duty
    FROM tasks t WHERE t.id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(ids)).all<{ id: string; mail: number; duty: string | null }>();
  return new Map(results.map((r) => [r.id, {
    title: r.mail ? "Mail task" : r.duty ?? "Task", keepsError: !r.mail && r.duty !== null,
    // A title that is left out can still reach her: the run writes this, and code puts the title back for her.
    ...(r.mail || r.duty === null ? { ref: placeholder("task", r.id) } : {}),
  }]));
}

/** The only tools a daily run may hand a placeholder to: they store it, and it is filled when it reaches her. */
const PLACEHOLDER_TOOLS: ReadonlySet<string> = new Set(["log_ask", "set_reminder", "complete_ask"]);

/**
 * The sender and subject behind the placeholders of one daily run, sent by the Mac's reading step. Taken only from the
 * run that holds the lease, written once per message, and read only when a message goes to her (mailNames.ts).
 */
export async function saveMailNames(env: Env, request: { id: string; lease: number; names: unknown[] }, now = Date.now()) {
  const live = await env.DB.prepare(`SELECT 1 FROM tasks WHERE ${SIMONE_LIVE_RUN}
    AND json_extract(input, '$.source') = 'simone_daily'`).bind(request.id, SIMONE, request.lease).first();
  if (!live) return { ok: false, code: "STALE_SIMONE_RUN", saved: [] as string[] } as const;
  const rows = request.names.slice(0, 100).flatMap((entry) => {
    const { id, sender, subject } = (entry ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{4,64}$/.test(id) || typeof sender !== "string" ||
        typeof subject !== "string" || containsCredential(`${sender}\n${subject}`, env)) return [];
    return [{ id, sender: sender.slice(0, 300), subject: subject.slice(0, 300) }];
  });
  if (rows.length) {
    await env.DB.batch(rows.map((row) => env.DB.prepare(`INSERT INTO boss_mail_names (id, sender, subject, created_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(row.id, row.sender, row.subject, now)));
  }
  return { ok: true, saved: rows.map((row) => row.id) } as const;
}

/**
 * WHAT A SPOKEN ASK MAY LEAD TO (22 Dec 2026). A phone on a desk, a car speaker or a copied Siri key can say anything,
 * so a `voice` task gets this list and nothing else: read business records and her calendar, note an ask or a reminder,
 * and leave a draft for her tap. A tool added later is refused until it is named here. Sending, inviting, the calendar,
 * brains, duties, code, the web, her mail and Drive, closing an ask and handing work on are all off the list.
 */
export const VOICE_TOOLS: ReadonlySet<string> = new Set([
  ...Object.keys(SIMONE_RECORD_READS), "operations", "team_task", "calendar_free_busy", "calendar_busy", "calendar_agenda",
  "read_brain", "log_ask", "set_reminder", "list_open_asks", "draft_for_her",
]);

/** The pre-gate own-address send (#655) is switched off; its code is kept (retire-never-kill). Sends go by send_outreach. */
const SEND_AS_SIMONE_RETIRED: boolean = true;

const SIMONE_LIVE_RUN = `tasks.id = ? AND employee_id = ? AND status = 'running'
  AND attempts = ? AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent') END = 'simone'
  AND ${SIMONE_AVAILABLE} AND ${OPERATIONS_ENABLED}`;

/**
 * A run that may act for her: one she started herself (or her daily wake, a stuck-work turn or a booked one), still live and not steered to a hold.
 * A forwarded email counts only when it is hers and passed DMARC. Everything that acts goes through this one door.
 */
async function trustedRun(env: Env, message: SimoneMessage, id: string, lease: readonly unknown[]) {
  const trusted = message.source === "boss_page" || message.source === "tell_simone" || message.source === "simone_daily" ||
    message.source === "grader_regression" || // filed by code: it may work, and it is never her word for a send
    HANDS_SOURCES.includes(message.source) || // simoneTool has already held it to HANDS_TOOLS
    message.source === "tech_request" || // simoneTool has already held it to its own repo
    (message.source === "boss_inbound_mail" && message.mail_id && await env.DB.prepare(`SELECT id FROM boss_inbound_mail
      WHERE id = ? AND task_id = ? AND authorised = 1 AND dmarc_pass = 1 AND outcome = 'SIMONE_QUEUED'`)
      .bind(message.mail_id, id).first());
  return Boolean(trusted && await env.DB.prepare(`SELECT 1 FROM tasks WHERE ${SIMONE_LIVE_RUN}
    AND json_extract(input, '$.steer_pending') IS NULL`).bind(...lease).first());
}

/** What she asked, to keep on a draft for "Try again"; a message that is not her own words keeps none. */
const askedFor = (message: SimoneMessage) => ["boss_page", "tell_simone", "boss_inbound_mail", "voice"].includes(message.source)
  ? herWords(message.body).slice(0, 2000) : "";

/** A forwarded mail's words are its sender's, so an event named by them says so (read by herOwnEvent). */
const mailsWords = (message: SimoneMessage, title: string) => message.source === "boss_inbound_mail" &&
  (Boolean((message as { forwarded_from?: string }).forwarded_from) || !herWords(message.body).includes(title) ||
    herWords(message.context ?? "") !== ownWords(message.context));

async function fileCommand(env: Env, kind: "access_code" | "errand" | "invite", task: string, mail: string | null,
  spec: Record<string, unknown>, now: number, errandLease?: number) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${kind}:${task}`));
  const key = Array.from(new Uint8Array(hash).slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const id = `cmd_${key}`;
  const errandGuard = errandLease === undefined ? "" : `WHERE EXISTS (SELECT 1 FROM tasks WHERE ${SIMONE_LIVE_RUN})
    AND EXISTS (SELECT 1 FROM boss_inbound_mail WHERE id = ? AND task_id = ? AND authorised = 1
      AND dmarc_pass = 1 AND outcome = 'SIMONE_QUEUED')`;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO boss_commands (id, mail_id, kind, state, spec, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ? ${errandGuard} ON CONFLICT(id) DO NOTHING`)
      .bind(id, mail, kind, kind === "invite" ? "new" : "queued",
        JSON.stringify(kind === "invite" ? { ...spec, provider_event_id: key } : spec), now, now,
        ...(errandLease === undefined ? [] : [task, SIMONE, errandLease, mail, task])),
    ...(errandLease === undefined ? [] : [auditOfPrevious(env.DB, {
      actor: "owner", lane: "ops", entityType: "boss_command", entityId: id, action: "errand_approved_by_her_email",
      detail: { mail_id: mail, simone_run: task, previous_booking: spec.previous_booking },
    }, "rows", { onlyIfChanged: true })]),
    ...(mail ? [env.DB.prepare(`UPDATE boss_inbound_mail SET command_id = ? WHERE id = ? AND task_id = ? AND authorised = 1
      AND EXISTS (SELECT 1 FROM boss_commands WHERE id = ?)
      ${errandLease === undefined ? "" : `AND EXISTS (SELECT 1 FROM tasks WHERE ${SIMONE_LIVE_RUN})`}`)
      .bind(id, mail, task, id, ...(errandLease === undefined ? [] : [task, SIMONE, errandLease]))] : []),
  ]);
  return { id };
}

function inviteSpec(value: unknown, ownerText: string) {
  try {
    if (typeof value !== "string" || value.length > 2000) return null;
    const { guest, name, at, minutes, zone, calendar = DEFAULT_MAILBOX } = JSON.parse(value);
    if (typeof guest !== "string" || !addressesIn(ownerText).includes(guest.toLowerCase())) return null;
    if (typeof at !== "string" || !OFFSET_TIMESTAMP.test(at)) return null;
    const start = Date.parse(at);
    if (!Number.isFinite(start) || !Number.isInteger(minutes) || minutes < 1 || minutes > 480) return null;
    if (typeof calendar !== "string" || (calendar !== "personal" && !mailboxAllowed(calendar))) return null;
    if (calendar !== DEFAULT_MAILBOX && calendar !== "personal" && !ownerText.toLowerCase().includes(calendar.toLowerCase())) return null;
    const guestName = typeof name === "string" && name.length <= 80 && ownerText.includes(name.trim()) ? name.trim() : null;
    const tz = new Intl.DateTimeFormat("en-US", { timeZone: typeof zone === "string" ? zone : OWNER_TZ }).resolvedOptions().timeZone;
    return { start, minutes, tz, calendar, guest_email: guest.toLowerCase(), guest_name: guestName, title: `Meeting with ${guestName || guest}` };
  } catch {
    return null;
  }
}

/*
 * A DRAFT PR IS PUBLIC (Simone parity with Wren/Walker, 28 Nov 2026; audit rows 17 and B1). The Mac broker checks the
 * draft against what the run read and a reader model (scripts/ops/simone/public-draft.mjs). This checks what only the
 * Worker holds, before the Mac may push: its own secrets (literal or encoded), the owner's private sender addresses,
 * and the subject of every recent inbound mail from anyone, so an outsider's subject never becomes a title or a patch.
 * A read is a draft or resume with a title; anything unreadable is refused (the caller turns a throw into a refusal).
 */
async function publicDraftRefusal(env: Env, task: unknown): Promise<{ ok?: false; code?: string }> {
  const args = typeof task === "string" ? readJsonObject(task) : null;
  // A land or its status carries no words of hers (a PR number and a head): the Mac broker checks the rest (land.mjs).
  if (!args || ["read", "land", "land_status", "ship", "ship_status"].includes(String(args.action))) {
    return args ? {} : { ok: false, code: "GITHUB_REQUEST_REQUIRED" };
  }
  const title = typeof args.title === "string" ? args.title : "";
  const patch = typeof args.patch === "string" ? args.patch : "";
  const body = typeof args.body === "string" ? args.body : "";
  if (!title.trim() || (args.action === "draft" && !patch.trim())) return { ok: false, code: "GITHUB_REQUEST_REQUIRED" };
  const draft = `${title}\n${body}\n${addedLines(patch)}`;
  if (containsCredential(`${title}\n${body}\n${patch}`, env)) return { ok: false, code: "PRIVATE_DRAFT_SECRET" };
  const lowered = draft.toLowerCase();
  const owners = String(env.BOSS_EXTRA_OWNER_SENDERS ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (owners.some((address) => lowered.includes(address))) return { ok: false, code: "PRIVATE_DRAFT_ADDRESS" };
  const { results } = await env.DB.prepare(`SELECT subject FROM boss_inbound_mail
    WHERE subject IS NOT NULL AND subject <> '' ORDER BY received_at DESC LIMIT 500`).all<{ subject: string }>();
  const ledger = copyLedger();
  for (const { subject } of results ?? []) ledger.add(subject);
  return ledger.copiedInto(draft) ? { ok: false, code: "PRIVATE_DRAFT_COPIED" } : {};
}

type OperatingRow = { state: string; coverage: string };
const tally = (rows: OperatingRow[], key: keyof OperatingRow) =>
  rows.reduce<Record<string, number>>((counts, row) => ({ ...counts, [row[key]]: (counts[row[key]] ?? 0) + 1 }), {});

/** A send needs words from her: a proven mail of hers for this task, or the page or "tell Simone". A daily run never has that. */
async function ownerAskedForASend(env: Env, message: SimoneMessage, taskId: string): Promise<boolean> {
  if (message.source === "boss_page" || message.source === "tell_simone") return true;
  if (message.source !== "boss_inbound_mail" || !message.mail_id) return false;
  const original = await env.DB.prepare(`SELECT from_addr FROM boss_inbound_mail WHERE id = ? AND authorised = 1 AND dmarc_pass = 1
      AND task_id = ? AND outcome = 'SIMONE_QUEUED'`)
    .bind(message.mail_id, taskId).first<{ from_addr: string }>();
  return Boolean(original);
}

/** `gate` is set by the Mac's tool broker alone, never by the model: it builds the request. */
export async function simoneTool(env: Env, request: { id: string; lease: number; tool: string; task?: unknown; sealed?: unknown; gate?: unknown;
  authority?: unknown; sending?: unknown }, now = Date.now()) {
  if (await operatingStopped(env.DB)) return { ok: false, code: "OWNER_STOPPED_OPERATIONS" } as const;
  const activeRun = SIMONE_LIVE_RUN;
  const lease = [request.id, SIMONE, request.lease] as const;
  const active = await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_tool_steps',
      COALESCE(json_extract(input, '$.simone_tool_steps'), 0) + 1)
    WHERE ${activeRun} AND COALESCE(json_extract(input, '$.simone_tool_steps'), 0) < ?
    RETURNING id, input, created_at`)
    .bind(...lease, SIMONE_TOOL_STEPS).first<{ id: string; input: string; created_at: number }>();
  if (!active) {
    const exhausted = await env.DB.prepare(`SELECT 1 FROM tasks WHERE ${activeRun}
      AND json_extract(input, '$.simone_tool_steps') >= ?`).bind(...lease, SIMONE_TOOL_STEPS).first();
    return { ok: false, code: exhausted ? "SIMONE_STEP_CAP" : "STALE_SIMONE_RUN" } as const;
  }
  const source = (JSON.parse(active.input) as SimoneMessage).source;
  const spoken = source === "voice";
  // The outside grader's TEST reads its own fixture and rings the grader back, nothing else.
  if (source === "capability_test" && request.tool !== "read_mail_material" && request.tool !== "test_ring") {
    return { ok: false, code: "CAPABILITY_TEST_CANNOT_DO_THIS" } as const;
  }
  // A WEST PEEK FAULT REPORT (26 Dec 2026) is another system's words: its own repo's read and draft, nothing else.
  if (source === "tech_request" && !techToolAllowed((JSON.parse(active.input) as { tech: { repo: string } }).tech.repo, request.tool, request.task)) {
    return { ok: false, code: "TECH_CANNOT_DO_THIS" } as const;
  }
  // AN EMAIL'S RUN HOLDS OTHER PEOPLE'S WORDS (26 Dec 2026). Anything outward needs the Mac broker's statement that her
  // own words asked for it; a broker that does not say so (an older checkout included) is refused. The model never
  // sends this field: it reaches the broker with a tool name and a task only.
  if (source === "boss_inbound_mail" && needsHerWords(request.tool, request.task) && request.authority !== OWNER_ASKED) {
    return { ok: false, code: "NOT_IN_HER_WORDS" } as const;
  }
  if (spoken && !VOICE_TOOLS.has(request.tool)) return { ok: false, code: "VOICE_ASK_CANNOT_DO_THIS" } as const;
  // THE SCHEDULED DAILY PASS (22 Dec 2026): only the tools on its own list, and a tool that returns other people's
  // words only for a runner that says it seals them into facts, so an older Mac checkout gets nothing to read.
  const daily = source === "simone_daily";
  if (daily && !DAILY_TOOLS.has(request.tool)) return { ok: false, code: "DAILY_RUN_CANNOT_DO_THIS" } as const;
  // Her hands turns, stuck work and booked follow-ups (simoneStuck.mjs): no mail, calendar or sending tool, because they
  // hold the helper and the browser.
  const hands = HANDS_SOURCES.includes(source);
  const allowed = hands && (JSON.parse(active.input) as SimoneMessage).unit === ALERTS_UNIT ? ALERT_TOOLS : HANDS_TOOLS;
  if (hands && !allowed.has(request.tool)) {
    return { ok: false, code: source === BOOKED_SOURCE ? "BOOKED_RUN_CANNOT_DO_THIS" : "STUCK_RUN_CANNOT_DO_THIS" } as const;
  }
  // No scheduled turn reads a stored title or another system's words out of her records.
  const sealedRun = daily || hands;
  if (daily && DAILY_FACT_TOOLS.includes(request.tool) && request.sealed !== true) {
    return { ok: false, code: "MAIL_READER_REQUIRED" } as const;
  }
  // A placeholder anywhere else (a calendar title, a note, a duty) would put her mail's words where a run reads them.
  if (sealedRun && !PLACEHOLDER_TOOLS.has(request.tool) && request.tool !== "team_task" && hasPlaceholder(request.task)) {
    return { ok: false, code: "PLACEHOLDER_NOT_HERE" } as const;
  }
  // THE AGENT BRIDGE (30 Dec 2026). A bridge run holds her bridge tools and nothing else, so it never reaches the
  // tools below. Any other run reaches only the four that hand work out, after every check above.
  if (source === SIMONE_SOURCE || request.tool.startsWith(SIMONE_TOOL_PREFIX)) return simoneBridgeTool(env, source, request.tool, request.task, now);
  switch (request.tool) {
    case "github":
    case "browse":
    case "research_last30days":
    case "video_notes":
    case "helper": {
      // Each acts on the open web, so each needs a run the owner started herself (or her daily wake) that she has not
      // steered to a hold. The Mac does the work after this answer; authorization itself is never a work receipt.
      const message: SimoneMessage = JSON.parse(active.input);
      if (!await trustedRun(env, message, request.id, lease)) {
        return { ok: false, code: request.tool === "github" ? "GITHUB_NOT_AUTHORIZED"
          : request.tool === "browse" ? "BROWSE_NOT_AUTHORIZED"
          : request.tool === "helper" ? "HELPER_NOT_AUTHORIZED" : "RESEARCH_NOT_AUTHORIZED" } as const;
      }
      // The browser is about to press a send: the receipt is written first, so a run that takes this item again does not.
      if (request.tool === "browse" && typeof request.sending === "string" && /^[0-9a-f]{64}$/.test(request.sending)) {
        return await claimSend(env.DB, `${request.id}:${request.sending}`, request.lease, now)
          ? { ok: true } as const : { ok: false, code: "SENT_UNCONFIRMED" } as const;
      }
      // The research tools (scripts/ops/lib/simone-research.mjs) read public discussion and one video's captions.
      if (request.tool !== "github") return { ok: true } as const;
      // `ship` carries her words onto a public PR and deploys: only a run SHE started has words of hers to carry.
      const asked = typeof request.task === "string" ? readJsonObject(request.task) : null;
      if (asked?.action === "ship" && !["boss_page", "tell_simone", "boss_inbound_mail"].includes(String(message.source))) {
        return { ok: false, code: "SHIP_NEEDS_HER_WORDS" } as const;
      }
      return { ok: true, ...await publicDraftRefusal(env, request.task) } as const;
    }
    case "google_accounts":
      return { ok: true, rows: (await simoneAccounts(env, now)).filter(({ enabled }) => enabled) } as const;
    case "gmail": case "calendar": case "drive": case "docs": case "sheets":
      return { ...await simoneWorkspace(env, request.tool, request.task, now, daily) };
  }
  // Simone over Noelle (29 Nov 2026, the owner's approved plan, step 7): pause, stop, a redirect note and caps that
  // only lower Noelle's limits (noelleControl.mjs). Nothing here touches Noelle's walls; those change only by the owner's PR.
  if (request.tool === "noelle_control" || request.tool === "set_noelle_control") {
    const raw = await getSetting(env.DB, NOELLE_CONTROL_KEY);
    if (request.tool === "noelle_control") {
      // What she did, how her runs ended (last 3 days), and her current week's published plan items:
      // the digest Simone judges and oversees her by.
      const since = now - 3 * 86_400_000;
      const [actions, runs, latestWeek] = await Promise.all([
        env.DB.prepare(`SELECT day, kind, business, channel, item FROM noelle_actions WHERE created_at >= ? ORDER BY created_at DESC LIMIT 40`).bind(since).all(),
        env.DB.prepare(`SELECT day, slot, state, stops, line FROM noelle_runs WHERE created_at >= ? ORDER BY created_at DESC LIMIT 10`).bind(since).all(),
        env.DB.prepare(`SELECT MAX(week) AS week FROM noelle_plan_items`).first<{ week: string | null }>(),
      ]);
      const planItems = latestWeek?.week
        ? ((await env.DB.prepare(
            `SELECT id, week, business, label, is_focus, kind, channel, engine, what, count, scheduled_day, status, status_why, owner_note
               FROM noelle_plan_items WHERE week = ? ORDER BY is_focus DESC, business ASC, kind ASC, id ASC LIMIT 80`,
          ).bind(latestWeek.week).all()).results ?? [])
        : [];
      return {
        ok: true,
        control: readControl(raw),
        actions: actions.results ?? [],
        runs: runs.results ?? [],
        plan: { week: latestWeek?.week ?? null, items: planItems },
      } as const;
    }
    const args = typeof request.task === "string" && request.task.length <= 5000 ? readJsonObject(request.task) : null;
    const r = applyControl(raw, args, "simone", now);
    if (!r.value) return { ok: false, code: r.error ?? "CONTROL_SHAPE" } as const;
    // Saved only over the value just read: a stop Sequoia pressed in between is never written back to run.
    const saved = await env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at) SELECT ?1, ?2, ?3 WHERE (SELECT value FROM settings WHERE key = ?1) IS ?4
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(NOELLE_CONTROL_KEY, JSON.stringify(r.value), Date.now(), raw ?? null).run();
    if (!saved.meta.changes) return { ok: false, code: "CONTROL_CHANGED_READ_AGAIN" } as const;
    return { ok: true, control: r.value } as const;
  }
  if (request.tool === "pause_failed_duty" || request.tool === "resume_recovered_duty") {
    const paused = request.tool === "pause_failed_duty";
    const timestampKey = paused ? "failed_at" : "recovered_at";
    const invalid = paused ? "DUTY_FAILURE_REQUIRED" : "DUTY_RECOVERY_REQUIRED";
    const refused = paused ? "DUTY_NOT_PAUSABLE" : "DUTY_NOT_RESUMABLE";
    const args = typeof request.task === "string" && request.task.length <= 500 ? readJsonObject(request.task) : null;
    const id = args?.id;
    const outcomeAt = args?.[timestampKey];
    if (typeof id !== "string" || !id || id.length > 160 ||
        typeof outcomeAt !== "number" || !Number.isSafeInteger(outcomeAt) || outcomeAt <= 0 || outcomeAt > now ||
        Object.keys(args ?? {}).some((key) => key !== "id" && key !== timestampKey)) {
      return { ok: false, code: invalid } as const;
    }
    const operation = `dv_simone_${paused ? "pause" : "resume"}_${await sha256Hex(JSON.stringify([request.id, id, outcomeAt]))}`;
    const duty = await env.DB.prepare(`SELECT * FROM standing_duties
      WHERE id = ? AND lane = 'ops' AND employee_id IN (${SIMONE_MANAGED_SEATS}) AND removed_at IS NULL`)
      .bind(id).first<OwnedDuty>();
    if (!duty || containsCredential(duty.name, env)) return { ok: false, code: refused } as const;
    const liveRun = `${activeRun} AND json_extract(input, '$.steer_pending') IS NULL`;
    const changeAllowed = paused ? {
      sql: `NOT EXISTS (SELECT 1 FROM duty_versions
        WHERE duty_id = ? AND action IN ('resume', 'undo') AND suspended = 0 AND created_at >= ?)`,
      args: [id, outcomeAt],
    } : {
      sql: `EXISTS (SELECT 1 FROM standing_duties WHERE id = ? AND suspended_reason = ?)
        AND EXISTS (SELECT 1 FROM duty_versions WHERE duty_id = ? AND action = 'pause'
          AND created_at < ? AND version = (SELECT MAX(version) FROM duty_versions WHERE duty_id = ?))`,
      args: [id, SIMONE_DUTY_PAUSE_REASON, id, outcomeAt, id],
    };
    const saved = Boolean(duty.suspended) === paused ? null : await saveDutyPause(env, duty, paused, now, {
      operation, run: request.id, outcomeAt,
      check: {
        sql: `EXISTS (SELECT 1 FROM tasks WHERE ${liveRun})
          AND EXISTS (SELECT 1 FROM standing_duties
            WHERE id = ? AND lane = 'ops' AND employee_id IN (${SIMONE_MANAGED_SEATS}) AND last_outcome = ? AND last_outcome_at = ?)
          AND ${changeAllowed.sql}`,
        args: [...lease, id, paused ? "failed" : "ok", outcomeAt, ...changeAllowed.args],
      },
    });
    const version = saved ?? await env.DB.prepare(`SELECT v.version FROM standing_duties d
        JOIN duty_versions v ON v.duty_id = d.id
      WHERE d.id = ? AND d.removed_at IS NULL AND d.suspended = ? AND v.id = ?
        AND v.version = (SELECT MAX(version) FROM duty_versions WHERE duty_id = d.id)
        AND EXISTS (SELECT 1 FROM tasks WHERE ${liveRun})`).bind(id, Number(paused), operation, ...lease).first<number>("version");
    if (version === null) return { ok: false, code: refused } as const;
    return { ok: true, receipt: operation, duty: id, name: duty.name, state: paused ? "paused" : "scheduled", version } as const;
  }
  if (request.tool === "model_routing") {
    const args = typeof request.task === "string" && request.task.length <= 500 ? readJsonObject(request.task) : null;
    const employeeId = args?.employee;
    const kind = args?.kind;
    const choice = args?.model;
    if (typeof employeeId !== "string" || !isIntakeKind(kind) || kind === "research" ||
        jobClassOf({ intakeKind: kind }) !== SHORT ||
        (choice !== undefined && typeof choice !== "string") ||
        Object.keys(args ?? {}).some((key) => !["employee", "kind", "model"].includes(key))) {
      return { ok: false, code: "REVIEWED_DRAFT_SCOPE_REQUIRED" } as const;
    }
    const employeeName = await env.DB.prepare(`SELECT name FROM employees WHERE id = ? AND id IN (${SIMONE_MANAGED_SEATS})`)
      .bind(employeeId).first<string>("name");
    if (!employeeName) return { ok: false, code: "MANAGED_AGENT_REQUIRED" } as const;
    const candidates = await reviewedFreeDrafts(env.DB, kind);
    const key = simoneRoutePreference(employeeId, kind);
    if (choice === undefined) {
      return { ok: true, current: await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<string>("value") ?? "subscription",
        models: candidates.map(({ model, record }) => ({ id: model.id, name: model.display_name, outcomes: record.sentence })) } as const;
    }
    const match = candidates.find(({ model }) => model.id === choice);
    if (choice !== "subscription" && !match) return { ok: false, code: "FREE_MODEL_NOT_PROVEN" } as const;
    const line = match
      ? `Simone moved ${employeeName}'s reviewed ${kind} work to ${match.model.display_name} after ${match.record.succeeded} of ${match.record.runs} measured outputs passed.`
      : `Simone returned ${employeeName}'s reviewed ${kind} work to a subscription seat.`;
    const [written] = await env.DB.batch([
      env.DB.prepare(`INSERT INTO settings (key, value, updated_at)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE ${activeRun} AND json_extract(input, '$.steer_pending') IS NULL)
          AND EXISTS (SELECT 1 FROM employees WHERE id = ? AND id IN (${SIMONE_MANAGED_SEATS}))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE value <> excluded.value`)
        .bind(key, choice, now, ...lease, employeeId),
      env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail)
        SELECT ?, ?, ?, 'simone_route_changed', ? WHERE changes() > 0`)
        .bind(newId("tev"), request.id, now, JSON.stringify({ line })),
    ]);
    if (!written?.meta.changes) {
      const current = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?
        AND EXISTS (SELECT 1 FROM tasks WHERE ${activeRun} AND json_extract(input, '$.steer_pending') IS NULL)`)
        .bind(key, ...lease).first<string>("value");
      if (current !== choice) return { ok: false, code: "STALE_ROUTING_CHANGE" } as const;
    }
    return { ok: true, receipt: "model_routing", changed: Boolean(written?.meta.changes), selected: choice } as const;
  }
  if (request.tool === "operations") {
    // Page 0 is the summary: what is wrong, with ids, and the counts, in ONE call. Pages 1..N walk the
    // full list OPERATIONS_PAGE_ROWS at a time (28 Nov 2026: a 20-row pager spent 37 of her 100 calls
    // on a 727-row inventory before she acted, and the daily wake hit SIMONE_STEP_CAP).
    const page = request.task == null ? 0 : Number(request.task);
    if (!Number.isSafeInteger(page) || page < 0 || page >= 100) {
      return { ok: false, code: "OPERATIONS_PAGE_REQUIRED" } as const;
    }
    const report = await operatingReport(env.DB, now);
    if (!report) return { ok: false, code: "OPERATIONS_NOT_CHECKED_TODAY" } as const;
    const base = { ok: true, receipt: "operations", day: report.day, total: report.rows.length,
      issueCount: report.issues.length, proposal: report.proposal } as const;
    const pages = Math.ceil(report.rows.length / OPERATIONS_PAGE_ROWS);
    if (page === 0) {
      const attention = report.rows.filter(needsAttention);
      return { ...base, counts: { state: tally(report.rows, "state"), coverage: tally(report.rows, "coverage") },
        issues: report.issues.slice(0, OPERATIONS_SUMMARY_ISSUES),
        attention: attention.slice(0, OPERATIONS_ATTENTION_ROWS), attentionCount: attention.length,
        nextPage: pages ? 1 : null } as const;
    }
    const start = (page - 1) * OPERATIONS_PAGE_ROWS;
    return { ...base, rows: report.rows.slice(start, start + OPERATIONS_PAGE_ROWS),
      nextPage: page < pages ? page + 1 : null } as const;
  }
  if (Object.hasOwn(SIMONE_RECORD_READS, request.tool)) {
    const read = SIMONE_RECORD_READS[request.tool as keyof typeof SIMONE_RECORD_READS];
    const rows = typeof read === "string" ? (await env.DB.prepare(read).all()).results : await read(env.DB);
    if (sealedRun && request.tool === "team") {
      const listed = rows as { id: string }[];
      const facts = await dailyTaskFacts(env.DB, listed.map(({ id }) => id));
      return { ok: true, rows: listed.map((row) => {
        const fact = facts.get(row.id);
        return { ...row, title: fact?.title ?? "Task", ...(fact?.ref ? { ref: fact.ref } : {}) };
      }) } as const;
    }
    const hidden = sealedRun ? DAILY_HIDDEN_COLUMNS[request.tool] : undefined;
    if (hidden) {
      return { ok: true, rows: (rows as Record<string, unknown>[])
        .map((row) => ({ ...row, ...Object.fromEntries(hidden.map((column) => [column, null])) })) } as const;
    }
    return { ok: true, rows } as const;
  }
  if (request.tool === "team_task") {
    if (typeof request.task !== "string" || !request.task || request.task.length > 160) {
      return { ok: false, code: "TASK_REQUIRED" } as const;
    }
    const task = await env.DB.prepare(`SELECT t.id, t.title, t.status, t.attempts, e.name AS employee,
        t.error, t.started_at, t.finished_at, r.backend_id, r.status AS runner_status,
        r.claimed_at AS runner_claimed_at, r.finished_at AS runner_finished_at,
        c.repo, c.phase AS repo_phase, c.pr_url, c.checks_state, c.failure AS repo_failure,
        a.last_at AS stale_checked_at, a.task_id AS repair_task_id, repair.status AS repair_status
      FROM tasks t JOIN employees e ON e.id = t.employee_id
      LEFT JOIN backend_runs r ON r.id = (SELECT id FROM backend_runs WHERE task_id = t.id ORDER BY started_at DESC, id DESC LIMIT 1)
      LEFT JOIN repo_changes c ON c.task_id = t.id
      LEFT JOIN system_alarms a ON a.alarm_key = 'task:' || t.id AND a.status = 'open' AND t.status = 'running'
      LEFT JOIN tasks repair ON repair.id = a.task_id
      WHERE t.id = ? AND t.lane = 'ops' AND t.employee_id <> ?`)
      .bind(request.task, SIMONE).first<{ error: string | null; repo_failure: string | null }>();
    if (!task) return { ok: false, code: "TEAM_TASK_NOT_FOUND" } as const;
    const { results: events } = await env.DB.prepare(`SELECT ts, event FROM task_events
      WHERE task_id = ? ORDER BY ts DESC, id DESC LIMIT 10`).bind(request.task).all();
    if (containsCredential(JSON.stringify({ task, events }), env)) return { ok: false, code: "SECRET_OUTPUT" } as const;
    const fact = sealedRun ? (await dailyTaskFacts(env.DB, [request.task])).get(request.task) : undefined;
    const hide = sealedRun && !fact?.keepsError;
    return { ok: true, receipt: request.task, task: {
      ...task, ...(sealedRun ? { title: fact?.title ?? "Task", ...(fact?.ref ? { ref: fact.ref } : {}) } : {}),
      error: hide ? null : task.error?.slice(0, 600) ?? null,
      repo_failure: hide ? null : task.repo_failure?.slice(0, 600) ?? null,
    }, events } as const;
  }
  if (request.tool === "calendar_free_busy") {
    const args = typeof request.task === "string" && request.task.length <= 2000 ? readJsonObject(request.task) : null;
    const calendar = args?.calendar ?? DEFAULT_MAILBOX;
    const from = args?.from;
    const to = args?.to;
    const rawGuests = args?.guests;
    const rawTz = args?.timeZone;
    if (!args || Object.keys(args).some((key) => !["from", "to", "guests", "calendar", "timeZone"].includes(key)) ||
        typeof calendar !== "string" || !mailboxAllowed(calendar) ||
        typeof from !== "string" || !OFFSET_TIMESTAMP.test(from) ||
        typeof to !== "string" || !OFFSET_TIMESTAMP.test(to)) {
      return { ok: false, code: "CALENDAR_WINDOW_REQUIRED" } as const;
    }
    const start = Date.parse(from);
    const end = Date.parse(to);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 14 * 86_400_000) {
      return { ok: false, code: "CALENDAR_WINDOW_REQUIRED" } as const;
    }
    let guests: string[] = [];
    if (rawGuests !== undefined) {
      if (!Array.isArray(rawGuests) || rawGuests.length > 20 ||
          rawGuests.some((g) => typeof g !== "string" || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(g.trim()))) {
        return { ok: false, code: "CALENDAR_GUESTS_INVALID" } as const;
      }
      guests = rawGuests.map((g) => g.trim().toLowerCase());
    }
    let timeZone = OWNER_TZ;
    if (rawTz !== undefined) {
      if (typeof rawTz !== "string" || !rawTz.trim()) return { ok: false, code: "CALENDAR_TIMEZONE_INVALID" } as const;
      try {
        timeZone = new Intl.DateTimeFormat("en-US", { timeZone: rawTz.trim() }).resolvedOptions().timeZone;
      } catch {
        return { ok: false, code: "CALENDAR_TIMEZONE_INVALID" } as const;
      }
    }
    if (!await simoneAccountGate(env, calendar.toLowerCase(), "calendar", now)) return { ok: false, code: "GOOGLE_ACCOUNT_OFF" } as const;
    try {
      const result = await calendarFreeBusy(env, { mailbox: calendar.toLowerCase(), start, end, guests, timeZone });
      if (!result.ok) return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
      if (containsCredential(JSON.stringify(result), env)) return { ok: false, code: "SECRET_OUTPUT" } as const;
      return { ...result, receipt: "calendar_free_busy" } as const;
    } catch {
      return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
    }
  }
  if (request.tool === "calendar_busy" || request.tool === "calendar_agenda") {
    const args = typeof request.task === "string" && request.task.length <= 500 ? readJsonObject(request.task) : null;
    const calendar = args?.calendar ?? DEFAULT_MAILBOX;
    const from = args?.from;
    const to = args?.to;
    const window = calendarReadWindow(from, to);
    if (!args || (request.tool === "calendar_agenda" && Object.keys(args).some((key) => !["from", "to", "calendar"].includes(key))) ||
        typeof calendar !== "string" || !mailboxAllowed(calendar) || !window) {
      return { ok: false, code: "CALENDAR_WINDOW_REQUIRED" } as const;
    }
    const { start, end } = window;
    if (!await simoneAccountGate(env, calendar.toLowerCase(), "calendar", now)) return { ok: false, code: "GOOGLE_ACCOUNT_OFF" } as const;
    try {
      const result = request.tool === "calendar_agenda"
        ? await calendarAgenda(env, calendar.toLowerCase(), start, end, true, daily)
        : await clashes(env, calendar.toLowerCase(), start, end, daily);
      if (!result.ok) return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
      if (containsCredential(JSON.stringify(result), env)) return { ok: false, code: "SECRET_OUTPUT" } as const;
      return { ...result, receipt: request.tool } as const;
    } catch {
      return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
    }
  }
  if (request.tool === "block_calendar" || request.tool === "edit_calendar_block" || request.tool === "cancel_calendar_block") {
    const message: SimoneMessage = JSON.parse(active.input);
    const args = typeof request.task === "string" && request.task.length <= 2500 ? readJsonObject(request.task) : null;
    const editing = request.tool === "edit_calendar_block";
    const cancelling = request.tool === "cancel_calendar_block";
    const allowedFields = editing ? ["quote", "title", "from", "to", "newTitle", "minutes", "through", "calendar", "notify_guests"]
      : cancelling ? ["quote", "title", "from", "calendar", "notify_guests"]
      : ["quote", "title", "at", "minutes", "date", "through", "calendar"];
    const calendar = args?.calendar ?? DEFAULT_MAILBOX;
    const quote = args?.quote;
    const title = typeof args?.title === "string" ? args.title.trim() : "";
    const notifyGuests = args?.notify_guests;
    if (!args || Object.keys(args).some((key) => !allowedFields.includes(key)) ||
        (notifyGuests !== undefined && typeof notifyGuests !== "boolean") ||
        typeof quote !== "string" || quote.length < 8 || !message.body.includes(quote) ||
        !title || title.length > 120 || !quote.includes(title) ||
        typeof calendar !== "string" || !mailboxAllowed(calendar) ||
        (calendar !== DEFAULT_MAILBOX && !addressesIn(quote).includes(calendar.toLowerCase()))) {
      return { ok: false, code: "CALENDAR_BLOCK_NOT_AUTHORIZED" } as const;
    }
    if (message.source === "boss_inbound_mail") {
      const original = message.mail_id && await env.DB.prepare(`SELECT id FROM boss_inbound_mail
        WHERE id = ? AND task_id = ? AND authorised = 1 AND outcome = 'SIMONE_QUEUED'`)
        .bind(message.mail_id, request.id).first();
      if (!original) return { ok: false, code: "CALENDAR_BLOCK_NOT_AUTHORIZED" } as const;
    } else if (message.source !== "boss_page" && message.source !== "tell_simone") {
      return { ok: false, code: "CALENDAR_BLOCK_NOT_AUTHORIZED" } as const;
    }
    const mailbox = calendar.toLowerCase();
    if (!await simoneAccountGate(env, mailbox, "calendar", now)) return { ok: false, code: "GOOGLE_ACCOUNT_OFF" } as const;
    if (cancelling) {
      const { from } = args;
      const allDay = dateOnly(from);
      const start = typeof from === "string" ? Date.parse(from) : NaN;
      const valid = allDay ? from >= dayOf(active.created_at, OWNER_TZ)
        : typeof from === "string" && OFFSET_TIMESTAMP.test(from) && start > active.created_at;
      if (!valid) return { ok: false, code: "CALENDAR_BLOCK_TIME_REQUIRED" } as const;
      const key = `tev_calendar_cancel_${await sha256Hex(JSON.stringify([request.id, mailbox, title, allDay, start]))}`;
      try {
        const saved = await env.DB.prepare("SELECT detail FROM task_events WHERE id = ?").bind(key).first<string>("detail");
        const previous = saved ? JSON.parse(saved) as CalendarBlockVersion : null;
        const result = await cancelCalendarBlock(env, { mailbox, title, allDay, from: start, notifyGuests: notifyGuests as boolean | undefined }, previous, async (target) => {
          // Record the original provider version before deletion. A retry may have a new lease but keeps this target.
          const [, pinned] = await env.DB.batch<{ detail: string }>([
            env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail)
              SELECT ?, tasks.id, ?, 'calendar_cancel_target', ? FROM tasks WHERE ${activeRun} ON CONFLICT(id) DO NOTHING`)
              .bind(key, now, JSON.stringify(target), ...lease),
            env.DB.prepare(`SELECT task_events.detail FROM tasks JOIN task_events ON task_events.task_id = tasks.id
              WHERE task_events.id = ? AND ${activeRun}`).bind(key, ...lease),
          ]);
          return pinned?.results[0] ? JSON.parse(pinned.results[0].detail) as CalendarBlockVersion : null;
        });
        if (!result.ok) return result;
        return { ok: true, receipt: result.eventId, title, calendar: mailbox, state: "cancelled", notified_guests: result.notifiedGuests,
          ...(allDay ? { date: from } : { start }) } as const;
      } catch {
        return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
      }
    }
    if (editing) {
      const { from, to = from, newTitle = title, minutes, through } = args;
      if (typeof newTitle !== "string" || !newTitle.trim() || newTitle !== newTitle.trim() ||
          newTitle.length > 120 || !quote.includes(newTitle)) {
        return { ok: false, code: "CALENDAR_BLOCK_NOT_AUTHORIZED" } as const;
      }
      if (typeof from !== "string" || typeof to !== "string") return { ok: false, code: "CALENDAR_BLOCK_TIME_REQUIRED" } as const;
      const allDay = dateOnly(from);
      const oldStart = Date.parse(from);
      const newStart = Date.parse(to);
      let duration: number | undefined;
      if (allDay) {
        const today = dayOf(active.created_at, OWNER_TZ);
        if (!dateOnly(to) || from < today || to < today || minutes !== undefined ||
            (through !== undefined && (!dateOnly(through) || through < to))) {
          return { ok: false, code: "CALENDAR_BLOCK_TIME_REQUIRED" } as const;
        }
        if (typeof through === "string") duration = Date.parse(through) - newStart + 86_400_000;
      } else if (!OFFSET_TIMESTAMP.test(from) || !OFFSET_TIMESTAMP.test(to) || through !== undefined ||
          !(oldStart > active.created_at && newStart > active.created_at) ||
          (minutes !== undefined && (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440))) {
        return { ok: false, code: "CALENDAR_BLOCK_TIME_REQUIRED" } as const;
      } else if (typeof minutes === "number") {
        duration = minutes * 60_000;
      }
      if (oldStart === newStart && title === newTitle && duration === undefined) {
        return { ok: false, code: "CALENDAR_BLOCK_TIME_REQUIRED" } as const;
      }
      // Keep the key for timed edits so a retry after an update can recover its existing provider receipt.
      const key = allDay ? [request.id, mailbox, title, from, to, newTitle, through]
        : [request.id, mailbox, title, oldStart, newStart, newTitle, minutes];
      const requestKey = await sha256Hex(JSON.stringify(key));
      try {
        const result = await editCalendarBlock(env, { mailbox, title, allDay, from: oldStart, to: newStart, newTitle, duration, requestKey, notifyGuests: notifyGuests as boolean | undefined,
          mailWords: newTitle !== title && mailsWords(message, newTitle) });
        if (!result.ok) return { ok: false, code: result.code } as const;
        const time = allDay ? { date: to, through: dayOf(result.end, "UTC", -1) } : { start: newStart, end: result.end };
        return { ok: true, receipt: result.eventId, title: result.title, ...time, calendar: mailbox, notified_guests: result.notifiedGuests } as const;
      } catch {
        return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
      }
    }
    const period = newBlockPeriod(args, active.created_at);
    if (!period) return { ok: false, code: "CALENDAR_BLOCK_TIME_REQUIRED" } as const;
    const eventId = (await sha256Hex(JSON.stringify(["simone-calendar-block", request.id, mailbox, title, period.start, period.end]))).slice(0, 32);
    try {
      const result = await putOnCalendar(env, { mailbox, eventId, title, ...period, where: null, note: "",
        mailWords: mailsWords(message, title) });
      if (result.ok) {
        const time = period.allDay
          ? { date: period.start, through: dayOf(Date.parse(period.end), "UTC", -1) }
          : { start: period.start, end: period.end };
        return { ok: true, receipt: result.eventId, title, ...time, calendar: mailbox } as const;
      }
    } catch { /* A write or readback failure has no completion receipt. */ }
    return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
  }
  if (request.tool === "change_duty") {
    const message: SimoneMessage = JSON.parse(active.input);
    const args = typeof request.task === "string" && request.task.length <= 12_000 ? readJsonObject(request.task) : null;
    const quote = typeof args?.quote === "string" ? args.quote.trim() : "";
    const id = typeof args?.id === "string" ? args.id : "";
    if (message.source === "simone_daily" || !id || id.length > 160 || quote.length < 8 ||
        quote.length > 8000 || !message.body.includes(quote)) {
      return { ok: false, code: "DUTY_INSTRUCTION_REQUIRED" } as const;
    }
    const duty = await env.DB.prepare(`SELECT * FROM standing_duties WHERE id = ? AND removed_at IS NULL`)
      .bind(id).first<OwnedDuty>();
    if (!duty) return { ok: false, code: "DUTY_NOT_FOUND" } as const;

    const key = (await sha256Hex(JSON.stringify(["simone-duty", request.id, duty.id, quote]))).slice(0, 32);
    if (repoInstructions(duty, now)) {
      const saved = await appendDutyInstruction(env, duty, quote, `dv_${key}`, active.created_at, now);
      if (!saved) return { ok: false, code: "DUTY_EDIT_NOT_SAVED" } as const;
      return { ok: true, receipt: duty.id, state: "edited", name: duty.name, version: saved.version } as const;
    }

    const taskId = `tsk_${key}`;
    const filed = () => env.DB.prepare(`SELECT r.id, r.github_repo, t.status FROM repo_changes r JOIN tasks t ON t.id = r.task_id
      WHERE r.task_id = ? AND t.employee_id = 'emp_repo' AND t.envelope_id IS NOT NULL`)
      .bind(taskId).first<{ id: string; github_repo: string | null; status: string }>();
    let change = await filed();
    let dispatched = false;
    if (!change) {
      try {
        const admitted = await routeFixedDutyChange(env, duty, quote, {
          source: message.source === "boss_inbound_mail" ? message.source : "boss_page",
          mailId: message.mail_id, sender: message.from, taskId,
        });
        dispatched = admitted.queued;
      } catch (error) {
        change = await filed();
        if (!change && error instanceof AppError && error.status === 400) {
          return { ok: false, code: "DUTY_CHANGE_REFUSED", note: error.message } as const;
        }
        if (!change) throw error;
      }
      change ??= await filed();
    }
    if (!change) return { ok: false, code: "DUTY_CHANGE_NOT_FILED" } as const;
    if (change.status === "queued" && !dispatched) await env.TASKS.send({ taskId, lane: "ops" });
    return { ok: true, receipt: change.id, state: "handed_to_danielle", repo: change.github_repo } as const;
  }
  if (request.tool === "read_brain") {
    const slug = typeof request.task === "string" ? request.task.trim() : "";
    if (!slug || slug.length > 80) return { ok: false, code: "BRAIN_REQUIRED" } as const;
    try {
      const brain = await oneBrain(env, slug);
      // Read out loud on a phone anyone may be holding: the confidential spans stay out (spoken, 2 Jan 2027).
      return { ok: true, receipt: brain.slug, brain: spoken ? { ...brain, body_md: stripConfidential(brain.body_md) } : brain } as const;
    } catch {
      return { ok: false, code: "BRAIN_UNAVAILABLE" } as const;
    }
  }
  if (request.tool === "route_partner_campaign") {
    const message: SimoneMessage = JSON.parse(active.input);
    const words = typeof request.task === "string" ? request.task.trim() : "";
    const viaConsole = message.console === true;
    if (message.source !== "boss_inbound_mail" || !message.mail_id || !words || words.length > 60_000 ||
        !message.body.includes(words)) {
      return { ok: false, code: "CAMPAIGN_INSTRUCTION_REQUIRED" } as const;
    }
    const result = await campaignFromMail(env, {
      text: words, subject: viaConsole ? message.subject : "", mailId: message.mail_id, messageId: message.message_id ?? null, now, viaConsole,
    });
    if (!result) return { ok: false, code: "CAMPAIGN_INSTRUCTION_REQUIRED" } as const;
    if (result.outcome === "CAMPAIGN_REFUSED") return { ok: false, code: "CAMPAIGN_REFUSED", note: result.reply } as const;
    return { ok: true, receipt: result.campaignId ?? message.mail_id, outcome: result.outcome, note: result.reply } as const;
  }
  /*
   * HER "NOTE FOR NOELLE: <business>: …" (Noelle plan phase 4, 4 Dec 2026). Simone reads which business and
   * which words; code checks the words are in her own message, works out the playbook from the business map
   * and writes them verbatim and dated as that business's newest Sequoia's note (growth/playbookNotes.ts).
   * Saved whether Noelle is on or off. The receipt's note is the one line Simone's reply carries.
   */
  if (request.tool === "note_for_noelle") {
    const message: SimoneMessage = JSON.parse(active.input);
    const args = typeof request.task === "string" && request.task.length <= 12_000 ? readJsonObject(request.task) : null;
    const quote = typeof args?.quote === "string" ? args.quote.trim() : "";
    const business = typeof args?.business === "string" ? args.business.trim() : "";
    if (message.source !== "boss_inbound_mail" || !quote || !business || !message.body.includes(quote)) {
      return { ok: false, code: "OWNER_INSTRUCTION_REQUIRED" } as const;
    }
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const words = quote.replace(/^note\s+for\s+noelle\s*[:\-—–]\s*/i, "").replace(new RegExp(`^${esc(business)}\\s*[:\\-—–]\\s*`, "i"), "");
    try {
      const saved = await saveNote(env, { business, text: words, by: "Sequoia", via: "by email", seed: message.mail_id ?? request.id, now: active.created_at });
      return { ok: true, receipt: saved.revision ?? request.id, note: saved.where } as const;
    } catch (err) {
      if (err instanceof AppError && err.status < 500) return { ok: false, code: err.status === 404 ? "NO_SUCH_BUSINESS" : "NOTE_NOT_SAVED", note: err.message } as const;
      return { ok: false, code: "BRAIN_UNAVAILABLE", note: "The brain could not be written, so the note was not saved." } as const;
    }
  }
  if (request.tool === "edit_brain" || request.tool === "record_constraint" ||
      request.tool === "dismiss_match" || request.tool === "apply_morning_reply" ||
      request.tool === "direct_meeting_prep" || request.tool === "steer_thread" || request.tool === "time2read_access_code") {
    const message: SimoneMessage = JSON.parse(active.input);
    const args = typeof request.task === "string" && request.task.length <= 12_000 ? readJsonObject(request.task) : null;
    const quote = typeof args?.quote === "string" ? args.quote.trim() : "";
    if (message.source === "simone_daily" || !quote || !message.body.includes(quote)) {
      return { ok: false, code: "OWNER_INSTRUCTION_REQUIRED" } as const;
    }
    if (request.tool === "edit_brain") {
      const edit = await brainEditsFromMail(env, quote, message.mail_id ?? request.id, active.created_at);
      if (!edit) return { ok: false, code: "BRAIN_EDIT_REQUIRED" } as const;
      return { ok: true, receipt: request.id, note: edit.note } as const;
    }
    if (request.tool === "record_constraint") {
      if (quote.length < 6 || quote.length > 400) return { ok: false, code: "CONSTRAINT_LENGTH" } as const;
      const added = await recordConstraints(env, [quote], message.source, message.mail_id ?? null);
      return { ok: true, receipt: request.id, added } as const;
    }
    if (request.tool === "time2read_access_code") {
      const spec = accessCodeIn(quote);
      if (!spec || spec.op !== args?.action || spec.error ||
          (message.source === "boss_inbound_mail" && !message.mail_id)) {
        return { ok: false, code: "ACCESS_CODE_DETAILS_REQUIRED" } as const;
      }
      const command = await fileCommand(env, "access_code", request.id, message.mail_id ?? null, spec, now);
      const filed = await getCommand(env, command.id);
      const actual = filed && readJsonObject(filed.spec);
      if (actual?.op !== spec.op || actual.code !== spec.code || actual.trial_days !== spec.trial_days || actual.label !== spec.label) {
        return { ok: false, code: "ACCESS_CODE_ALREADY_FILED" } as const;
      }
      return { ok: true, receipt: command.id, state: filed?.state, code: spec.code } as const;
    }
    if (request.tool === "steer_thread") {
      const decision = args?.action;
      if ((decision !== "hold" && decision !== "resume" && decision !== "amend") ||
          message.source !== "boss_inbound_mail" || !message.mail_id || !message.from || !message.reply_chain?.length) {
        return { ok: false, code: "THREAD_INSTRUCTION_REQUIRED" } as const;
      }
      const result = await steerRound(env, {
        chain: message.reply_chain, owner: message.from, decision, own: quote, mailId: message.mail_id, now,
        // Simone's own reading: these words correct the work. Anything but a plain true keeps nothing.
        correction: args?.correction === true,
      });
      if (!result || result.outcome === "JOIN") return { ok: false, code: "THREAD_WORK_NOT_FOUND" } as const;
      return { ok: true, receipt: result.taskId, note: result.note, outcome: result.outcome } as const;
    }
    if (request.tool === "direct_meeting_prep") {
      const action = args?.action;
      const id = typeof args?.id === "string" ? args.id : "";
      if ((action !== "purpose" && action !== "personal") || !id || id.length > 160 || quote.length > 2000) {
        return { ok: false, code: "PREP_DIRECTION_REQUIRED" } as const;
      }
      const prep = await getCommand(env, id);
      const note = prep && await answerMeetingPrep(env, prep, action, quote, now, true);
      if (!note) return { ok: false, code: "PREP_NOT_WAITING" } as const;
      return { ok: true, receipt: id, note } as const;
    }
    if (request.tool === "apply_morning_reply") {
      const command = commandOf(quote);
      if ((command?.kind !== "public" && command?.kind !== "gate") || command.kind !== args?.kind || !message.mail_id) {
        return { ok: false, code: "MORNING_INSTRUCTION_REQUIRED" } as const;
      }
      const result = await morningReplyFromMail(env, {
        text: quote, refs: [], mailId: message.mail_id, now: active.created_at,
        read: { reply: null, answers: [], commands: [{ kind: command.kind, text: quote, n: null }] },
      });
      if (!result?.acted) return { ok: false, code: "MORNING_MESSAGE_REQUIRED" } as const;
      return { ok: true, receipt: request.id, note: result.note } as const;
    }
    const code = typeof args?.code === "string" ? args.code.toLowerCase() : "";
    if (!DISMISS_CODE_RE.test(code) || !quote.toLowerCase().includes(code)) {
      return { ok: false, code: "MATCH_CODE_REQUIRED" } as const;
    }
    const match = await tapByCode(env, code);
    if (!match) return { ok: false, code: "MATCH_NOT_FOUND" } as const;
    const result = await dismissMatch(env, match, message.mail_id ? "reply" : "owner_session", now);
    return { ok: true, receipt: code, ...result } as const;
  }
  if (request.tool === "read_personal_mail" || request.tool === "read_personal_drive") {
    const message: SimoneMessage = JSON.parse(active.input);
    const quote = typeof request.task === "string" ? request.task : "";
    const trustedScreen = message.source === "boss_page" || message.source === "tell_simone";
    const verifiedMail = message.source === "boss_inbound_mail" && message.mail_id &&
      await env.DB.prepare(`SELECT id FROM boss_inbound_mail
        WHERE id = ? AND task_id = ? AND authorised = 1 AND outcome = 'SIMONE_QUEUED'`)
        .bind(message.mail_id, request.id).first();
    if ((!trustedScreen && !verifiedMail) || quote.trim().length < 8 || quote.length > 2000 ||
        message.body.length > 12_000 || !message.body.includes(quote)) {
      return { ok: false, code: "PERSONAL_READ_INSTRUCTION_REQUIRED" } as const;
    }
    if (!await simoneAccountGate(env, env.BOSS_SIMONE_PERSONAL_GOOGLE_ACCOUNT?.toLowerCase() ?? null, request.tool === "read_personal_mail" ? "mail" : "drive", now)) {
      return { ok: false, code: "GOOGLE_ACCOUNT_OFF" } as const;
    }
    // Only the Mac holds the personal connector. Authorization itself is never a work receipt.
    return { ok: true, query: message.body } as const;
  }
  if (request.tool === "search_workspace_mail" || request.tool === "read_workspace_mail") {
    const value = typeof request.task === "string" ? request.task.trim() : "";
    const search = request.tool === "search_workspace_mail";
    if (!value || (search ? value.length > 300 : !/^[a-z0-9]{1,64}$/i.test(value))) {
      return { ok: false, code: "MAIL_QUERY_REQUIRED" } as const;
    }
    if (!await simoneAccountGate(env, OUTREACH_MAILBOX, "mail", now)) return { ok: false, code: "GOOGLE_ACCOUNT_OFF" } as const;
    const gmail = GmailSession.from(env);
    if (!gmail) return { ok: false, code: "WORKSPACE_MAIL_NOT_CONNECTED" } as const;
    try {
      if (search) return { ok: true, receipt: "workspace_mail_search", rows: await gmail.list(value, 15) } as const;
      const message = await gmail.read(value);
      return { ok: true, receipt: "workspace_mail_read", message: {
        id: message.id, threadId: message.threadId, date: message.internalDate,
        from: message.headers.from, to: message.headers.to, subject: message.headers.subject,
        body: message.body.slice(0, 20_000), ...(message.unopened ? { unopened: true } : {}),
      } } as const;
    } catch {
      return { ok: false, code: "WORKSPACE_MAIL_UNAVAILABLE" } as const;
    }
  }
  if (request.tool === "search_workspace_drive" || request.tool === "read_workspace_drive") {
    const args = typeof request.task === "string" && request.task.length <= 3000 ? readJsonObject(request.task) : null;
    const search = request.tool === "search_workspace_drive";
    const title = typeof args?.title === "string" ? args.title.trim() : "";
    const pageToken = args?.pageToken;
    const id = typeof args?.id === "string" ? args.id : "";
    if (search ? (!title || title.length > 150 || /[\x00-\x1f]/.test(title) ||
        (pageToken !== undefined && (typeof pageToken !== "string" || !pageToken || pageToken.length > 2048))) :
        !/^[a-zA-Z0-9_-]{10,150}$/.test(id)) {
      return { ok: false, code: "DRIVE_QUERY_REQUIRED" } as const;
    }
    if (!await simoneAccountGate(env, DEFAULT_MAILBOX, "drive", now)) return { ok: false, code: "GOOGLE_ACCOUNT_OFF" } as const;
    if (!env.GSC_SERVICE_ACCOUNT_JSON) return { ok: false, code: "WORKSPACE_DRIVE_NOT_CONNECTED" } as const;
    try {
      if (search) {
        const page = await searchWorkspaceDrive(env, title, typeof pageToken === "string" ? pageToken : undefined);
        if (!page.rows.length && (page.incompleteSearch || page.nextPageToken)) return { ok: true, ...page } as const;
        return { ok: true, receipt: "workspace_drive_search", ...page } as const;
      }
      const files = await readWorkspaceDriveFile(env, id);
      if (!files.read.length) return { ok: false, code: "WORKSPACE_DRIVE_UNREAD", unopened: files.unopened } as const;
      return { ok: true, receipt: "workspace_drive_read", files } as const;
    } catch {
      return { ok: false, code: "WORKSPACE_DRIVE_UNAVAILABLE" } as const;
    }
  }
  if (request.tool === "deal_parties") {
    const args = typeof request.task === "string" && request.task.length <= 500 ? readJsonObject(request.task) : null;
    const company = typeof args?.company === "string" ? args.company.trim() : "";
    const side = args?.side;
    if (!company || company.length > 160 || (side !== "buy" && side !== "sell")) {
      return { ok: false, code: "DEAL_QUERY_REQUIRED" } as const;
    }
    try {
      const match = await partiesAnswer(env, { company, side }, now);
      if (!match) return { ok: false, code: "DEAL_COMPANY_NOT_ON_GRID" } as const;
      return { ok: true, receipt: "deals_grid", ...match } as const;
    } catch {
      return { ok: false, code: "DEAL_GRID_UNAVAILABLE" } as const;
    }
  }
  if (request.tool === "test_ring") {
    const { capability } = JSON.parse(active.input) as SimoneMessage;
    if (source !== "capability_test" || !capability) return { ok: false, code: "TEST_RING_ONLY_FOR_CAPABILITY_TEST" } as const;
    const word = typeof request.task === "string" ? request.task.trim() : "";
    if (!/^[A-Za-z0-9-]{3,40}$/.test(word)) return { ok: false, code: "TEST_RING_WORD_REQUIRED" } as const;
    // One TEST mail per task: marked before the send, so two calls at once cannot both send.
    const marked = await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.capability.rung', ?)
      WHERE id = ? AND json_extract(input, '$.capability.rung') IS NULL`).bind(now, request.id).run();
    if (!marked.meta.changes) return { ok: false, code: "TEST_ALREADY_RUNG" } as const;
    const sent = await sendTestRing(env, capability.nonce, word);
    if (!sent.ok) {
      await env.DB.prepare(`UPDATE tasks SET input = json_remove(input, '$.capability.rung') WHERE id = ?`).bind(request.id).run();
      return { ok: false, code: "TEST_RING_NOT_SENT", why: sent.why } as const;
    }
    return { ok: true, receipt: sent.messageId } as const;
  }
  if (request.tool === "read_mail_material") {
    const message: SimoneMessage = JSON.parse(active.input);
    if (message.source === "capability_test" && message.capability) {
      try {
        const fixture = await env.VAULT.get(message.capability.fixture);
        if (!fixture || fixture.size > MAX_BODY_BYTES) return { ok: false, code: "MAIL_ARCHIVE_UNAVAILABLE" } as const;
        const material = await readEverything(env, await parseMail(await fixture.text()), message.body, { driveAllowed: false });
        return { ok: true, material } as const;
      } catch {
        return { ok: false, code: "MAIL_ARCHIVE_UNAVAILABLE" } as const;
      }
    }
    if (message.source !== "boss_inbound_mail" || !message.mail_id || !message.has_mail_material) {
      return { ok: false, code: "MAIL_MATERIAL_NOT_AVAILABLE" } as const;
    }
    const arrival = await env.DB.prepare(`SELECT object_key FROM boss_inbound_mail
      WHERE id = ? AND task_id = ? AND authorised = 1 AND outcome = 'SIMONE_QUEUED'`)
      .bind(message.mail_id, request.id).first<{ object_key: string | null }>();
    if (!arrival?.object_key) return { ok: false, code: "MAIL_ARCHIVE_UNAVAILABLE" } as const;
    try {
      const archive = await env.VAULT.get(arrival.object_key);
      if (!archive || archive.size > MAX_BODY_BYTES) return { ok: false, code: "MAIL_ARCHIVE_UNAVAILABLE" } as const;
      const driveAllowed = Boolean(await simoneAccountGate(env, DEFAULT_MAILBOX, "drive", now));
      const material = await readEverything(env, await parseMail(await archive.text()), message.body, { driveAllowed });
      // What was heard from audio is remembered on the task, so her reply says it was heard from a voice note (simone.ts replySimone).
      const unheard = material.unopened.filter((u) => u.audio).map(({ filename, reason }) => ({ filename, reason }));
      await env.DB.prepare(`UPDATE tasks SET input = json_set(json_remove(input, '$.voice_unheard'), '$.voice_heard', COALESCE(?, json_extract(input, '$.voice_heard'), 0), '$.voice_unheard', json(?)) WHERE id = ?`)
        .bind(material.heard.length || null, JSON.stringify(unheard), request.id).run();
      return { ok: true, material, ...(material.read.length || material.heard.length ? { receipt: message.mail_id } : {}) } as const;
    } catch {
      return { ok: false, code: "MAIL_ARCHIVE_UNAVAILABLE" } as const;
    }
  }
  if (request.tool === "update_book") {
    const args = typeof request.task === "string" && request.task.length <= 60_000 ? readJsonObject(request.task) : null;
    const message: SimoneMessage = JSON.parse(active.input);
    const text = typeof args?.text === "string" ? args.text.trim() : "";
    const verb = args?.verb;
    if (message.source !== "boss_inbound_mail" || !message.mail_id || !text || !message.body.includes(text) ||
        (verb !== "book" && verb !== "add" && verb !== "remove")) {
      return { ok: false, code: "BOOK_INSTRUCTION_REQUIRED" } as const;
    }
    const original = await env.DB.prepare(`SELECT id FROM boss_inbound_mail
      WHERE id = ? AND task_id = ? AND authorised = 1 AND outcome = 'SIMONE_QUEUED'`)
      .bind(message.mail_id, request.id).first();
    if (!original) return { ok: false, code: "BOOK_INSTRUCTION_REQUIRED" } as const;
    const existing = await env.DB.prepare(`SELECT id, version FROM capital_book WHERE mail_id = ? ORDER BY version LIMIT 1`)
      .bind(message.mail_id).first<{ id: string; version: number }>();
    if (existing) return { ok: true, receipt: existing.id, version: existing.version, changed: false, failed: false,
      note: `This message was filed as book version ${existing.version}.` } as const;
    const input = { text, mailId: message.mail_id, now };
    const result = verb === "book" ? await storeLiveBook(env, { ...input, explicit: true })
      : verb === "add" ? await amendLiveBook(env, input) : await removeFromLiveBook(env, input);
    if (result.failed) {
      await env.DB.prepare(`UPDATE boss_inbound_mail SET why = ? WHERE id = ? AND task_id = ? AND authorised = 1`)
        .bind(headline(result.note).slice(0, 1000), message.mail_id, request.id).run();
    }
    return { ok: true, receipt: result.bookId ?? "book_checked", ...result } as const;
  }
  if (request.tool === "stop_commitment") {
    const args = typeof request.task === "string" && request.task.length <= 1000 ? readJsonObject(request.task) : null;
    const message: SimoneMessage = JSON.parse(active.input);
    const quote = typeof args?.quote === "string" ? args.quote.trim() : "";
    if (message.source === "simone_daily" || !quote || quote.length > 500 || !message.body.includes(quote) ||
        typeof args?.id !== "string" || args.id.length > 160) {
      return { ok: false, code: "COMMITMENT_INSTRUCTION_REQUIRED" } as const;
    }
    if (message.source === "boss_inbound_mail") {
      const original = message.mail_id && await env.DB.prepare(`SELECT id FROM boss_inbound_mail
        WHERE id = ? AND task_id = ? AND authorised = 1 AND outcome = 'SIMONE_QUEUED'`)
        .bind(message.mail_id, request.id).first();
      if (!original) return { ok: false, code: "COMMITMENT_INSTRUCTION_REQUIRED" } as const;
    }
    const owned = await env.DB.prepare(`SELECT name, state, killed_reason FROM owned_deliverables
      WHERE id = ? AND employee_id = ?`).bind(args.id, SIMONE)
      .first<{ name: string; state: string; killed_reason: string | null }>();
    if (owned?.state === "killed" && owned.killed_reason === quote) {
      return { ok: true, receipt: args.id, name: owned.name, state: "killed" } as const;
    }
    if (owned?.state !== "open" && owned?.state !== "blocked") return { ok: false, code: "COMMITMENT_NOT_OPEN" } as const;
    const stopped = await stopDeliverable(env, {
      id: args.id, reason: quote, via: message.source === "boss_inbound_mail" ? "mail" : "screen",
      mailId: message.mail_id, now, ifState: owned.state,
    });
    if (!stopped) return { ok: false, code: "COMMITMENT_NOT_OPEN" } as const;
    return { ok: true, receipt: args.id, name: owned.name, state: "killed" } as const;
  }
  if (request.tool === "booking_channels" || request.tool === "queue_errand" || request.tool === "create_invite") {
    const message: SimoneMessage = JSON.parse(active.input);
    const original = message.source === "boss_inbound_mail" && message.mail_id
      ? await env.DB.prepare(`SELECT from_addr FROM boss_inbound_mail WHERE id = ? AND authorised = 1 AND dmarc_pass = 1
          AND task_id = ? AND outcome = 'SIMONE_QUEUED'`)
        .bind(message.mail_id, request.id).first<{ from_addr: string }>()
      : null;
    if (request.tool === "booking_channels") {
      if (!original) return { ok: false, code: "ERRAND_NOT_AUTHORIZED" } as const;
      const rows = await verifiedBookingChannels(env, original.from_addr, now);
      return { ok: true, rows } as const;
    }
    if (request.tool === "queue_errand") {
      const args = typeof request.task === "string" && request.task.length <= 3000 ? readJsonObject(request.task) : null;
      const quote = args?.quote;
      if (!original || typeof quote !== "string" || !quote.trim() || quote.length > 2000 || !message.body.includes(quote)) {
        return { ok: false, code: "ERRAND_NOT_AUTHORIZED" } as const;
      }
      const previous = args?.previous_booking;
      let recipient: string | null = null;
      let subject = args?.subject;
      let phrase = args?.request;
      if (previous !== undefined) {
        if (typeof previous !== "string" || !/^cmd_[a-z0-9_-]{1,155}$/.test(previous) ||
            Object.keys(args ?? {}).some((key) => !["quote", "previous_booking", "at", "party"].includes(key)) ||
            !quoteStands(message.body, quote, ["NEGATES", "REPORTS"])) {
          return { ok: false, code: "ERRAND_NOT_AUTHORIZED" } as const;
        }
        const at = typeof args?.at === "string" && OFFSET_TIMESTAMP.test(args.at) ? Date.parse(args.at) : NaN;
        const party = args?.party;
        if (!Number.isFinite(at) || at <= now || at >= now + 365 * 86_400_000 ||
            typeof party !== "number" || !Number.isSafeInteger(party) || party < 1 || party > 99) {
          return { ok: false, code: "ERRAND_DETAILS_NOT_ALLOWED" } as const;
        }
        const [channel] = await verifiedBookingChannels(env, original.from_addr, now, previous);
        if (!channel) return { ok: false, code: "ERRAND_CHANNEL_UNAVAILABLE" } as const;
        recipient = channel.recipient;
        subject = "Reservation request";
        phrase = `a reservation for ${party} ${party === 1 ? "person" : "people"} on ${bookingWhen(at)} Central time`;
      } else if (Object.keys(args ?? {}).some((key) => !["quote", "subject", "request"].includes(key))) {
        return { ok: false, code: "ERRAND_NOT_AUTHORIZED" } as const;
      }
      const to = freeErrandRecipient(original.from_addr, quote, recipient);
      if (!to) return { ok: false, code: "ERRAND_NOT_AUTHORIZED" } as const;
      if (typeof subject !== "string" || subject.length > 100 || typeof phrase !== "string" ||
          /[\r\n]/.test(subject + phrase) || errandProblems({ subject, request: phrase }).length ||
          !errandDateIn(phrase, active.created_at) ||
          containsCredential(`${subject}\n${phrase}`, env)) {
        return { ok: false, code: "ERRAND_DETAILS_NOT_ALLOWED" } as const;
      }
      const command = await fileCommand(env, "errand", request.id, message.mail_id!,
        { to, ask: quote, owner_email: original.from_addr, subject: subject.trim(), request: phrase.trim(), free_only: true,
          previous_booking: previous }, now, request.lease);
      const stored = await getCommand(env, command.id);
      if (!stored) return { ok: false, code: "STALE_SIMONE_RUN" } as const;
      return { ok: true, receipt: command.id, state: stored.state, venue: JSON.parse(stored.spec).to } as const;
    }
    const namedByOwner = original || message.source === "boss_page" || message.source === "tell_simone";
    if (!namedByOwner) return { ok: false, code: "INVITE_NOT_AUTHORIZED" } as const;
    const spec = inviteSpec(request.task, message.body);
    if (!spec || spec.start <= active.created_at) return { ok: false, code: "INVITE_DETAILS_MISSING" } as const;
    if (spec.calendar !== "personal" && !await simoneAccountGate(env, spec.calendar.toLowerCase(), "calendar", now)) {
      return { ok: false, code: "GOOGLE_ACCOUNT_OFF" } as const;
    }
    const command = await fileCommand(env, "invite", request.id, message.mail_id ?? null,
      mailsWords(message, spec.guest_name ?? spec.guest_email) ? { ...spec, mail_words: true } : spec, now);
    const stored = (await getCommand(env, command.id))!;
    if (stored.state === "cancelled") return { ok: false, code: "INVITE_CANCELLED" } as const;
    if (stored.state === "created") {
      const saved = JSON.parse(stored.spec);
      const result = JSON.parse(stored.result);
      return { ok: true, receipt: stored.id, state: stored.state, line: confirmLine({
        guestName: saved.guest_name, guestEmail: result.guest, start: saved.start,
        minutes: saved.minutes, tz: saved.tz, meet: result.meet, calendar: result.mailbox,
      }) } as const;
    }
    const claimed = await env.DB.prepare(`UPDATE boss_commands SET state = 'creating', updated_at = ?
      WHERE id = ? AND state NOT IN ('cancelled', 'created', 'expired')
        AND (state <> 'creating' OR updated_at <= ?) RETURNING id`)
      .bind(now, command.id, now - 5 * 60_000).first();
    if (!claimed) return { ok: false, code: stored.state === "expired" ? "INVITE_TIME_PASSED" : "INVITE_RUNNING" } as const;
    let line: string;
    try {
      line = await runInvite(env, stored, now);
    } catch {
      await env.DB.prepare(`UPDATE boss_commands SET state = 'failed' WHERE id = ? AND state = 'creating' AND updated_at = ?`)
        .bind(stored.id, now).run();
      return { ok: false, code: "CALENDAR_UNAVAILABLE" } as const;
    }
    const state = (await getCommand(env, command.id))?.state;
    if (state === "created" || state === "add_link") return { ok: true, receipt: command.id, state, line } as const;
    const code = state === "expired" ? "INVITE_TIME_PASSED" : state === "clash" ? "CALENDAR_CLASH" : "CALENDAR_UNAVAILABLE";
    return { ok: false, code, line } as const;
  }
  if (request.tool === "send_outreach") {
    const message: SimoneMessage = JSON.parse(active.input);
    if (!await ownerAskedForASend(env, message, request.id)) return { ok: false, code: "SEND_NOT_AUTHORIZED" } as const;
    const args = typeof request.task === "string" && request.task.length <= 6000 ? readJsonObject(request.task) : null;
    const mailId = message.source === "boss_inbound_mail" ? message.mail_id ?? null : null;
    return { ...await sendOutreach(env, { taskId: request.id, mailId, args, gate: (request.gate ?? null) as GateAnswer | null, ask: askedFor(message) }, now) };
  }
  if (request.tool === "publish_post") {
    const message: SimoneMessage = JSON.parse(active.input);
    if (!await ownerAskedForASend(env, message, request.id)) return { ok: false, code: "SEND_NOT_AUTHORIZED" } as const;
    const args = typeof request.task === "string" && request.task.length <= 6000 ? readJsonObject(request.task) : null;
    return { ...await publishPost(env, { args, gate: (request.gate ?? null) as PublishGate | null }, now) };
  }
  if (request.tool === "send_as_simone") {
    if (SEND_AS_SIMONE_RETIRED) {
      return { ok: false, code: "SEND_AS_SIMONE_RETIRED", reason: "send_as_simone skipped the send gates and is retired. Use send_outreach." } as const;
    }
    const message: SimoneMessage = JSON.parse(active.input);
    if (!await ownerAskedForASend(env, message, request.id)) return { ok: false, code: "SEND_NOT_AUTHORIZED" } as const;
    const args = typeof request.task === "string" && request.task.length <= 6000 ? readJsonObject(request.task) : null;
    const todayStart = startOfDay(now);
    const countRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM boss_commands WHERE kind = 'simone_send' AND created_at >= ?`)
      .bind(todayStart).first<{ n: number }>();
    const sentToday = Number(countRow?.n ?? 0);
    const validated = validateSimoneOwnSend(args, { sentToday, dailyCap: SIMONE_OWN_SEND_DAILY_CAP });
    if (!validated.ok) return { ok: false, code: validated.code, reason: validated.reason } as const;
    if (containsCredential(`${validated.subject}\n${validated.body}`, env)) {
      return { ok: false, code: "SECRET_OUTPUT" } as const;
    }
    // Names are filled only in what reaches her by another road; this tool refuses a placeholder for every address.
    if (hasPlaceholder(`${validated.subject}\n${validated.body}`)) {
      return { ok: false, code: "PLACEHOLDER_NOT_HERE" } as const;
    }
    const idHash = await sha256Hex(`simone_send:${request.id}:${validated.to}`);
    const cmdId = `cmd_${idHash.slice(0, 32)}`;
    const inserted = await env.DB.prepare(`INSERT INTO boss_commands (id, mail_id, kind, state, spec, created_at, updated_at)
      VALUES (?, ?, 'simone_send', 'sending', ?, ?, ?) ON CONFLICT(id) DO NOTHING RETURNING id`)
      .bind(cmdId, message.mail_id ?? null, JSON.stringify({ from: validated.from, reply_to: validated.replyTo, to: validated.to, subject: validated.subject }), now, now)
      .first<{ id: string }>();
    if (!inserted) return { ok: false, code: "DUPLICATE_RECIPIENT_IN_TASK" } as const;
    const sent = await sendAsSimoneCommand(env, {
      from: validated.from, to: validated.to, subject: validated.subject, text: validated.body, command_id: cmdId,
    }, now);
    if (!sent.ok) {
      return { ok: false, code: "MAIL_SEND_FAILED", reason: sent.why } as const;
    }
    const recipientName = typeof args?.recipient_name === "string" ? args.recipient_name : null;
    await recordAgentDecision(env.DB, simoneSendDecision({ to: validated.to, subject: validated.subject, taskId: request.id, recipientName }));
    return { ok: true, receipt: cmdId, message_id: sent.messageId, from: validated.from, to: validated.to } as const;
  }
  if (request.tool === "draft_for_her") {
    const message: SimoneMessage = JSON.parse(active.input);
    const args = typeof request.task === "string" && request.task.length <= 10000 ? readJsonObject(request.task) : null;
    const validated = validateDraftForHer(args);
    if (!validated.ok) return { ok: false, code: validated.code, reason: validated.reason } as const;
    // draft_for_her has no Gmail draft writer (wealth/gmailDraft.ts serves her deals drafts only), and boss_commands takes no such kind: say so instead of failing on the insert.
    if (validated.channel === "gmail_draft") {
      return { ok: false, code: "GMAIL_DRAFT_NOT_SET_UP", reason: "draft_for_her cannot make a Gmail draft. File it for her Send instead: leave out channel." } as const;
    }
    if (containsCredential(`${validated.subject}\n${validated.body}`, env)) {
      return { ok: false, code: "SECRET_OUTPUT" } as const;
    }
    if (await optedOut(env.DB, validated.to)) {
      return { ok: false, code: "RECIPIENT_SUPPRESSED", reason: "They asked not to be mailed, or their address bounced." } as const;
    }
    const purpose = typeof args?.purpose === "string" && args.purpose.trim()
      ? args.purpose.trim().slice(0, 500)
      : `an email with the subject "${validated.subject}"`;
    const idHash = await sha256Hex(`draft_for_her:${request.id}:${validated.to}:${validated.subject}`);
    const cmdId = `cmd_${idHash.slice(0, 32)}`;
    const filed = await env.DB.prepare(`INSERT INTO boss_commands (id, mail_id, kind, state, spec, result, created_at, updated_at)
      VALUES (?, ?, 'email', 'shown', ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
      .bind(
        cmdId, message.mail_id ?? null,
        JSON.stringify({ from_mailbox: validated.from, to: validated.to, recipient_name: validated.recipientName, channel: validated.channel, her_ask: askedFor(message), purpose }),
        JSON.stringify({ draft_subject: validated.subject, draft_text: validated.body, shown_at: now }),
        now, now,
      ).run();
    // Her Send lives on the card in her email: the one held-draft path mints the link the tap route reads.
    if (filed.meta.changes) await showHeldDraft(env, cmdId, "Simone drafted this for you.", now);
    return {
      ok: true, receipt: cmdId, state: "shown", channel: validated.channel,
      requires_tap: true,
    } as const;
  }
  if (request.tool === "route_search_alert") {
    const args = typeof request.task === "string" && request.task.length <= 4000 ? readJsonObject(request.task) : null;
    const alert = classifySearchAlert(args ?? {});
    if (!alert) return { ok: false, code: "NOT_A_SEARCH_ALERT" } as const;
    return { ok: true, route: routeSearchAlert(alert) } as const;
  }
  if (request.tool === "schedule_work") {
    const message: SimoneMessage = JSON.parse(active.input);
    const listing = typeof request.task === "string" && readJsonObject(request.task)?.op === "list";
    if (!listing && !await trustedRun(env, message, request.id, lease)) return { ok: false, code: "SCHEDULE_NOT_AUTHORIZED" } as const;
    return scheduleWork(env, request.task, {
      taskId: request.id,
      owner: message.source === "boss_page" || message.source === "tell_simone" || message.source === "boss_inbound_mail",
    }, now);
  }
  if (request.tool === "log_ask") {
    const args = typeof request.task === "string" && request.task.length <= 4000 ? readJsonObject(request.task) : null;
    if (!args) return { ok: false, code: "ASK_SUBJECT_REQUIRED" } as const;
    const res = await logAsk(env.DB, {
      subject: String(args.subject ?? ""),
      summary: String(args.summary ?? ""),
      next_chase_at: args.next_chase_at,
      kind: "ask",
      byVoice: spoken,
    }, now);
    if (!res.ok) return res;
    return { ok: true, receipt: res.ask.id, ask: res.ask } as const;
  }
  if (request.tool === "set_reminder") {
    const args = typeof request.task === "string" && request.task.length <= 4000 ? readJsonObject(request.task) : null;
    if (!args) return { ok: false, code: "REMIND_TIME_REQUIRED" } as const;
    const res = await setReminder(env.DB, {
      subject: String(args.subject ?? ""),
      summary: typeof args.summary === "string" ? args.summary : undefined,
      remind_at: args.remind_at,
      byVoice: spoken,
    }, now);
    if (!res.ok) return res;
    return { ok: true, receipt: res.ask.id, reminder: res.ask } as const;
  }
  if (request.tool === "list_open_asks") {
    const args = typeof request.task === "string" && request.task.length <= 500 ? readJsonObject(request.task) : null;
    const kind = args?.kind === "ask" || args?.kind === "reminder" ? args.kind : undefined;
    const rows = await listOpenAsks(env.DB, { kind, withVoice: spoken });
    return { ok: true, receipt: "list_open_asks", rows } as const;
  }
  if (request.tool === "complete_ask") {
    const args = typeof request.task === "string" && request.task.length <= 4000 ? readJsonObject(request.task) : null;
    if (!args || typeof args.id !== "string") return { ok: false, code: "ASK_ID_REQUIRED" } as const;
    const res = await completeAsk(env.DB, {
      id: args.id,
      proof: typeof args.proof === "string" ? args.proof : undefined,
      status: args.status === "cancelled" ? "cancelled" : "done",
    }, now);
    if (!res.ok) return res;
    // The words of an unconfirmed spoken note never come back to a run, not even as the echo of closing it.
    const { id, status, unconfirmed_voice } = res.ask;
    return { ok: true, receipt: id, ask: unconfirmed_voice ? { id, status } : res.ask } as const;
  }
  const cardVerb = isSimoneCardTool(request.tool);
  const addVerb = request.tool === "add_record";
  if (!cardVerb && !addVerb && request.tool !== "retry_team_task") return { ok: false, code: "TOOL_NOT_ALLOWED" } as const;
  if (!await trustedRun(env, JSON.parse(active.input), request.id, lease)) return { ok: false, code: "CARD_NOT_AUTHORIZED" } as const;
  if (cardVerb) {
    return { ...await simoneCardTool(env, request, { run: `${activeRun} AND json_extract(input, '$.steer_pending') IS NULL`, lease: [...lease] }, now) };
  }
  if (addVerb) {
    return { ...await addRecord(env, request, { run: `${activeRun} AND json_extract(input, '$.steer_pending') IS NULL`, lease: [...lease] }, now) };
  }
  if (typeof request.task !== "string" || !request.task || request.task.length > 160) return { ok: false, code: "TASK_REQUIRED" } as const;
  const failed = await env.DB.prepare(`SELECT attempts, error, finished_at FROM tasks WHERE id = ? AND status = 'failed'`)
    .bind(request.task).first<{ attempts: number; error: string | null; finished_at: number | null }>();
  if (!failed) return { ok: false, code: "TASK_NOT_RETRYABLE" } as const;
  const restarted = await restartRepoCard(env, request.task, { by: "Simone", reason: "retry_team_task", now,
    live: { sql: `${activeRun} AND json_extract(input, '$.steer_pending') IS NULL`, binds: [...lease] } });
  if (restarted) {
    if (restarted.ok) await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'requeued',?)`)
      .bind(newId("tev"), request.task, now, JSON.stringify({ by: "Simone", run: request.id, repo_resumed_at: restarted.phase })).run();
    return restarted;
  }
  // A person’s hold or a still-open runner needs its own workflow; a repo change was handled above.
  const changed = await env.DB.prepare(`UPDATE tasks SET status = 'queued', error = NULL, finished_at = NULL
    WHERE id = ? AND status = 'failed' AND lane = 'ops' AND employee_id <> ? AND risk = 'low' AND audience = 'internal'
      AND execution_assignment = 'AI_EXECUTE_WITH_NOTICE' AND intake_kind IN ('research','one_off') AND envelope_id IS NOT NULL
      AND attempts - COALESCE(json_extract(input, '$.agent_unrun'), 0) < 3 AND attempts = ? AND error IS ? AND finished_at IS ?
      AND (input IS NULL OR CASE WHEN json_valid(input)
        THEN NOT COALESCE(json_extract(input, '$.held_by_her'), 0) AND NOT COALESCE(json_extract(input, '$.taken_over'), 0)
        ELSE 0 END)
      AND NOT EXISTS (SELECT 1 FROM repo_changes WHERE task_id = tasks.id)
      AND NOT EXISTS (SELECT 1 FROM backend_runs WHERE task_id = tasks.id AND finished_at IS NULL)
    RETURNING id, lane`).bind(request.task, SIMONE, failed.attempts, failed.error, failed.finished_at).first<{ id: string; lane: string }>();
  if (!changed) return { ok: false, code: "TASK_NOT_RETRYABLE" } as const;
  try {
    await env.TASKS.send({ taskId: changed.id, lane: changed.lane });
  } catch {
    await env.DB.prepare(`UPDATE tasks SET status = 'failed', error = ?, finished_at = ?
      WHERE id = ? AND status = 'queued' AND attempts = ? AND error IS NULL AND finished_at IS NULL`)
      .bind(failed.error, failed.finished_at, changed.id, failed.attempts).run();
    return { ok: false, code: "QUEUE_UNAVAILABLE" } as const;
  }
  await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'requeued',?)`)
    .bind(newId("tev"), changed.id, now, JSON.stringify({ by: "Simone", run: request.id })).run();
  return { ok: true, receipt: changed.id } as const;
}
