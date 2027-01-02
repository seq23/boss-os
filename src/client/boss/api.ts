import type { SwitchFlip, SwitchView } from "@shared/boss/switches/model.mjs";
import type { PageRow } from "@shared/boss/switches/pages.mjs";
import type { BridgeBoard, BridgeCardView, BridgeTask, CardChoice } from "@shared/boss/agentBridgeScreens";
import { NEEDS_TAP_HINT, TAP_HEADER } from "@shared/boss/bridgeTap";
import {
  makePasskey, promptFailed, signTap, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from "./lib/passkeyCeremony";

/** What Off or On answers: the job's switch as read back now, who else still holds it, and what has no switch. */
export type SwitchTapped = { flip: SwitchFlip | undefined; still_held_by: string[]; cannot: string[] };
export type PagesTapped = { site: PageRow | undefined; still_held_by: string[]; engine: string | null };

export class ApiError extends Error {
  constructor(message: string, public hint?: string, public status?: number) {
    super(message);
  }
}

/** The rewrite wave the desk and the Inbox both print. ONE sentence, computed on the Worker. */
export interface RewriteProgress {
  total: number;
  rewriting: number;
  ready: number;
  failed: { candidate_name: string; why: string }[];
  items: {
    id: string; candidate_id: string; candidate_name: string; state: string; her_note: string;
    result_draft_id: string | null; written_by: string | null; failure: string | null; updated_at: number;
  }[];
  latest_batch: { id: string; reason: string; requested_count: number; created_at: number } | null;
  sentence: string | null;
}

export interface SimoneGoogleAccount {
  address: string;
  enabled: boolean;
  /** "mail": only its inbox waits for her sick-day email; "all": the whole account does. */
  restricted: "mail" | "all" | null;
  until: number | null;
  canDisconnect: boolean;
  disconnecting: boolean;
  /** When Google refused the saved sign-in for good (ms); null when it has not. */
  refusedAt: number | null;
}

export type VoiceAsk = { id: string; said: string; at: number; state: "waiting" | "working" | "answered" | "stopped"; reply: string | null };

/** A note or reminder taken from something said by voice, still open and not confirmed. */
export type VoiceNoted = { id: string; kind: "ask" | "reminder"; subject: string; summary: string; remind_at: number | null; created_at: number };

export interface SimoneMessageResult {
  status: string;
  reply: string | null;
}

export interface BrainSummary { slug: string; title: string; updated_at: number; updated_by: string | null; missing_count: number; stale: boolean; days_since: number }
export interface BrainFull extends BrainSummary { body_md: string; sections: { name: string; body: string }[] }
export interface BrainRevision { id: string; slug: string; body_md: string; changed_at: number; changed_by: string; note: string | null }
export interface GrowthPlanItem {
  id: string;
  week: string;
  business: string;
  label: string;
  is_focus: boolean;
  kind: "order" | "test" | "strategy";
  channel: string | null;
  engine: string | null;
  what: string;
  count: number;
  scheduled_day: string | null;
  meta: Record<string, unknown>;
  status: "planned" | "running" | "done" | "stopped" | "refused";
  status_why: string | null;
  owner_note: string | null;
  owner_at: number | null;
  created_at: number;
  updated_at: number;
}
export interface GrowthPlanResponse {
  week: string;
  weeks: string[];
  control: { state: string; redirect?: string; why?: string };
  items: GrowthPlanItem[];
  focusKeys: string[];
  autopilotKeys: string[];
  labels: Record<string, string>;
}
export interface ScoreRow { slug: string; business: string; metric: string | null; value: string | null; words: string; last_updated: string | null }

/**
 * A bridge write the server refuses for want of her passkey asks for it, then goes once more with the answer
 * attached: one prompt, on the same button she pressed. The tap is bound to this method, path and body, so it
 * cannot be spent on anything else. Every other refusal is thrown as it came.
 */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    return await send<T>(path, init);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 403 && err.hint === NEEDS_TAP_HINT)) throw err;
    const sent = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const tap = await passkeyTap({ method: init?.method ?? "GET", path: `/api${path.split("?")[0]}`, body: sent });
    return send<T>(path, { ...init, headers: { "content-type": "application/json", [TAP_HEADER]: tap } });
  }
}

/** One passkey prompt for exactly this write; the header value that carries it. */
async function passkeyTap(action: { method: string; path: string; body: unknown }): Promise<string> {
  const options = await send<PublicKeyCredentialRequestOptionsJSON>("/agent-bridge/owner/taps", post("", action));
  return signTap(options).catch(prompted);
}

/** A passkey prompt that did not finish, as the same kind of error every other refusal is. */
function prompted(error: unknown): never {
  const said = promptFailed(error);
  throw new ApiError(said.message, said.hint, 403);
}

export type PasskeyState = {
  passkeys: { created_at: number; last_used_at: number | null; synced: number; retired_at: number | null; notified_at: number | null }[];
  setup_code_saved: boolean;
};

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/boss${path}`, {
      headers: { "content-type": "application/json" },
      ...init,
    });
  } catch {
    throw new ApiError(
      "Boss OS could not be reached",
      "Check your connection. Nothing was sent, so nothing was changed.",
    );
  }

  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || json?.ok === false) {
    throw new ApiError(json?.error ?? `Request failed (${res.status})`, json?.hint, res.status);
  }
  return json.data as T;
}

/**
 * A GET whose answer MUST be a list, checked rather than asserted.
 *
 * `call<any[]>` is a claim about the server that TypeScript cannot verify — the value crosses the
 * wire as `any` and the cast is believed. When a route answers `{entries: [...]}` instead, the
 * mismatch surfaces later, inside a `.map()` during render, where React's only move is to unmount
 * the tree. The reader gets a white page.
 *
 * So the check happens at the seam, where it is still an ordinary rejected promise every screen
 * already handles with `<ErrorNotice>`: a wrong shape becomes a sentence naming the endpoint, and
 * the rest of the app keeps working. `key` is the field to unwrap for routes that legitimately
 * wrap their list in an envelope carrying a `total` or a `reason` alongside it.
 */
async function listOf<T = any>(path: string, key?: string): Promise<T[]> {
  const data = await call<any>(path);
  const value = key !== undefined && data && typeof data === "object" ? data[key] : data;
  if (!Array.isArray(value)) {
    throw new ApiError(
      `${path} did not answer with a list`,
      `It returned ${value === undefined ? "nothing" : typeof value}. The screen and the endpoint disagree about this response's shape; nothing was changed.`,
    );
  }
  return value as T[];
}

const post = (path: string, body?: unknown) =>
  ({ method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }) as RequestInit;

/**
 * A write that could not be sent is KEPT, not lost — Batch 7.
 *
 * Only a transport failure qualifies. A refusal, a validation error or any answer the server
 * actually gave is a real result and is thrown as one: queueing a rejected capture would build a
 * queue that can never drain and a badge that never clears.
 */
async function captureOffline<T>(
  attempt: () => Promise<T>,
  kind: import("./offline/outbox").OutboxKind,
  payload: Record<string, unknown>,
): Promise<T | { queued: true; id: string }> {
  try {
    return await attempt();
  } catch (err) {
    const unreachable = err instanceof ApiError && err.status === undefined;
    if (!unreachable) throw err;
    const { enqueue } = await import("./offline/outbox");
    const item = await enqueue(kind, payload);
    return { queued: true, id: item.recordId };
  }
}

