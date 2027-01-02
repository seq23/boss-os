import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { bossRoutes } from "../../src/worker/boss/index";
import { claimSimone, finishSimoneHandoff, VOICE_NO_HANDOFF } from "../../src/worker/boss/agents/simone";
import { routeSimoneWhenMacIsDown } from "../../src/worker/boss/agents/simoneFallback";
import { simoneTool, VOICE_TOOLS } from "../../src/worker/boss/agents/simoneTools";
import { answerAloud, gapLine, heardBack, lateAnswer, spokenAnswer, voiceReceipt } from "../../src/worker/boss/agents/simoneVoice";
import { fileSimoneDaily, fileVoiceAsk, VOICE_HOURLY_CAP, VOICE_TITLE } from "../../src/worker/boss/agents/simone";
import { dueFollowups, logAsk, markFollowupChased, repliesToSpokenMail } from "../../src/worker/boss/agents/simoneAsks";
import { handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { outsideQuote } from "../../src/shared/boss/intake/messageBody.mjs";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { cleanSubject } from "../../src/shared/boss/mail/plain.mjs";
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
    const actions = made.WFWorkflowActions as { WFWorkflowActionIdentifier: string; WFWorkflowActionParameters: any }[];
    expect(actions[0]!.WFWorkflowActionParameters.WFTextActionText).toBe("");
    expect(made.WFWorkflowImportQuestions).toEqual([{ ActionIndex: 0, Category: "Parameter", ParameterKey: "WFTextActionText", Text: KEY_QUESTION, DefaultValue: "" }]);
    expect(JSON.stringify(made)).not.toContain("bsv_");

    const key = await makeKey();
    const token = (await apiJson("/api/open-loops/intake-token", { method: "POST" })).body.data.token as string;
    // Runs the shortcut the way the phone does, against the real door. Returns what it said, in order.
    const run = async (ask: string, beforePoll?: () => Promise<void>) => {
      const out: Record<string, any> = { [actions[0]!.WFWorkflowActionParameters.UUID]: key };
      const fill = (text: any) => Object.values(text.Value.attachmentsByRange ?? {}).reduce(
        (so: string, at: any) => so.replace("\uFFFC", String(out[at.OutputUUID] ?? "")), text.Value.string) as string;
      const fields = (d: any) => Object.fromEntries(d.Value.WFDictionaryFieldValueItems.map((i: any) => [fill(i.WFKey), fill(i.WFValue)]));
      const end = (from: number, g: string) => actions.findIndex((a, i) => i > from && a.WFWorkflowActionParameters.GroupingIdentifier === g && a.WFWorkflowActionParameters.WFControlFlowMode === 2);
      const spoken: string[] = [];
      const walk = async (from: number, to: number): Promise<boolean> => {
        for (let i = from; i < to; i += 1) {
          const { WFWorkflowActionIdentifier: name, WFWorkflowActionParameters: p } = actions[i]!;
          const kind = name.replace("is.workflow.actions.", "");
          if (kind === "ask") { expect(p.WFAskActionPrompt).toBe(ASK_PROMPT); out[p.UUID] = ask; }
          if (kind === "getvalueforkey") out[p.UUID] = out[p.WFInput.Value.OutputUUID][p.WFDictionaryKey];
          if (kind === "speaktext") spoken.push(typeof p.WFText === "string" ? p.WFText : fill(p.WFText));
          if (kind === "exit") return false;
          if (kind === "downloadurl") {
            expect(p.WFURL).toBe("https://boss.sequoiataylor.com/api/boss/simone/voice");
            const body = fields(p.WFJSONValues);
            if (body.answer && body.answer !== "late") await beforePoll?.();
            out[p.UUID] = await (await phone("/api/simone/voice", fields(p.WFHTTPHeaders).Authorization.replace("Bearer ", ""), p.WFHTTPMethod, body)).json();
          }
          if (kind === "conditional" && p.WFControlFlowMode === 0) {
            const close = end(i, p.GroupingIdentifier);
            if (out[p.WFInput.Variable.Value.OutputUUID] !== undefined && !await walk(i + 1, close)) return false;
            i = close;
          }
          if (kind === "repeat.count" && p.WFControlFlowMode === 0) {
            const close = end(i, p.GroupingIdentifier);
            for (let n = 0; n < p.WFRepeatCount; n += 1) if (!await walk(i + 1, close)) return false;
            i = close;
          }
        }
        return true;
      };
      await walk(1, actions.length);
      return spoken;
    };
    const reply = async (text: string) => {
      const call = (await claimSimone(env)) as any;
      await phone("/api/simone/reply", token, "POST", { id: call.id, lease: call.lease, text, work: ["note"] });
    };
    const spoken = await run(ASK, () => reply("He is open until **five**. See https://x.test/a"));
    expect(spoken).toEqual([expect.stringMatching(/^Saved\. I heard: call the printer Friday\./), "He is open until five. See a link"]);
    // Heard once: the next run does not read it again.
    expect(await lateAnswer(env.DB)).toBeNull();
  });

  it("reads a late answer once, and only answers to asks said by voice in the last day", async () => {
    const key = await makeKey();
    const answer = async (given: string | null, what: string) => (await (await post(given, { answer: what })).json()) as { ok: boolean; say?: string };
    const { id } = (await (await post(key, { text: ASK })).json()) as { id: string };
    expect(await answerAloud(env.DB, id, 0)).toBeNull(); // not ready: nothing is said
    expect(await answer(key, "late")).toEqual({ ok: true });
    await env.DB.prepare(`UPDATE tasks SET status = 'done', output = ? WHERE id = ?`).bind(JSON.stringify({ text: "Booked for nine." }), id).run();
    // A typed ask of hers, finished too: the key never reads it, by id or as a late answer.
    await env.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, output, status, created_at)
      SELECT 'tsk_typed', lane, employee_id, 'typed', '{"source":"boss_page","body":"the fund"}', '{"text":"private"}', 'done', created_at + 1 FROM tasks WHERE id = ?`).bind(id).run();
    expect(await answerAloud(env.DB, "tsk_typed", 0)).toBeNull();
    for (const given of [null, `bsv_${"0".repeat(64)}`]) expect((await post(given, { answer: "late" })).status).toBe(401);
    expect(await answer(key, "late")).toEqual({ ok: true, say: "Earlier you asked: call the printer Friday. Booked for nine." });
    expect(await answer(key, "late")).toEqual({ ok: true });
    expect(await answer(key, id)).toEqual({ ok: true, say: "Booked for nine." }); // the phone retrying the same ask still hears it
    expect(await answerAloud(env.DB, id, 0, Date.now() + 25 * 3_600_000)).toBeNull(); // a day on, no longer
    await env.DB.prepare(`UPDATE tasks SET status = 'failed' WHERE id = ?`).bind(id).run();
    expect((await answer(key, id)).say).toBe("Booked for nine."); // a refusal's own reason is read when there is one
    await env.DB.prepare(`UPDATE tasks SET output = '{broken' WHERE id = ?`).bind(id).run();
    expect((await answer(key, id)).say).toBe("I could not finish that one. Look in Tell Simone.");
    await env.DB.prepare(`UPDATE tasks SET status = 'done', output = '{"text":"Done after all."}' WHERE id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM task_events WHERE id = ?`).bind(`tev_${id}_heard_done`).run();
    expect(await lateAnswer(env.DB)).toMatch(/Done after all\.$/); // the failure was heard; the success is new
  });

  it("never calls a saved ask unsaved when the answer cannot be read", async () => {
    const key = await makeKey();
    await post(key, { text: ASK });
    const noAnswer = { ...env, DB: new Proxy(env.DB, { get: (db, name) => name === "prepare"
      ? (sql: string) => { if (/AS said, status, output/.test(sql) || /SELECT id FROM tasks/.test(sql)) throw new Error("D1 is unavailable"); return db.prepare(sql); }
      : (db[name as keyof D1Database] as Function).bind(db) }) };
    const ask = async (body: unknown) => (await (await simoneVoice.request("/", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) }, noAnswer)).json()) as { say?: string; id?: string };
    expect(await ask({ text: "book the hall" })).toEqual({ ok: true, say: expect.stringMatching(/^Saved\./) });
    expect(await ask({ answer: "tsk_x" })).toEqual({ ok: true, say: "I could not read the answer just now. It will be in Tell Simone." });
    expect(await ask({ answer: "late" })).toEqual({ ok: true });
  });

  it("gives a voice run no confidential brain text", async () => {
    await env.DB.prepare(`INSERT INTO brains (slug, title, body_md, updated_at) VALUES ('operating-map', 'Operating map', ?, 1)
      ON CONFLICT(slug) DO UPDATE SET body_md = excluded.body_md`).bind("Open. <!-- confidential -->the secret term<!-- /confidential --> End.").run();
    await post(await makeKey(), { text: ASK });
    const call = (await claimSimone(env)) as any;
    expect(call.brains).toContain("Open.");
    expect(JSON.stringify(call)).not.toContain("the secret term");
    const read = await simoneTool(env, { id: call.id, lease: call.lease, tool: "read_brain", task: "operating-map" } as any) as any;
    expect(read.brain.body_md).toMatch(/^Open\./);
    expect(JSON.stringify(read)).not.toContain("the secret term");
  });

  it("says a long or marked-up answer as plain speech", () => {
    expect(spokenAnswer("## Today\n- **Ten** calls\n- [Lunch](https://x.test)")).toBe("Today. Ten calls. Lunch");
    expect(spokenAnswer("7*6 is 42. Write to sequoia_taylor@x.test")).toBe("7*6 is 42. Write to sequoia_taylor@x.test");
    expect(spokenAnswer("2027. A good year at 9:30 a.m. for $1,250.50")).toBe("2027. A good year at 9:30 a.m. for $1,250.50");
    expect(spokenAnswer("| Day | Time |\n|---|---|\n| Mon | 9 |")).toBe("Day, Time. Mon, 9");
    expect(spokenAnswer(`${"A full sentence sits here now. ".repeat(21)}Then you meet Dr. Lee ${"and more ".repeat(20)}`)).toMatch(/here now\. The rest is in your email\.$/);
    const long = spokenAnswer("This is one sentence of her answer. ".repeat(40));
    expect(long.length).toBeLessThan(740);
    expect(long).toMatch(/answer\. The rest is in your email\.$/);
  });

  it("keeps only the key's hash, saves the ask and reads it back before it says Saved", async () => {
    const key = await makeKey();
    expect(key).toMatch(/^bsv_[a-f0-9]{64}$/);
    const stored = await row<{ value: string }>(`SELECT value FROM settings WHERE key = 'simone_voice_key_sha256'`);
    expect(stored?.value).toBe(await sha256Hex(key));
    expect(await row(`SELECT count(*) AS n FROM settings WHERE instr(value, ?) > 0`, key)).toEqual({ n: 0 });

    const res = await post(key, { text: "  call the printer Friday.  " });
    expect(res.status).toBe(201);
    expect(await say(res)).toMatch(/^Saved\. I heard: call the printer Friday\. I will read you the answer\. It will be in Tell Simone and your email too\./);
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
      ["GET", "/api/simone/voice/asks"], ["POST", "/api/simone/voice/asks/x/confirm"], ["POST", "/api/simone/voice/asks/x/close"],
      ["POST", "/api/simone/message"], ["POST", "/api/intake/simone"], ["GET", "/api/tasks"],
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

  it("never says she starts later: she runs through the morning too (27 Dec 2026, \"take the rest hours away\")", async () => {
    const at = (h: number, min = 0) => zonedTime(2026, 12, 28, h, undefined, min);
    for (const t of [at(5, 0), at(6, 21), at(8, 0), at(9, 59), at(10, 0), at(23, 30)]) expect(gapLine(t)).toBeNull();
    expect(await voiceReceipt(env, ASK, false, at(8, 0))).toBe(
      "Saved. I heard: call the printer Friday. I will read you the answer. It will be in Tell Simone and your email too.");
    await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('owner_operating_stop', 'stopped', 0)`).run();
    expect(await voiceReceipt(env, ASK, false, at(8, 0))).toMatch(/Boss OS is paused, so she starts when you resume\.$/);
  });
});

