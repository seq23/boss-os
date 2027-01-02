import { runEightraiseDaily } from "./lp/eightraiseSection";
import { runModelUsageWeekly } from "./router/modelLedger";
import { readCloudflareSpend } from "./router/cloudflareRead";
import { Hono } from "hono";
import type { Env, TaskMessage, Vars } from "./env";
import { waitingOn } from "./routes/waitingOn";
import { world } from "./routes/world";
import { requireSession, readSession, signIn, signOut, setSessionCookie, readDevice, setDeviceCookie, openedByHer, HERS_ONLY } from "./auth";
import { AppError, errorBody, ok } from "./lib/http";
import { logEvent } from "./lib/log";
import { approvals, runExpirySweep } from "./routes/approvals";
import { employees } from "./routes/employees";
import { tasks } from "./routes/tasks";
import { intake } from "./routes/intake";
import { models } from "./routes/models";
import { modelLedger, ledgerMachineRequest } from "./routes/modelLedger";
import { memory, runPromotionSweep } from "./routes/memory";
import { vault, takeSnapshot, pruneSnapshots } from "./routes/vault";
import {
  DAY_MS,
  maintenanceDue,
  maintenanceWindowOpensAt,
  snapshotDue,
} from "./cron/cadence";
import { trading } from "./routes/trading";
import { system } from "./routes/system";
import { today, assembleDayFlow, dayId, ensureDay } from "./routes/today";
import { practice } from "./routes/practice";
import { relationships } from "./routes/relationships";
import { knowledge } from "./routes/knowledge";
import { spirit } from "./routes/spirit";
import { kdp } from "./routes/kdp";
import { duties } from "./routes/duties";
import { credentials } from "./routes/credentials";
import { aiKeys } from "./routes/aiKeys";
import { serviceCosts } from "./routes/serviceCosts";
import { judgement } from "./routes/judgement";
import { lp } from "./routes/lp";
import { diaryRoutes } from "./routes/diary";
import { deliverables } from "./routes/deliverables";
import { succession } from "./routes/succession";
import { siteAudit } from "./routes/siteAudit";
import { capital } from "./routes/capital";
import { grid } from "./routes/grid";
import { prompt } from "./routes/prompt";
import { capability, runCapabilityCadence } from "./routes/capability";
import { governance } from "./routes/governance";
import { runtimes } from "./routes/runtimes";
import { bridge } from "./routes/bridge";
import { quant } from "./routes/quant";
import { continuity } from "./routes/continuity";
import { sync } from "./routes/sync";
import { policy } from "./routes/policy";
import { backends, spendLeverRoutes } from "./routes/backends";
import { runSentinel } from "./governance/sentinel";
import { investor } from "./routes/investor";
import { wealth } from "./routes/wealth";
import { research } from "./routes/research";
import { repoChanges } from "./routes/repoChanges";
import { taskNotices } from "./routes/taskNotices";
import { mailRefs } from "./intake/mailRefs";
import { mail } from "./mail/history";
import { commands } from "./commands/routes";
import { simone, SIMONE_MACHINE_PATHS } from "./routes/simone";
import { agentCloud, AGENT_CLOUD_MACHINE_PATHS, AGENT_CLOUD_PATH } from "./routes/agentCloud";
import { agentBridge, BRIDGE_DOOR } from "./routes/agentBridge";
import { tapGuard } from "./agentBridge/passkey";
import { agentBridgeOAuth, OAUTH_OPEN } from "./routes/agentBridgeOAuth";
import { simoneVoice, SIMONE_VOICE_PATH } from "./routes/simoneVoice";
import { agentActions, AGENT_ACTIONS_MACHINE_PATHS } from "./routes/agentActions";
import { simoneTech, TECH_DOOR_PATH } from "./agents/simoneTech";
import { service } from "./routes/service";
import { commentWatch, COMMENT_WATCH_PATH } from "./routes/commentWatch";
import { gridHealth } from "./routes/gridHealth";
import { outreach, partnerPage, unsubscribe } from "./routes/outreach";
import { referralMachineRequest } from "./outreach/referrals";
import { surfaceOverdueFollowUps } from "./relationships/follow_ups";
import { ensureAlmanac } from "./spirit/day";
import { handleTask, handleDeadLetter } from "./queue/consumer";
import { rollBudgetWindows } from "./router/budget";
import { materialiseDueDuties } from "./duties/materialise";
import { reapSilentRuns } from "./backends/reap";
import { newId } from "./lib/id";
import { lpTap } from "./routes/lpTap"; // boss fix L
import { hicksUpdateRoutes, runHicksUpdate } from "./clients/hicksUpdate";
import { govRoutes, runGovDigest, logGovFailure } from "./gov/run";
import { morning } from "./routes/morning";
import { searchWatch } from "./routes/searchWatch";
import { pnpOutreach } from "./routes/pnpOutreach";
import { t2rGroups } from "./routes/t2rGroups";
import { quality } from "./routes/quality";
import { brains } from "./routes/brains";
import { validators } from "./routes/validators";
import { scorecardRoutes } from "./routes/scorecard";
import { switchRoutes } from "./routes/switches";
import { stopStateRoutes } from "./routes/stopState";
import { growthRoutes, BACKLINK_ORDERS_PATH, isNoellePath } from "./routes/growth";
import { aiAnswerRoutes, AI_MISSES_PATH } from "./growth/aiAnswers";
import { openLoops, INTAKE_PATH as OPEN_LOOPS_INTAKE, runOpenLoopsDaily } from "./routes/openLoops";
import { decisions, runDecidedDaily } from "./routes/decisions";
import { weeklyBriefing } from "./routes/weeklyBriefing";
import { alarms } from "./routes/alarms";
import { agentLanes, AGENT_LANE_PATHS } from "./routes/agentLanes";
import { runBrainsCohesion } from "./brains/store";

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

