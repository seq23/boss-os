/**
 * Repo changes — the lane's door for her Mac, and the list a screen reads.
 *
 * ─── One live run per task, as a row-level fact ─────────────────────────────
 *
 * `POST /:id/claim` is the only way a phase starts. It refuses when a claim is still live
 * (`claimed_at` within `CLAIM_LEASE_MS`), and it refuses when the row's own state says the phase
 * may not run — `claimablePhase()` from the shared module, which is `canEnterBuild` / `canLand`
 * under two names. The runner cannot reach the plan, build or land prompt without this claim, and
 * the reports below check the claim they are closing. So "no BUILD without her reply" and "no LAND
 * without a recorded green and her reply" are enforced where the work is handed out, not in a
 * comment in the prompt.
 *
 * ─── The reports record facts the Mac established, never conclusions ────────
 *
 * `/checks` takes what `gh pr checks` said; `checks_green_at` is set here from that and from
 * nothing else. `/land` takes the merge SHA `~/bin/land` printed and the curls the runner made.
 * A runner that skipped a step has nothing to post, and a post with a missing fact is refused.
 */

import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, conflict, notFound } from "../lib/http";
import { OPERATIONS_ENABLED, operatingStopped } from "../lib/operatingStop";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { repoChangeById, taskEvent, describePhase, safeList, recordForce, retryRow, type RepoChangeRow } from "../repoChange/answer";
import {
  claimablePhase, claimIsLive, canLand, canEnterBuild, canPreview, needsPreview, isForced, RUNNABLE_PHASES, PHASE_MODELS, PHASE_MAX_TURNS,
  CLAIM_LEASE_MS, TASK_KIND, EXECUTOR_SCRIPT, REPO_CHANGE_SEAT, gridRepoNames,
  MAX_REWORKS, NOT_TESTED_RC, postLandVerdict, liveCheckRecorded, proofRecheckDelayMs, MAX_NOT_TESTED, isRepair, REPAIR_ANSWER_TEXT, REPAIR_APPROVED_BY, redChecksAction, changeToken,
} from "../../../shared/boss/repoChange/lane.mjs";
import { newId } from "../lib/id";
import { openedByHer } from "../auth";
import { propertyForRepo } from "../../../shared/boss/grid.mjs";
import { constraintsOnRecord } from "../service/constraints";
import { businessOfRepo } from "../../../shared/boss/repoChange/corrections.mjs";
import { BRAIN, roleFor } from "../../../shared/boss/aiRoles.mjs";
import { CENTRAL, dayOf, instantAt, wallClock } from "../../../shared/boss/schedule/clock.mjs";
import { rewriteReasonsBlock } from "../rewriteReasons/store";
import { jobItems } from "../agents/supervision";
import { closeRepair, faultFixed, foldedFaults, itemsByName, orderRepairs, repairSlots, REPAIR_BUILDS_A_DAY, REPAIR_RESERVED_EVENT } from "../repoChange/repairQueue";

export const repoChanges = new Hono<{ Bindings: Env; Variables: Vars }>();

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * A STOP ON HER OWN REQUEST GOES TO SIMONE FIRST (owner, 27 Dec 2026: "it should only reach me if simone cant fixi t").
 * The runner does not email it: it is held as a notice on the one gate (shared/boss/mail/noticeGate.mjs `doorFor`),
 * rung to Simone, and reaches her only once Simone records she cannot clear it. An empty Drive folder is hers alone,
 * so it is sent at once. Nothing is written for a repair (recorded only), for a stop already recorded, or when the
 * runner says it already told her (`told`: a runner still on the old code).
 */
