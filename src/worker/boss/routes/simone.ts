import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { readSession } from "../auth";
import { bodyLimit } from "hono/body-limit";
import type { Env, Vars } from "../env";
import { claimSimone, claimedSimone, fileSimoneDaily, fileSimoneMessage, releaseSimone, replySimone, simoneMessageStatus, finishSimoneHandoff } from "../agents/simone";
import { wakeCheck, type MacReport } from "../agents/wake";
import { finishTech, type SecondItem } from "../agents/simoneTechRun";
import { SECOND_CHECKS, TECH_HOLDS } from "../../../shared/boss/techDoor.mjs";
import { AppError, badRequest, notFound, ok } from "../lib/http";
import { machineTokenOk, sha256 } from "./openLoops";
import { about, fill, hasPlaceholder, namesFor, withoutNames } from "../agents/mailNames";
import { recordAgentDecision } from "./decisions";
import { simoneDecision, simoneWhy } from "../../../shared/boss/decisions/decisions.mjs";
import { readJsonObject } from "../router/types";
import { CONNECT_REASONS, ConnectRefused, connectSimoneGoogle, disconnectSimoneGoogle, simoneAccountGate, simoneAccounts, startSimoneGoogle, switchSimoneAccount } from "../agents/simoneAccounts";
import { saveMailNames, simoneTool } from "../agents/simoneTools";
import { guardedSimoneTool } from "../agents/actionLog";
import { cloudTurnHeld, operatingStopped, setOperatingStop, STILL_STOPPING } from "../lib/operatingStop";
import { operatingInputs, operatingReport, storeOperatingReport } from "../agents/simoneOperations";
import { beat } from "../agents/heartbeat";
import { FREE_LANES } from "../router/freeModel";
import { clearSeatRefused, noteSeatRefused, seatLane } from "../agents/seatRefused";
import { heldByAnotherTurn } from "../agents/agentTurn";
import { dueFollowups, markFollowupChased } from "../agents/simoneAsks";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { getSettings, setSetting } from "../lib/settings";
import { BODY_MAX_BYTES, COPY_SEEN_KEY, MEMORY_GROUPS, MEMORY_SOURCES, copyProblems, mergedCopy, settingKey } from "../../../shared/boss/simone/memoryCopy.mjs";

export const simone = new Hono<{ Bindings: Env; Variables: Vars }>();
export const SIMONE_MACHINE_PATHS: ReadonlySet<string> = new Set([
  "/api/simone/operations/inputs", "/api/simone/operations/report",
  "/api/simone/followups/due", "/api/simone/followups/chased",
  "/api/simone/tool", "/api/simone/handoff", "/api/simone/claim", "/api/simone/claimed", "/api/simone/release", "/api/simone/tech-done", "/api/simone/reply", "/api/simone/wake", "/api/simone/wake-check",
  "/api/simone/memory-copy", "/api/simone/memory-copy/failed", "/api/simone/memory-copy/ran", "/api/simone/names",
]);

export function readSimoneText(body: { text?: unknown } | null) {
  if (typeof body?.text !== "string" || !body.text.trim()) throw badRequest("Type a message for Simone first.");
  if (new TextEncoder().encode(body.text).length > 60_000) throw badRequest("This message is longer than Simone's message box can hold.");
  return body.text.trim();
}

simone.get("/accounts", async (c) => {
  c.header("Cache-Control", "no-store");
  return ok(c, { accounts: await simoneAccounts(c.env) });
});

simone.post("/accounts/connect", async (c) => {
  c.header("Cache-Control", "no-store");
  return ok(c, { url: await startSimoneGoogle(c.env, c.get("session").id) });
});

simone.get("/accounts/callback", async (c) => {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  const employee = "/?employee=emp_chief&google=";
  try {
    // Google sends ?error=access_denied (and no code) when she cancels or refuses: that is a "google" reason, and
    // Google's own words are never copied onto the page.
    if (c.req.query("error")) throw new ConnectRefused(400, "Google did not finish the sign-in.", "google");
    await connectSimoneGoogle(c.env, c.get("session").id, c.req.query("state") ?? "", c.req.query("code") ?? "");
    return c.redirect(employee + "connected");
  } catch (err) {
    // One short code from a fixed list (never a message), so the page can say in one plain sentence what to fix.
    const reason = err instanceof ConnectRefused && (CONNECT_REASONS as readonly string[]).includes(err.reason) ? err.reason : "google";
    return c.redirect(`${employee}error&reason=${reason}`);
  }
});

