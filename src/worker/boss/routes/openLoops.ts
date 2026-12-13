/**
 * OPEN LOOPS (owner ruling, 1 Nov 2026: "Open Loops is the one list of everything approved but not
 * finished"). Rows in D1 `owner_open_loops` (migration 0331); rules in src/shared/boss/openLoops/openLoops.mjs;
 * the page is ☰ More → Open Loops (/?tab=loops).
 *
 *   GET  /                 { loops, waiting, names, today }  every open row + closed in the last 30 days; each row
 *                          carries its derived `state` (open | parked | unproven | decide, openLoops.mjs stateOf)
 *   POST /                 create { title, finish_line, next_step, owner, next_date, business, section, blocked_by, proof_pr,
 *                          due_date, link } — or `state` instead of `section` (5 Dec 2026, the weekly board and
 *                          ~/bin/loop): state "open" with no suggested day gets today, so it lands in this week
 *   PUT  /:id              edit any of those (moving to parked clears the date: parked rows are never chased;
 *                          section "proving" = landed, waiting on proof, needs proof_pr "owner/repo#123")
 *   POST /:id/close        { reason } — the real outcome, never "PR merged"
 *   POST /intake           a repo's named stop: { repo, stop, finish_line, next_step?, owner?, business?, next_date?, cleared? }
 *                          upserts by source_key (repo#STOP); `cleared: true` closes it "outcome reached".
 *   POST /intake-token     mints the intake's machine token (shown once; only its SHA-256 is kept)
 *
 * The intake is the one path outside the session gate (index.ts): a CI runner in another repo holds
 * only `BOSS_OPEN_LOOPS_TOKEN`, which can do nothing but post to /intake — never the passcode.
 */
import { putMorningSection } from "../mail/morningSection";
import { Hono } from "hono";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import type { Env, Vars } from "../env";
import { ok, badRequest, notFound, AppError } from "../lib/http";
import { newId } from "../lib/id";
import { getSetting, setSetting } from "../lib/settings";
import { readSession } from "../auth";
import { dayIdInZone, wallClock } from "../../../shared/boss/timezone";
import { BRAIN_SLUGS } from "../../../shared/boss/brains/brain.mjs";
import { MORNING_SECTIONS } from "../../../shared/boss/mail/morningSections.mjs";
import { HER, UNDATED_SECTIONS, STATE_SECTION, stateOf, loopKey, loopProblems, proofPrProblem, morningSection, systemRow, repairsDue, remindersDue, reminderEmail, sourceKeyOf, visibleLoops, isOwner, isDay, isProofPr, proofVerdict, proofCloseReason, rowsWaitingOn, pushedLater, repairReasons, type Loop } from "../../../shared/boss/openLoops/openLoops.mjs";
import { admitTask } from "../tasks/admit";
import { PENDING_READ, readLoopScope } from "../openLoops/scopeRead";
import { parseScope, scopeRefusal } from "../../../shared/boss/openLoops/scope.mjs";
import { appToken } from "../cron/githubApp";
import { needsHer } from "../../../shared/boss/mail/noticeGate.mjs";

export const openLoops = new Hono<{ Bindings: Env; Variables: Vars }>();

export const INTAKE_PATH = "/api/open-loops/intake";
export const TOKEN_KEY = "open_loops_intake_token_sha256";
const ORIGIN = "https://boss.sequoiataylor.com";
const FIELDS = ["title", "finish_line", "next_step", "owner", "next_date", "business", "section", "blocked_by", "proof_pr", "long_build", "due_date", "link"] as const;

/**
 * `state` IN, `section` STORED (5 Dec 2026): a writer may name the state; it becomes the section here, and
 * an "open" row with no suggested day gets today (Central), so "open" never reads back as "needs decision".
 * Callers that send `section` are untouched. Mutates and returns `b`.
 */
function stateToSection(b: Record<string, any> | null, today: string, current?: { next_date?: string | null }) {
  if (!b || typeof b.state !== "string") return b;
  const state = b.state as keyof typeof STATE_SECTION;
  b.section = STATE_SECTION[state];
  if (state === "open" && !b.next_date && !current?.next_date) b.next_date = today;
  delete b.state;
  return b;
}

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function allLoops(db: D1Database, since = 0): Promise<Loop[]> {
  const { results } = await db.prepare(`SELECT * FROM owner_open_loops WHERE status = 'open' OR closed_at >= ? ORDER BY created_at`).bind(since).all<Loop>();
  return results ?? [];
}