function holdStop(env: Env, row: RepoChangeRow, o: { failure: string; words: any; told: string | null; now: number }) {
  if (o.told || isRepair(row) || row.phase === "failed") return [];
  const line = (v: unknown, fallback: string) => (text(v, 600) ?? fallback).replace(/\s+/g, " ");
  const subject = `Stopped work on ${row.repo ?? "your package"}: ${line(o.words?.reason, "it could not finish")} ${changeToken(row.id)}`;
  const body = [
    `What happened: ${line(o.words?.happened, `I stopped work on ${row.repo ?? "the package you sent"} before it finished.`)}`,
    `What was done: ${line(o.words?.did, "I kept everything done so far.")}`,
  ].join("\n");
  return [env.DB.prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
    VALUES (?1, ?2, COALESCE((SELECT lane FROM tasks WHERE id = ?2), 'ops'), 'Danielle', ?3, ?4, ?5, ?6, 1)`)
    .bind(newId("tnt"), row.task_id, o.failure.includes("[DRIVE_EMPTY]") ? "drive_empty" : "stopped", subject, body, o.now)];
}

function view(row: RepoChangeRow, now = Date.now()) {
  return {
    ...row,
    decided: safeList(row.decided_json), asks: safeList(row.asks_json), placeholders: safeList(row.placeholders_json),
    needs_preview: needsPreview(row), forced: isForced(row), forced_placeholders: safeList(row.forced_placeholders),
    pre_approved: Boolean(row.pre_approved_phrase),
    proof: parseObj(row.proof_json), live_proof: parseObj(row.live_proof_json),
    sentence: `${row.repo ?? "package"}: ${describePhase(row)}`,
    claim_live: claimIsLive(row, now),
    claimable_phase: claimIsLive(row, now) ? null : claimablePhase(row),
  };
}
function parseObj(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try { const v = JSON.parse(json); return v && typeof v === "object" ? v : null; } catch { return null; }
}

/** The list a screen reads: newest first, with the task's status beside the lane's phase. */
repoChanges.get("/", async (c) => {
  const rows = await c.env.DB
    .prepare(
      `SELECT r.*, t.status AS task_status, t.title AS task_title
         FROM repo_changes r LEFT JOIN tasks t ON t.id = r.task_id
        ORDER BY r.created_at DESC LIMIT 30`,
    )
    .all<RepoChangeRow & { task_status: string | null; task_title: string | null }>();
  const now = Date.now();
  return ok(c, {
    items: (rows.results ?? []).map((r) => view(r, now)),
    lane: { kind: TASK_KIND, executor: EXECUTOR_SCRIPT, models: PHASE_MODELS, max_turns: PHASE_MAX_TURNS, lease_ms: CLAIM_LEASE_MS },
  });
});

/**
 * What the Mac may claim right now. Computed from the rows by the shared rule; a row waiting on her
 * or on the PR's checks is listed under `waiting` with the reason, so a poll that finds nothing can
 * say WHY nothing rather than just "nothing".
 */
repoChanges.get("/claimable", async (c) => {
  const liveRepairsOnly = c.req.query("scope") === "live-outcome-repairs";
  const scope = liveRepairsOnly ? "live-outcome-repairs" : "all";
  if (await operatingStopped(c.env.DB)) return ok(c, { claimable: [], waiting: [], scope, reason: "Boss OS operations are paused by the owner." });
  const rows = await c.env.DB
    .prepare(`SELECT * FROM repo_changes WHERE phase IN ('plan','build','preview','previewing','landing','land')
      ${liveRepairsOnly ? `AND origin = 'repair' AND repair_kind = 'red_check' AND task_id IN
        (SELECT id FROM tasks WHERE json_extract(input, '$.repair_source') = 'live_outcome')` : ""}
      ORDER BY created_at, rowid`)
    .all<RepoChangeRow>();
  const now = Date.now();
  const claimable: unknown[] = [];
  const waiting: unknown[] = [];
  // A repair that may not build now is not offered, so nothing is claimed only to be released. A finished build
  // still to be reported (`unreported`, the runner's own) takes no slot. build-start stays the last guard.
  const unreported = new Set((c.req.query("unreported") ?? "").split(",").filter(Boolean));
  const slots = await repairSlots(c.env.DB, now);
  let left = slots.left;
  for (const r of await orderRepairs(c.env.DB, rows.results ?? [])) {
    const live = claimIsLive(r, now);
    const phase = live ? null : claimablePhase(r);
    if (phase === "build" && isRepair(r) && !unreported.has(r.id)) {
      if (left <= 0) {
        waiting.push({ id: r.id, repo: r.repo, phase: r.phase, pr_number: r.pr_number, pr_url: r.pr_url,
          why: slots.why ?? `Today's remaining repair build slots go to the ones ahead of it (${slots.day}, Central).` });
        continue;
      }
      left -= 1;
    }
    if (phase) claimable.push({ id: r.id, task_id: r.task_id, repo: r.repo, phase, pr_number: r.pr_number, pr_url: r.pr_url });
    else waiting.push({ id: r.id, repo: r.repo, phase: r.phase, pr_number: r.pr_number, pr_url: r.pr_url, why: live ? `claimed by ${r.claimed_by} ${Math.round((now - Number(r.claimed_at)) / 60000)} min ago` : r.phase === "landing" ? "checks not yet recorded green" : r.phase === "previewing" ? "waiting for her second approved after the preview" : r.phase === "build" ? canEnterBuild(r).why : r.phase === "preview" ? canPreview(r).why : r.phase === "land" ? canLand(r).why : describePhase(r) });
  }
  return ok(c, { claimable, waiting, scope });
});

repoChanges.get("/:id", async (c) => {
  const row = await repoChangeById(c.env, c.req.param("id"));
  if (!row) throw notFound("No repo change with that id");
  const task = await c.env.DB.prepare(`SELECT id, title, status, input FROM tasks WHERE id = ?`).bind(row.task_id).first<any>();
  return ok(c, { ...view(row), task });
});

/** THE CLAIM. One live run per task; the phase must be runnable by the row's own state. */
repoChanges.post("/:id/claim", async (c) => {
  if (await operatingStopped(c.env.DB)) throw conflict("Boss OS operations are paused by the owner.");
  const b = await c.req.json<any>().catch(() => null);
  const device = text(b?.device_id, 120);
  if (!device) throw badRequest("A claim needs a device", "Send { device_id }.");
  const row = await repoChangeById(c.env, c.req.param("id"));
  if (!row) throw notFound("No repo change with that id");
  const now = Date.now();
  if (claimIsLive(row, now)) {
    throw conflict(
      `${row.id} is already claimed by ${row.claimed_by} for ${row.claimed_phase}`,
      `One live run per task. The claim lapses ${CLAIM_LEASE_MS / 60000} minutes after it was made if the run never reports.`,
    );
  }
  const phase = claimablePhase(row);
  if (!phase) {
    const why = row.phase === "build" ? canEnterBuild(row).why : row.phase === "land" ? canLand(row).why : row.phase === "preview" ? canPreview(row).why : describePhase(row);
    throw conflict(`${row.id} cannot run now: ${why}`, "Only plan, an answered build, an unsent preview, and a green (and, if previewed, approved) land may be claimed.");
  }
  /*
   * HER RECENT CORRECTIONS OF DANIELLE'S CHANGES (migration 0412), for this repo's business. Read BEFORE the claim is
   * taken: a store that cannot be read refuses the claim, so no phase runs without them and no lease is spent. Private
   * lines ride only on a phase her Claude seat runs; the runner cuts them again if that phase falls to Codex.
   */
  const rewriteReasons = phase === "preview" ? ""
    : await rewriteReasonsBlock(c.env.DB, REPO_CHANGE_SEAT, businessOfRepo(row.repo), roleFor(`repo_change.${phase}`) === BRAIN);
  // Only her own retry starts the build count again: her passcode session, or her emailed reply (recorded by its
  // address). Anyone else, named or new, never does.
  const retry = await c.env.DB
    .prepare(`SELECT MAX(ts) AS retried_at FROM task_events WHERE task_id = ? AND event = 'repo_change_retried'
      AND json_extract(detail, '$.repo_change_id') = ?
      AND (json_extract(detail, '$.by') = 'owner session' OR json_extract(detail, '$.by') LIKE '%@%')`)
    .bind(row.task_id, row.id)
    .first<{ retried_at: number | null }>();
  const claimed = await c.env.DB
    .prepare(`UPDATE repo_changes SET claimed_at = ?, claimed_by = ?, claimed_phase = ?, updated_at = ?
      WHERE id = ? AND (claimed_at IS NULL OR claimed_at < ?) AND ${OPERATIONS_ENABLED}
        AND NOT (origin = 'repair' AND pr_url IS NULL AND pr_number IS NULL
          AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = repo_changes.task_id AND t.status = 'cancelled'))`)
    .bind(now, device, phase, now, row.id, now - CLAIM_LEASE_MS)
    .run();
  if (!claimed.meta.changes) throw conflict(`${row.id} was claimed by another run or withdrawn a moment ago`, "Try the next tick.");
  await taskEvent(c.env, row.task_id, "repo_change_claimed", { repo_change_id: row.id, phase, device_id: device });
  const task = await c.env.DB.prepare(`SELECT id, title, input FROM tasks WHERE id = ?`).bind(row.task_id).first<any>();
  return ok(c, {
    ...view({ ...row, claimed_at: now, claimed_by: device, claimed_phase: phase }, now),
    phase,
    // The preview step is the Mac's own (no model): find the deployment URL, email her.
    model: phase === "preview" ? null : PHASE_MODELS[phase], max_turns: phase === "preview" ? null : PHASE_MAX_TURNS[phase],
    task,
    // R19: her standing constraints ride on the claim — the Mac script imports nothing from D1 — and
    // `repo-change.mjs` puts them in the same practices block every cloud run carries.
    constraints: await constraintsOnRecord(c.env.DB),
    rewrite_reasons: rewriteReasons,
    retried_at: retry?.retried_at ?? null,
  }, 201);
});