app.onError(async (err, c) => {
  const { status, body } = errorBody(err);
  if (status >= 500) {
    await logEvent(c.env.DB, {
      level: "error", scope: "http", event: "unhandled_error",
      detail: { path: c.req.path, method: c.req.method, message: body.error },
    }).catch(() => {});
  }
  return c.json(body, status as 500);
});

// ─── Auth (ungated) ──────────────────────────────────────────────────────────
app.post("/api/auth/unlock", async (c) => {
  const body = await c.req.json<{ passcode?: unknown; jobKey?: unknown }>().catch(() => null);
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  // Guessing is counted per network and across all of them (auth.ts). Behind Cloudflare
  // this header is set by the edge, so no other forwarding header is read; without it
  // every caller shares one bucket, which is stricter rather than looser.
  const caller = c.req.header("cf-connecting-ip") ?? "unknown";
  const { token, device } = await signIn(
    c.env,
    { passcode: text(body?.passcode), jobKey: text(body?.jobKey), device: await readDevice(c, c.env) },
    caller,
  );
  setSessionCookie(c, token);
  if (device) await setDeviceCookie(c, c.env, device);
  return ok(c, { unlocked: true });
});

app.post("/api/auth/lock", async (c) => {
  await signOut(c, c.env);
  return ok(c, { unlocked: false });
});

app.get("/api/auth/state", async (c) => {
  const cookie = c.req.header("cookie") ?? "";
  const match = /boss_session=([^;]+)/.exec(cookie);
  // Goes through the same reader as the gate, so a session invalidated by a
  // secret rotation reports locked here too rather than showing a green light
  // in front of a door that no longer opens.
  return ok(c, { unlocked: Boolean(await readSession(c.env, match?.[1])) });
});

/** Liveness only. Deliberately ungated so an uptime check needs no passcode. */
app.get("/api/health", async (c) => {
  try {
    await c.env.DB.prepare(`SELECT 1`).first();
    return ok(c, { status: "ok", version: c.env.BOSS_OS_VERSION, now: Date.now() });
  } catch {
    return c.json({ ok: false, error: "The database is not reachable" }, 503);
  }
});

// ─── Everything below needs a session ────────────────────────────────────────
// Explicit skip list, so this stays correct no matter how routes get reordered.
/**
 * THE UNSUBSCRIBE LINK IN MONIQUE'S OUTREACH (CAN-SPAM). Ungated because the person clicking it has
 * no passcode; it can do one thing only — suppress the address its random token belongs to.
 */
app.route("/api/outreach/u", unsubscribe);
/** The partner one-pager linked from Monique's second email (routes/outreach.ts): ungated, read-only. */
app.route("/api/outreach/p", partnerPage);