async function employeeNames(db: D1Database): Promise<Record<string, string>> {
  const { results } = await db.prepare(`SELECT id, name FROM employees`).all<{ id: string; name: string }>().catch(() => ({ results: [] as { id: string; name: string }[] }));
  return Object.fromEntries((results ?? []).map((e) => [e.id, String(e.name).split(" ")[0] ?? e.name]));
}

async function blockerProblem(db: D1Database, id: string | null | undefined, self?: string): Promise<string | null> {
  if (id == null || id === "") return null;
  if (id === self) return "a row cannot wait on itself";
  const b = await db.prepare(`SELECT id FROM owner_open_loops WHERE id = ?`).bind(id).first();
  return b ? null : "blocked_by is another loop's id";
}

openLoops.get("/", async (c) => {
  const now = Date.now();
  const loops = await allLoops(c.env.DB, now - 30 * 86_400_000);
  const { waiting } = visibleLoops(loops);
  const names = await employeeNames(c.env.DB);
  // Each open row says why it is a repair item (moved back twice, no owner that exists), or nothing.
  return ok(c, { loops: loops.map((l) => ({ ...l, state: stateOf(l), repair: repairReasons(l, names) })), waiting, names, today: dayIdInZone(now) });
});

openLoops.post("/", async (c) => {
  const b = (await c.req.json().catch(() => null)) as Record<string, any> | null;
  const problems = loopProblems(b, { slugs: BRAIN_SLUGS });
  const blocker = await blockerProblem(c.env.DB, b?.blocked_by);
  if (blocker) problems.push(blocker);
  if (problems.length) throw badRequest("That is not an open loop", problems.join("; "));
  const now = Date.now();
  stateToSection(b, dayIdInZone(now));
  const section = b!.section ?? "not_finished";
  /*
   * THE SAME TITLE IS ONE ROW (owner, 13 Nov 2026: a job that stopped posted "Codex stopped … on
   * Tuesday queue job" every few hours, and her morning email listed it five times). An open row
   * with the same title, case and spacing aside, is kept and its words refreshed; her edits to its
   * owner, date and business stand, as on the intake. A closed row is history: a new one opens.
   */
  // A row still waiting for its read (pending_read) is the same row too: a retry never files it twice.
  const open = (await c.env.DB.prepare(`SELECT id, title, status FROM owner_open_loops WHERE status IN ('open', '${PENDING_READ}') ORDER BY created_at`).all<{ id: string; title: string; status: string }>()).results ?? [];
  const same = open.find((l) => loopKey(l.title) === loopKey(b!.title));
  if (same) {
    await c.env.DB.prepare(`UPDATE owner_open_loops SET finish_line = ?, next_step = COALESCE(?, next_step), updated_at = ? WHERE id = ?`)
      .bind(b!.finish_line.trim(), b!.next_step ?? null, now, same.id).run();
    return ok(c, { loop: await c.env.DB.prepare(`SELECT * FROM owner_open_loops WHERE id = ?`).bind(same.id).first(), deduped: true, ...(same.status === PENDING_READ ? { pending: true } : {}) });
  }
  /*
   * ONLY A TRUE LOOP GETS A ROW (her ask 11 Dec 2026: "figuring out wtf goes in as a row"). A model reads the new
   * row's meaning (`readLoopScope`): a standing rule goes to the rules registry, a same-day small task is just done.
   * The Worker reads it on the free lanes only, never the Claude API (her ruling 11 Dec 2026). No free answer, or a
   * private row: it is saved as pending_read (202), counted nowhere, and the Mac reads it on the plan lanes
   * (POST /:id/scope); never let in unread. A same-title refresh above is not a new row.
   */
  const scope = await readLoopScope(c.env, b!);
  if (scope.status === "ok") {
    const refused = scopeRefusal(scope.kind, scope.reason);
    if (refused) throw new AppError(422, refused.message, refused.hint);
  }
  const status = scope.status === "ok" ? "open" : PENDING_READ;
  const id = newId("olp");
  // A row about the system's own work (a stopped job, a queue, an agent's run) is never filed as
  // hers, whoever posts it: it is the team's row, and overdue it becomes a repair (`systemRow`).
  const owner = b!.owner === HER && systemRow({ title: b!.title }) ? (/codex/i.test(b!.title) ? "codex" : "claude") : b!.owner;
  await c.env.DB.prepare(
    `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, source_key, blocked_by, proof_pr, long_build, due_date, link, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?,?)`,
  ).bind(id, b!.title.trim(), b!.finish_line.trim(), b!.next_step ?? null, owner, UNDATED_SECTIONS.includes(section) ? null : (b!.next_date || null), b!.business, section,
    status, b!.source ?? "manual", b!.blocked_by || null, b!.proof_pr || null, b!.long_build ? 1 : 0, b!.due_date || null, b!.link || null, now, now).run();
  const loop = await c.env.DB.prepare(`SELECT * FROM owner_open_loops WHERE id = ?`).bind(id).first();
  if (status === PENDING_READ) {
    return ok(c, { loop, pending: true, message: "Saved as waiting to be read: it is not an open row until the Mac reads it (within minutes while the Mac is on).", why: scope.status === "pending" ? scope.why : null }, 202);
  }
  return ok(c, { loop }, 201);
});