/** The runner reserves a slot after preflight, immediately before dispatching a fresh repair build. */
repoChanges.post("/:id/build-start", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b, "build");
  const now = Date.now();
  if (row.claimed_at !== b.claimed_at || !claimIsLive(row, now) || !canEnterBuild(row).ok || !isRepair(row)) {
    throw conflict("A current repair build claim is required.");
  }
  const { y, m, d, dow } = wallClock(now);
  const day = dayOf(now);
  if (dow !== 1 && dow !== 4) throw conflict(`Auto-opened repair builds run Monday and Thursday Central only (today is ${day}).`);

  // No slot for a fault that is already gone. Unread records keep it queued and it builds.
  const items = await jobItems(c.env, now).catch(() => []);
  const fault = await faultFixed(c.env, row, { items: itemsByName(items), now });
  if (fault.fixed && await closeRepair(c.env, row, now, { reason: fault.proof, folds: fault.folds, task: fault.withdrawn ? "cancelled" : "done" })) {
    throw conflict(`NAMED STOP [REPAIR_ALREADY_FIXED] ${fault.proof}`);
  }

  // Use the existing task history. The cap check and write must be one statement across all claims.
  const event = REPAIR_RESERVED_EVENT;
  const reservation = await c.env.DB.prepare(`
    INSERT INTO task_events (id, task_id, ts, event, detail)
    SELECT ?1, task_id, ?2, ?3, ?4 FROM repo_changes
    WHERE id = ?5 AND origin = 'repair' AND phase = 'build'
      AND claimed_at = ?6 AND claimed_by = ?7 AND claimed_phase = 'build'
      AND ${OPERATIONS_ENABLED}
      AND (SELECT COUNT(*) FROM task_events WHERE event = ?3 AND ts >= ?8 AND ts < ?9) < ${REPAIR_BUILDS_A_DAY}
    ON CONFLICT(id) DO NOTHING
  `).bind(
    `repair-build:${row.id}:${row.claimed_at}`, now, event, JSON.stringify({ repo_change_id: row.id, day }),
    row.id, row.claimed_at, row.claimed_by, instantAt(CENTRAL, y, m, d), instantAt(CENTRAL, y, m, d + 1),
  ).run();
  if (!reservation.meta.changes) throw conflict(`Repair build slot unavailable for ${day} (daily cap of three, or claim no longer available).`);
  return ok(c, { day }, 201);
});

/** A run that stopped without a result gives the claim back and says why. */
repoChanges.post("/:id/release", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b);
  const reason = text(b?.reason, 2000) ?? "released without a reason";
  await c.env.DB
    .prepare(`UPDATE repo_changes SET claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, run_log = COALESCE(?, run_log), updated_at = ? WHERE id = ?`)
    .bind(text(b?.run_log, 500), Date.now(), row.id)
    .run();
  await taskEvent(c.env, row.task_id, "repo_change_released", { repo_change_id: row.id, phase: row.claimed_phase, reason });
  return ok(c, { id: row.id, released: true });
});

/**
 * PLAN → ASKING. The plan is reported together with the fact that the email carrying it has gone
 * (`ask_message_id`), because a plan she was never sent is a plan that waits for ever. No message id,
 * no phase change: the runner releases the claim and the row says why.
 */