app.use("/api/*", async (c, next) => {
  if (c.req.path.startsWith("/api/auth/") || c.req.path === "/api/health" || c.req.path.startsWith("/api/outreach/u/") || c.req.path.startsWith("/api/outreach/p/")) return next();
  // Open Loops' intake checks its own door (the machine token or a session): routes/openLoops.ts.
  if (c.req.path === OPEN_LOOPS_INTAKE && c.req.method === "POST") return next();
  // The Agent Bridge's door checks its own agent token (routes/agentBridge.ts): exact method and path only.
  if (BRIDGE_DOOR.has(`${c.req.method} ${c.req.path}`)) return next();
  // Dot's sign-in pages: the consent page checks her session and passcode itself, the token endpoint the client.
  if (OAUTH_OPEN.has(`${c.req.method} ${c.req.path}`)) return next();
  // Talk to Simone by voice: this one post checks its own write-only Siri key, and that key opens nothing else.
  if (c.req.path === SIMONE_VOICE_PATH && c.req.method === "POST") return next();
  // The search loop's read of AI answer misses checks the same machine token itself: growth/aiAnswers.ts.
  if (c.req.path === AI_MISSES_PATH && c.req.method === "GET") return next();
  // The backlink network's read of the Director's backlink orders: the same token, checked in routes/growth.ts.
  if (c.req.path === BACKLINK_ORDERS_PATH && c.req.method === "GET") return next();
  // Noelle's run on her Mac (context, done, notice, ledger, call): the same token, checked in routes/growth.ts.
  if (isNoellePath(c.req.path) || SIMONE_MACHINE_PATHS.has(c.req.path) || AGENT_ACTIONS_MACHINE_PATHS.has(c.req.path) || AGENT_CLOUD_MACHINE_PATHS.has(c.req.path)) return next();
  // The agents' lane state and turn lines (her Mac and the GitHub runner): the same token, checked in routes/agentLanes.ts.
  if (AGENT_LANE_PATHS.has(c.req.path)) return next();
  // West Peek OS's tech requests for Simone: the door checks its own caller for every method (agents/simoneTech.ts).
  if (c.req.path === TECH_DOOR_PATH) return next();
  // West Peek Network OS's Claude gate and spend: its token is checked against BOSS_LEDGER_TOKEN in routes/modelLedger.ts.
  if (ledgerMachineRequest(c.req.path, c.req.header("authorization"))) return next();
  // A product's site posting a partner sale or refund: its own key, checked in the route (outreach/referrals.ts).
  if (referralMachineRequest(c.req.method, c.req.path, c.req.header("authorization"))) return next();
  // `await`, not a bare return: a refusal handed back un-awaited is reported by workerd as an unhandled rejection before hono catches it, which fails the run under vitest 4 (the plugin).
  return await requireSession(c, next);
});

/*
 * Jobs sign in with the job key, and nothing a job holds may decide for her on the Agent Bridge. Every write
 * under /owner needs a session opened with the passcode, so a route added there later is refused by default.
 * A session with no mark (opened before this) is refused too.
 */
app.use("/api/agent-bridge/owner/*", async (c, next) => {
  const reads = c.req.method === "GET" || c.req.method === "HEAD";
  if (!reads && !openedByHer(c.get("session"))) {
    throw new AppError(403, HERS_ONLY.message, HERS_ONLY.hint);
  }
  await next();
});
// The passcode is not enough: a job or helper may hold it. A write that approves, mints or loosens needs a tap
// on her own device (agentBridge/passkey.ts). Allow on the sign-in page an outside app opens checks the tap in
// its own route (routes/agentBridgeOAuth.ts), after the origin and size checks.
app.use("/api/agent-bridge/owner/*", tapGuard);