/**
 * THE MAC'S READ OF A WAITING ROW (her ruling 11 Dec 2026: the Claude API is the last resort). scripts/ops/open-loops-pending.mjs,
 * on the Mac's five-minute poll, reads each pending_read row on the plan lanes (the API last) and posts the verdict here.
 *   GET  /pending-reads   the rows waiting, oldest first
 *   POST /:id/scope       { kind, reason, reader }: a loop opens; a rule or small task is closed with the refusal's words
 */
openLoops.get("/pending-reads", async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT * FROM owner_open_loops WHERE status = ? ORDER BY created_at LIMIT 50`).bind(PENDING_READ).all();
  return ok(c, { pending: results ?? [] });
});

openLoops.post("/:id/scope", async (c) => {
  const id = c.req.param("id");
  const b = (await c.req.json().catch(() => null)) as { kind?: unknown; reason?: unknown; reader?: unknown } | null;
  const verdict = parseScope(JSON.stringify({ kind: b?.kind, reason: b?.reason }));
  if (!verdict) throw badRequest("That read was not saved", "Send { kind: loop | rule | small_task, reason } from a model's read.");
  const reader = String(b?.reader ?? "").slice(0, 60);
  if (!reader) throw badRequest("That read was not saved", "Name the lane that read it (reader).");
  const refused = scopeRefusal(verdict.kind, verdict.reason);
  const now = Date.now();
  // Only a row still waiting moves: a row already read, closed or edited open is never flipped by a late verdict.
  const r = refused
    ? await c.env.DB.prepare(`UPDATE owner_open_loops SET status = 'closed', closed_reason = ?, closed_at = ?, updated_at = ? WHERE id = ? AND status = ?`)
      .bind(`Not an open loop (read by ${reader}): ${refused.message} ${refused.hint}`.slice(0, 400), now, now, id, PENDING_READ).run()
    : await c.env.DB.prepare(`UPDATE owner_open_loops SET status = 'open', updated_at = ? WHERE id = ? AND status = ?`).bind(now, id, PENDING_READ).run();
  if (!r.meta.changes) throw notFound("No row waiting to be read with that id");
  return ok(c, { id, outcome: refused ? "refused" : "opened", kind: verdict.kind, reader });
});

openLoops.put("/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM owner_open_loops WHERE id = ?`).bind(id).first<Loop>();
  if (!row) throw notFound("No open loop with that id");
  const b = (await c.req.json().catch(() => null)) as Record<string, any> | null;
  const problems = loopProblems(b, { partial: true, slugs: BRAIN_SLUGS });
  if (b && "blocked_by" in b) { const p = await blockerProblem(c.env.DB, b.blocked_by, id); if (p) problems.push(p); }
  if (problems.length) throw badRequest("That edit was not saved", problems.join("; "));
  stateToSection(b, dayIdInZone(Date.now()), row);
  const next: Record<string, any> = { ...row };
  for (const k of FIELDS) if (b && k in b) next[k] = typeof b[k] === "string" ? b[k].trim() || null : b[k];
  next.long_build = next.long_build ? 1 : 0;
  if (UNDATED_SECTIONS.includes(next.section)) next.next_date = null;
  // Moving the suggested day or the deadline LATER counts once per edit; twice makes the row a repair item.
  const pushed = pushedLater(row.next_date, next.next_date) || pushedLater(row.due_date, next.due_date);
  next.date_pushes = Number(row.date_pushes ?? 0) + (pushed ? 1 : 0);
  const proof = proofPrProblem(next);
  if (proof) throw badRequest("That edit was not saved", proof);
  // "Bring back" reopens a parked row, and editing a closed row reopens it only when asked.
  // A row waiting to be read (pending_read) is never opened by an edit: only the Mac's read opens it (POST /:id/scope).
  if (b?.reopen === true && row.status === "closed") { next.status = "open"; next.closed_reason = null; next.closed_at = null; }
  await c.env.DB.prepare(
    `UPDATE owner_open_loops SET title = ?, finish_line = ?, next_step = ?, owner = ?, next_date = ?, business = ?, section = ?, blocked_by = ?,
       proof_pr = ?, long_build = ?, due_date = ?, link = ?, status = ?, closed_reason = ?, closed_at = ?, date_pushes = ?, updated_at = ? WHERE id = ?`,
  ).bind(next.title, next.finish_line, next.next_step, next.owner, next.next_date, next.business, next.section, next.blocked_by,
    next.proof_pr ?? null, next.long_build, next.due_date ?? null, next.link ?? null, next.status, next.closed_reason, next.closed_at, next.date_pushes, Date.now(), id).run();
  return ok(c, { loop: await c.env.DB.prepare(`SELECT * FROM owner_open_loops WHERE id = ?`).bind(id).first() });
});