repoChanges.post("/:id/plan", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b, "plan");
  const planText = text(b?.plan_text, 60_000);
  if (!planText) throw badRequest("A plan report needs plan_text", "The plan as written, markdown.");
  /*
   * A REPAIR SENDS NO PLAN EMAIL (owner, 25 Oct 2026): Boss OS opened it to fix something broken,
   * so there is nothing for her to approve and no message id to require. Every other plan still
   * needs the id of the email that reached her.
   */
  const repair = isRepair(row);
  const askMessageId = text(b?.ask_message_id, 200);
  if (!askMessageId && !repair) throw badRequest("A plan report needs ask_message_id", "The id the mail provider returned for the plan email. Without it the plan never reached her, so nothing here may move to `asking`.");
  const rawAsks = Array.isArray(b?.asks) ? b.asks.slice(0, 50) : [];
  // A repair's asks are Danielle's own decisions: each takes its recommended default, on the record.
  const decided = [
    ...(Array.isArray(b?.decided) ? b.decided.slice(0, 100) : []),
    ...(repair ? rawAsks.map((a: any) => typeof a === "string" ? `${a} — decided by Danielle (a repair does not wait on the owner)` : `${a?.question ?? JSON.stringify(a)} — decided: ${a?.default ?? "her recommended default"}`) : []),
  ];
  const asks = repair ? [] : rawAsks;
  /*
   * EVERY PLAN SAYS WHETHER IT IS PUBLISH-READY (owner, 21 Sep 2026). A plan that does not say is
   * refused — "did not say" would otherwise read as ready, and ready is the direction that ships a
   * placeholder. Not ready must name what would ship as a placeholder.
   */
  if (typeof b?.publish_ready !== "boolean") throw badRequest("A plan report needs publish_ready (true|false)", "false whenever any placeholder or TODO would ship; then name them in placeholders[].");
  const placeholders = Array.isArray(b?.placeholders) ? b.placeholders.map((x: unknown) => String(x).slice(0, 300)).slice(0, 50) : [];
  if (!b.publish_ready && placeholders.length === 0) throw badRequest("A plan that is not publish-ready must name its placeholders", "placeholders[] — what would ship as a placeholder, by name.");
  /*
   * THE PLAN MAY NAME THE REPO when the mail only linked a package. It must be a grid repo — the
   * same list intake reads — and it may not change a repo the mail already named: the message is
   * hers, the plan is a model's, and a model does not get to retarget her instruction.
   */
  const named = text(b?.repo, 120);
  if (named && row.repo && named !== row.repo) throw conflict(`The plan names ${named} but her message named ${row.repo}`, "A plan does not retarget her instruction.");
  if (named && !row.repo && !gridRepoNames().includes(named)) throw badRequest(`${named} is not a grid repo`, `One of: ${gridRepoNames().join(", ")}.`);
  const repo = row.repo ?? named ?? null;
  const property = repo ? propertyForRepo(repo)?.key ?? null : null;
  const now = Date.now();
  /*
   * A POST-LAND STEP IS A RECORDED COMMAND (21 Sep 2026, rc_m32h8ze2a4hk37pc: the plan said
   * "After land: loop/channel_about.py pushed from the Mac", nothing recorded it, and the LAND phase
   * reported `undefined exited undefined` after the merge). The plan names it here as the exact
   * command, or it names none; the runner refuses a plan whose text names a step this field does
   * not carry, so the stop is before the build, never after the merge.
   */
  const step = b?.post_land_step && typeof b.post_land_step === "object" ? b.post_land_step : null;
  const postLandCommand = step ? text(step.command, 400) : null;
  const postLandProof = step ? text(step.proof, 600) : null;
  if (step && !postLandCommand) throw badRequest("post_land_step needs command", "The exact command, with its arguments, run from the repo's main checkout after land. Prose is not a step.");
  /*
   * PRE-APPROVED IN THE REQUEST: the plan decides everything (a plan that still asks is refused),
   * is filed as approved by her at filing time, and BUILD parks at once. The FYI email still went
   * (`ask_message_id` is still required) so she can "stop" it. A force phrase in the request is
   * recorded through the one force writer, with her as the actor.
   */
  const pre = Boolean(row.pre_approved_phrase && row.pre_approved_by);
  const goes = pre || repair;
  if (pre && asks.length > 0) throw badRequest(`A pre-approved plan may not ask (${asks.length} ask${asks.length === 1 ? "" : "s"})`, `She wrote "${row.pre_approved_phrase}": every decision is Danielle's; move each ask into decided with its default as the decision.`);
  const phase = goes ? "build" : "asking";
  const approvedBy = repair ? REPAIR_APPROVED_BY : pre ? `${row.pre_approved_by} (pre-approved in the request: "${row.pre_approved_phrase}")` : null;
  const answersText = repair ? REPAIR_ANSWER_TEXT : pre ? `pre-approved in the request: "${row.pre_approved_phrase}" — every decision is Danielle's` : null;
  await c.env.DB
    .prepare(
      `UPDATE repo_changes SET phase = ?, repo = ?, property_key = ?, plan_text = ?, decided_json = ?, asks_json = ?, planned_at = ?, plan_written_by = ?,
              publish_ready = ?, placeholders_json = ?, post_land_command = ?, post_land_proof = ?,
              asked_at = ?, ask_message_id = ?, run_log = COALESCE(?, run_log),
              answered_at = ?, answers_text = ?, answers_mode = ?, plan_approved_by = ?,
              claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
        WHERE id = ? AND phase = 'plan'`,
    )
    .bind(phase, repo, property, planText, JSON.stringify(decided), JSON.stringify(asks), now, text(b?.written_by, 120), b.publish_ready ? 1 : 0, JSON.stringify(placeholders), postLandCommand, postLandProof, now, askMessageId, text(b?.run_log, 500),
      goes ? now : null, answersText, goes ? "approved" : null, approvedBy, now, row.id)
    .run();
  if (pre && row.force_phrase) {
    await recordForce(c.env, { ...row, placeholders_json: JSON.stringify(placeholders) }, { mailId: row.mail_id, now, sender: row.pre_approved_by! }, "request");
  }
  await taskEvent(c.env, row.task_id, "repo_change_planned", { repo_change_id: row.id, decided: decided.length, asks: asks.length, publish_ready: Boolean(b.publish_ready), placeholders: placeholders.length, ask_message_id: askMessageId, pre_approved: pre, repair, plan_approved_by: approvedBy });
  await audit(c.env.DB, { actor: "system", lane: "ops", entityType: "repo_change", entityId: row.id, action: repair ? "planned_repair" : pre ? "planned_pre_approved" : "planned", detail: { task_id: row.task_id, asks: asks.length, phrase: row.pre_approved_phrase ?? null, origin: repair ? "repair" : "owner", repair_kind: row.repair_kind ?? null } });
  return ok(c, { id: row.id, phase, asks: asks.length, publish_ready: Boolean(b.publish_ready), placeholders: placeholders.length, pre_approved: pre, repair });
});