simone.post("/accounts/switch", async (c) => {
  const body = await c.req.json<{ address?: unknown; enabled?: unknown }>().catch(() => null);
  if (typeof body?.enabled !== "boolean") throw badRequest("Choose on or off.");
  await switchSimoneAccount(c.env, body.address, body.enabled);
  return ok(c, { accounts: await simoneAccounts(c.env) });
});

simone.post("/accounts/disconnect", async (c) => {
  const body = await c.req.json<{ address?: unknown }>().catch(() => null);
  await disconnectSimoneGoogle(c.env, body?.address);
  return ok(c, { accounts: await simoneAccounts(c.env) });
});

// The still-stopping line is read here too, so a reloaded page keeps it until the turn is gone.
simone.get("/stop", async (c) => {
  const stopped = await operatingStopped(c.env.DB);
  return ok(c, { stopped, ...(stopped && (await cloudTurnHeld(c.env.DB)) ? { note: STILL_STOPPING } : {}) });
});

simone.post("/stop", async (c) => {
  const body = await c.req.json<{ stopped?: unknown }>().catch(() => null);
  if (typeof body?.stopped !== "boolean") throw badRequest("Choose stop or resume.");
  const done = await setOperatingStop(c.env, body.stopped, Date.now());
  return ok(c, { stopped: done.stopped, ...(done.stillStopping ? { note: STILL_STOPPING } : {}) });
});

simone.post("/message", async (c) => {
  const body = readSimoneText(await c.req.json<{ text?: string }>().catch(() => null));
  return ok(c, { taskId: await fileSimoneMessage(c.env, { source: "boss_page", subject: "Message to Simone", body }) }, 201);
});

simone.get("/message/:id", async (c) => {
  const result = await simoneMessageStatus(c.env, c.req.param("id"));
  if (!result) throw notFound("No Simone message with that id.");
  // Her page only; the stored reply keeps the placeholder.
  return ok(c, result.reply ? { ...result, reply: fill(result.reply, await namesFor(c.env.DB, [result.reply])) } : result);
});

simone.post("/claim", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "claim");
  const b = await c.req.json<{ tech?: unknown; stuck?: unknown; booked?: unknown; bridge?: unknown }>().catch(() => null);
  return ok(c, { call: await claimSimone(c.env, Date.now(), false, null, b?.tech === true, b?.stuck === true, null, b?.booked === true, b?.bridge === true, null, true) });
});

/** A tech repair run is over: a PR number or none, and a hold code. The Worker reads GitHub itself before DONE. */
simone.post("/tech-done", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "tech-done");
  const b = await c.req.json<{ id?: unknown; lease?: unknown; pr?: unknown; held?: unknown; note?: unknown; read?: unknown; head_sha?: unknown }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !Number.isSafeInteger(b.lease) ||
      (b.pr !== undefined && (!Number.isSafeInteger(b.pr) || (b.pr as number) < 1)) ||
      (b.note !== undefined && !(typeof b.note === "string" && b.note.length <= 900)) ||
      (b.held !== undefined && !(typeof b.held === "string" && Object.hasOwn(TECH_HOLDS, b.held))) ||
      (b.head_sha !== undefined && !(typeof b.head_sha === "string" && /^[0-9a-f]{40}$/.test(b.head_sha))) ||
      (b.read !== undefined && !(Array.isArray(b.read) && b.read.length === SECOND_CHECKS.length && b.read.every((i) =>
        !!i && Number.isInteger(i.n) && typeof i.ok === "boolean" && (i.note === undefined || (typeof i.note === "string" && i.note.length <= 200)))))) {
    throw badRequest("A task and lease are required.");
  }
  return ok(c, { finished: await finishTech(c.env, { id: b.id, lease: b.lease as number,
    ...(b.pr ? { pr: b.pr as number } : {}), ...(b.held ? { held: b.held as string } : {}), ...(b.note ? { note: b.note as string } : {}),
    ...(b.read ? { read: b.read as SecondItem[] } : {}), ...(b.head_sha ? { head_sha: b.head_sha as string } : {}) }) });
});

/** Her Mac's one-minute check (scripts/ops/agent-wake.mjs): no model, names whom to start. */
simone.post("/wake-check", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const b = await c.req.json<MacReport>().catch(() => null);
  if (!b || typeof b !== "object") throw badRequest("Which agent jobs are loaded is required.");
  return ok(c, await wakeCheck(c.env, b));
});

