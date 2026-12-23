import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { bossRoutes } from "../../src/worker/boss/index";
import { claimSimone, finishSimoneHandoff, VOICE_NO_HANDOFF } from "../../src/worker/boss/agents/simone";
import { routeSimoneWhenMacIsDown } from "../../src/worker/boss/agents/simoneFallback";
import { simoneTool, VOICE_TOOLS } from "../../src/worker/boss/agents/simoneTools";
import { gapLine, heardBack, voiceReceipt } from "../../src/worker/boss/agents/simoneVoice";
import { fileSimoneDaily, fileVoiceAsk, VOICE_HOURLY_CAP, VOICE_TITLE } from "../../src/worker/boss/agents/simone";
import { dueFollowups, logAsk, markFollowupChased } from "../../src/worker/boss/agents/simoneAsks";
import { simoneVoice } from "../../src/worker/boss/routes/simoneVoice";
import { zonedTime } from "../../src/shared/boss/timezone";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { all, apiJson, row } from "./helpers";
import { ASK_PROMPT, KEY_QUESTION, shortcut } from "../../scripts/shortcut/boss-simone.mjs";

const ASK = "call the printer Friday";
const COUNT = `SELECT count(*) AS n FROM tasks WHERE json_extract(input, '$.source') = 'voice'`;
const count = async () => (await row<{ n: number }>(COUNT))!.n;

const makeKey = async () => (await apiJson("/api/simone/voice/key", { method: "POST" })).body.data.key as string;

/** A request with no session: exactly what the phone, or a thief, sends. */
async function phone(path: string, key: string | null, method = "POST", body?: unknown) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, {
    method,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" },
    ...(method === "GET" || method === "HEAD" ? {} : { body: JSON.stringify(body ?? {}) }),
  }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const say = async (res: Response) => ((await res.json()) as { say: string }).say;
const post = (key: string | null, body: unknown) => phone("/api/simone/voice", key, "POST", body);

afterEach(() => vi.useRealTimers());