openLoops.post("/:id/close", async (c) => {
  const id = c.req.param("id");
  const b = (await c.req.json().catch(() => null)) as { reason?: string } | null;
  const reason = String(b?.reason ?? "").trim();
  if (!reason) throw badRequest("Say the real outcome", "A loop closes on what happened (live, selling, in store), never on \"PR merged\".");
  const r = await c.env.DB.prepare(`UPDATE owner_open_loops SET status = 'closed', closed_reason = ?, closed_at = ?, updated_at = ? WHERE id = ? AND status IN ('open', '${PENDING_READ}')`)
    .bind(reason.slice(0, 400), Date.now(), Date.now(), id).run();
  if (!r.meta.changes) throw notFound("No open loop with that id");
  return ok(c, { closed: id });
});

/** Mints the intake token. Returned once; only its hash is kept, so a new mint retires the old one. */
openLoops.post("/intake-token", async (c) => {
  const token = `olt_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
  await setSetting(c.env.DB, TOKEN_KEY, await sha256(token));
  return ok(c, { token }, 201);
});

/**
 * THE MACHINE TOKEN'S ONE CHECK: `Bearer olt_<64 hex>` against its SHA-256 in settings. Used by the
 * intake below and the two machine reads (growth/aiAnswers.ts GET ai-misses, routes/growth.ts GET
 * backlink-orders); index.ts lets exactly those paths past the session check. One token, one check.
 */
const MACHINE_TOKEN = /^Bearer\s+(olt_[a-f0-9]{64})$/;
export async function machineTokenOk(c: Context<{ Bindings: Env; Variables: Vars }>): Promise<boolean> {
  const m = MACHINE_TOKEN.exec(c.req.header("authorization") ?? "");
  if (!m) return false;
  const want = await getSetting(c.env.DB, TOKEN_KEY);
  return Boolean(want) && want === (await sha256(m[1]!));
}

/** The intake's door: the machine token, or (for her Mac's jobs) a normal session. */
async function intakeAllowed(c: Context<{ Bindings: Env; Variables: Vars }>): Promise<boolean> {
  if (MACHINE_TOKEN.test(c.req.header("authorization") ?? "")) return machineTokenOk(c);
  return Boolean(await readSession(c.env, getCookie(c, "boss_session")));
}

openLoops.post("/intake", async (c) => {
  if (!(await intakeAllowed(c))) throw new AppError(401, "Locked");
  const b = (await c.req.json().catch(() => null)) as Record<string, any> | null;
  const key = sourceKeyOf(b?.repo, b?.stop);
  if (!key) throw badRequest("Send { repo: \"owner/name\", stop: \"NAMED_STOP\", finish_line }");
  const now = Date.now();
  const row = await c.env.DB.prepare(`SELECT * FROM owner_open_loops WHERE source_key = ?`).bind(key).first<Loop>();
  if (b!.cleared === true) {
    if (!row || row.status !== "open") return ok(c, { key, action: "nothing open" });
    await c.env.DB.prepare(`UPDATE owner_open_loops SET status = 'closed', closed_reason = 'outcome reached', closed_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, row.id).run();
    return ok(c, { key, action: "closed", id: row.id });
  }
  const finish = String(b!.finish_line ?? "").trim();
  if (!finish || finish.length > 300) throw badRequest("finish_line is the real outcome in plain words");
  const owner = isOwner(b!.owner) ? b!.owner : "claude";
  const business = BRAIN_SLUGS.includes(b!.business) ? b!.business : "spry";
  const nextDate = isDay(b!.next_date) ? b!.next_date : dayIdInZone(now + 2 * 86_400_000);
  const nextStep = typeof b!.next_step === "string" ? b!.next_step.slice(0, 400) : `Clear what stops ${String(b!.repo).split("/")[1]} and run its check again.`;
  const title = (typeof b!.title === "string" && b!.title.trim() ? b!.title.trim() : `${String(b!.repo).split("/")[1]}: a step is stopped`).slice(0, 200);
  if (row) {
    // Still stopped: refresh the words, reopen if it had closed; her edits to owner/date/business stand.
    await c.env.DB.prepare(`UPDATE owner_open_loops SET finish_line = ?, next_step = ?, status = 'open', closed_reason = NULL, closed_at = NULL,
        section = 'not_finished', next_date = COALESCE(next_date, ?), updated_at = ? WHERE id = ?`).bind(finish, nextStep, nextDate, now, row.id).run();
    return ok(c, { key, action: row.status === "open" ? "kept" : "reopened", id: row.id });
  }
  const id = newId("olp");
  await c.env.DB.prepare(
    `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, source_key, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,'not_finished','open','named_stop',?,?,?)`,
  ).bind(id, title, finish, nextStep, owner, nextDate, business, key, now, now).run();
  return ok(c, { key, action: "opened", id }, 201);
});