app.route("/api/today", today);
app.route("/api/practice", practice);
app.route("/api/approvals", approvals);
app.route("/api/employees", employees);
app.route("/api/tasks", tasks);
app.route("/api/intake", intake);
app.route("/api/simone", simone);
app.route(AGENT_CLOUD_PATH, agentCloud);
app.route("/api/agent-bridge", agentBridge);
app.route("/api/agent-bridge", agentBridgeOAuth);
app.route(SIMONE_VOICE_PATH, simoneVoice);
app.route("/api/agent-actions", agentActions);
app.route("/api/models", models);
app.route("/api/model-ledger", modelLedger);
app.route(TECH_DOOR_PATH, simoneTech);
app.route("/api/memory", memory);
app.route("/api/relationships", relationships);
app.route("/api/knowledge", knowledge);
app.route("/api/spirit", spirit);
// Simone's publishing block. Written to by a launchd job on her Mac, read by the Publishing screen.
app.route("/api/kdp", kdp);
// The link between launchd on her Mac and the duty rows here. A local job reports the SCRIPT it ran
// and the duty is resolved from its own task_input.$.local_job, so there is no second list to drift.
app.route("/api/duties", duties);
app.route("/api/credentials", credentials);
// The AI keys map's private half: last 4 characters and the quarterly check (scripts/ops/ai-keys-check.mjs).
app.route("/api/ai-keys", aiKeys);
app.route("/api/service-costs", serviceCosts);
// Work that needs her judgement, with the work itself in the item. Approving is what resumes it.
app.route("/api/judgement", judgement);
// One link, every meeting agenda, newest first. A page rather than a client screen — her call:
// "i dont need a real page in boss OS that is stupid".
// Monique's LP reply digest. Dormant until Scooter grants the West Peek delegation; the credential
// prober is what wakes it, not a person remembering.
app.route("/api/lp", lp);
app.route("/api/pnp-outreach", pnpOutreach);
// Monique's Time-2-Read groups & institutions: the Mac job's desk (owner, 31 Oct 2026).
app.route("/api/t2r-groups", t2rGroups);
app.route("/api/quality", quality);
// The diary: what she has coming up, what she typed, and a link where a packet exists.
app.route("/api/diary", diaryRoutes);
app.route("/api/waiting-on", waitingOn);
app.route("/api/world", world);
// The register of owned work. The escalating half of it lands on Today; this is the list itself.
app.route("/api/deliverables", deliverables);
app.route("/api/succession", succession);
// Danielle's weekly Ahrefs run reports back here. A local job, because reading her mailbox and
// opening a PR in a working copy are both things a Worker cannot do.
app.route("/api/engineering", siteAudit);
// Her live book, so Monique's local buyer hunt reads the same inventory the intake filed.
app.route("/api/capital", capital);
app.route("/api/grid", grid);
app.route("/api/prompt", prompt);
app.route("/api/capability", capability);
app.route("/api/governance", governance);
app.route("/api/runtimes", runtimes);
app.route("/api/bridge", bridge);
app.route("/api/quant", quant);
app.route("/api/continuity", continuity);
app.route("/api/investor", investor);
app.route("/api/wealth", wealth);
app.route("/api/vault", vault);
app.route("/api/trading", trading);
app.route("/api/system", system);
app.route("/api/sync", sync);
app.route("/api/policy", policy);
app.route("/api/backends", backends);
app.route("/api/outreach", outreach);
/*
 * The spend lever, at the exact path the client is already written against.
 *
 * MOUNTED BELOW /api/system, AND THAT IS SAFE FOR A REASON WORTH STATING. This line used to claim
 * it was mounted above; it is not, and a comment that misdescribes route order is a trap — the next
 * reader reorders something on the strength of it.
 *
 * It works because `routes/system.ts` declares no top-level `:param`: every route there is a
 * literal (`/status`, `/health`, `/cost`, `/audit`…) or a param nested under one
 * (`/settings/:key`, `/dead-letters/:id/requeue`). So the system app simply does not match
 * `/spend-lever` and matching falls through to here. Verified against a running worker, not
 * reasoned about: GET /api/boss/system/spend-lever returns 200 with the lever state.
 *
 * ADD A TOP-LEVEL `/:something` TO routes/system.ts AND THIS BREAKS SILENTLY — the lever would
 * start 404ing through a route that looks unrelated. If that day comes, move this mount above
 * `/api/system` rather than debugging the lever.
 */
app.route("/api/system/spend-lever", spendLeverRoutes);

// === Her jobs ===
//
// Her report of 19 September 2026, ~13:00 CT — five jobs, one PR. Every route the PR adds mounts
// here, in one block, so the next reader finds them together rather than scattered among the
// chassis mounts above: the letter rewrite that answers her note (Job 1), the Capital tab scoped
// to her own business (Job 2), the grid health readers (Job 3), and the "find firms that did X and
// draft the ask" path (Job 5). Sub-paths that live on an existing mount (/api/wealth/…) are in that
// route file and named in this block's comment rather than mounted twice.
//
// Job 5 — "find firms that did X and draft the ask": the scans, their findings, and the desk's door.
app.route("/api/research", research);
app.route("/api/repo-changes", repoChanges);
/*
 * A finished ops task that could NOT do what she asked, waiting to be emailed.
 *
 * The Worker cannot send it — its only outbound mail is `message.reply()` on a live inbound event,
 * and a queue consumer has none. So the run writes the message down and `scripts/ops/task-notices.mjs`
 * drains this from her Mac through `notify.mjs`, the one module that holds the employee roster.
 * Its own mount rather than a sub-path of `/api/tasks`, which declares a top-level `/:id`.
 */