/** BUILD → LANDING. The PR exists; the checks are not yet recorded. */
repoChanges.post("/:id/build", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b, "build");
  const prUrl = text(b?.pr_url, 400);
  const prNumber = Number.isInteger(b?.pr_number) ? Number(b.pr_number) : null;
  if (!prUrl || !prNumber) throw badRequest("A build report needs pr_url and pr_number", "A build with no pull request is not a build.");
  const now = Date.now();
  // A change that needs a preview goes to the preview step, not to landing: the PR is up, and the
  // next thing that happens is her preview email — never a landing.
  const next = needsPreview(row) && !isForced(row) ? "preview" : "landing";
  await c.env.DB
    .prepare(
      `UPDATE repo_changes SET phase = ?, branch = ?, pr_url = ?, pr_number = ?, built_at = ?, build_written_by = ?, proof_json = ?,
              checks_state = 'pending', run_log = COALESCE(?, run_log),
              claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
        WHERE id = ? AND phase = 'build'`,
    )
    .bind(next, text(b?.branch, 200), prUrl, prNumber, now, text(b?.written_by, 120), b?.proof ? JSON.stringify(b.proof).slice(0, 60_000) : null, text(b?.run_log, 500), now, row.id)
    .run();
  await taskEvent(c.env, row.task_id, "repo_change_built", { repo_change_id: row.id, pr_url: prUrl, pr_number: prNumber, next, needs_preview: needsPreview(row) });
  await audit(c.env.DB, { actor: "system", lane: "ops", entityType: "repo_change", entityId: row.id, action: "pr_opened", detail: { task_id: row.task_id, pr_url: prUrl, next } });
  return ok(c, { id: row.id, phase: next, pr_url: prUrl, needs_preview: needsPreview(row) });
});

/**
 * PREVIEW → PREVIEWING. The preview email went (its id is required); the URL is the Pages branch
 * deployment when there is one and null for a Workers repo, which the email says in words.
 */
repoChanges.post("/:id/preview", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b, "preview");
  const gate = canPreview(row);
  if (!gate.ok) throw conflict(`${row.id} may not preview: ${gate.why}`);
  const messageId = text(b?.preview_message_id, 200);
  if (!messageId) throw badRequest("A preview report needs preview_message_id", "The id the mail provider returned for the preview email; without it she was never sent the preview.");
  const previewUrl = text(b?.preview_url, 500);
  const now = Date.now();
  await c.env.DB
    .prepare(
      `UPDATE repo_changes SET phase = 'previewing', preview_url = ?, preview_sent_at = ?, preview_message_id = ?, run_log = COALESCE(?, run_log),
              claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
        WHERE id = ? AND phase = 'preview'`,
    )
    .bind(previewUrl, now, messageId, text(b?.run_log, 500), now, row.id)
    .run();
  await taskEvent(c.env, row.task_id, "repo_change_previewed", { repo_change_id: row.id, preview_url: previewUrl, preview_message_id: messageId });
  return ok(c, { id: row.id, phase: "previewing", preview_url: previewUrl });
});

/**
 * THE CHECKS, AS `gh pr checks` REPORTED THEM. Green sets `checks_green_at` and moves to `land`;
 * pending records and stays; red is a named stop, held for Simone first (`holdStop`).
 */