// ─── A row closes itself when its proof passes (owner, 4 Dec 2026) ─────────────────────────────────

/** At most this many PRs' verdicts are read in one daily run (a rotating slice), so the tick's subrequests stay small. */
export const PROOF_READS_PER_RUN = 60;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Every comment on one PR, or null when GitHub did not answer (the rows are then left exactly as they are). */
async function prComments(pr: string, token: string | undefined, fetchImpl: Fetch): Promise<unknown[] | null> {
  const [repo, n] = pr.split("#");
  const out: unknown[] = [];
  for (let page = 1; page <= 5; page++) {
    let r: Response;
    try {
      r = await fetchImpl(`https://api.github.com/repos/${repo}/issues/${n}/comments?per_page=100&page=${page}`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "boss-os-open-loops", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      });
    } catch { return null; }
    if (!r.ok) return null;
    const got = await r.json().catch(() => null);
    if (!Array.isArray(got)) return null;
    out.push(...got);
    if (got.length < 100) return out;
  }
  return out;
}

/**
 * CLOSE EVERY OPEN ROW WHOSE PROOF PASSED. For each PR named in an open row's `proof_pr` (any section),
 * reads the PR's comments and, on a passing live verdict (`proofVerdict`), closes each open row waiting on
 * it with the reason "<repo> #<n> live check passed <day>: <what it saw> — <the verdict's link>". FAIL,
 * COULDNT-CHECK, no verdict yet, or GitHub not answering: the row is untouched (never closed on unknown);
 * the unread PRs are counted, never dropped silently. Returns what it did.
 */
