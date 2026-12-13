/**
 * DECIDED FOR YOU (owner, 28 Nov 2026: "an central place to look for all decisions you made for me (that
 * are consequential in any way)"). Rows in D1 `decision` (migration 0386); rules in
 * src/shared/boss/decisions/decisions.mjs; the page is ☰ More → Decided for you (/?tab=decided).
 *
 *   GET  /              { decisions, since, today }  filters: since (YYYY-MM-DD), business, kind, status
 *   POST /              { by, what, why, undo, kind, source, source_ref, business?, alternatives?, link?, at? }
 *                       idempotent on source_ref: the same ref again returns the stored row, never a second
 *   POST /:id/answer    { answer: "keep" | "change" | "undo", text? }
 *                       keep records it; change and undo first write a dated Settled-decisions line into that
 *                       business's brain (the brains' own save path), then set the status and open ONE Open
 *                       Loops row for the coordinator. A brain that cannot be written leaves the decision
 *                       unanswered and says why (502).
 *
 * Behind the same session as the rest of /api/boss (index.ts; no route here is skipped). Simone's tools and
 * Noelle's notices write through `recordDecision` inside the Worker.
 */
import { saveRewriteReason } from "../rewriteReasons/store";
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, notFound, conflict, AppError } from "../lib/http";
import { newId } from "../lib/id";
import { dayIdInZone, wallClock, zonedTime } from "../../../shared/boss/timezone";
import { dayOf } from "../../../shared/boss/schedule/clock.mjs";
import { BRAIN_SLUGS, replaceSection, sectionBody } from "../../../shared/boss/brains/brain.mjs";
import { MORNING_SECTIONS } from "../../../shared/boss/mail/morningSections.mjs";
import { putMorningSection } from "../mail/morningSection";
import { oneBrain } from "../brains/store";
import { saveBrainBody } from "./brains";
import {
  KINDS, STATUSES, SECTION, alreadyWritten, brainFor, cleanDecision, decisionProblems, herAnswerWords, loopFor, morningSection,
  readAnswer, settledLine, statusAfter, withLine, type Decision,
} from "../../../shared/boss/decisions/decisions.mjs";

export const decisions = new Hono<{ Bindings: Env; Variables: Vars }>();
const ORIGIN = "https://boss.sequoiataylor.com";
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const DEFAULT_DAYS = 60;

export class DecisionRefused extends Error {
  constructor(readonly problems: string[]) { super(problems.join("; ")); }
}

/**
 * THE ONE WRITE. Idempotent on source_ref: a retry returns the stored row with `created: false`.
 * Throws DecisionRefused with every problem by name. Used by POST / and the agents' hooks.
 */
export async function recordDecision(db: D1Database, raw: unknown, now = Date.now()): Promise<{ decision: Decision; created: boolean }> {
  const problems = decisionProblems(raw, { slugs: BRAIN_SLUGS });
  if (problems.length) throw new DecisionRefused(problems);
  const d = cleanDecision(raw, now);
  const r = await db.prepare(
    `INSERT INTO decision (id, at, by, business, what, why, alternatives, undo, kind, link, source, source_ref, status, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'standing',?) ON CONFLICT(source_ref) DO NOTHING`,
  ).bind(newId("dcn"), d.at, d.by, d.business, d.what, d.why, d.alternatives, d.undo, d.kind, d.link, d.source, d.source_ref, now).run();
  const decision = await db.prepare(`SELECT * FROM decision WHERE source_ref = ?`).bind(d.source_ref).first<Decision>();
  if (!decision) throw new Error("The decision was not stored");
  return { decision, created: Boolean(r.meta?.changes) };
}

/** An agent's hook: never fails the agent's own action; a refusal or outage is logged by name. */
export async function recordAgentDecision(db: D1Database, raw: unknown, now = Date.now()): Promise<boolean> {
  try { return (await recordDecision(db, raw, now)).created; }
  catch (e) { console.error(`decided for you: not recorded (${e instanceof Error ? e.message : String(e)})`); return false; }
}