app.route("/api/task-notices", taskNotices);
// The job codes that left her email (0290): the Mac records the Message-ID of each send that carried one.
app.route("/api/mail-refs", mailRefs);
// Simone does it by email (25 Oct 2026): the Mac half of invites, lookups and drafts (commands/routes.ts).
app.route("/api/commands", commands);
app.route("/api/mail", mail);
// The service rules (docs/SERVICE_RULES.md): emailed keys, key waits, DNS and Drive waits her Mac clears.
app.route("/api/service", service);
// Monique's weekly comment digest and the instruction rows her reply writes; the Mac's `act` half reads only those.
app.route(COMMENT_WATCH_PATH, commentWatch);
// Job 1 — the rewrite that answers her note lives on the wealth mount:
//   GET  /api/wealth/outreach/rewrites          the progress both tabs print (and drains the queue)
//   POST /api/wealth/outreach/redraft-sent-back "Rewrite the N with my notes"
// Job 3 — the grid health readers: uptime and Search Console from the Worker, GitHub and
// Cloudflare posted from her Mac. `/api/grid` declares only `/`, `/examination` and `/tasks/:id/cleared`, so this is
// never shadowed by it.
app.route("/api/grid/health", gridHealth);
// boss fix L: the one-tap buttons in her morning email (Send as is / Skip / Approve). Under /api/auth/
// because a tap from her phone carries no session: the 144-bit token on the one row IS the authority,
// and a GET never acts (routes/lpTap.ts).
app.route("/api/auth/tap", lpTap); // boss fix L
// The morning email as sent (24 Oct 2026): every link in it opens its item; Today lists its decisions.
app.route("/api/morning", morning);
// The daily search watch pausing or giving back a site's page publishing (session only).
app.route("/api/search-watch", searchWatch);
// Brains (31 Oct 2026): one document per business, read first by every employee (routes/brains.ts).
app.route("/api/brains", brains);
// The validator matrix (1 Nov 2026): every validator × repo, posted by the Mac (routes/validators.ts).
app.route("/api/validators", validators);
// The Scorecard (1 Nov 2026): each initiative's state and history, posted by the Monday run (routes/scorecard.ts).
app.route("/api/scorecard", scorecardRoutes);
// On and off (23 Dec 2026): each job's state as read where it runs (routes/switches.ts).
app.route("/api/switches", switchRoutes);
// Did it stop? Each channel a stop covers, as read back since she asked (routes/stopState.ts).
app.route("/api/stop-state", stopStateRoutes);
// The Growth Director (21 Nov 2026): the scoreboard readings, decisions and page data (routes/growth.ts).
app.route("/api/growth", growthRoutes);
app.route("/api/growth", aiAnswerRoutes);
// Open Loops (1 Nov 2026): everything approved but not finished, chased each morning (routes/openLoops.ts).
app.route("/api/open-loops", openLoops);
// Decided for you (28 Nov 2026): every consequential decision made for her, with Keep / Change / Undo (routes/decisions.ts).
app.route("/api/decisions", decisions);
// The weekly briefing, read (21 Dec 2026): routes/weeklyBriefing.ts.
app.route("/api/weekly-briefing", weeklyBriefing);
// Kendra's alarms (5 Nov 2026): output floors, stuck tasks, owner emails that fail (routes/alarms.ts).
app.route("/api/alarms", alarms);
// Dead sign-ins and plan limits, shared by her Mac and GitHub (plan step p0-deadskip): routes/agentLanes.ts.
app.route("/api/agent-lanes", agentLanes);
// The Hicks quarterly website update: the notice the errand-reminders tick sends her, and its config.
app.route("/api/clients/hicks-update", hicksUpdateRoutes);
// Camille's Monday contracts and grants digest: the outbox the errand-reminders tick sends, lanes, bidder records.
app.route("/api/gov", govRoutes);
//
// === end Her jobs ===

app.all("/api/*", (c) => c.json({ ok: false, error: "No such endpoint" }, 404));

// The SPA and its assets are served by the ASSETS binding for everything else.
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));

/**
 * Nightly maintenance.
 *
 * Each step is independent and recorded: one failing step must not silently
 * cancel the rest, and "the cron ran" is not the same claim as "the cron
 * worked". `cron_runs` holds the per-step result so Diagnostics can show it.
 *
 * CALLED ON EVERY QUARTER-HOURLY TICK, AND GUARDED HERE RATHER THAN AT THE CALL SITE. The
 * Worker's `scheduled()` handler serves the chassis job runner too, which wants that tick; only
 * this function knows what "nightly" is supposed to mean for Boss OS. Putting the guard in the
 * handler would leave the exported function still able to run 96 times a day for the next caller
 * who reaches for it. See `cron/cadence.ts` for the measurements that prompted this.
 *
 * Returns what it decided, so the caller can log a skip as a skip instead of as silence.
 */