repoChanges.post("/:id/checks", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await repoChangeById(c.env, c.req.param("id"));
  if (!row) throw notFound("No repo change with that id");
  // Recorded while landing, and while the preview is out or being sent — the green is a fact about
  // the PR whichever word she is on. Only from `landing` does a green move the phase.
  if (row.phase !== "landing" && row.phase !== "previewing" && row.phase !== "preview") throw conflict(`${row.id} is ${describePhase(row)}; checks are recorded only while landing or previewing`);
  const state = text(b?.state, 20);
  if (state !== "green" && state !== "pending" && state !== "red") throw badRequest("state must be green, pending or red");
  const detail = text(b?.detail, 4000);
  const now = Date.now();
  if (state === "green") {
    const next = row.phase === "landing" ? "land" : row.phase;
    await c.env.DB
      .prepare(`UPDATE repo_changes SET phase = ?, checks_state = 'green', checks_detail = ?, checks_green_at = COALESCE(checks_green_at, ?), updated_at = ? WHERE id = ?`)
      .bind(next, detail, now, now, row.id).run();
    await taskEvent(c.env, row.task_id, "repo_change_checks_green", { repo_change_id: row.id, pr_number: row.pr_number, detail, phase: next });
    return ok(c, { id: row.id, phase: next, checks_green_at: row.checks_green_at ?? now });
  }
  if (state === "red" && b?.rework === true) {
    /*
     * RED CHECKS ARE DANIELLE'S REWORK, NOT HER EMAIL (owner, 2 Nov 2026: "I'd rather Danielle have
     * not asked me anything and just fixed it all"). The PR goes back to BUILD on its own branch with
     * the failing checks as the brief, under the one `MAX_REWORKS` budget. At the cap this is refused,
     * and the runner records the stop (a repair) or emails her (her own request).
     */
    const count = Number(row.rework_count ?? 0);
    if (redChecksAction(row) !== "rework") throw conflict(`${row.id} has been reworked ${count} time(s); the budget is ${MAX_REWORKS}`, isRepair(row) ? "A repair records the stop on the change; she is not emailed." : "The next word is the owner's: the stop email.");
    const brief = `The checks on pull request #${row.pr_number ?? "?"} went red before it landed: ${detail ?? "no detail"}`;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE repo_changes SET phase = 'build', rework_count = ?, rework_note = ?, checks_state = 'red', checks_detail = ?, checks_green_at = NULL,
                failure = NULL, claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
          WHERE id = ? AND phase IN ('landing', 'previewing', 'preview')`,
      ).bind(count + 1, brief.slice(0, 4000), detail, now, row.id),
      c.env.DB.prepare(`UPDATE tasks SET status = 'queued', error = NULL, finished_at = NULL WHERE id = ?`).bind(row.task_id),
    ]);
    await taskEvent(c.env, row.task_id, "repo_change_reworked", { repo_change_id: row.id, rework: count + 1, of: MAX_REWORKS, why: "checks red", detail });
    await audit(c.env.DB, { actor: "system", lane: "ops", entityType: "repo_change", entityId: row.id, action: "reworked", detail: { task_id: row.task_id, rework: count + 1, of: MAX_REWORKS, why: "checks red", detail: (detail ?? "").slice(0, 300) } });
    return ok(c, { id: row.id, phase: "build", rework_count: count + 1, max_reworks: MAX_REWORKS });
  }
  if (state === "red") {
    const told = text(b?.notified_message_id, 200);
    // Coded like every other stop from code, so an agent's restart can tell it from one a model worded.
    const failure = `NAMED STOP [CHECKS_RED] The pull request's checks went red: ${detail ?? "no detail"}`;
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE repo_changes SET phase = 'failed', checks_state = 'red', checks_detail = ?, failure = ?, done_message_id = ?, updated_at = ? WHERE id = ?`)
        .bind(detail, failure, told, now, row.id),
      c.env.DB.prepare(`UPDATE tasks SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`).bind(failure.slice(0, 2000), now, row.task_id),
      ...holdStop(c.env, row, { failure, words: b?.stop, told, now }),
    ]);
    await taskEvent(c.env, row.task_id, "repo_change_failed", { repo_change_id: row.id, why: "checks red", detail, notified_message_id: told });
    return ok(c, { id: row.id, phase: "failed" });
  }
  await c.env.DB
    .prepare(`UPDATE repo_changes SET checks_state = 'pending', checks_detail = ?, updated_at = ? WHERE id = ?`)
    .bind(detail, now, row.id).run();
  return ok(c, { id: row.id, phase: "landing", checks_state: "pending" });
});

/** LAND → DONE. The merge SHA, the live proof, and the id of the DONE email. */
repoChanges.post("/:id/land", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b, "land");
  const gate = canLand(row);
  if (!gate.ok) throw conflict(`${row.id} may not land: ${gate.why}`);
  const mergeSha = text(b?.merge_sha, 64);
  if (!mergeSha || !/^[0-9a-f]{7,40}$/i.test(mergeSha)) throw badRequest("A land report needs merge_sha", "The merge commit ~/bin/land printed.");
  // Proven live needs the recorded step's own exit 0. No result, or any other, is not proof.
  if (row.post_land_command && postLandVerdict(b?.live_proof?.post_land?.rc) !== "passed") {
    throw conflict(`${row.id}: its check after going live has no passing result, so it is not proven live. Report /not-tested or /rework.`);
  }
  /*
   * A REPAIR'S RESULT IS ONE MORNING LINE, NEVER A SEPARATE EMAIL (owner, 2 Nov 2026). It reports the
   * line it put in Simone's "Done for you" (`done_line`) instead of a message id; her own request
   * still needs the id of the DONE email that reached her.
   */
  const doneLine = isRepair(row) ? text(b?.done_line, 400) : null;
  const doneMessageId = text(b?.done_message_id, 200);
  if (!doneMessageId && !doneLine) throw badRequest("A land report needs done_message_id", isRepair(row) ? "A repair reports done_line: the one line it put in the morning email." : "The DONE email must have gone before the row says done.");
  const now = Date.now();
  // "Proven live" is said only where a check of the live thing was recorded; a merge alone is not one.
  const proven = liveCheckRecorded(b?.live_proof) ? "proven live" : "landed, not yet proven: no live check was recorded";
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE repo_changes SET phase = 'done', merge_sha = ?, landed_at = ?, live_proof_json = ?, proof_check_at = NULL, done_at = ?, done_message_id = ?, run_log = COALESCE(?, run_log),
              claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
        WHERE id = ? AND phase = 'land'`,
    ).bind(mergeSha, now, b?.live_proof ? JSON.stringify(b.live_proof).slice(0, 60_000) : null, now, doneMessageId, text(b?.run_log, 500), now, row.id),
    c.env.DB.prepare(`UPDATE tasks SET status = 'done', output = ?, finished_at = ? WHERE id = ?`)
      .bind(JSON.stringify({ text: doneLine ? `Landed ${row.pr_url} as ${mergeSha}; ${proven}. Morning line: ${doneLine}` : `Landed ${row.pr_url} as ${mergeSha}; ${proven}.`, model: "repo-change.sh on her Mac", repo_change_id: row.id }), now, row.task_id),
  ]);
  await taskEvent(c.env, row.task_id, "completed", { repo_change_id: row.id, merge_sha: mergeSha, pr_url: row.pr_url });
  await audit(c.env.DB, { actor: "system", lane: "ops", entityType: "repo_change", entityId: row.id, action: "landed", detail: { task_id: row.task_id, merge_sha: mergeSha, pr_url: row.pr_url } });
  await logEvent(c.env.DB, { level: "info", scope: "duties", event: "repo_change_landed", lane: "ops", entityId: row.id, detail: { merge_sha: mergeSha, pr_url: row.pr_url } });
  return ok(c, { id: row.id, phase: "done", merge_sha: mergeSha });
});

/**
 * NOT TESTED — the merge stands and the post-land step could not look yet (exit 75). The row stays in
 * `land` with the claim given back, spends no rework, and is not claimable until `proof_check_at`.
 * After MAX_NOT_TESTED runs no next check is set: the row stays in `land`, NOT PROVEN, on her Today.
 */
repoChanges.post("/:id/not-tested", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b, "land");
  if (row.phase !== "land") throw conflict(`${row.id} is ${describePhase(row)}; only a merged change has a post-land step to check`);
  const mergeSha = text(b?.merge_sha, 64);
  if (!mergeSha || !/^[0-9a-f]{7,40}$/i.test(mergeSha)) throw badRequest("A not-tested report needs merge_sha", "The merge that stands.");
  if (postLandVerdict(b?.rc) !== "not_tested") throw badRequest(`A not-tested report needs rc ${NOT_TESTED_RC}`, "Only the step's own exit code says it could not look.");
  const detail = text(b?.detail, 4000);
  if (!detail) throw badRequest("A not-tested report needs detail", "The post-land step's command, exit code and output.");
  const count = Number(row.proof_not_tested_count ?? 0) + 1;
  const now = Date.now();
  const notProven = count >= MAX_NOT_TESTED;
  const nextAt = notProven ? null : now + proofRecheckDelayMs(count);
  await c.env.DB
    .prepare(`UPDATE repo_changes SET proof_check_at = ?, proof_not_tested_count = ?, proof_note = ?, run_log = COALESCE(?, run_log),
                claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
              WHERE id = ? AND phase = 'land'`)
    .bind(nextAt, count, detail, text(b?.run_log, 500), now, row.id)
    .run();
  await taskEvent(c.env, row.task_id, "repo_change_not_tested", { repo_change_id: row.id, merge_sha: mergeSha, times: count, next_check_at: nextAt, detail: detail.slice(0, 2000) });
  await logEvent(c.env.DB, { level: notProven ? "warn" : "info", scope: "duties", event: notProven ? "repo_change_not_proven" : "repo_change_not_tested", lane: "ops", entityId: row.id, detail: { merge_sha: mergeSha, times: count, next_check_at: nextAt } });
  return ok(c, { id: row.id, phase: "land", times_not_tested: count, next_check_at: nextAt, not_proven: notProven });
});