export async function decisionsSince(db: D1Database, since: number, f: { business?: string; kind?: string; status?: string } = {}): Promise<Decision[]> {
  const where = ["at >= ?"]; const args: unknown[] = [since];
  if (f.business) { where.push("business = ?"); args.push(f.business); }
  if (f.kind) { where.push("kind = ?"); args.push(f.kind); }
  if (f.status) { where.push("status = ?"); args.push(f.status); }
  const { results } = await db.prepare(`SELECT * FROM decision WHERE ${where.join(" AND ")} ORDER BY at DESC LIMIT 500`).bind(...args).all<Decision>();
  return results ?? [];
}

decisions.get("/", async (c) => {
  const now = Date.now();
  const q = c.req.query();
  if (q.since && !DAY_RE.test(q.since)) throw badRequest("since is YYYY-MM-DD");
  if (q.kind && !KINDS.includes(q.kind as any)) throw badRequest(`kind is one of ${KINDS.join(", ")}`);
  if (q.status && !STATUSES.includes(q.status)) throw badRequest(`status is one of ${STATUSES.join(", ")}`);
  if (q.business && q.business !== "all" && !BRAIN_SLUGS.includes(q.business)) throw badRequest("business is \"all\" or a brain");
  const sinceDay = q.since ?? dayOf(now, undefined, -DEFAULT_DAYS);
  const [y, m, d] = sinceDay.split("-").map(Number) as [number, number, number];
  const since = zonedTime(y, m, d, 0); // the start of that Central day
  const rows = await decisionsSince(c.env.DB, since, { business: q.business, kind: q.kind, status: q.status });
  return ok(c, { decisions: rows, since: sinceDay, today: dayIdInZone(now) });
});

decisions.post("/", async (c) => {
  const b = await c.req.json().catch(() => null);
  try {
    const { decision, created } = await recordDecision(c.env.DB, b);
    return ok(c, { decision, created }, created ? 201 : 200);
  } catch (e) {
    if (e instanceof DecisionRefused) throw badRequest("That decision was not stored", e.message);
    throw e;
  }
});