export async function runScheduled(env: Env, now = Date.now()): Promise<CronOutcome> {
  const lastRun = await env.DB
    .prepare(`SELECT started_at FROM cron_runs ORDER BY started_at DESC LIMIT 1`)
    .first<{ started_at: number }>();

  if (!maintenanceDue(now, lastRun?.started_at ?? null)) {
    return { ran: false, reason: "not_due", next_window_at: maintenanceWindowOpensAt(now + DAY_MS) };
  }

  const runId = newId("crn");
  const startedAt = now;
  await env.DB
    .prepare(`INSERT INTO cron_runs (id, started_at, status) VALUES (?,?,'running')`)
    .bind(runId, startedAt)
    .run();

  const steps: { name: string; status: string; ms: number; detail?: unknown; error?: string }[] = [];

  const step = async (name: string, fn: () => Promise<unknown>) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      steps.push({ name, status: "ok", ms: Date.now() - t0, detail });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      steps.push({ name, status: "failed", ms: Date.now() - t0, error: message });
      await logEvent(env.DB, {
        level: "error", scope: "cron", event: `${name}_failed`, detail: { message },
      }).catch(() => {});
    }
  };

  await step("roll_budgets", async () => ({ rolled: await rollBudgetWindows(env.DB) }));
  // The day exists whether or not anyone opened Today, so a day with no gates
  // is still a recorded day rather than a gap in the ledger.
  await step("roll_day", async () => {
    const day = await ensureDay(env.DB, dayId(Date.now()));
    const blocks = await assembleDayFlow(env, day);
    return { day: day.id, blocks: blocks.length, empty: blocks.filter((b) => b.is_empty).length };
  });
  // Canon §40. `roll_day` already surfaces what is due for the day it builds;
  // this step is recorded separately so "the follow-ups were swept" and "the
  // day was rebuilt" stay distinguishable in `cron_runs`.
  await step("surface_follow_ups", async () => {
    const now = Date.now();
    const day = await ensureDay(env.DB, dayId(now));
    return surfaceOverdueFollowUps(env.DB, day.id, now, now);
  });
  // The almanac is computed, so keeping twenty-four months ahead of the date is
  // arithmetic rather than a fetch. It runs nightly so the horizon never
  // quietly shortens to nothing.
  await step("roll_almanac", async () => ensureAlmanac(env.DB, Date.now()));
  // Canon puts the monthly capability scan and the quarterly review on Phase
  // 10's standing duties. That table is not in the surviving artifact, so the
  // cadence rides the nightly cron, which knows the date; the step is a no-op
  // on every day that is not the first of a month.
  await step("capability_cadence", () => runCapabilityCadence(env, Date.now()));
  // Canon §4. The sentinel reads the real tables and raises what is true.
  await step("compliance_sentinel", () => runSentinel(env));
  await step("expiry_sweep", () => runExpirySweep(env));
  await step("promotion_sweep", () => runPromotionSweep(env));
  /*
   * DAILY, AT THE END OF HER DAY, and skipped again when nothing of substance moved.
   *
   * The owner's instruction on 6 Sep 2026 was weekly - "i dont do enough on this system to snapshot
   * more than that" - and it did its job: the 96-a-day flood stopped. Her instruction on 13 Sep 2026
   * supersedes it: one per day, at the end of the day. A week of work is a week of work to lose.
   *
   * "END OF THE DAY" IS THE PART THAT NEEDED CARE, and it lives in `snapshotDue` rather than here:
   * a window anchored to 20:00 on her clock, so the copy is taken after the day's edits rather than
   * drifting into the middle of them. See `cron/cadence.ts`.
   *
   * `skipIfUnchanged` honours the reason behind the original instruction - on a quiet day the copy
   * is a duplicate of yesterday's, and a vault full of identical files makes the one restore that
   * matters harder to find, not easier. It is also what keeps ninety days of retention cheap.
   *
   * A skip is a recorded step with its reason, never an absent one. "No snapshot today because
   * nothing changed" and "no snapshot today" are different claims, and only the first is
   * trustworthy.
   */
  await step("snapshot", async () => {
    const last = await env.DB
      .prepare(`SELECT ts FROM vault_snapshots WHERE status = 'complete' ORDER BY ts DESC LIMIT 1`)
      .first<{ ts: number }>();
    if (!snapshotDue(now, last?.ts ?? null)) {
      return { skipped: true, reason: "not_due", last_at: last?.ts ?? null };
    }
    return takeSnapshot(env, "daily", { skipIfUnchanged: true, now });
  });
  // Retention runs after the snapshot, so a fresh copy is already in the vault before anything
  // old is considered for deletion. Never the other way round.
  await step("prune_snapshots", () => pruneSnapshots(env));

  const failed = steps.filter((s) => s.status === "failed").length;
  await env.DB
    .prepare(`UPDATE cron_runs SET finished_at = ?, status = ?, steps = ? WHERE id = ?`)
    .bind(
      Date.now(),
      failed === 0 ? "complete" : failed === steps.length ? "failed" : "partial",
      JSON.stringify(steps),
      runId,
    )
    .run();

  await logEvent(env.DB, {
    level: failed ? "warn" : "info", scope: "cron", event: "nightly_complete",
    durationMs: Date.now() - startedAt, detail: { steps, failed },
  });

  return { ran: true, run_id: runId, steps: steps.length, failed };
}