export const api = {
  mail: (filter: { employee?: string; counterpart?: string; command?: string; thread?: string } = {}) => call<any>(`/mail?${new URLSearchParams(Object.entries(filter).filter(([, v]) => Boolean(v)))}`),
  mailItem: (id: string) => call<any>(`/mail/${encodeURIComponent(id)}`),
  admitSender: (id: string) => call<{ line: string }>(`/mail/${encodeURIComponent(id)}/admit`, post("")),
  command: (id: string) => call<any>(`/commands/${encodeURIComponent(id)}`),
  handleErrandSelf: (id: string) => call<{ line: string }>(`/commands/${encodeURIComponent(id)}/handle-self`, post("")),
  answerErrand: (id: string, action: string, words = "") => call<{ line: string }>(`/commands/${encodeURIComponent(id)}/answer`, post("", { action, words })),
  authState: () => call<{ unlocked: boolean }>("/auth/state"),
  /* Her passkey for Agent Bridge writes (routes/agentBridge.ts). A first one needs the setup code; another needs a tap. */
  passkeys: () => call<PasskeyState>("/agent-bridge/owner/passkeys"),
  passkeyOptions: (code?: string) =>
    call<PublicKeyCredentialCreationOptionsJSON>("/agent-bridge/owner/passkeys/options", post("", code ? { code } : {})),
  savePasskey: async (options: PublicKeyCredentialCreationOptionsJSON) => {
    const response = await makePasskey(options).catch(prompted);
    return call<{ mode: string; emailed: boolean }>("/agent-bridge/owner/passkeys", post("", { response }));
  },
  /**
   * Fire a standing duty now, outside its clock. The Worker route (`POST /api/duties/:id/run-now`) has existed since the briefing
   * prompt was rewritten and nothing on screen called it, so the only way to re-run a briefing was to wait for 06:00. The answer says
   * whether it was queued and, when it was not, why in a person's words (`note`).
   */
  /** The weekly briefing (routes/weeklyBriefing.ts): the newest issue, or the one filed under a Monday. */
  weeklyBriefing: (day?: string) =>
    call<{ issue: any | null; issues: { for_day: string; issue_no: number; status: string }[]; duty: { suspended: number; last_run_at: number | null; next_due_at: number | null; task_status: string | null; task_error: string | null } | null }>(`/weekly-briefing${day ? `?day=${encodeURIComponent(day)}` : ""}`),
  /** On and off (routes/switches.ts): every job's state as last read where it runs. */
  switches: () => call<SwitchView>("/switches"),
  /** Off and On for one job (routes/switches.ts). Off needs the confirm flag; the Worker takes the holder and the keys from its own tables, never from here. */
  switchOff: (id: string) => call<SwitchTapped>(`/switches/${encodeURIComponent(id)}/off`, post("", { confirm: true })),
  switchOn: (id: string) => call<SwitchTapped>(`/switches/${encodeURIComponent(id)}/on`, post("")),
  /** Pause and resume new pages on one of her sites; which jobs that means is the Worker's own list. */
  pagesOff: (domain: string) => call<PagesTapped>(`/switches/pages/${encodeURIComponent(domain)}/off`, post("", { confirm: true })),
  pagesOn: (domain: string) => call<PagesTapped>(`/switches/pages/${encodeURIComponent(domain)}/on`, post("")),
  /** The words before a stop: what stays on first, then what is switched off (routes/stopState.ts). */
  stopConfirm: () => call<{ keeps_search: boolean; everything: string; noelle: string }>("/stop-state/confirm"),
  runDutyNow: (id: string) =>
    call<{ fired: boolean; duty: string; reason?: string; note?: string; task_id?: string }>(`/duties/${id}/run-now`, post("")),
  unlock: (passcode: string) => call<{ unlocked: boolean }>("/auth/unlock", post("", { passcode })),
  lock: () => call("/auth/lock", post("")),
  // The validator matrix (1 Nov 2026): every validator × repo, read from the Mac on Sunday evenings.
  // Open Loops (1 Nov 2026): everything approved but not finished (routes/openLoops.ts).
  openLoops: () => call<{ loops: import("@shared/boss/openLoops/openLoops.mjs").Loop[]; waiting: number; names: Record<string, string>; today: string }>("/open-loops"),
  createOpenLoop: (body: Record<string, unknown>) => call<{ loop: any }>("/open-loops", post("", body)),
  pickFriday: (id: string, pick: boolean) => call<{ day: string; loop: any }>(`/open-loops/${encodeURIComponent(id)}/friday`, post("", { pick })),
  updateOpenLoop: (id: string, body: Record<string, unknown>) => call<{ loop: any }>(`/open-loops/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) }),
  // Updates (7 Nov 2026): the notices that need nothing from her (routes/taskNotices.ts /updates).
  updates: () => call<{ rows: import("@shared/boss/mail/noticeGate.mjs").UpdateRow[]; summary: import("@shared/boss/mail/noticeGate.mjs").UpdatesSummary; line: string | null; days: number; notes?: { count: number | null; line: string } }>("/task-notices/updates"),
  markUpdateRead: (id: string, read: boolean) => call<{ id: string; read_at: number | null }>(`/task-notices/${encodeURIComponent(id)}/read`, post("", { read })),
  closeOpenLoop: (id: string, reason: string) => call<{ closed: string }>(`/open-loops/${encodeURIComponent(id)}/close`, post("", { reason })),
  // Decided for you (28 Nov 2026): every consequential decision made for her (routes/decisions.ts).
  decidedForYou: () => call<{ decisions: import("@shared/boss/decisions/decisions.mjs").Decision[]; since: string; today: string }>("/decisions"),
  answerDecision: (id: string, body: { answer: "keep" | "change" | "undo"; text?: string }) =>
    call<{ decision: import("@shared/boss/decisions/decisions.mjs").Decision; brain?: string; loop_opened?: boolean }>(`/decisions/${encodeURIComponent(id)}/answer`, post("", body)),
  growthPage: () => call<any>("/growth/page"),
  growthPlan: (week?: string) => call<GrowthPlanResponse>(`/growth/plan${week ? `?week=${encodeURIComponent(week)}` : ""}`),
  updateGrowthPlanItem: (id: string, body: { status?: "stopped" | "planned"; owner_note?: string | null }) =>
    call<GrowthPlanItem>(`/growth/plan/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  setNoelleControl: (body: { state: "run" | "paused" | "stopped"; redirect?: string }) =>
    call<{ state: string; redirect?: string }>("/growth/noelle/control/set", post("", body)),
  // Noelle plan phase 4 (4 Dec 2026): the playbook cards, the Bets tab and her note box.
  growthPlaybooks: () => call<{ cards: import("@shared/boss/growth/cards.mjs").GrowthCard[]; lastPlaysEdit: { at: number; business: string; why: string } | null | "unread"; bets: { state: "live" | "unread"; why: string; columns: { key: string; label: string }[]; rows: Record<string, string>[] } }>("/growth/playbooks"),
  growthNote: (business: string, text: string) =>
    call<{ card: { key: string; label: string; brain: string }; day: string; already: boolean; where: string }>("/growth/notes", post("", { business, text })),
  scorecard: () => call<{ state: { at: number; week: string; rows: Record<string, any> } | null; strays: any[]; dailyChecks?: Record<string, { day: string; status: string; note: string }>; workerChecks?: { id: string; name: string; state: string; evidence: string }[] }>("/scorecard"),
  // What each service on the Accounts map costs (routes/serviceCosts.ts).
  serviceCosts: () => call<{ rows: import("@shared/boss/maps/serviceCosts.mjs").ServiceCost[] }>("/service-costs"),
  // The AI keys map's private half (routes/aiKeys.ts): last 4 characters and the newest quarterly check.
  aiKeys: () => call<{ check_id: string | null; checked_at: number | null; rows: import("@shared/boss/maps/aiKeys.mjs").KeyResult[]; mismatches: { name: string; why: string }[] }>("/ai-keys"),
  validators: () => call<{ matrix: import("@shared/boss/validators/matrix.mjs").Matrix | null; summary: string | null; flagged: string | null }>("/validators"),
  // Brains (31 Oct 2026): one document per business, read first by every employee.
  brains: () => call<{ brains: BrainSummary[] }>("/brains"),
  brain: (slug: string) => call<BrainFull>(`/brains/${encodeURIComponent(slug)}`),
  succession: () => call<{ markdown: string; built_at: string; bytes: number }>("/succession"),
  saveBrainSection: (slug: string, section: string, text: string) =>
    call<BrainFull>(`/brains/${encodeURIComponent(slug)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ section, text }) }),
  saveBrainBody: (slug: string, body_md: string) =>
    call<BrainFull>(`/brains/${encodeURIComponent(slug)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ body_md, note: "Page edited" }) }),
  brainRevisions: (slug: string) => call<{ revisions: BrainRevision[] }>(`/brains/${encodeURIComponent(slug)}/revisions`),
  scoreboard: () => call<{ rows: ScoreRow[] }>("/brains/scoreboard"),

  /**
   * One group of Today's blocks — the only way the screen reads the day now. The whole-day form
   * (`/today` with no `blocks=`) still exists for the cron; a screen must never use it, because on
   * the Free plan's 10 ms of CPU it is the request Cloudflare kills. The screen fires one of these per group, in parallel, and stitches
   * the answers back into canon §15's thirteen — see `TODAY_GROUPS` in the worker's today route for
   * why the day is not fetched whole.
   */
  todayBlocks: (blocks: readonly string[], date?: string) =>
    call<any>(`/today?blocks=${blocks.join(",")}${date ? `&date=${date}` : ""}`),
  days: () => call<any[]>("/today/days"),
  coachingState: () => call<any>("/today/coaching"),
  coachingConsent: (body: unknown) => call<any>("/today/coaching/consent", post("", body)),
  coachingTurn: (body: unknown) => call<any>("/today/coaching/turn", post("", body)),
  setDayMode: (body: unknown) => call<any>("/today/coaching/mode", post("", body)),
  todayGates: (date?: string) => call<any[]>(`/today/gates${date ? `?date=${date}` : ""}`),
  loops: (date?: string) => call<any[]>(`/today/loops${date ? `?date=${date}` : ""}`),
  openLoop: (body: Record<string, unknown>) =>
    captureOffline(() => call<any>("/today/loops", post("", body)), "open_loop", body),
  closeLoop: (id: string, action: "resolve" | "dismiss" | "defer", note?: string) =>
    call<any>(`/today/loops/${id}/${action}`, post("", { note })),
  morningGate: (body: unknown) => call<any>("/today/gates/morning", post("", body)),
  middayGate: (body: unknown) => call<any>("/today/gates/midday", post("", body)),
  nightGate: (body: unknown) => call<any>("/today/gates/night", post("", body)),
  runOfShowBlock: (key: string, body: unknown) => call<any>(`/today/run-of-show/${key}`, post("", body)),
  // Served rather than restated in the client: a screen that spelled the five floors itself would
  // be a second copy of her contract, free to drift from the one that scores the day.
  floors: () => call<any>("/today/floors"),
  // The new Today (31 Oct 2026): one list, its ticks, her gates. `practiceList` is the one source of
  // every "needs you" count on any screen.
  practiceList: () => call<any>("/practice/list"),
  practiceTick: (key: string, done = true) => call<any>("/practice/tick", post("", { key, done })),
  practiceOpened: () => call<any>("/practice/opened", post("", {})),
  // Today v4: "Still waiting on you" (✓ Send as is, ✎ Change it, dismiss), and the food row.
  waitingSend: (id: string) => call<any>(`/practice/waiting/${encodeURIComponent(id)}/send`, post("", {})),
  waitingChange: (id: string, words: string) => call<any>(`/practice/waiting/${encodeURIComponent(id)}/change`, post("", { words })),
  waitingDismiss: (id: string) => call<any>(`/practice/waiting/${encodeURIComponent(id)}/dismiss`, post("", {})),
  foodAnother: () => call<any>("/practice/food/another", post("", {})),
  foodWhere: (body: { home?: string; away?: string; until?: string }) =>
    call<any>("/practice/food/where", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  saveGate: (gate: string, items: unknown[], scope: "default" | "today" | "reset") =>
    call<any>(`/practice/gates/${gate}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ items, scope }) }),
  createGate: (body: { name: string; at_minute: number; checks: string[] }) => call<any>("/practice/custom-gates", post("", body)),
  /*
   * THE FIRST RECORD OF DOING IN BOSS OS. Until this existed, every "because" line under the
   * somatic lanes was a guess: the log held which movement was OFFERED and nothing held whether she
   * did it. One mark for the whole rotation, and it undoes.
   */
  markRotationDone: (done: boolean) => call<any>("/today/movement/done", post("", { done })),
  // The ancestor hour. `ts` is the day and time SHE names, never the moment of recording.
  recordAncestorHour: (body: unknown) => call<any>("/spirit/ancestors", post("", body)),
  // The end-of-month ancestral hour (owner, 31 Oct 2026): Today's card and its "Done ✓".
  ancestralHour: () => call<any>("/spirit/ancestral-hour"),

  status: () => call<any>("/system/status"),
  health: () => call<any>("/system/health"),
  diagnostics: (level?: string) => call<any>(`/system/diagnostics${level ? `?level=${level}` : ""}`),
  cost: (days = 30) => call<any>(`/system/cost?days=${days}`),
  usage: () => call<any[]>("/system/usage"),
  audit: () => call<any[]>("/system/audit"),
  settings: () => call<any[]>("/system/settings"),
  spendReconciliation: () => call<any>("/system/spend-reconciliation"),
  costModes: () => call<any[]>("/system/cost-modes"),
  setSetting: (key: string, value: string) =>
    call(`/system/settings/${key}`, { method: "PUT", body: JSON.stringify({ value }) }),
  /*
   * ── The spend lever. ──
   *
   * NOT A FOURTH BUDGET, and not a seventh cost mode. `src/worker/boss/router/spend.ts` is explicit
   * about both: the lever supplies the ALLOWANCE that a backend's sub-cap defers to, the lane
   * budget stays the outer authority, and the effective allowance is always the smallest of the
   * three — so no two numbers here can disagree. Cost mode is a different question entirely (which
   * model tiers are good enough), it never moves the lever, and the lever never moves it. They are
   * two controls on this screen for that reason and must never be merged into one list.
   *
   * THE POSITION AND THE FIGURE ARE TWO THINGS. `position` is FREE_ONLY | MODERATE | OPEN;
   * `moderate_micros` is MODERATE's allowance, which the owner sets and changes in place. Sending
   * the figure without a position is how she edits the number without moving the lever.
   */
  /*
   * ONE ANSWER TO "WHAT CAN THIS THING SPEND" — the lever, the cost mode, the plan and its reserve,
   * the lane budgets and every backend's ceiling, each figure carrying what KIND of figure it is.
   * Cost control had scattered into the Backends tab; this is what puts it back in one place.
   */
  costs: () => call<any>("/system/costs"),
  setPlan: (body: { tier?: string; reserve_pct?: number; capacity_micros?: number }) =>
    call<any>("/system/costs/plan", post("", body)),

  spendLever: () => call<any>("/system/spend-lever"),
  setSpendLever: (body: { position?: string; moderate_micros?: number }) =>
    call<any>("/system/spend-lever", post("", body)),

  deadLetters: () => call<any[]>("/system/dead-letters"),
  requeueDeadLetter: (id: string) => call(`/system/dead-letters/${id}/requeue`, post("")),
  dismissDeadLetter: (id: string) => call(`/system/dead-letters/${id}/dismiss`, post("")),

  /*
   * NOTICES ARE FETCHED SEPARATELY BECAUSE THEY ARE A DIFFERENT KIND OF THING.
   *
   * `approvals("pending")` returns only what needs an answer — the badge, the Today card and the
   * Inbox stat all count that and nothing else. A notice is something an employee told her; it goes
   * in its own section with one button that says what it does.
   */
  notices: () => call<any[]>("/approvals/notices"),
  approvals: (status = "pending") => call<any[]>(`/approvals?status=${status}`),
  approval: (id: string) => call<any>(`/approvals/${id}`),
  decide: (id: string, decision: string, note?: string, batchId?: string) =>
    call<{ approval: any; execution: { status: string; detail: any } | null; batch_id?: string | null }>(
      `/approvals/${id}/decide`, post("", { decision, note, batch_id: batchId }),
    ),
  /*
   * ONE REASON FOR MANY DOCKETS (Inbox overhaul, 19 Sep 2026). The batch carries the reason and
   * the count; each docket is still decided by its own `decide` call carrying the batch id, so the
   * record per item is a decision about that item and the screen can count as it goes.
   */
  openBatch: (decision: "rejected", reason: string, count: number) =>
    call<{ id: string; reason: string; requested_count: number }>("/approvals/batches", post("", { decision, reason, count })),
  batchItemFailed: (batchId: string, approvalId: string, error: string) =>
    call<any>(`/approvals/batches/${batchId}/failed`, post("", { approval_id: approvalId, error })),

  /*
   * Work that needs her judgement, with the work itself attached. The Inbox asks for these
   * alongside the pending dockets so a judgement docket can render the covers rather than a
   * sentence about the covers.
   */
  judgementPending: () => call<{ items: any[] }>("/judgement/pending"),

  /* The diary. Manual entry is the primary route: a service account can never read a personal
   * Google calendar, so some of her meetings will always be ones she typed. */
  /*
   * The three things she can do with an alert. `resolveAlert` deliberately RE-VERIFIES rather than
   * closing on her say-so, and answers with a verdict either way — a human asserting something is
   * done is the same claim TERMINAL_CHECKS exists to refuse, wearing different clothes.
   */
  refreshAlerts: () => call<any>("/today/alerts/refresh", post("")),
  /*
   * BOTH ARGUMENTS TRAVEL. An owned deliverable is re-verified by its own terminal check; every
   * other alert is re-tested by recomputing the surface and looking for its key. The screen passes
   * whichever it has, so no alert is left without a way to be asked again — which is what "Mark
   * resolved" rendering on none of her alerts actually meant.
   */
  resolveAlert: (args: { deliverableId?: string | null; key?: string | null }) =>
    call<{ closed: boolean; verdict: string }>("/today/alerts/resolve", post("", {
      deliverable_id: args.deliverableId ?? "",
      key: args.key ?? "",
    })),
  dismissAlert: (body: Record<string, unknown>) => call<any>("/today/alerts/dismiss", post("", body)),
  /*
   * A QUESTION IS ANSWERED WHERE IT IS ASKED. An `answer` is routed exactly as an emailed reply
   * would be — it closes the question and becomes work on the right desk; a `withdraw` records why
   * the question no longer needs one and opens nothing. A question typed into Boss OS had no email
   * to reply to, so until this the alert asked her to use a door that did not exist.
   */
  tellSimone: (text: string) => call<{ taskId: string }>("/intake/simone", post("", { text })),
  messageSimone: (text: string) => call<{ taskId: string }>("/simone/message", post("", { text })),
  simoneMessage: (id: string) => call<SimoneMessageResult>(`/simone/message/${encodeURIComponent(id)}`),
  voiceKeyStatus: () => call<{ on: boolean; madeAt: number | null }>("/simone/voice/key"),
  makeVoiceKey: () => call<{ key: string }>("/simone/voice/key", post("", {})),
  turnOffVoiceKey: () => call<{ on: boolean; madeAt: number | null }>("/simone/voice/key", { method: "DELETE" }),
  voiceAsks: () => listOf<VoiceAsk>("/simone/voice/asks", "asks"),
  voiceNoted: () => listOf<VoiceNoted>("/simone/voice/asks", "noted"),
  settleVoiceNote: (id: string, action: "confirm" | "close") =>
    call<{ state: "confirmed" | "closed"; changed: boolean }>(`/simone/voice/asks/${encodeURIComponent(id)}/${action}`, post("", {})),
  simoneAccounts: () => call<{ accounts: SimoneGoogleAccount[] }>("/simone/accounts"),
  connectSimoneAccount: () => call<{ url: string }>("/simone/accounts/connect", post("", {})),
  switchSimoneAccount: (address: string, enabled: boolean) =>
    call<{ accounts: SimoneGoogleAccount[] }>("/simone/accounts/switch", post("", { address, enabled })),
  disconnectSimoneAccount: (address: string) =>
    call<{ accounts: SimoneGoogleAccount[] }>("/simone/accounts/disconnect", post("", { address })),
  simoneStop: () => call<{ stopped: boolean; note?: string }>("/simone/stop"),
  setSimoneStop: (stopped: boolean) => call<{ stopped: boolean; note?: string }>("/simone/stop", post("", { stopped })),

  answerQuestion: (id: string, body: { answer?: string; withdraw?: string }) =>
    call<{ answered_at: number | null; opened_work: boolean; note: string }>(`/intake/questions/${encodeURIComponent(id)}/answer`, post("", body)),

  diary: () => call<any>("/diary"),
  addMeeting: (body: Record<string, unknown>) => call<any>("/diary", post("", body)),
  cancelMeeting: (id: string) => call<any>(`/diary/${id}/cancel`, post("")),

  employee: (id: string) => call<any>(`/employees/${id}`),
  /** Every seat with every duty — cadence, executor, last run, next run, last outcome. Team → Duties. */
  roster: () => call<any>("/employees/roster"),
  /** The World page and one office's health strip (21 Dec 2026). Read only. */
  world: () => call<any>("/world"),
  worldOffice: (id: string) => call<any>(`/world/office/${encodeURIComponent(id)}`),
  agentsMeasured: () => call<{ read_at: number; seats: any[] }>("/employees/measured"),

  // The Agent Bridge screens (design 17). Owner session only; the Worker writes every sentence they show.
  bridgeBoard: () => call<BridgeBoard>("/agent-bridge/owner/board"),
  bridgeTask: (id: string) => call<BridgeTask>(`/agent-bridge/owner/tasks/${encodeURIComponent(id)}`),
  bridgeCard: (approval: string) => call<BridgeCardView>(`/agent-bridge/owner/cards/${encodeURIComponent(approval)}`),
  bridgeTap: (approval: string, tap: { choice: CardChoice; hash: string; edit?: { title: string; brief: string; criteria: string } }) =>
    call<{ said: string }>(`/agent-bridge/owner/cards/${encodeURIComponent(approval)}`, post("", tap)),
  bridgeSwitch: (target: string, on: boolean) => call<unknown>("/agent-bridge/owner/switch", post("", { target, on })),
  bridgeKey: (agent: string) => call<{ id: string; token: string }>("/agent-bridge/owner/tokens", post("", { agent })),
  bridgeRemoveKey: (id: string) => call<unknown>(`/agent-bridge/owner/tokens/${encodeURIComponent(id)}`, { method: "DELETE" }),
  bridgeDotClient: () => call<{ client_id: string | null }>("/agent-bridge/owner/oauth-client"),
  bridgeSetDotClient: (redirect_uri: string) => call<{ client_id: string }>("/agent-bridge/owner/oauth-client", post("", { redirect_uri })),
  bridgeRemoveDotClient: () => call<unknown>("/agent-bridge/owner/oauth-client", { method: "DELETE" }),
  /**
   * THE DUTY LANE'S SCREEN DOOR. `preview: true` drafts without filing; without it the draft is
   * filed exactly as the mail door files it — a duty_drafts row and a duty_created card in the
   * Inbox whose Approve creates it. A phrase carrying "your call" creates at once.
   */
  /** H3b: her message on Noelle's page, a call on the same claim path as her email. */
  messageNoelle: (text: string) => call<{ task_id: string | null; line: string }>("/growth/noelle/message", post("", { text })),
  draftDuty: (body: { employee_id: string; phrase: string; preview?: boolean; overrides?: Record<string, unknown> }) =>
    call<any>("/employees/duties/draft", post("", body)),
  dutyDrafts: () => call<any>("/employees/duties/drafts"),
  /** Team → Duties as the operations view: what went out today, from the ledgers that exist. */
  operations: () => call<any>("/employees/operations"),
  sprawl: () => call<any>("/employees/review/sprawl"),
  /** Monique's outreach desk (9 Oct 2026): every business, the brakes, the two switches. */
  moniqueOutreach: () => call<any>("/outreach"),
  moniqueOutreachSettings: (body: { kill_switch?: "on" | "off"; sending?: "off" | "test_only" | "live" }) =>
    call<any>("/outreach/settings", post("", body)),
  moniqueOutreachBusiness: (key: string, body: { postal_address?: string; resume?: boolean; seat_holder_domain?: string }) =>
    call<any>(`/outreach/business/${key}`, { method: "PUT", body: JSON.stringify(body) }),
  moniqueOutreachTestSend: (business_key: string, step: number) => call<any>("/outreach/test-send", post("", { business_key, step })),
  moniqueOutreachTick: () => call<any>("/outreach/tick", post("")),
  moniqueOutreachReferrals: () => call<any>("/outreach/referrals"),
  reviewEmployee: (id: string, outcome: string, note?: string) =>
    call(`/employees/${id}/review`, post("", { outcome, note })),

  tasks: (status?: string) => call<any[]>(`/tasks${status ? `?status=${status}` : ""}`),
  task: (id: string) => call<any>(`/tasks/${id}`),
  classify: (body: unknown) => call<any>("/tasks/classify", post("", body)),
  createTask: (body: unknown) => call<any>("/tasks", post("", body)),
  requeueTask: (id: string) => call(`/tasks/${id}/requeue`, post("")),
  cancelTask: (id: string) => call(`/tasks/${id}/cancel`, post("")),

  templates: () => call<any[]>("/intake/templates"),
  workloads: () => call<any[]>("/intake/workloads"),
  assessments: () => call<any[]>("/intake/assessments"),
  assess: (body: unknown) => call<any>("/intake/assessments", post("", body)),
  proposals: () => call<any[]>("/intake/proposals"),

  models: () => call<any[]>("/models"),
  // Models for each job (Settings, 4 Nov 2026).
  jobPolicies: () => call<any>("/models/job-policies"),
  setJobPolicy: (job: string, body: unknown) => call<any>(`/models/job-policies/${job}`, { method: "PUT", body: JSON.stringify(body) }),
  routes: () => call<any[]>("/models/routes"),
  decisions: () => call<any[]>("/models/decisions"),
  benchmarks: () => call<any[]>("/models/benchmarks"),

  memory: (tier?: string) => call<any[]>(`/memory${tier ? `?tier=${tier}` : ""}`),
  memoryItem: (id: string) => call<any>(`/memory/${id}`),
  rules: () => call<any[]>("/memory/rules"),
  promotionEvents: () => call<any[]>("/memory/events"),
  sweep: () => call<{ promoted: number; proposed: number; skipped: number }>("/memory/sweep", post("")),
  capture: (body: unknown) => call<any>("/memory", post("", body)),
  promote: (id: string, to_tier: string, reason?: string) =>
    call<any>(`/memory/${id}/promote`, post("", { to_tier, reason })),
  archiveMemory: (id: string, reason?: string) => call(`/memory/${id}/archive`, post("", { reason })),
  retireMemory: (id: string, reason: string) => call<any>(`/memory/${id}/retire`, post("", { reason })),
  unretireMemory: (id: string, reason?: string) => call<any>(`/memory/${id}/unretire`, post("", { reason })),
  retiredMemory: () => call<any[]>("/memory?retired=only"),

  // Phase 15 — Knowledge OS surfaces
  surfaces: () => call<any[]>("/knowledge/surfaces"),
  surface: (key: string) => call<any>(`/knowledge/surfaces/${key}`),
  fileToSurface: (key: string, body: unknown) => call<any>(`/knowledge/surfaces/${key}/items`, post("", body)),
  unfileFromSurface: (key: string, itemId: string) =>
    call<any>(`/knowledge/surfaces/${key}/items/${itemId}/remove`, post("")),
  manual: () => call<any>("/knowledge/manual"),
  generateManual: () => call<any>("/knowledge/manual/generate", post("")),
  manualVersions: () => call<any[]>("/knowledge/manual/versions"),
  knowledgeExports: () => call<any[]>("/knowledge/exports"),
  exportKnowledge: (body: unknown) => call<any>("/knowledge/exports", post("", body)),
  verifyKnowledgeExport: (id: string) => call<any>(`/knowledge/exports/${id}/verify`),

  /*
   * ─── PHASE 13, RELATIONSHIP CAPITAL: NO CLIENT SURFACE, ON PURPOSE ─────────
   *
   * Every method that reached `/relationships/*` from this file is gone, because the screen that
   * called them is gone. Her verdict, 9 September 2026: "i dont like this people tab at all id
   * rather just scrap it. id rather monique just send me deliverables she suggests about people to
   * speak to (no codenames needed)".
   *
   * THE ENDPOINTS AND THE DATA BOTH REMAIN, and the subsystem is more used than it was, not less:
   *
   *   - `contacts-sync.mjs` still POSTs to `/relationships/sync` from her Mac, and that endpoint's
   *     refusal of an '@' or a '.' in a code name is untouched.
   *   - `people-worth-a-call.mjs` reads the same correspondence locally, where the real names are,
   *     and mails her a handful of recommendations every Monday.
   *   - Commitments still surface on Today as open loops, which is where she actually reads them.
   *
   * Leaving dead methods here would have been worse than deleting them: a client method nothing
   * calls is exactly the "exists but nothing invokes it" shape the reachability validator exists to
   * catch, and keeping them would have hidden a real ten-method regression behind a comment.
   */

  // Phase 14 — Investor OS and Wealth Command Center
  deals: () => call<any>("/investor/deals"),
  createDeal: (body: unknown) => call<any>("/investor/deals", post("", body)),
  updateDeal: (id: string, body: unknown) =>
    call<any>(`/investor/deals/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  focusDeal: (id: string) => call<any>(`/investor/deals/${id}/focus`, post("")),
  releaseDeal: (id: string) => call<any>(`/investor/deals/${id}/release`, post("")),
  theses: () => call<any[]>("/investor/theses"),
  createThesis: (body: unknown) => call<any>("/investor/theses", post("", body)),
  opportunities: () => call<any>("/investor/opportunities"),
  createOpportunity: (body: unknown) => call<any>("/investor/opportunities", post("", body)),
  lps: () => call<any>("/investor/lps"),
  // `decisions` above is the model router's decision log; this is the journal.
  decisionJournal: (status?: string) => call<any[]>(`/investor/decisions${status ? `?status=${status}` : ""}`),
  decision: (id: string) => call<any>(`/investor/decisions/${id}`),
  createDecision: (body: unknown) => call<any>("/investor/decisions", post("", body)),
  redTeam: (id: string, body: unknown) => call<any>(`/investor/decisions/${id}/red-team`, post("", body)),
  commitDecision: (id: string, body: unknown) => call<any>(`/investor/decisions/${id}/commit`, post("", body)),
  resolveDecision: (id: string, body: unknown) => call<any>(`/investor/decisions/${id}/resolve`, post("", body)),
  predictions: (status = "open") => call<any[]>(`/investor/predictions?status=${status}`),
  createPrediction: (body: unknown) => call<any>("/investor/predictions", post("", body)),
  resolvePrediction: (id: string, body: unknown) => call<any>(`/investor/predictions/${id}/resolve`, post("", body)),
  calibration: () => call<any>("/investor/calibration"),
  wealth: () => call<any>("/wealth"),
  entities: () => call<any[]>("/wealth/entities"),
  createEntity: (body: unknown) => call<any>("/wealth/entities", post("", body)),
  vehicles: () => call<any[]>("/wealth/vehicles"),
  createVehicle: (body: unknown) => call<any>("/wealth/vehicles", post("", body)),
  tracks: () => call<any>("/wealth/tracks"),
  createTrack: (body: unknown) => call<any>("/wealth/tracks", post("", body)),
  allocations: () => call<any[]>("/wealth/allocations"),
  allocate: (body: unknown) => call<any>("/wealth/allocations", post("", body)),

  /*
   * THE BUYER LIST HAD NO WAY IN UNTIL NOW. `/wealth/sourcing` and its status endpoint were written
   * with 0185, are filled three mornings a week by Camille's sweep, and no page called either — so
   * every one of the eleven candidates sat at `new` for ever and the only trace of them on any
   * screen was a count in the Wealth pillar. That is this repo's signature defect: a correct thing
   * nothing invokes. It also broke the ledger below, whose brokerage outcome signal is candidates
   * moving out of `new` — a number that could not change because nothing could change it.
   */
  sourcing: (status?: string) => call<any>(`/wealth/sourcing${status ? `?status=${status}` : ""}`),
  setSourcingStatus: (id: string, body: unknown) => call<any>(`/wealth/sourcing/${id}/status`, post("", body)),
  /*
   * THE RECOMMENDATION, WHICH IS WHAT SHE ASKED THE DESK TO BE. A handful of firms with the reason
   * each is on the list and the letter composed in full — not the catalogue, which is still behind
   * `sourcing` and is now the justification rather than the screen.
   */
  buyerRecommendations: () => call<any>("/wealth/recommendations"),
  draftRecommendation: (id: string, note?: string) =>
    call<any>(`/wealth/recommendations/${id}/draft`, post("", { note: note ?? null })),

  // The return-on-effort ledger, and the LP × buyer overlaps. Both are filled by jobs on her Mac.
  lineReturns: (period?: string) => call<any>(`/wealth/returns${period ? `?period=${period}` : ""}`),
  /*
   * The letters a reviewed buyer produced, and the one act only she can perform. `outreachSent` is
   * how a draft becomes a sent approach: nothing else in this system may claim it.
   */
  outreach: () => call<{ approved: any[]; awaiting: any[] }>("/wealth/outreach"),
  outreachSent: (id: string) => call<any>(`/wealth/outreach/${id}/sent`, post("")),
  /* Inbox overhaul, 19 Sep 2026: the letters she sent back, the redraft-all press, the Gmail draft
   * retry from the desk, and her position sizes typed as a list. */
  outreachSentBack: () => call<{ items: any[] }>("/wealth/outreach/sent-back"),
  redraftSentBack: () => call<RewriteProgress & { queued_now: number; requeued_now: number }>("/wealth/outreach/redraft-sent-back", post("")),
  /** "13 sent back with your note · rewriting now · 4 of 13 ready" — from real rows; polling this also drains the queue. */
  rewriteProgress: () => call<RewriteProgress>("/wealth/outreach/rewrites"),
  /** "Find firms that did X and draft the ask" — the scans her instructions started. Polling drains the queue. */
  /** Monique's reads of her personal LP search — the daily digest (kept by her word, 19 Sep 2026). */
  /** Research pages, newest first (state, title, summary, status, delivered_at). */
  researchPages: () => call<{ items: Array<{ id: string; state: string; title: string | null; summary: string | null; status: string | null; question: string | null; delivered_at: number | null }> }>("/research/pages"),
  firmScans: () => call<{ items: any[] }>("/research/firm-scans"),
  firmScan: (id: string) => call<any>(`/research/firm-scans/${id}`),
  startFirmScan: (instruction: string) => call<{ task_id: string; scan_id: string | null; find: string; ask: string; queued: boolean }>("/research/firm-scans", post("", { instruction })),
  gmailDraft: (outreachDraftId: string) => call<any>(`/wealth/outreach/${outreachDraftId}/gmail-draft`, post("")),
  setWorkingPositions: (text: string) =>
    call<{ positions_usd: number[]; largest_usd: number }>("/wealth/working-positions", { method: "PUT", body: JSON.stringify({ text }) }),
  crossmatches: () => call<any>("/wealth/crossmatches"),
  setCrossmatchStatus: (id: string, body: unknown) => call<any>(`/wealth/crossmatches/${id}/status`, post("", body)),

  // Phase 16 — Spirit OS
  spiritDay: (date?: string) => call<any>(`/spirit/day${date ? `?date=${date}` : ""}`),
  spiritMonth: (month?: string) => call<any>(`/spirit/month${month ? `?month=${month}` : ""}`),
  // Imani's week. Delivered since 0200; before that the duty ran every Sunday into nothing.
  practiceWeek: () => call<any>("/spirit/practice-week"),
  almanac: () => call<any>("/spirit/astro/almanac"),
  natal: () => call<any>("/spirit/astro/natal"),
  manifestations: (status?: string) => call<any>(`/spirit/manifestations${status ? `?status=${status}` : ""}`),
  manifestation: (id: string) => call<any>(`/spirit/manifestations/${id}`),
  createManifestation: (body: unknown) => call<any>("/spirit/manifestations", post("", body)),
  addEvidence: (id: string, body: unknown) => call<any>(`/spirit/manifestations/${id}/evidence`, post("", body)),
  markManifested: (id: string) => call<any>(`/spirit/manifestations/${id}/manifested`, post("")),
  releaseManifestation: (id: string, body: unknown) => call<any>(`/spirit/manifestations/${id}/release`, post("", body)),
  rituals: () => call<any[]>("/spirit/rituals"),
  createRitual: (body: unknown) => call<any>("/spirit/rituals", post("", body)),
  ritualDone: (id: string, body?: unknown) => call<any>(`/spirit/rituals/${id}/done`, post("", body ?? {})),
  dreams: () => call<any[]>("/spirit/dreams"),
  recordDream: (body: unknown) => call<any>("/spirit/dreams", post("", body)),
  contributions: () => call<any>("/spirit/contributions"),
  recordContribution: (body: unknown) => call<any>("/spirit/contributions", post("", body)),
  removeContribution: (id: string) =>
    call<any>(`/spirit/contributions/${id}`, { method: "DELETE" }),
  ancestors: (month?: string) => call<any>(`/spirit/ancestors${month ? `?month=${month}` : ""}`),
  recordAncestorEntry: (body: unknown) => call<any>("/spirit/ancestors", post("", body)),

  // Phase 17 — Prompt Intelligence
  lenses: () => call<any>("/prompt/lenses"),
  lens: (key: string) => call<any>(`/prompt/lenses/${key}`),
  povCards: () => call<any[]>("/prompt/pov-cards"),
  promptTriggers: () => call<any>("/prompt/triggers"),
  compilePacket: (body: unknown) => call<any>("/prompt/packets", post("", body)),
  previewPacket: (body: unknown) => call<any>("/prompt/preview", post("", body)),
  packets: () => call<any[]>("/prompt/packets"),
  packet: (id: string) => call<any>(`/prompt/packets/${id}`),
  promotePacket: (id: string, body: unknown) => call<any>(`/prompt/packets/${id}/promote`, post("", body)),
  promptLibrary: (status?: string) => call<any[]>(`/prompt/library${status ? `?status=${status}` : ""}`),
  usePrompt: (id: string) => call<any>(`/prompt/library/${id}/use`, post("")),

  // Phase 18 — Capability Intelligence
  capabilities: () => call<any[]>("/capability"),
  capability: (key: string) => call<any>(`/capability/${key}`),
  capabilityCoverage: () => call<any>("/capability/coverage"),
  capabilityTriggers: () => call<any>("/capability/triggers"),
  resolveCapability: (jobType: string) => call<any>(`/capability/resolve/${jobType}`),
  benchCapability: (body: unknown) => call<any>("/capability/bench", post("", body)),
  promoteBench: (id: string, body: unknown) => call<any>(`/capability/bench/${id}/promote`, post("", body)),
  discoveries: (status?: string) => call<any[]>(`/capability/discovery/all${status ? `?status=${status}` : ""}`),
  raiseDiscovery: (body: unknown) => call<any>("/capability/discovery", post("", body)),
  reviewDiscovery: (id: string, body: unknown) => call<any>(`/capability/discovery/${id}/review`, post("", body)),
  capabilityPatches: () => call<any[]>("/capability/patches/all"),
  proposePatch: (body: unknown) => call<any>("/capability/patches", post("", body)),
  runAfterAction: (body: unknown) => call<any>("/capability/reviews/run", post("", body)),

  // Phase 19 — the Operating Governance Layer
  modeCard: () => call<any>("/governance/mode-card"),
  governanceState: () => call<any>("/governance/state"),
  recordState: (body: unknown) => call<any>("/governance/state", post("", body)),
  clearState: () => call<any>("/governance/state/clear", post("")),
  decisionRights: () => call<any>("/governance/decision-rights"),
  complianceFlags: (status = "open") => call<any[]>(`/governance/flags?status=${status}`),
  runSentinel: () => call<any>("/governance/sentinel/run", post("")),
  resolveFlag: (id: string, action: "clear" | "accept", note?: string) =>
    call<any>(`/governance/flags/${id}/${action}`, post("", { note })),
  antiDependency: () => call<any>("/governance/anti-dependency"),
  playbooks: () => call<any>("/governance/playbooks"),
  firmNotices: () => call<any>("/governance/notices"),
  postFirmNotice: (body: unknown) => call<any>("/governance/notices", post("", body)),
  maintenance: () => call<any>("/governance/maintenance"),
  maintenanceDone: (key: string) => call<any>(`/governance/maintenance/${key}/done`, post("")),
  brandProfiles: () => call<any[]>("/governance/brand"),
  brandCheck: (body: unknown) => call<any>("/governance/brand/check", post("", body)),
  learningEntries: () => call<any[]>("/governance/learning"),
  recordLearning: (body: unknown) => call<any>("/governance/learning", post("", body)),

  // Phase 20 — the runtimes
  runtimeJobs: (runtime?: string) => call<any[]>(`/runtimes/jobs${runtime ? `?runtime=${runtime}` : ""}`),
  runtimeJob: (id: string) => call<any>(`/runtimes/jobs/${id}`),
  compilerSources: () => call<any>("/runtimes/compiler/sources"),
  compileDocument: (body: unknown) => call<any>("/runtimes/compiler/run", post("", body)),
  artifacts: () => call<any[]>("/runtimes/compiler/artifacts"),
  verifyArtifact: (id: string) => call<any>(`/runtimes/compiler/artifacts/${id}/verify`),
  artifactContent: (id: string) => call<any>(`/runtimes/compiler/artifacts/${id}/content`),
  runSeoAudit: (body: unknown) => call<any>("/runtimes/seo/run", post("", body)),
  seoAudits: () => call<any[]>("/runtimes/seo/audits"),
  seoDeferred: () => call<any>("/runtimes/seo/deferred"),

  // Phase 23 — the Emergency Sovereignty Package
  sovereignty: () => call<any>("/continuity"),
  sovereigntyPackages: () => call<any[]>("/continuity/packages"),
  buildSovereigntyPackage: (body?: unknown) => call<any>("/continuity/packages", post("", body ?? {})),
  verifySovereigntyPackage: (id: string) => call<any>(`/continuity/packages/${id}/verify`),
  runOfflineDrill: (body?: unknown) => call<any>("/continuity/drill", post("", body ?? {})),
  offlineDrills: () => call<any[]>("/continuity/drills"),
  runbook: () => call<any>("/continuity/runbook"),
  restoreChecklist: () => call<any>("/continuity/checklist"),

  /*
   * `/vault/entries` ANSWERS `{entries, total, reason?}`, NOT AN ARRAY — AND THIS LINE SAID `any[]`.
   *
   * That one word crashed the whole application. `Vault.tsx` stored the object in a state variable
   * typed `any[]`, `entries.length === 0` read `undefined === 0` and was false, and the next line
   * called `entries.map(...)` on an object. React unmounted the tree, and because nothing in this
   * app was a boundary the reader got a WHITE PAGE with no navigation — not a broken panel, the
   * entire product gone. Reproduced on 8 Sep 2026: `TypeError: n.map is not a function`.
   *
   * `any[]` is an assertion the compiler cannot check, because `call` returns whatever the server
   * sent. So the unwrap happens here, once, where the endpoint's real shape is known — and
   * `listOf` below turns any future disagreement of this kind into a sentence she can read rather
   * than a blank screen.
   */
  vaultEntries: () => listOf("/vault/entries", "entries"),
  snapshots: () => call<any[]>("/vault/snapshots"),
  restores: () => call<any[]>("/vault/restores"),
  takeSnapshot: () => call<any>("/vault/snapshots", post("", { label: "manual" })),
  verifySnapshot: (id: string) => call<any>(`/vault/snapshots/${id}/verify`),
  prunePreview: (keep?: number) =>
    call<any>(`/vault/prune-preview${keep === undefined ? "" : `?keep=${keep}`}`),
  pruneSnapshots: (keep?: number) => call<any>("/vault/prune", post("", { keep })),
  drill: () => call<any>("/vault/drill", post("")),
  restore: (body: unknown) => call<any>("/vault/restore", post("", body)),

  tradingOverview: () => call<any>("/trading/overview"),
  tradingAuthority: () => call<any>("/trading/authority"),
  setAuthority: (body: unknown) => call<any>("/trading/authority", { method: "PATCH", body: JSON.stringify(body) }),
  killSwitch: (engaged: boolean, reason?: string) =>
    call<any>("/trading/kill-switch", post("", { engaged, reason })),
  strategies: () => call<any[]>("/trading/strategies"),
  setStage: (id: string, stage: string) => call(`/trading/strategies/${id}/stage`, post("", { stage })),
  draftOrder: (body: unknown) => call<any>("/trading/orders", post("", body)),
  cancelOrder: (id: string, reason?: string) => call(`/trading/orders/${id}/cancel`, post("", { reason })),
  // ── AI Quant Fund (Phase 22). Read-only here except the three acts that are
  // themselves gated server-side: opening a rung, promoting a scorecard, and
  // probing a kill switch. ──
  quantLadder: () => call<any>("/quant/ladder"),
  quantSequence: () => call<any[]>("/quant/sequence"),
  advanceSequence: (week: string, action: string) => call<any>(`/quant/sequence/${week}/${action}`, post("")),
  quantDesks: () => call<any[]>("/quant/desks"),
  quantScorecards: () => call<any[]>("/quant/scorecards"),
  promoteScorecard: (id: string) => call<any>(`/quant/scorecards/${id}/promote`, post("")),
  quantRungs: () => call<any[]>("/quant/rungs"),
  openRung: (rung: string) => call<any>(`/quant/rungs/${rung}/open`, post("")),
  quantEngines: () => call<any[]>("/quant/engines"),
  probeKillSwitch: (id: string) => call<any>(`/quant/engines/${id}/kill-switch-probe`, post("")),
  quantNevers: () => call<any[]>("/quant/nevers"),
  quantValidation: () => call<any>("/quant/validation"),

  // ── Firm OS bridge (Phase 21). Every crossing is a proposal; nothing here executes. ──
  bridgeCategories: () => call<any>("/bridge/categories"),
  bridgeSeparation: () => call<any>("/bridge/separation"),
  handoffs: () => call<any[]>("/bridge/handoffs"),
  handoff: (id: string) => call<any>(`/bridge/handoffs/${id}`),
  proposeHandoff: (body: unknown) => call<any>("/bridge/handoffs", post("", body)),
  bridgeCheck: (direction: string, category: string) => call<any>(`/bridge/check/${direction}/${category}`),

  // ── The airlock, made legible (Batch 8) ──
  policyOverview: () => call<any>("/policy/overview"),
  policyFor: (entity: string, recordId?: string) =>
    call<any>(`/policy/for/${entity}${recordId ? `?record_id=${encodeURIComponent(recordId)}` : ""}`),
  tightenRecord: (body: unknown) => call<any>("/policy/tighten", post("", body)),

  // ── Sync: devices, conflicts, and the resolution of one (Batch 6) ──
  syncStatus: () => call<any>("/sync/status"),
  syncDevices: () => call<any>("/sync/devices"),
  syncConflicts: () => call<any>("/sync/conflicts"),
  resolveConflict: (id: string, body: unknown) => call<any>(`/sync/conflicts/${id}/resolve`, post("", body)),

  /*
   * ── Stage 3 — dispatch. Where work is launched, and watched. ──
   *
   * THE REGISTRY IS THE AUTHORITY, not this file. `execution_backends` carries each backend's
   * class, status, ceiling, what it may do and what it may NEVER do (migration
   * `0173_boss_execution_backends.sql`), and the screen renders those rows rather than a list
   * hard-coded here. A backend added to the table appears on the screen without a client change,
   * which is the whole reason it is a table.
   *
   * `candidates` BEFORE `dispatch`, ALWAYS. The launch screen asks the server which backends can
   * take a task and what each would cost, and shows the refusals alongside the offers — a backend
   * with no credential, one handed a task kind outside its allowed list, and one over its ceiling
   * are all deliberate refusals with a reason, not errors. Estimating in the client would mean
   * guessing at rules the server enforces, and a guess that disagrees with the enforcement is
   * worse than no estimate.
   *
   * CANCEL AND REQUEUE ACT ON THE TASK, not on the run. A run is the record of one attempt and is
   * immutable once it ends; the thing you stop or send again is the work. So the Watch screen uses
   * the task endpoints that already exist rather than inventing a second lifecycle beside them.
   */
  backends: () => call<any[]>("/backends"),
  backendCandidates: (body: unknown) => call<any>("/backends/candidates", post("", body)),
  dispatchToBackend: (body: unknown) => call<any>("/backends/dispatch", post("", body)),
  backendRuns: (status?: string) => call<any[]>(`/backends/runs${status ? `?status=${status}` : ""}`),
  backendRun: (id: string) => call<any>(`/backends/runs/${id}`),

  /*
   * ── Simone's publishing block. ──
   *
   * The state is READ here and WRITTEN by a job on her Mac, which is the shape of every piece of
   * work an agent cannot do: no credential reaches a Claude Code run, so the mailbox half executes
   * from launchd and posts a determination back. `setKdpTitleState` is the one thing the watcher
   * may never do — withdrawing a book, or marking one she published herself, is hers.
   */
  /*
   * The register of owned work — what each employee is on the hook for, and what is blocking it.
   * `setDeliverableState` is the only lever that closes a commitment without completing it, and it
   * refuses to be called with 'done': completion is granted by counting records, never declared.
   */
  deliverables: () => call<any>("/deliverables"),
  setDeliverableState: (id: string, body: unknown) => call<any>(`/deliverables/${encodeURIComponent(id)}`, post("", body)),

  kdp: () => call<any>("/kdp"),
  setKdpTitleState: (ref: string, body: unknown) => call<any>(`/kdp/titles/${encodeURIComponent(ref)}`, post("", body)),

  // ── Governance watch list — the sentinel's eleven items. ──
  watchList: () => call<any[]>("/governance/watch-list"),

  incidents: () => call<any[]>("/trading/incidents"),

  // ── Her jobs, 19 Sep 2026 — Job 3: the health of every grid property, per reader. ──
  propertyHealth: () => call<any>("/grid/health"),
  repoChanges: () => call<{ items: any[]; lane: any }>("/repo-changes"),
  // Combined boss fix: a stopped change answered on its own page (the link in Danielle's email).
  repoChangeRetry: (id: string, followUp: string) => call<{ id: string; phase: string }>(`/repo-changes/${encodeURIComponent(id)}/retry`, post("", { follow_up: followUp })),
  repoChangeDrop: (id: string) => call<{ id: string; dropped: boolean }>(`/repo-changes/${encodeURIComponent(id)}/drop`, post("")),

  // ── boss fix D: the Deals page grid, the holders Monique found, her two lists (23 Oct 2026). ──
  dealGrid: () => call<{ rows: any[]; archive?: any[]; counts?: { open: number; archived: number }; lookback_days: number; archive_days?: number; updated_at: number | null }>("/capital/deals"), // boss fix D
  dealMatches: () => call<{ matches: any[]; updated_at: number | null }>("/capital/matches"),
  dismissOlderMatches: () => call<{ dismissed: number }>("/capital/dismiss-older", post("", { confirmed: true })),
  dismissMatch: (code: string) => call<{ dismissed: boolean; company: string }>("/capital/dismiss", post("", { code })),
  dealHolders: () => call<{ holders: any[] }>("/capital/holders"), // boss fix D
  // boss fix L: the Deals page LP and Prospects tabs.
  lpReplies: () => call<{ rows: any[] }>("/lp/replies"), // boss fix L
  waitingOn: () => call<{ items: any[] }>("/waiting-on"), // Zora's register (26 Oct 2026)
  preseed: () => call<{ week: string | null; crossed: any[]; funded: any[]; compare: any }>("/capital/preseed"), // Monique's pre-seed watch
  prospects: () => call<{ rows: any[]; approved: any; pending: any }>("/lp/prospects"), // boss fix L
  prospectActivity: (since = 0) => call<any>(`/lp/prospects/activity?since=${since}`),
  // The morning email as sent (24 Oct 2026): Today's contract and every item's own screen.
  morningLatest: () => call<{ day: string; sent_at: number | null; payload: any } | null>("/morning/latest"),
  morningDay: (day: string) => call<{ day: string; sent_at: number | null; payload: any }>(`/morning/${encodeURIComponent(day)}`),
  commentDigests: () => call<{ digests: any[] }>("/comment-watch-items"),
  eightRaise: () => call<{ month: string; used: number; allowance: number; rows: any[] }>("/lp/eightraise"), // boss fix L

  // ── Builder U (23 Oct 2026, boards 7 + 8): Your team, one page per employee, the lists Monique keeps. ──
  teamCards: () => call<{ team: any[] }>("/duties/team"),
  allDuties: () => call<{ duties: any[] }>("/duties/all"),
  employeeDuties: (id: string) => call<{ employee: any; duties: any[]; removed: any[] }>(`/duties/employee/${encodeURIComponent(id)}`),
  editDuty: (id: string, body: { instructions?: string; schedule?: string; hour?: number; minute?: number }) =>
    call<{ duty_id: string; changed: string[]; version: number | null }>(`/duties/${encodeURIComponent(id)}/edit`, post("", body)),
  undoDuty: (id: string) => call<{ duty_id: string; restored_version: number; version: number }>(`/duties/${encodeURIComponent(id)}/undo`, post("")),
  pauseDuty: (id: string, paused: boolean) => call<{ duty_id: string; paused: boolean }>(`/duties/${encodeURIComponent(id)}/pause`, post("", { paused })),
  removeDuty: (id: string) => call<{ duty_id: string; removed: boolean }>(`/duties/${encodeURIComponent(id)}/remove`, post("", { confirm: true })),
  askDutyChange: (id: string, text: string) => call<{ sent_to: string; task_id: string | null; created: boolean }>(`/duties/${encodeURIComponent(id)}/ask-change`, post("", { text })),
  partyLists: () => call<{ same_firm: any[]; do_not_suggest: any[] }>("/capital/lists"),
  editPartyList: (list: "same_firm" | "do_not_suggest", action: "add" | "remove", who: string) =>
    call<{ done: string }>("/capital/lists", post("", { list, action, who })),
  featuredNameRules: () => call<{ rules: { name: string; rule: string }[] }>("/lp/prospects/names"),
  changeFeaturedNames: (text: string) => call<{ applied: any[]; rules: any[] }>("/lp/prospects/names", post("", { text })),
  proposeProspectEmail: (template: { subject: string; body: string; follow_up: string }, names: { name: string; why?: string }[]) =>
    call<any>("/lp/prospects/template", post("", { template, names })),
};