export async function closeProvenLoops(env: Env, loops: Loop[], now: number, fetchImpl: Fetch = fetch): Promise<{ checked: number; closed: string[]; unread: string[]; waiting: number }> {
  const prs = [...new Set(loops.filter((l) => l.status === "open" && isProofPr(l.proof_pr)).map((l) => l.proof_pr as string))].sort();
  const per = PROOF_READS_PER_RUN;
  const start = prs.length > per ? (Math.floor(now / 86_400_000) * per) % prs.length : 0;
  const slice = prs.length > per ? [...prs.slice(start), ...prs.slice(0, start)].slice(0, per) : prs;
  const app = slice.length ? await appToken(env, now, fetchImpl).catch(() => ({ token: null })) : { token: null };
  const closed: string[] = [];
  const unread: string[] = [];
  for (const pr of slice) {
    let comments = await prComments(pr, app.token ?? env.GITHUB_SEQ23_PAT, fetchImpl);
    // The app is installed on boss-os only: a refused read of another repo is tried once more with the PAT.
    if (!comments && app.token && env.GITHUB_SEQ23_PAT) comments = await prComments(pr, env.GITHUB_SEQ23_PAT, fetchImpl);
    if (!comments) { unread.push(pr); continue; }
    const v = proofVerdict(comments, pr);
    if (v?.verdict !== "PASS") continue;
    const reason = proofCloseReason(pr, v, dayIdInZone(v.at));
    for (const l of rowsWaitingOn(loops, pr)) {
      const r = await env.DB.prepare(`UPDATE owner_open_loops SET status = 'closed', closed_reason = ?, closed_at = ?, updated_at = ? WHERE id = ? AND status = 'open'`)
        .bind(reason, now, now, l.id).run();
      if (r.meta?.changes) { closed.push(l.id); l.status = "closed"; l.closed_reason = reason; l.closed_at = now; }
    }
  }
  return { checked: slice.length - unread.length, closed, unread, waiting: prs.length };
}

// ─── The daily chase (the hourly tick, src/worker/index.ts) ─────────────────────────────────────────

const SECTION = "open_loops";
const JOB = "open-loops";
/** The section is written once per Central day, from this hour (before the 06:40 email). */
export const WRITE_FROM_HOUR = 5;

const centralHour = (now: number): number => wallClock(now).h;

/**
 * ONCE A DAY: writes the "open_loops" morning section (an empty list included, so a missing copy
 * means this did not run), opens one repair per overdue row Danielle can do (three days past its date)
 * and one reminder email per slot for a row that needs her (`overdueRoute`),
 * through the same admission every repair uses. Returns what it did, never silence.
 */