/**
 * Standing duties, on EVERY tick rather than inside the daily run.
 *
 * THE BUG THIS SHAPE AVOIDS, WHICH I WROTE AND CAUGHT BEFORE IT SHIPPED. Putting duty
 * materialisation inside `runScheduled` looks natural — it is maintenance, and maintenance runs
 * daily. But the daily run fires at 03:00 UTC, which is 21:00 or 22:00 the previous evening in
 * America/Chicago. Camille's report is due at 06:30 Chicago, so the 03:00 run would find it not yet
 * due, and the NEXT day's 03:00 run would find it due and fourteen hours stale. The report would
 * arrive a day late, every day, and the cause would look like the duty rather than the cadence it
 * was hung off.
 *
 * A duty may be due at any hour, so the thing that checks must run at every hour. It is cheap by
 * construction: two number comparisons per duty, and at most one row written.
 *
 * ITS OWN waitUntil AT THE CALL SITE, so a failure here cannot swallow the task drain or the daily
 * maintenance, and neither of them can swallow this.
 */
export async function runDuties(env: Env, now = Date.now()): Promise<void> {
  /*
   * THE REWRITES SHE IS OWED RIDE THE SAME TICK. A letter sent back with a note is queued work
   * whether or not anybody opens the app; the tick is the safety net for a rewrite queued while
   * the Worker was mid-deploy or cut off mid-run (`wealth/rewrite.ts` re-queues a stale one).
   */
  const { materialiseRewrites } = await import("./wealth/rewrite");
  await materialiseRewrites(env, now).catch(() => ({ queued: 0, requeued: 0 }));
  // The weekly brains check (Mondays, her clock, once a week) rides this hourly tick, not a cron of
  // its own. A failure is logged and never stops the duties below.
  await runBrainsCohesion(env, now).catch((err) => logEvent(env.DB, {
    level: "warn", scope: "cron", event: "brains_cohesion_failed", detail: { message: err instanceof Error ? err.message : String(err) },
  }).catch(() => {}));
  // Camille's Hicks quarterly update (first Monday of Feb/May/Aug/Nov, 08:00 Central) rides this tick.
  await runHicksUpdate(env, now).catch((err) => logEvent(env.DB, {
    level: "warn", scope: "cron", event: "hicks_update_failed", detail: { message: err instanceof Error ? err.message : String(err) },
  }).catch(() => {}));
  // Camille's contracts and grants digest (scan daily from 05:00, digest Mondays from 07:00 Central, Amber from the 15th).
  await runGovDigest(env, now).catch((err) => logGovFailure(env, err));
}

/**
 * THE DUTY CLOCK, ON THE FIVE-MINUTE TICK (27 Nov 2026, Camille's briefing late for the morning email).
 * It rode the hourly tick, so a duty due at 04:00 became a task at 04:00 but reached her Mac only when the
 * queue next drained, and a duty due at 05:55 waited 59 minutes merely to become a task. It now runs on
 * the five-minute tick, which also fires at :00, ONLY there: two ticks materialising the same duty at
 * the same instant would race on its clock. The rewrites, the brains check and Hicks stay hourly
 * (`runDuties` above).
 */
export async function runDutyClock(env: Env, now = Date.now()) {
  return materialiseDueDuties(env, now);
}

/**
 * EVERY TICK, LIKE THE DUTIES. A backend run a machine claimed and never reported is failed once
 * it has been silent for twice what it asked for — see `backends/reap.ts` for the run that read
 * `running` for two and a half days. Its own `waitUntil` at the call site, for the same reason the
 * duties have theirs.
 */
/**
 * MONIQUE'S OUTREACH, EVERY TICK (9 Oct 2026). Replies first, then the brakes, then sends inside
 * the cap and window, then a small slice of list building. Its own waitUntil at the call site.
 */