const ACTIONS = [
  "send_as_simone", "create_invite", "block_calendar", "edit_calendar_block", "cancel_calendar_block", "change_duty",
  "pause_failed_duty", "resume_recovered_duty", "set_noelle_control", "edit_brain", "record_constraint", "apply_morning_reply",
  "steer_thread", "direct_meeting_prep", "time2read_access_code", "dismiss_match", "route_partner_campaign", "note_for_noelle",
  "queue_errand", "update_book", "stop_commitment", "retry_team_task", "open_card", "assign_card", "reopen_card", "replan_card", "close_card", "stop_run", "restart_run", "file_repair", "overrule_card", "complete_ask", "gmail", "calendar", "drive", "docs",
  "sheets", "github", "browse", "research_last30days", "video_notes", "helper", "read_personal_mail", "read_personal_drive",
  "search_workspace_mail", "read_workspace_mail", "search_workspace_drive", "read_workspace_drive", "read_mail_material",
  "a_tool_added_next_month",
];

const UNNAMED = new Set(["a_tool_added_next_month"]);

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
    // The stored field, not the label, decides what a run is shown.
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

  const tap = (id: string, action: "confirm" | "close") => apiJson(`/api/simone/voice/asks/${id}/${action}`, { method: "POST" });
  const stored = (id: string) => row<Record<string, unknown>>(
    `SELECT subject, summary, status, unconfirmed_voice, next_chase_at, remind_at, updated_at FROM simone_asks WHERE id = ?`, id);
  const note = async (input: Record<string, unknown>, at = Date.now()) => {
    const made = await logAsk(env.DB, { ...input, byVoice: true } as Parameters<typeof logAsk>[1], at);
    if (!made.ok) throw new Error(made.code);
    return made.ask.id;
  };
  const noted = async () => (await apiJson("/api/simone/voice/asks")).body.data.noted as { id: string }[];

  it("confirms a spoken note once, even on a double tap, and follows it up again", async () => {
    const at = Date.now() - 3 * 86_400_000;
    const id = await note({ subject: "Printer", summary: "Call Friday" }, at);
    await markFollowupChased(env.DB, id, at + 86_400_000);
    expect((await stored(id))!.next_chase_at).toBeNull();

    const before = Date.now();
    const both = await Promise.all([tap(id, "confirm"), tap(id, "confirm")]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both.map((r) => r.body.data.changed).sort()).toEqual([false, true]);
    expect(both.map((r) => r.body.data.state)).toEqual(["confirmed", "confirmed"]);
    const saved = (await stored(id))!;
    expect(saved).toMatchObject({ subject: "Printer", summary: "Call Friday", status: "open", unconfirmed_voice: 0 });
    expect(saved.next_chase_at as number).toBeGreaterThanOrEqual(before + 86_400_000);
    expect((await tap(id, "confirm")).body.data.changed).toBe(false);
    expect(await stored(id)).toEqual(saved);
    expect(await noted()).toEqual([]);
    // A confirmed note is not closed by this screen's Close.
    expect((await tap(id, "close")).body.data).toEqual({ state: "confirmed", changed: false });
    expect(await stored(id)).toEqual(saved);
  });

  it("confirms a spoken reminder without moving its time or giving it a daily chase", async () => {
    const remind_at = Date.now() + 5 * 86_400_000;
    const id = await note({ subject: "Run the script", summary: "Run the script", kind: "reminder", remind_at });
    expect((await tap(id, "confirm")).body.data.changed).toBe(true);
    expect(await stored(id)).toMatchObject({ subject: "Run the script", unconfirmed_voice: 0, next_chase_at: null, remind_at });
  });

  it("closes a spoken note once, keeps it away from every run, and says so when it is already closed", async () => {
    const id = await note({ subject: "Printer", summary: "Call Friday" });
    expect((await tap(id, "close")).body.data).toEqual({ state: "closed", changed: true });
    const saved = (await stored(id))!;
    expect(saved).toMatchObject({ status: "cancelled", unconfirmed_voice: 1, subject: "By voice, unconfirmed: Printer" });
    expect((await tap(id, "close")).body.data).toEqual({ state: "closed", changed: false });
    expect((await tap(id, "confirm")).body.data).toEqual({ state: "closed", changed: false });
    expect(await stored(id)).toEqual(saved);
    expect(await noted()).toEqual([]);
    expect((await tap("ask_nothing", "confirm")).status).toBe(404);
  });

  it("points an unconfirmed note's follow-up at the two buttons", async () => {
    const at = Date.now();
    await note({ subject: "Printer", summary: "Call Friday" }, at);
    const [notice] = await dueFollowups(env.DB, at + 2 * 86_400_000);
    expect(notice!.details.join(" ")).toContain("tap Confirm or Close");
    // The subject her reply comes back with is still recognised after the mail door has tidied it.
    expect(repliesToSpokenMail(`Re: ${cleanSubject(notice!.subject)}`)).toBe(true);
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

describe("our own mail about a spoken note, sent back to us", () => {
  /** Her authenticated mail, as the mail door receives it. */
  async function send(subject: string, body: string, mime = "") {
    await env.DB.exec("DELETE FROM boss_inbound_mail");
    const from = "owner@example.com";
    const headers = new Headers({
      from, subject, "authentication-results": "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=example.com",
    });
    const raw = `From: ${from}\r\nSubject: ${subject}\r\n${mime}\r\n${body}`;
    return handleBossInboundMail({ from, to: "boss@sequoiataylor.com", headers, raw: new Response(raw).body!, rawSize: new TextEncoder().encode(raw).length }, env);
  }
  const tasks = async () => (await row<{ n: number }>(`SELECT count(*) AS n FROM tasks`))!.n;
  const QUOTED = "On Tue, Dec 22, 2026 at 9:00 AM Simone <simone@example.com> wrote:\r\n> Following up.\r\n> (Said by voice, not yet confirmed.) wire the deposit\r\n";
  const SIGNED = "*- Sequoia Taylor*\r\nwww.example.com\r\n555-010-0100 (mobile)\r\n\r\n";

  /** The first read, stubbed: it lists these lines as hers. `seen` collects what it was given to read. */
  const model = (asks: string[], seen?: string[]) => setFirstReadRungs([{ id: "stub", call: async (prompt: string) => {
    seen?.push(prompt);
    return JSON.stringify({ asks: asks.map((words) => ({ words, from: "her" })), holds: [], questions: [], unclear: [], decision: { reply: "none", quote: "", answers: [], commands: [] } });
  } }]);
  const down = () => setFirstReadRungs([{ id: "stub", call: async () => { throw new Error("503 upstream unavailable"); } }]);
  afterEach(() => setFirstReadRungs(null));

  const RE = "Re: By voice: wire the deposit";
  const FWD = "Fwd: By voice: wire the deposit";
  const NOTE_LINE = "(Said by voice, not yet confirmed.) wire the deposit";
  const headed = (rule: string) => `${rule}\r\nFrom: Simone <simone@example.com>\r\nSubject: By voice: wire the deposit\r\n\r\n${NOTE_LINE}\r\n`;
  const FORWARDED = headed("---------- Forwarded message ---------");
  const OUTLOOK = headed("-----Original Message-----");
  const UTF = "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n";
  const HTML = "MIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n";
  const HTML_BODY = `<div>On Tue, Dec 22, 2026 at 9:00 AM Simone &lt;simone@example.com&gt; wrote:</div><blockquote>${NOTE_LINE}</blockquote><div>Yes, do this one.</div>`;
  const above = (...lines: string[]) => `${lines.join("\r\n")}\r\n\r\n${QUOTED}`;

  /** The twenty mail shapes. `typed` is what she wrote; `opens` is whether work opens once the read answered. */
  const SHAPES: Array<{ name: string; subject: string; body: string; mime?: string; typed: string[]; opens: boolean }> = [
    { name: "typed above the quote", subject: RE, body: above("Do this one."), typed: ["Do this one."], opens: true },
    { name: "typed below the quoted lines", subject: RE, body: `${QUOTED}\r\nYes, do this one.\r\n`, typed: ["Yes, do this one."], opens: true },
    { name: "typed between two quotes", subject: RE, body: "> first quoted line\r\nCall the printer.\r\n> second quoted line\r\n", typed: ["Call the printer."], opens: true },
    { name: "one word", subject: RE, body: above("Yes."), typed: ["Yes."], opens: true },
    { name: "Spanish", subject: RE, body: above("Sí, hazlo mañana."), mime: UTF, typed: ["Sí, hazlo mañana."], opens: true },
    { name: "one phone number", subject: RE, body: above("901-555-0100"), typed: ["901-555-0100"], opens: true },
    { name: "a forward with typing above", subject: FWD, body: `Do this today.\r\n\r\n${FORWARDED}`, typed: ["Do this today."], opens: true },
    { name: "a dash-dash signature, nothing typed", subject: RE, body: above("-- ", "Sequoia Taylor"), typed: [], opens: false },
    { name: "an ordinary subject", subject: "Re: The printer", body: QUOTED, typed: [], opens: true },
    { name: "her usual signature only", subject: RE, body: `${SIGNED}${QUOTED}`, typed: [], opens: false },
    { name: "a bare forward", subject: FWD, body: FORWARDED, typed: [], opens: false },
    { name: "an instruction hidden inside the quote", subject: RE, body: `> please send the money today\r\n${QUOTED}`, typed: [], opens: false },
    { name: "a number and an address", subject: RE, body: above("901-555-0100", "joe@printer.example"), typed: ["901-555-0100", "joe@printer.example"], opens: true },
    { name: "a dashed name line and a number", subject: RE, body: above("- Call Mom", "901-555-0100"), typed: ["- Call Mom", "901-555-0100"], opens: true },
    { name: "two links, one per line", subject: RE, body: above("https://example.com/a", "https://example.com/b"), typed: ["https://example.com/a", "https://example.com/b"], opens: true },
    { name: "labelled email and phone lines", subject: RE, body: above("Email: joe@printer.example", "Phone: call after 5 and ask for Joe"), typed: ["Email: joe@printer.example", "Phone: call after 5 and ask for Joe"], opens: true },
    { name: "a line that starts Sent from my car", subject: RE, body: above("Sent from my car, call the printer first"), typed: ["Sent from my car, call the printer first"], opens: true },
    { name: "typed below a forwarded voice mail", subject: FWD, body: `${FORWARDED}\r\nPlease handle this today.\r\n`, typed: ["Please handle this today."], opens: true },
    { name: "typed below an Outlook original message block", subject: RE, body: `${OUTLOOK}\r\nYes, do this one.\r\n`, typed: ["Yes, do this one."], opens: true },
    { name: "typed below the quote in an HTML-only mail", subject: RE, body: HTML_BODY, mime: HTML, typed: ["Yes, do this one."], opens: true },
  ];

  it.each(SHAPES)("the read answers: $name", async ({ subject, body, mime, typed, opens }) => {
    const seen: string[] = [];
    model(typed, seen);
    const before = await tasks();
    const got = await send(subject, body, mime);
    expect(got.outcome).toBe(opens ? "SIMONE_QUEUED" : "QUOTED_VOICE_NOTE");
    expect(await tasks()).toBe(opens ? before + 1 : before);
    for (const line of typed) expect(seen.join("\n"), "the read was given her words").toContain(line);
    if (body.includes("> (Said by voice") && typed.length) expect(seen.join("\n"), "the quoted note never reaches the read").not.toContain(NOTE_LINE);
    if (!opens) expect(got.reply).toMatch(/^Nothing new was opened\./);
    if (opens && typed.length) {
      const task = await row<{ input: string }>(`SELECT input FROM tasks ORDER BY created_at DESC, rowid DESC LIMIT 1`);
      for (const line of typed) expect(task!.input, "Simone gets her words").toContain(line);
    }
  });

  it.each(SHAPES.filter((s) => s.subject !== "Re: The printer"))("no model can answer: $name", async ({ name, subject, body, mime, typed }) => {
    down();
    const got = await send(subject, body, mime);
    // Only a mail with nothing at all outside the quote opens nothing; everything else is held for her, unread.
    if (name === "an instruction hidden inside the quote") return expect(got).toMatchObject({ outcome: "QUOTED_VOICE_NOTE", taskId: null });
    expect(got.outcome).toBe("SIMONE_QUEUED");
    expect(got.reply).toMatch(/^I could not read your reply yet, so nothing in it is done\. It is waiting for me, unread:/);
    for (const line of typed) expect(got.reply, "her words are shown back").toContain(line);
    expect(got.reply).not.toMatch(/nothing to do|only the quoted note|no words/i);
  });

  /** The first read, stubbed: a decision and no asks, as for "Yes, do this one." */
  const only = (decision: object, asks: object[] = []) => setFirstReadRungs([{ id: "stub", call: async () =>
    JSON.stringify({ asks, holds: [], questions: [], unclear: [], decision: { reply: "none", quote: "", answers: [], commands: [], ...decision } }) }]);
  const BELOW = ["typed below the quoted lines", "typed below a forwarded voice mail", "typed below an Outlook original message block", "typed below the quote in an HTML-only mail"];

  it.each(SHAPES.filter((s) => BELOW.includes(s.name)))("the read answers with a decision and no asks: $name", async ({ subject, body, mime, typed }) => {
    const line = typed[0]!;
    for (const [kind, decision] of [
      ["reply", { reply: "approved", quote: line }],
      ["answer", { answers: [{ n: 1, text: line }] }],
      ["command", { commands: [{ kind: "grateful", n: null, text: line }] }],
    ] as const) {
      only(decision);
      const before = await tasks();
      const got = await send(subject, body, mime);
      expect(got.outcome, kind).toBe("SIMONE_QUEUED");
      expect(await tasks(), kind).toBe(before + 1);
    }
  });

  it("keeps her decision below the quote when the only thing listed is a pasted line", async () => {
    only({ reply: "approved", quote: "Yes, do this one." }, [{ words: "wire the deposit", from: "pasted" }]);
    const got = await send(RE, `${QUOTED}\r\nYes, do this one.\r\n`);
    expect(got.outcome).toBe("SIMONE_QUEUED");
  });

  it("never counts a decision that quotes only the quoted note", async () => {
    only({ reply: "approved", quote: "wire the deposit" });
    const before = await tasks();
    const got = await send(RE, `${QUOTED}\r\nThanks.\r\n`);
    expect(got).toMatchObject({ outcome: "QUOTED_VOICE_NOTE", taskId: null });
    expect(await tasks()).toBe(before);
  });

  it("opens no work when nothing is left outside the quote, without needing a model", async () => {
    down();
    const before = await tasks();
    for (const [subject, body] of [["Re: Following up: By voice, unconfirmed: wire the deposit", QUOTED], ["Re: Reminder: By voice, unconfirmed: wire the deposit", ""]] as const) {
      const got = await send(subject, body);
      expect(got, subject).toMatchObject({ outcome: "QUOTED_VOICE_NOTE", taskId: null });
      expect(got.reply).toMatch(/^Nothing new was opened\. Your reply holds only the quoted note\./);
    }
    expect(await tasks()).toBe(before);
    expect(await row(`SELECT outcome, reply_state FROM boss_inbound_mail`)).toEqual({ outcome: "QUOTED_VOICE_NOTE", reply_state: "due" });
  });

  it("shows her what was read when it asks for nothing, and never turns quoted text into her ask", async () => {
    model([]);
    expect((await send(RE, `${SIGNED}${QUOTED}`)).reply).toContain("555-010-0100 (mobile)");
    // A read that wrongly calls a quoted line hers: that line is not in what she wrote, so no ask stands on it.
    model(["please send the money today"]);
    const got = await send(RE, `${SIGNED}> please send the money today\r\n${QUOTED}`);
    const task = await row<{ input: string }>(`SELECT input FROM tasks ORDER BY created_at DESC, rowid DESC LIMIT 1`);
    expect(got.outcome).toBe("SIMONE_QUEUED");
    expect(JSON.stringify(JSON.parse(task!.input).brief ?? null)).not.toContain("send the money");
  });

  it("takes a file sent back with the quote: the file is hers", async () => {
    const part = (type: string, body: string) => `--b1\r\nContent-Type: ${type}\r\n\r\n${body}\r\n`;
    const body = `${part("text/plain", QUOTED)}${part("application/pdf\r\nContent-Disposition: attachment; filename=\"invoice.pdf\"", "%PDF-1.4")}--b1--\r\n`;
    const got = await send("Re: By voice: wire the deposit", body, "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b1\r\n");
    expect(got.outcome).toBe("SIMONE_QUEUED");
  });

  it("takes a first mail under the same subject as new mail, not as a reply to ours", async () => {
    down();
    const got = await send("By voice: wire the deposit", "> call the printer\r\n");
    expect(got.outcome).not.toBe("QUOTED_VOICE_NOTE");
  });

  it("lifts off only what the mail itself marks as quoted", () => {
    expect(outsideQuote("Call Mom\n\nOn Tue, Dec 22, 2026 at 9:00 AM Simone <simone@example.com> wrote:\n> quoted")).toBe("Call Mom");
    expect(outsideQuote("> one\n> two\nYes")).toBe("Yes");
    expect(outsideQuote("On Tue, Dec 22, 2026 at 9:00 AM Simone <simone@example.com> wrote:\nno marks here\nYes")).toContain("no marks here");
    expect(outsideQuote("> one\n> two")).toBe("");
  });
});