describe("the voice door", () => {
  it("takes the Siri shortcut's own request as written, and the shortcut holds no key", async () => {
    const made = shortcut();
    const [keyBox, ask, send, pick, speak] = made.WFWorkflowActions.map((a) => a.WFWorkflowActionParameters) as any[];
    expect(keyBox.WFTextActionText).toBe("");
    expect(made.WFWorkflowImportQuestions).toEqual([{ ActionIndex: 0, Category: "Parameter", ParameterKey: "WFTextActionText", Text: KEY_QUESTION, DefaultValue: "" }]);
    expect(ask.WFAskActionPrompt).toBe(ASK_PROMPT);
    expect(JSON.stringify(made)).not.toContain("bsv_");

    // Fill the variables the way the phone does: each marker becomes that earlier action's output.
    const key = await makeKey();
    const outputs: Record<string, string> = { [keyBox.UUID]: key, [ask.UUID]: ASK };
    const fill = (token: any) => Object.values(token.Value.attachmentsByRange ?? {}).reduce(
      (text: string, at: any) => text.replace("\uFFFC", outputs[at.OutputUUID]!), token.Value.string) as string;
    const fields = (d: any) => Object.fromEntries(d.Value.WFDictionaryFieldValueItems.map((i: any) => [fill(i.WFKey), fill(i.WFValue)]));
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request(send.WFURL.replace("boss.sequoiataylor.com/api/boss", "boss.test/api"), {
      method: send.WFHTTPMethod,
      headers: { ...fields(send.WFHTTPHeaders), "content-type": "application/json" },
      body: JSON.stringify(fields(send.WFJSONValues)),
    }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(201);
    expect(send.WFURL).toBe("https://boss.sequoiataylor.com/api/boss/simone/voice");
    // What it speaks is the field the door answers with, taken from what the request returned.
    expect([pick.WFDictionaryKey, pick.WFInput.Value.OutputUUID, speak.WFText.Value.attachmentsByRange["{0, 1}"].OutputUUID])
      .toEqual(["say", send.UUID, pick.UUID]);
    expect(((await res.json()) as Record<string, string>)[pick.WFDictionaryKey]).toMatch(/^Saved\. I heard: call the printer Friday\./);
  });

  it("keeps only the key's hash, saves the ask and reads it back before it says Saved", async () => {
    const key = await makeKey();
    expect(key).toMatch(/^bsv_[a-f0-9]{64}$/);
    const stored = await row<{ value: string }>(`SELECT value FROM settings WHERE key = 'simone_voice_key_sha256'`);
    expect(stored?.value).toBe(await sha256Hex(key));
    expect(await row(`SELECT count(*) AS n FROM settings WHERE instr(value, ?) > 0`, key)).toEqual({ n: 0 });

    const res = await post(key, { text: "  call the printer Friday.  " });
    expect(res.status).toBe(201);
    expect(await say(res)).toMatch(/^Saved\. I heard: call the printer Friday\. Her answer will be in Tell Simone and your email\./);
    expect(await row(`SELECT status, json_extract(input, '$.body') AS body, json_extract(input, '$.source') AS source,
      (SELECT count(*) FROM task_events e WHERE e.task_id = tasks.id) AS events FROM tasks WHERE json_extract(input, '$.source') = 'voice'`))
      .toEqual({ status: "queued", body: "call the printer Friday.", source: "voice", events: 1 });
    const asks = (await apiJson("/api/simone/voice/asks")).body.data.asks;
    expect(asks).toMatchObject([{ said: "call the printer Friday.", state: "waiting", reply: null }]);
  });

  it("never says Saved when the row is not there", async () => {
    const key = await makeKey();
    // The write is accepted and lost: the read-back is the only thing that can know.
    const lost = { ...env, DB: new Proxy(env.DB, { get: (db, name) => name === "batch" ? async () => [] : (db[name as keyof D1Database] as Function).bind(db) }) };
    const down = { ...env, DB: { prepare: () => { throw new Error("D1 is unavailable"); } } as unknown as D1Database };
    for (const broken of [lost, down]) {
      const res = await simoneVoice.request("/", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ text: ASK }) }, broken);
      expect(res.status).toBe(503);
      expect(await say(res)).toMatch(/^Not saved\./);
    }
    expect(await count()).toBe(0);
  });

  it("answers a repeat of the same words, or of the same id, without a second ask", async () => {
    const key = await makeKey();
    expect((await post(key, { text: ASK })).status).toBe(201);
    const again = await post(key, { text: ASK });
    expect(again.status).toBe(200);
    expect(await say(again)).toMatch(/^Already saved\./);
    expect((await post(key, { text: "book the hall", id: "req-1" })).status).toBe(201);
    expect((await post(key, { text: "book the hall", id: "req-1" })).status).toBe(200);
    const reused = await post(key, { text: "something else", id: "req-1" });
    expect(reused.status).toBe(409);
    expect(await say(reused)).toMatch(/^Not saved\./);
    expect(await count()).toBe(2);
    // Ten minutes on, across any window edge, the same words are a new ask; just inside it they are not.
    const at = 1_900_000_000_000;
    expect(await fileVoiceAsk(env, { body: "water the plants" }, at)).toBe("saved");
    expect(await fileVoiceAsk(env, { body: "water the plants" }, at + 9 * 60_000)).toBe("already");
    expect(await fileVoiceAsk(env, { body: "water the plants" }, at + 11 * 60_000)).toBe("saved");
  });

  it("refuses a missing, wrong, retired or turned-off key the same way and saves nothing", async () => {
    const key = await makeKey();
    const wrong = `bsv_${"0".repeat(64)}`;
    for (const given of [null, wrong, "olt_" + key.slice(4)]) expect((await post(given, { text: ASK })).status).toBe(401);
    const newer = await makeKey();
    expect((await post(key, { text: ASK })).status).toBe(401);
    expect((await apiJson("/api/simone/voice/key")).body.data.on).toBe(true);
    expect((await apiJson("/api/simone/voice/key", { method: "DELETE" })).body.data).toEqual({ on: false, madeAt: null });
    const off = await post(newer, { text: ASK });
    expect(off.status).toBe(401);
    expect(await say(off)).toBe("Not saved. This Siri key does not work. Make a new one in Boss OS Settings.");
    expect(await count()).toBe(0);
  });

  it("opens no other route: every one answers the key exactly as it answers a stranger", async () => {
    const key = await makeKey();
    const routes = [...new Map(bossRoutes()
      .filter((r) => r.method !== "ALL" && r.path.startsWith("/api/") && !(r.method === "POST" && r.path === "/api/simone/voice"))
      .map((r) => [`${r.method} ${r.path}`, { method: r.method, path: r.path.replace(/:\w+(\{[^}]*\})?\??/g, "x").replace(/\*/g, "x") }])).values()];
    expect(routes.length).toBeGreaterThan(150);
    const differs: string[] = [];
    for (const { method, path } of routes) {
      const [with_, without] = [await phone(path, key, method), await phone(path, null, method)];
      if (with_.status !== without.status) differs.push(`${method} ${path} ${without.status} -> ${with_.status}`);
    }
    expect(differs).toEqual([]);
    for (const [method, path] of [["GET", "/api/simone/voice/key"], ["POST", "/api/simone/voice/key"], ["DELETE", "/api/simone/voice/key"],
      ["GET", "/api/simone/voice/asks"], ["POST", "/api/simone/message"], ["POST", "/api/intake/simone"], ["GET", "/api/tasks"],
      ["POST", "/api/simone/claim"], ["POST", "/api/simone/tool"], ["POST", "/api/open-loops/intake"]] as const) {
      expect((await phone(path, key, method)).status, `${method} ${path}`).toBe(401);
    }
    expect((await apiJson("/api/simone/voice/key")).body.data.on).toBe(true);
  });

  it("stops a stolen key at the hourly cap, even when the posts arrive together", async () => {
    const key = await makeKey();
    const answers = await Promise.all(Array.from({ length: VOICE_HOURLY_CAP + 5 }, (_, i) => post(key, { text: `ask number ${i}` })));
    expect(answers.filter((r) => r.status === 201)).toHaveLength(VOICE_HOURLY_CAP);
    expect(answers.filter((r) => r.status === 429)).toHaveLength(5);
    expect(await count()).toBe(VOICE_HOURLY_CAP);
    const later = Date.now() + 3_600_001;
    expect(await fileVoiceAsk(env, { body: "an hour later" }, later)).toBe("saved");
  });

  it("keeps emoji and quotes, reads back the first twelve words and refuses silence and essays", async () => {
    const key = await makeKey();
    const odd = `tell Dana "no, not at 4:15" 🙂 about invoice 4021`;
    const res = await post(key, { text: odd });
    expect(await say(res)).toContain(`I heard: tell Dana "no, not at 4:15" about invoice 4021.`);
    expect(await row(`SELECT json_extract(input, '$.body') AS body FROM tasks WHERE json_extract(input, '$.source') = 'voice'`)).toEqual({ body: odd });
    expect(heardBack("one two three four five six seven eight nine ten eleven twelve thirteen")).toBe(
      "one two three four five six seven eight nine ten eleven twelve, and the rest");
    expect(heardBack("open https://example.com/a?b=1 today")).toBe("open a link today");
    for (const [text, status] of [["   ", 400], [undefined, 400], ["word ".repeat(2000), 413], ["x".repeat(40_000), 413]] as const) {
      const refused = await post(key, { text });
      expect(refused.status).toBe(status);
      expect(await say(refused)).toMatch(/^Not saved\./);
    }
    expect(await count()).toBe(1);
  });

  it("names the hour she starts again only inside the morning gap of her own schedule", async () => {
    const at = (h: number, min = 0, day = [2026, 12, 22] as const) => zonedTime(day[0], day[1], day[2], h, undefined, min);
    expect(gapLine(at(6, 21))).toBe("She starts again at 10.");
    expect(gapLine(at(9, 59))).toBe("She starts again at 10.");
    for (const quiet of [at(5, 0), at(6, 19), at(10, 0), at(14, 0), at(23, 30)]) expect(gapLine(quiet)).toBeNull();
    // Both clock changes keep the Central wall clock.
    expect(gapLine(Date.parse("2026-03-08T12:00:00Z"))).toBe("She starts again at 10.");
    expect(gapLine(Date.parse("2026-11-01T13:00:00Z"))).toBe("She starts again at 10.");
    expect(await voiceReceipt(env, ASK, false, at(8, 0))).toBe(
      "Saved. I heard: call the printer Friday. Her answer will be in Tell Simone and your email. She starts again at 10.");
    await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('owner_operating_stop', 'stopped', 0)`).run();
    expect(await voiceReceipt(env, ASK, false, at(8, 0))).toMatch(/Boss OS is paused, so she starts when you resume\.$/);
  });
});

const ACTIONS = [
  "send_as_simone", "create_invite", "block_calendar", "edit_calendar_block", "cancel_calendar_block", "change_duty",
  "pause_failed_duty", "resume_recovered_duty", "set_noelle_control", "edit_brain", "record_constraint", "apply_morning_reply",
  "steer_thread", "direct_meeting_prep", "time2read_access_code", "dismiss_match", "route_partner_campaign", "note_for_noelle",
  "queue_errand", "update_book", "stop_commitment", "retry_team_task", "complete_ask", "gmail", "calendar", "drive", "docs",
  "sheets", "github", "browse", "research_last30days", "video_notes", "helper", "read_personal_mail", "read_personal_drive",
  "search_workspace_mail", "read_workspace_mail", "search_workspace_drive", "read_workspace_drive", "read_mail_material",
  "a_tool_added_next_month",
];

const UNNAMED = new Set(["retry_team_task", "a_tool_added_next_month"]);

async function spoken(text = ASK) {
  expect(await fileVoiceAsk(env, { body: text })).toBe("saved");
  return (await claimSimone(env))!;
}

describe("what a spoken ask may lead to", () => {
  it("reads it for the first time before Simone is handed it", async () => {
    const call = await spoken();
    expect(await row(`SELECT json_type(input, '$.first_read') AS kind FROM tasks WHERE id = ?`, call.id)).toEqual({ kind: "object" });
    expect(await row(`SELECT count(*) AS n FROM system_events WHERE event = 'task_first_read'`)).toEqual({ n: 1 });
  });

  it("refuses every action on the Mac's tool route, and allows a note marked as said by voice", async () => {
    const token = (await apiJson("/api/open-loops/intake-token", { method: "POST" })).body.data.token as string;
    const call = await spoken();
    const tool = (name: string, task?: string) => phone("/api/simone/tool", token, "POST", { id: call.id, lease: call.lease, tool: name, task })
      .then(async (r) => ((await r.json()) as { data: { ok: boolean; code?: string } }).data);
    for (const name of ACTIONS) {
      expect(VOICE_TOOLS.has(name), name).toBe(false);
      await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_tool_steps', 0) WHERE id = ?`).bind(call.id).run();
      // A name the action log does not know is turned away one step earlier; either way nothing runs.
      expect(await tool(name, "{}"), name).toMatchObject({ ok: false, code: UNNAMED.has(name) ? "TOOL_NOT_ALLOWED" : "VOICE_ASK_CANNOT_DO_THIS" });
    }
    await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_tool_steps', 0) WHERE id = ?`).bind(call.id).run();
    expect(await tool("log_ask", JSON.stringify({ subject: "Printer", summary: "Call Friday" }))).toMatchObject({ ok: true });
    expect(await tool("set_reminder", JSON.stringify({ subject: "Printer", remind_at: Date.now() + 86_400_000 }))).toMatchObject({ ok: true });
    const notes = await all<{ summary: string }>(`SELECT summary FROM simone_asks ORDER BY rowid`);
    expect(notes.map((n) => n.summary)).toEqual(["(Said by voice, not yet confirmed.) Call Friday", "(Said by voice, not yet confirmed.) Printer"]);
    expect(await tool("list_open_asks")).toMatchObject({ ok: true });
  });

  it("keeps a spoken note from every run that can act, and lets a typed or confirmed one through", async () => {
    const call = await spoken();
    const use = (c: { id: string; lease: number }, tool: string, task?: unknown) =>
      simoneTool(env, { id: c.id, lease: c.lease, tool, task: task === undefined ? undefined : JSON.stringify(task) }) as Promise<any>;
    const noted = (await use(call, "log_ask", { subject: "Wire the deposit", summary: "Send it to the new account" })).ask;
    await use(call, "set_reminder", { subject: "Run the script", remind_at: Date.now() + 86_400_000 });
    expect((await use(call, "list_open_asks")).rows.map((r: { subject: string }) => r.subject).sort())
      .toEqual(["By voice, unconfirmed: Run the script", "By voice, unconfirmed: Wire the deposit"]);
    await logAsk(env.DB, { subject: "Typed ask", summary: "Call Jo" });
    const token = (await apiJson("/api/open-loops/intake-token", { method: "POST" })).body.data.token as string;
    await phone("/api/simone/reply", token, "POST", { id: call.id, lease: call.lease, text: "Noted.", work: ["note"] });

    await fileSimoneDaily(env);
    const daily = (await claimSimone(env))!;
    expect(daily.message.source).toBe("simone_daily");
    const seen = async () => (await use(daily, "list_open_asks")).rows.map((r: { subject: string }) => r.subject).sort();
    expect(await seen()).toEqual(["Typed ask"]);
    expect((await use(daily, "list_open_asks", { kind: "reminder" })).rows).toEqual([]);
    // What confirming would do (there is no confirm action yet): the stored field, not the label, decides.
    await env.DB.prepare(`UPDATE simone_asks SET unconfirmed_voice = 0 WHERE id = ?`).bind(noted.id).run();
    expect(await seen()).toEqual(["By voice, unconfirmed: Wire the deposit", "Typed ask"]);
    await env.DB.prepare(`UPDATE simone_asks SET unconfirmed_voice = 1 WHERE id = ?`).bind(noted.id).run();
    // Closing one by id gives back none of its words.
    expect((await use(daily, "complete_ask", { id: noted.id })).ask).toEqual({ id: noted.id, status: "done" });
  });

  it("shows her the spoken notes, and chases one once", async () => {
    const at = Date.now();
    await logAsk(env.DB, { subject: "Printer", summary: "Call Friday", byVoice: true }, at);
    await logAsk(env.DB, { subject: "Typed ask", summary: "Call Jo" }, at);
    expect((await apiJson("/api/simone/voice/asks")).body.data.noted.map((n: { subject: string }) => n.subject))
      .toEqual(["By voice, unconfirmed: Printer"]);
    const due = await dueFollowups(env.DB, at + 2 * 86_400_000);
    const spokenNotice = due.find((n) => n.subject.includes("Printer"))!;
    expect(spokenNotice.details.join(" ")).not.toContain("close it out");
    for (const n of due) await markFollowupChased(env.DB, n.id, at + 2 * 86_400_000);
    expect((await dueFollowups(env.DB, at + 9 * 86_400_000)).map((n) => n.subject)).toEqual(["Following up: Typed ask"]);
    expect((await apiJson("/api/simone/voice/asks")).body.data.noted).toHaveLength(1);
  });

  it("puts none of the spoken words in the task's title, which alarms copy into repair runs", async () => {
    const call = await spoken();
    expect(await row(`SELECT title FROM tasks WHERE id = ?`, call.id)).toEqual({ title: VOICE_TITLE });
  });

  it("leaves a typed ask's tools as they were", async () => {
    const id = (await apiJson("/api/intake/simone", { method: "POST", body: { text: ASK } })).body.data.taskId;
    const call = (await claimSimone(env))!;
    expect(call.id).toBe(id);
    const result = await simoneTool(env, { id, lease: call.lease, tool: "complete_ask", task: "{}" });
    expect((result as { code?: string }).code).not.toBe("VOICE_ASK_CANNOT_DO_THIS");
  });

  it("hands nothing to a colleague, on the Mac's path or the cloud's", async () => {
    const words = "Ask Camille for the opening hours.";
    const assignments = [{ employee: "emp_research", words, delivery: "research_page" }];
    const call = await spoken(words);
    expect(await finishSimoneHandoff(env, { id: call.id, lease: call.lease, assignments })).toEqual({ replied: true, refused: true });
    expect(await row(`SELECT status, error FROM tasks WHERE id = ?`, call.id)).toEqual({ status: "cancelled", error: "ACTION_RESTRICTED" });

    const second = "Ask Camille who can print the flyers.";
    expect(await fileVoiceAsk(env, { body: second }, 1)).toBe("saved");
    expect(await routeSimoneWhenMacIsDown(env, 60 * 60_000, [{ id: "claude_api:first", call: async () =>
      JSON.stringify({ assignments: [{ ...assignments[0], words: second }], reads: [], simone_work_remains: false }) }])).toBe("refused");
    expect(await row(`SELECT count(*) AS n FROM tasks WHERE employee_id = 'emp_research'`)).toEqual({ n: 0 });
    const asks = (await apiJson("/api/simone/voice/asks")).body.data.asks;
    expect(asks[0]).toMatchObject({ state: "stopped", reply: VOICE_NO_HANDOFF });
  });

  it("puts her answer in Tell Simone and in the reply email", async () => {
    const token = (await apiJson("/api/open-loops/intake-token", { method: "POST" })).body.data.token as string;
    const call = await spoken();
    await phone("/api/simone/reply", token, "POST", { id: call.id, lease: call.lease, text: "Noted for Friday.", work: ["note"] });
    expect(await row(`SELECT kind, subject, body, needs_her FROM boss_task_notices WHERE task_id = ?`, call.id))
      .toEqual({ kind: "simone_result", subject: "By voice: call the printer Friday", body: "Noted for Friday.", needs_her: 1 });
    expect((await apiJson(`/api/simone/message/${call.id}`)).body.data).toEqual({ status: "done", reply: "Noted for Friday." });
    expect((await apiJson("/api/simone/voice/asks")).body.data.asks[0]).toMatchObject({ state: "answered", reply: "Noted for Friday." });
  });
});