export async function runOutreach(env: Env, now = Date.now()) {
  const { runOutreachTick } = await import("./outreach/engine");
  return runOutreachTick(env, now);
}

/** Open Loops' daily chase: the morning section and the overdue repairs (routes/openLoops.ts). */
export async function runOpenLoops(env: Env, now = Date.now()) {
  return runOpenLoopsDaily(env, now);
}

/** Decided for you: once a day from 05:00 Central, the morning section (routes/decisions.ts). */
export async function runDecided(env: Env, now = Date.now()) {
  return runDecidedDaily(env, now);
}

/** Kendra's alarms, every tick: output floors, first-run checks, stale tasks (alarms/kendra.ts). */
export async function runKendra(env: Env, now = Date.now()) {
  const { runKendraChecks } = await import("./alarms/kendra");
  return runKendraChecks(env, now);
}

/** On and off: what each job's own home says, read hourly, read only (switches/read.ts). */
export async function runSwitchRead(env: Env, now = Date.now()) {
  const { readSwitches } = await import("./switches/read");
  return readSwitches(env, now);
}

/** The read back after a stop. It reads even while everything is stopped, and only reads (switches/stopRead.ts). */
export async function runStopRead(env: Env, now = Date.now()) {
  // First make the wants match what she asked and the duties match the wants (switches/flip.ts). Its failure is
  // logged and never stops the read back: the page keeps saying "on" until a read says otherwise.
  try {
    const { reconcileWants } = await import("./switches/flip");
    await reconcileWants(env, now);
  } catch (err) {
    console.error(`switch_wants_reconcile_failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  // TikTok switches that are not proven off yet, and videos Buffer's answer was lost for (growth/tiktokLoader.ts).
  try {
    const { tiktokTick } = await import("./growth/tiktokLoader");
    await tiktokTick(env, now);
  } catch (err) {
    console.error(`tiktok_tick_failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const { runStopRead: read } = await import("./switches/stopRead");
  return read(env, now);
}

export async function runReaper(env: Env, now = Date.now()) {
  return reapSilentRuns(env, now);
}

/** What the tick decided. A skip carries its reason so silence is never the only evidence. */
export type CronOutcome =
  | { ran: false; reason: "not_due"; next_window_at: number }
  | { ran: true; run_id: string; steps: number; failed: number };

/** Every route the app serves, for the test that tries the Siri key on each one. */
export const bossRoutes = () => app.routes;

/** Every mounted route, for the test that walks the owner writes. */
export const mountedRoutes = () => app.routes;

export default {
  fetch: app.fetch,

  async queue(batch: MessageBatch<TaskMessage>, env: Env): Promise<void> {
    // The dead-letter queue and the work queue share this handler; only the
    // queue name tells them apart.
    if (batch.queue.endsWith("-dlq")) {
      for (const message of batch.messages) {
        try {
          await handleDeadLetter(env, message.body);
          message.ack();
        } catch (err) {
          console.error(JSON.stringify({ scope: "queue", event: "dlq_write_failed", error: String(err) }));
          message.ack(); // never bounce a message inside the dead-letter queue
        }
      }
      return;
    }

    for (const message of batch.messages) {
      try {
        await handleTask(env, message.body);
        message.ack();
      } catch {
        // handleTask has already recorded the failure and its evidence packet.
        message.retry();
      }
    }
  },

  /*
   * THE EVENT KNOWS WHEN IT WAS SUPPOSED TO FIRE, AND THAT IS THE CLOCK THAT MATTERS.
   *
   * This read `Date.now()` and ignored `scheduledTime`. Two consequences, one real and one that
   * only ever bit the suite: a tick delivered late — which Cloudflare explicitly permits — was
   * judged against the wall clock rather than against the window it belonged to; and the maintenance
   * window could not be reached by a test at all, so five tests asserting the nightly run failed
   * for the three hours between 00:00 and 03:00 UTC every day. That is 7pm to 10pm in the owner's
   * own timezone, which is exactly when someone is most likely to be looking.
   */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduled(env, event.scheduledTime ?? Date.now()));
  },
};

export async function runEightraise(env: Env, now = Date.now()) {
  return runEightraiseDaily(env, now);
}

/** Monday from 05:00 Central, once: the week's model usage line in Notices (router/modelLedger.ts). */
export async function runModelUsage(env: Env, now = Date.now()) {
  return runModelUsageWeekly(env.DB, now);
}

/** Hourly: this bill month's Cloudflare charges, read here when the stored total is 20 hours old (router/cloudflareRead.ts). */
export async function runCloudflareRead(env: Env, now = Date.now()) {
  return readCloudflareSpend(env, now);
}