decisions.post("/:id/answer", async (c) => {
  const id = c.req.param("id");
  const d = await c.env.DB.prepare(`SELECT * FROM decision WHERE id = ?`).bind(id).first<Decision>();
  if (!d) throw notFound("No decision with that id");
  if (d.status !== "standing") throw conflict("You already answered this one", `It was ${d.status} (${d.her_answer ?? ""}).`);
  const a = readAnswer(await c.req.json().catch(() => null));
  if ("problem" in a) throw badRequest(a.problem);
  const now = Date.now();
  const answer = herAnswerWords(a);
  const status = statusAfter(a.answer);
  if (a.answer === "keep") {
    const r = await c.env.DB.prepare(`UPDATE decision SET her_answer = ?, answered_at = ? WHERE id = ? AND status = 'standing'`).bind(answer, now, id).run();
    if (!r.meta.changes) throw conflict("You already answered this one");
    return ok(c, { decision: await c.env.DB.prepare(`SELECT * FROM decision WHERE id = ?`).bind(id).first() });
  }

  // 1. The brain first. If it cannot be written, nothing else changes: the decision stays standing.
  const slug = brainFor(d.business);
  try {
    const brain = await oneBrain(c.env, slug);
    const body = sectionBody(brain.body_md, SECTION);
    if (!alreadyWritten(body, d)) {
      const next = replaceSection(brain.body_md, SECTION, withLine(body, settledLine(d, a, now)));
      await saveBrainBody(c.env, slug, brain.body_md, next, `Decided for you: ${a.answer} ${d.id}`);
    }
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new AppError(502, `Your answer was not saved: the ${slug} brain could not be written`, `${why}. The decision is unchanged; try again.`);
  }

  // 2. Her answer and the coordinator's row, together.
  const loop = loopFor(d, a);
  const r = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE decision SET status = ?, her_answer = ?, answered_at = ? WHERE id = ? AND status = 'standing'`).bind(status, answer, now, id),
    c.env.DB.prepare(
      `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, created_at, updated_at)
       SELECT ?,?,?,?,?,?,?,'not_finished','open','agent_report',?,? WHERE changes() = 1
         AND NOT EXISTS (SELECT 1 FROM owner_open_loops WHERE title = ? AND status = 'open')`,
    ).bind(newId("olp"), loop.title, loop.finish_line, loop.next_step, loop.owner, dayOf(now, undefined, 1), loop.business, now, now, loop.title),
  ]);
  if (!r[0]?.meta.changes) throw conflict("You already answered this one");
  // 3. Her pull-back feeds the agent's next round (migration 0412): her change or undo, with her words, for the agent
  // that decided (its employee id when the name is on the roster) and the decision's business.
  const agent = await c.env.DB.prepare(`SELECT id FROM employees WHERE lower(name) = lower(?) LIMIT 1`).bind(d.by)
    .first<{ id: string }>().catch(() => null);
  await saveRewriteReason(c.env.DB, {
    agent: agent?.id ?? d.by, business: d.business === "all" ? null : d.business, surface: "decided_for_you", itemId: id,
    kind: a.answer === "undo" ? "undo" : "change",
    note: `${a.answer === "undo" ? "Undid" : "Changed"} your decision "${d.what}"${a.text ? `: ${a.text}` : ""}`,
  }, now);
  return ok(c, { decision: await c.env.DB.prepare(`SELECT * FROM decision WHERE id = ?`).bind(id).first(), brain: slug, loop_opened: Boolean(r[1]?.meta.changes) });
});

// ─── The morning section (the hourly tick, src/worker/index.ts) ─────────────────────────────────────

const MORNING = "decided";
const JOB = "decided-daily";
export const WRITE_FROM_HOUR = 5;

/**
 * ONCE A DAY from 05:00 Central: the "decided" section of Simone's morning email — the decisions since the
 * last copy (24 hours on the first), newest five, the page. An empty window is still written; a store
 * that cannot be read writes "couldn't read decisions", never "nothing". Returns what it did.
 */
export async function runDecidedDaily(env: Env, now = Date.now()): Promise<{ ran: boolean; reason?: string; count?: number; failed?: boolean }> {
  if (!MORNING_SECTIONS.includes(MORNING)) return { ran: false, reason: "NAMED STOP [DECIDED_SECTION_UNREGISTERED]" };
  const today = dayIdInZone(now);
  if (wallClock(now).h < WRITE_FROM_HOUR) return { ran: false, reason: "before 05:00 Central" };
  const prev = await env.DB.prepare(`SELECT day, job, body FROM morning_sections WHERE section = ?`).bind(MORNING).first<{ day: string; job: string; body: string }>();
  if (prev?.day === today && prev.job === JOB) return { ran: false, reason: "already written today" };
  const prevAt = (() => { try { return Date.parse(JSON.parse(prev?.body ?? "null")?.at ?? ""); } catch { return NaN; } })();
  const since = Number.isFinite(prevAt) && prevAt < now ? prevAt : now - 86_400_000;
  let rows: Decision[] = []; let failed = false;
  try { rows = await decisionsSince(env.DB, since); } catch (e) { failed = true; console.error(`decided for you: decisions not read (${e instanceof Error ? e.message : String(e)})`); }
  const sec = morningSection(rows, { origin: ORIGIN, failed });
  const obj = { section: MORNING, at: new Date(now).toISOString(), decide: [], rows: [], ...sec };
  const problems = await putMorningSection(env.DB, { section: MORNING, job: JOB, day: today, obj, now });
  if (problems.length) return { ran: false, reason: `NAMED STOP [DECIDED_SECTION_REFUSED] ${problems.join("; ")}` };
  return { ran: true, count: rows.length, failed };
}