/**
 * REWORK — A FAILED POST-LAND STEP GOES BACK TO BUILD, TO THE EMPLOYEE WHO LANDED IT. The merge
 * stands (its sha is kept under reworked_merge_shas); the PR, the checks and the build proof belong
 * to the attempt that failed and are cleared; the plan, her answer, her pre-approval and the
 * recorded post-land command are hers and stay. The failure output becomes the build's brief
 * (rework_note). `MAX_REWORKS` (shared lane.mjs) is the whole budget: a row at the cap is refused
 * here with 409, and the runner then — and only then — writes the owner a named stop that lists
 * every attempt. 21 Sep 2026: "things she can fix herself" never reach the owner.
 */
repoChanges.post("/:id/rework", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b, "land");
  if (row.phase !== "land") throw conflict(`${row.id} is ${describePhase(row)}; only a landed change whose post-land step failed can be reworked`);
  const mergeSha = text(b?.merge_sha, 64);
  if (!mergeSha || !/^[0-9a-f]{7,40}$/i.test(mergeSha)) throw badRequest("A rework needs merge_sha", "The merge whose post-land step failed; the merge stands.");
  if (b?.rc !== undefined && postLandVerdict(b.rc) !== "failed") throw conflict(`${row.id}: a post-land step that exited ${Number(b.rc)} did not fail, so it is not reworked`, `Exit ${NOT_TESTED_RC} is not tested: report it to /not-tested.`);
  const reason = text(b?.reason, 4000);
  if (!reason) throw badRequest("A rework needs a reason", "The post-land step's command, exit code and output — that is the brief for the fix.");
  const count = Number(row.rework_count ?? 0);
  if (count >= MAX_REWORKS) throw conflict(`${row.id} has been reworked ${count} time(s); the budget is ${MAX_REWORKS}`, "The next word is the owner's: report a named stop that lists every attempt.");
  let shas: string[] = [];
  try { shas = JSON.parse(row.reworked_merge_shas ?? "[]"); } catch { shas = []; }
  if (!Array.isArray(shas)) shas = [];
  shas.push(mergeSha);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE repo_changes SET phase = 'build', rework_count = ?, rework_note = ?, reworked_merge_shas = ?,
              branch = NULL, pr_url = NULL, pr_number = NULL, built_at = NULL, build_written_by = NULL, proof_json = NULL,
              checks_state = NULL, checks_green_at = NULL, checks_detail = NULL, proof_check_at = NULL, proof_not_tested_count = 0, proof_note = NULL, failure = NULL, run_log = COALESCE(?, run_log),
              claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
        WHERE id = ? AND phase = 'land'`,
    ).bind(count + 1, reason, JSON.stringify(shas), text(b?.run_log, 500), now, row.id),
    c.env.DB.prepare(`UPDATE tasks SET status = 'queued', error = NULL, finished_at = NULL WHERE id = ?`).bind(row.task_id),
  ]);
  await taskEvent(c.env, row.task_id, "repo_change_reworked", { repo_change_id: row.id, rework: count + 1, of: MAX_REWORKS, merge_sha: mergeSha, reason: reason.slice(0, 2000) });
  await audit(c.env.DB, { actor: "system", lane: "ops", entityType: "repo_change", entityId: row.id, action: "reworked", detail: { task_id: row.task_id, rework: count + 1, of: MAX_REWORKS, merge_sha: mergeSha, reason: reason.slice(0, 300) } });
  await logEvent(c.env.DB, { level: "warn", scope: "duties", event: "repo_change_reworked", lane: "ops", entityId: row.id, detail: { rework: count + 1, of: MAX_REWORKS, merge_sha: mergeSha, reason: reason.slice(0, 300) } });
  return ok(c, { id: row.id, phase: "build", rework_count: count + 1, max_reworks: MAX_REWORKS });
});

/** A named stop from any runnable phase. */
repoChanges.post("/:id/failed", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await repoChangeById(c.env, c.req.param("id"));
  if (!row) throw notFound("No repo change with that id");
  if (row.phase === "done") throw conflict(`${row.id} is already done`);
  const failure = text(b?.failure, 4000);
  if (!failure) throw badRequest("A failure needs a reason", "NAMED STOP [WHAT] and why.");
  const told = text(b?.notified_message_id, 200);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE repo_changes SET phase = 'failed', failure = ?, done_message_id = COALESCE(?, done_message_id), run_log = COALESCE(?, run_log), claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ? WHERE id = ?`)
      .bind(failure, told, text(b?.run_log, 500), now, row.id),
    c.env.DB.prepare(`UPDATE tasks SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`).bind(failure.slice(0, 2000), now, row.task_id),
    ...holdStop(c.env, row, { failure, words: b?.stop, told, now }),
  ]);
  await taskEvent(c.env, row.task_id, "repo_change_failed", { repo_change_id: row.id, phase: row.phase, failure, notified_message_id: told });
  await logEvent(c.env.DB, { level: "warn", scope: "duties", event: "repo_change_failed", lane: "ops", entityId: row.id, detail: { phase: row.phase, failure: failure.slice(0, 300), told: Boolean(told) } });
  return ok(c, { id: row.id, phase: "failed" });
});