/** A GitHub run reads the one call it was started for. It claims nothing: the Worker claimed before it dispatched. */
simone.post("/claimed", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "claimed");
  const b = await c.req.json<{ id?: unknown; lease?: unknown; turn?: unknown }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !Number.isSafeInteger(b.lease) || typeof b.turn !== "string" || !b.turn) {
    throw badRequest("A task, lease and turn are required.");
  }
  return ok(c, { call: await claimedSimone(c.env, b.id, b.lease as number, b.turn) });
});

simone.post("/release", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "release");
  const b = await c.req.json<{ id: string; lease: number; code: string; partial?: { text?: unknown; work?: unknown }; zero?: unknown; draft?: { lane?: unknown; text?: unknown; needs_tools?: unknown } }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !Number.isSafeInteger(b.lease) || typeof b.code !== "string" || !/^[A-Z0-9_]{1,50}$/.test(b.code)) throw badRequest("A task, lease and stop code are required.");
  const p = b.partial;
  if ((b.zero !== undefined && typeof b.zero !== "boolean") || (p !== undefined && (
    typeof p !== "object" || p === null || typeof p.text !== "string" || p.text.length > 20_000 || !Array.isArray(p.work) ||
    !p.work.length || p.work.length > 100 || p.work.some((item) => typeof item !== "string" || !item.trim() || item.length > 200))) ||
    (b.zero === true && p !== undefined)) throw badRequest("A partial result needs its reply and work receipts; a run with work is not empty.");
  const d = b.draft;
  if (d !== undefined && (typeof d !== "object" || d === null || !(FREE_LANES as readonly string[]).includes(d.lane as string) ||
    typeof d.text !== "string" || !d.text.trim() || d.text.length > 4_000 || typeof d.needs_tools !== "boolean")) throw badRequest("A draft needs a free lane, its words and whether a tool is needed.");
  if (await heldByAnotherTurn(c.env.DB, b.id, b.lease, (b as { turn?: unknown }).turn)) return ok(c, { released: false });
  const lane = await seatLane(c.env.DB, b.id);
  const released = await releaseSimone(c.env, b.id, b.lease, b.code, {
    ...(p ? { partial: { text: p.text as string, work: p.work as string[] } } : {}), zero: b.zero === true,
    ...(d ? { draft: { lane: d.lane as string, text: d.text as string, needs_tools: d.needs_tools as boolean } } : {}),
  });
  // Only a release that took: a stale or made-up one raises nothing.
  if (released) await noteSeatRefused(c.env.DB, "simone", lane, b.code);
  return ok(c, { released });
});

simone.post("/reply", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "reply");
  const b = await c.req.json<{ id: string; lease: number; text: string; work: string[]; assignments?: unknown; stop?: "ACTION_RESTRICTED" }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !Number.isSafeInteger(b.lease) || typeof b.text !== "string" ||
      b.text.length > 20_000 || !Array.isArray(b.work) || b.work.length > 100 ||
      (b.stop !== undefined && (b.stop !== "ACTION_RESTRICTED" || b.assignments !== undefined)) ||
      b.work.some((item) => typeof item !== "string" || item.length > 200)) throw badRequest("A task, lease, reply and work receipts are required.");
  if (await heldByAnotherTurn(c.env.DB, b.id, b.lease, (b as { turn?: unknown }).turn)) return ok(c, { replied: false });
  const lane = await seatLane(c.env.DB, b.id);
  const result = b.assignments === undefined
    ? { replied: await replySimone(c.env, b) }
    : await finishSimoneHandoff(c.env, { ...b, assignments: b.assignments });
  if (result.replied) await clearSeatRefused(c.env.DB, "simone", lane);
  return ok(c, result);
});

/** The Mac's reading step hands over who sent each message and its subject. No run tool can call or read this. */
simone.post("/names", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "names");
  const b = await c.req.json<{ id?: unknown; lease?: unknown; names?: unknown }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !Number.isSafeInteger(b.lease) || !Array.isArray(b.names)) {
    throw badRequest("A Simone task, lease and names are required.");
  }
  return ok(c, await saveMailNames(c.env, { id: b.id, lease: b.lease as number, names: b.names }));
});

simone.post("/tool", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "tool");
  const b = await c.req.json<{ id: string; lease: number; tool: string; task?: unknown }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !Number.isSafeInteger(b.lease) || typeof b.tool !== "string" || b.tool.length > 60) {
    throw badRequest("A Simone task, lease and tool are required.");
  }
  // The action log (goal 1.5): checked before, written after with the router's cost; a write that cannot be logged does not run.
  const result = await guardedSimoneTool(c.env, b, () => simoneTool(c.env, b));
  if (containsCredential(JSON.stringify(result), c.env)) return ok(c, { ok: false, code: "SECRET_OUTPUT" });
  await simoneDecided(c.env, b, result);
  if (result.ok && await operatingStopped(c.env.DB)) return ok(c, { ok: false, code: "OWNER_STOPPED_OPERATIONS" });
  return ok(c, result);
});