export async function runOpenLoopsDaily(env: Env, now = Date.now()): Promise<{ ran: boolean; reason?: string; shown?: number; overdue?: number; repairs?: string[]; not_admitted?: string[]; reminders?: string[]; proof?: { checked: number; closed: string[]; unread: string[]; waiting: number } }> {
  if (!MORNING_SECTIONS.includes(SECTION)) return { ran: false, reason: "NAMED STOP [OPEN_LOOPS_SECTION_UNREGISTERED]" };
  const today = dayIdInZone(now);
  if (centralHour(now) < WRITE_FROM_HOUR) return { ran: false, reason: "before 05:00 Central" };
  const prev = await env.DB.prepare(`SELECT day, job FROM morning_sections WHERE section = ?`).bind(SECTION).first<{ day: string; job: string }>();
  if (prev?.day === today && prev.job === JOB) return { ran: false, reason: "already written today" };

  const loops = await allLoops(env.DB, now);
  // Proven rows close first, so the morning section never chases a row whose proof already passed.
  const proof = await closeProvenLoops(env, loops, now).catch((e) => ({ checked: 0, closed: [] as string[], unread: [`all (${e instanceof Error ? e.message : String(e)})`], waiting: 0 }));
  const names = await employeeNames(env.DB);
  const sec = morningSection(loops, today, { origin: ORIGIN, names });
  const obj = { section: SECTION, at: new Date(now).toISOString(), decide: [], rows: [], title: sec.title, lines: sec.lines, link: sec.link };
  const problems = await putMorningSection(env.DB, { section: SECTION, job: JOB, day: today, obj, now });
  if (problems.length) return { ran: false, reason: `NAMED STOP [OPEN_LOOPS_SECTION_REFUSED] ${problems.join("; ")}` };

  const opened: string[] = [];
  const skipped: string[] = [];
  for (const l of repairsDue(loops, today)) {
    const who = l.owner === "claude" || l.owner === "codex" ? l.owner : names[l.owner] ?? l.owner;
    /*
     * ONE ROW THAT CANNOT BE ADMITTED NEVER LOSES THE REST OF THE PASS (17 Nov 2026). A row naming a
     * repository the grid excludes ("Unsaved edits in ~/GitHub/founder-dilution-dashboard") makes
     * admission refuse with the grid's reason; before, that throw escaped this loop and every
     * remaining repair and every reminder of the run was lost. The reason is recorded and the pass
     * carries on; `repair_for` is not set, so the row stays visible in the morning section.
     */
    let r: Awaited<ReturnType<typeof admitTask>>;
    try {
      r = await admitTask(env, {
        title: `Open loop overdue: ${l.title} [${l.id}]`,
        lane: "ops",
        employee_id: "emp_repo",
        input: {
          origin: "repair", repair_kind: "open_loop_overdue", loop_id: l.id,
          prompt: `Open Loops (☰ More → Open Loops in Boss OS): the row "${l.title}" (${l.id}), owned by ${who}, was due ${l.next_date} and is more than three days late. Finish line: ${l.finish_line}. Next step: ${l.next_step ?? "not written"}. Do the next step, or find what stops it and fix that at source. Then update the row through PUT /api/boss/open-loops/${l.id} with a new next step and date, or close it with the real outcome (POST /api/boss/open-loops/${l.id}/close). Never close it on "PR merged".`,
        },
      } as any);
    } catch (e) {
      console.error(`open loops: the repair for ${l.id} was not admitted (${e instanceof Error ? e.message : String(e)})`);
      skipped.push(l.id);
      continue;
    }
    if (!r.created) { console.error(`open loops: the repair for ${l.id} was not admitted (${r.reason ?? "no reason"})`); continue; }
    await env.DB.prepare(`UPDATE owner_open_loops SET repair_for = ? WHERE id = ?`).bind(l.next_date, l.id).run();
    opened.push(l.id);
  }
  /*
   * AN OVERDUE LOOP THAT NEEDS HER STOPS AND REMINDS HER (owner, 2 Nov 2026: "if Danielle can do it
   * she should but if not stop and remind me"). No Danielle job, no Decide, no plan: one plain
   * three-part reminder through the existing notice drain (boss_task_notices → task-notices.mjs on
   * her Mac), once per slot (`<next_date>#<n>` in secret_name keeps it to one per slot).
   *
   * ON THE UPDATES PAGE, NOT BY EMAIL (owner, 7 Nov 2026: fifteen "Reminder:" emails in one minute).
   * The overdue rows are already one folded list in this morning section; the reminder is a row on
   * ☰ More → Updates and counted in the morning email's one Updates line (noticeGate.mjs).
   */
  const reminded: string[] = [];
  for (const { loop: l, slot, nth, late } of remindersDue(loops, today)) {
    const already = await env.DB.prepare(`SELECT id FROM boss_task_notices WHERE task_id = ? AND kind = 'open_loop_reminder' AND secret_name = ? LIMIT 1`).bind(l.id, slot).first();
    if (already) continue;
    const mail = reminderEmail(l, { origin: ORIGIN, late, nth, names });
    await env.DB.prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, secret_name, needs_her) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).bind(newId("tnt"), l.id, "ops", "Simone", "open_loop_reminder", mail.subject, mail.body, now, slot, needsHer({ kind: "open_loop_reminder" }) ? 1 : 0).run();
    reminded.push(l.id);
  }
  return { ran: true, shown: visibleLoops(loops).shown.length, overdue: sec.lines.length, repairs: opened, ...(skipped.length ? { not_admitted: skipped } : {}), reminders: reminded, proof };
}