/**
 * RETRY — HER DOOR FOR A FAILED ROW, WITHOUT A REPLY. A named stop that was the lane's own fault
 * (21 Sep 2026: an API key overriding her seat) should not cost her an email. From her session, a
 * `failed` row goes back to `plan`: the claim, the failure and the plan's own outputs are cleared,
 * the task is queued again, and the next tick starts fresh — her instruction, her pre-approval and
 * her force phrase are hers and stay. Anything past `plan` (an answer, a PR) belongs to the run
 * that failed and is cleared with it; the fresh plan email will ask again.
 */
repoChanges.post("/:id/retry", async (c) => {
  const b = await c.req.json<any>().catch(() => ({}));
  const row = await repoChangeById(c.env, c.req.param("id"));
  if (!row) throw notFound("No repo change with that id");
  if (row.phase !== "failed") throw conflict(`${row.id} is ${describePhase(row)}; only a failed change can be retried`);
  // `follow_up`: what to change, typed on the change's own page (the written reply, without the email).
  // Read from the session, never from what the caller says: a job key signs in too, and its retry is not hers.
  const hers = openedByHer(c.get("session")) && b?.via !== "command";
  const retried = await retryRow(c.env, row, { now: Date.now(), reason: text(b?.reason, 500), followUp: text(b?.follow_up, 2000), by: hers ? "owner session" : "repo-change:retry" });
  if (!retried) throw conflict(`${row.id} changed while you were looking at it; open it again`);
  return ok(c, { id: row.id, phase: retried.phase, previous_failure: row.failure });
});

/**
 * DROP — the page's "Drop it", the same as replying "drop it" to the stop email (R8): the task is
 * cancelled for good, the row stays failed with the reason on it. Only a failed change can be dropped.
 */
/**
 * SUPERSEDED (25 Oct 2026): the work this change asked for was done another way (by hand, or by a
 * sibling change), so its plan email no longer waits on her. The row closes as done with the reason
 * and the pull request that did it; Today and the morning email count only rows still asking.
 */
repoChanges.post("/:id/supersede", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await repoChangeById(c.env, c.req.param("id"));
  if (!row) throw notFound("No repo change with that id");
  if (row.phase === "done") throw conflict(`${row.id} is already done`);
  const reason = text(b?.reason, 600);
  if (!reason) throw badRequest("A supersede needs a reason", "Say what did the work instead, e.g. \"built by hand in PR #136\".");
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE repo_changes SET phase = 'done', done_at = ?, superseded_at = ?, superseded_reason = ?, pr_url = COALESCE(?, pr_url),
                             claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ? WHERE id = ? AND phase <> 'done'`)
      .bind(now, now, reason, text(b?.pr_url, 400), now, row.id),
    c.env.DB.prepare(`UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ? AND status <> 'done'`).bind(now, row.task_id),
  ]);
  await taskEvent(c.env, row.task_id, "repo_change_superseded", { repo_change_id: row.id, from_phase: row.phase, reason });
  await audit(c.env.DB, { actor: "owner", lane: "ops", entityType: "repo_change", entityId: row.id, action: "superseded", detail: { task_id: row.task_id, from_phase: row.phase, reason } });
  return ok(c, { id: row.id, phase: "done", superseded: true });
});

/**
 * SETTLE A PROVEN REPAIR (1 Jan 2027): the runner ran the repair's own live check and it passed. That says nothing
 * about the faults folded into it, so each needs its own record here, and one folded in meanwhile stops the close.
 * Its own door, not a flag on supersede: a Worker without it answers 404 and the repair is not closed.
 */
repoChanges.post("/:id/settle-proven", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const row = await mustBeClaimed(c.env, c.req.param("id"), b);
  const reason = text(b?.reason, 600);
  if (!reason) throw badRequest("Settling needs a reason", "Say which check passed.");
  const now = Date.now();
  const items = await jobItems(c.env, now).catch(() => []);
  const folded = await foldedFaults(c.env, row, { items: itemsByName(items), now });
  if (folded.open.length) throw conflict(`NAMED STOP [FOLDED_FAULTS_UNPROVEN] folded into it and still open: ${folded.open.join(", ")}`);
  if (!await closeRepair(c.env, row, now, { reason, folds: folded.folds, task: "done" })) {
    throw conflict(`${row.id} changed while its faults were being checked; it was not settled`);
  }
  return ok(c, { id: row.id, phase: "done", superseded: true });
});

repoChanges.post("/:id/drop", async (c) => {
  const row = await repoChangeById(c.env, c.req.param("id"));
  if (!row) throw notFound("No repo change with that id");
  if (row.phase !== "failed") throw conflict(`${row.id} is ${describePhase(row)}; only a stopped change can be dropped`);
  const now = Date.now();
  await c.env.DB.prepare(`UPDATE tasks SET status = 'cancelled', finished_at = ? WHERE id = ? AND status <> 'done'`).bind(now, row.task_id).run();
  await taskEvent(c.env, row.task_id, "repo_change_dropped", { repo_change_id: row.id, by: "owner session" });
  await audit(c.env.DB, { actor: "owner", lane: "ops", entityType: "repo_change", entityId: row.id, action: "dropped", detail: { task_id: row.task_id, via: "page" } });
  return ok(c, { id: row.id, dropped: true });
});

/** The row must be claimed by the reporting device, for the phase the report closes. */
async function mustBeClaimed(env: Env, id: string, b: any, phase?: (typeof RUNNABLE_PHASES)[number]): Promise<RepoChangeRow> {
  const row = await repoChangeById(env, id);
  if (!row) throw notFound("No repo change with that id");
  const device = text(b?.device_id, 120);
  if (!device) throw badRequest("A report needs device_id", "The device that holds the claim.");
  if (!row.claimed_at || row.claimed_by !== device) throw conflict(`${row.id} is not claimed by ${device}`, "Claim it first; a report without a claim is a run nothing handed out.");
  if (phase && row.claimed_phase !== phase) throw conflict(`${row.id} is claimed for ${row.claimed_phase}, not ${phase}`);
  return row;
}