/**
 * DECIDED FOR YOU (28 Nov 2026): a consequential tool that succeeded (`simoneDecision`) is also one row on her
 * Decided for you page, why = the message her run answers. Keyed on the run, the tool and its arguments, so a
 * retried call is one row. Never fails her tool: a refusal or outage is logged by name.
 */
async function simoneDecided(env: Env, b: { id: string; tool: string; task?: unknown }, result: any) {
  const args = typeof b.task === "string" && b.task.length <= 2000 ? readJsonObject(b.task) : null;
  const d = simoneDecision(b.tool, result, args);
  if (!d) return;
  const row = await env.DB.prepare(`SELECT input FROM tasks WHERE id = ?`).bind(b.id).first<{ input: string }>().catch(() => null);
  let message: { source?: string; subject?: string; body?: string } | null = null;
  try { message = row?.input ? JSON.parse(row.input) : null; } catch { message = null; }
  const ref = `simone:${b.id}:${b.tool}:${(await sha256(typeof b.task === "string" ? b.task : JSON.stringify(b.task ?? null))).slice(0, 16)}`;
  await recordAgentDecision(env.DB, { ...d, by: "Simone", business: "personal", why: simoneWhy(message), source: "agent", source_ref: ref });
}

simone.post("/handoff", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "handoff");
  const b = await c.req.json<{ id: string; lease: number; assignments: unknown }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !Number.isSafeInteger(b.lease)) throw badRequest("A Simone task and lease are required.");
  if (await heldByAnotherTurn(c.env.DB, b.id, b.lease, (b as { turn?: unknown }).turn)) return ok(c, { replied: false });
  return ok(c, await finishSimoneHandoff(c.env, b));
});

simone.get("/operations", async (c) => {
  const report = await operatingReport(c.env.DB);
  if (!report) throw new AppError(503, "Couldn't check: Simone has no operating inventory for today.");
  return ok(c, report);
});

simone.get("/operations/inputs", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const address = c.req.query("google_account");
  const inputs = await operatingInputs(c.env.DB, Date.now(), address === undefined);
  if (address !== undefined) {
    return ok(c, { ...inputs, googleEnabled: Boolean(await simoneAccountGate(c.env, address.toLowerCase(), "mail")) });
  }
  return ok(c, inputs);
});

simone.post("/operations/report",
  async (c, next) => {
    if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
    await next();
  },
  bodyLimit({ maxSize: 850_000, onError: () => { throw new AppError(413, "The operating report is too large."); } }),
  async (c) => ok(c, await storeOperatingReport(c.env, await c.req.json<unknown>().catch(() => null))),
);

/**
 * HER MEMORY, COPIED OFF THE MAC (16 Dec 2026, the owner: "keep the original copy on mac and just have a copy off
 * mac"). The Mac PUTs a read-only copy of a group of her files (src/shared/boss/simone/memoryCopy.mjs); a run off
 * the Mac GETs the newest of the Mac's copy and its own, file by file. Machine token only. A copy that holds a
 * credential is refused whole and named, never stored: a key belongs in the vault, never in her notes.
 */
simone.put("/memory-copy",
  async (c, next) => {
    if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
    await next();
  },
  bodyLimit({ maxSize: BODY_MAX_BYTES, onError: () => { throw new AppError(413, "This copy of her files is too large."); } }),
  async (c) => {
    const body = await c.req.json<{ group?: string; source?: string; files?: { path: string; text: string; modified?: string }[]; left_out?: string[] }>().catch(() => null);
    const problems = copyProblems(body);
    if (problems.length) throw badRequest(`This copy can't be kept: ${problems.slice(0, 3).join("; ")}.`);
    const b = body!;
    const withSecret = b.files!.filter((f) => containsCredential(f.text, c.env)).map((f) => f.path);
    if (withSecret.length) throw badRequest(`This copy can't be kept: ${withSecret.slice(0, 5).join(", ")} holds what looks like a key or password.`);
    const at = Date.now();
    await setSetting(c.env.DB, settingKey(b.group!, b.source!), JSON.stringify({ group: b.group, source: b.source, at, files: b.files, left_out: b.left_out ?? [] }));
    return ok(c, { kept: b.files!.length, at });
  },
);

/** The Mac finished a copy. An unchanged file is not sent again, so the files' own times can't say the Mac is alive. */
simone.post("/memory-copy/ran", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const at = Date.now();
  await setSetting(c.env.DB, COPY_SEEN_KEY, String(at));
  return ok(c, { at });
});

/** The Mac's copy failed: on Simone's list, once per failing streak a day, so a broken copy is never only a log line. */
simone.post("/memory-copy/failed", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const b = await c.req.json<{ why?: unknown; since?: unknown }>().catch(() => null);
  if (typeof b?.why !== "string" || !b.why.trim()) throw badRequest("Say why the copy failed.");
  const why = containsCredential(b.why, c.env) ? "(the reason held what looks like a key; read the Mac's log)" : b.why.trim().slice(0, 300);
  const taskId = await fileSimoneMessage(c.env, {
    source: "simone_daily",
    agent_mac_only: 1, // the log and her files are on the Mac: a cloud turn cannot look
    subject: "Your memory copy off the Mac failed",
    body: `NAMED STOP [MEMORY_COPY_FAILED]: the copy of her task sheets and handoff for a sleeping Mac did not go through: ${why}. ` +
      "Read ~/Library/Logs/simone-commands on the Mac, fix the cause, and close this only when the log shows a copy that succeeded.",
  }, `memory-copy-failed:${new Date().toISOString().slice(0, 10)}${typeof b.since === "string" && /^[0-9T:.Z-]{10,30}$/.test(b.since) ? `:${b.since}` : ""}`);
  return ok(c, { taskId });
});

simone.get("/memory-copy", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  c.header("Cache-Control", "no-store");
  const group = c.req.query("group") ?? "";
  if (!Object.hasOwn(MEMORY_GROUPS, group)) throw badRequest(`Name one group: ${Object.keys(MEMORY_GROUPS).join(", ")}.`);
  const keys = MEMORY_SOURCES.map((s) => settingKey(group, s));
  const rows = await getSettings(c.env.DB, [...keys, COPY_SEEN_KEY]);
  const read = (k: string) => { try { return rows[k] ? JSON.parse(rows[k]) : null; } catch { return null; } };
  const mac = read(settingKey(group, "mac"));
  const cloud = read(settingKey(group, "cloud"));
  const seen = Number(rows[COPY_SEEN_KEY]);
  return ok(c, { group, mac_at: mac?.at ?? null, cloud_at: cloud?.at ?? null, seen_at: seen > 0 ? new Date(seen).toISOString() : null, files: mergedCopy(mac, cloud), left_out: mac?.left_out ?? [] });
});

simone.post("/wake", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  await beat(c.env.DB, "simone", "wake");
  if (await operatingStopped(c.env.DB)) return ok(c, { stopped: true });
  const taskIds = await fileSimoneDaily(c.env);
  return ok(c, { taskId: taskIds[0], taskIds });
});

/** Follow-ups are read by the errand-reminders job, which signs in with a normal session (bossApi),
 *  and by machine callers with the token: either door, never neither. */
async function followupsAllowed(c: Context<{ Bindings: Env; Variables: Vars }>): Promise<boolean> {
  if (await machineTokenOk(c)) return true;
  return Boolean(await readSession(c.env, getCookie(c, "boss_session")));
}

simone.post("/followups/due", async (c) => {
  if (!(await followupsAllowed(c))) throw new AppError(401, "Locked");
  const due = await dueFollowups(c.env.DB, Date.now());
  // This answer is mailed to her and no run reads it, so the names go in here; a failed read sends nothing yet.
  const names = await namesFor(c.env.DB, due.flatMap((f) => [f.subject, f.happened, ...(f.details ?? [])]));
  return ok(c, { followups: due.map((f) => {
    const details = f.details ?? [];
    const said = [f.happened, ...details].join("\n");
    const named = { ...f, subject: withoutNames(f.subject), happened: fill(f.happened, names),
      details: [...details.map((d) => fill(d, names)), ...about(f.subject, said, names)] };
    if (!hasPlaceholder(`${f.subject}\n${said}`)) return named;
    // The copy with no outside words: the Mac sends it if the gate would not pass the named one.
    return { ...named, plain: { happened: withoutNames(f.happened), details: details.map(withoutNames) } };
  }) });
});

simone.post("/followups/chased", async (c) => {
  if (!(await followupsAllowed(c))) throw new AppError(401, "Locked");
  const b = await c.req.json<{ id?: unknown }>().catch(() => null);
  if (!b || typeof b.id !== "string" || !b.id.trim()) throw badRequest("A follow-up id is required.");
  const chased = await markFollowupChased(c.env.DB, b.id.trim(), Date.now());
  return ok(c, { chased });
});
