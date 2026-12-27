import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { BOSS_INTAKE_MAILBOX, SIMONE_MAILBOX, seatTag } from "../../src/shared/boss/intake/mail.mjs";
import { doorFor } from "../../src/shared/boss/mail/noticeGate.mjs";
import { activeRoster, handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { claimSimone, finishSimoneHandoff } from "../../src/worker/boss/agents/simone";
import type { Env } from "../../src/worker/boss/env";
import { BROKERAGE, OWNER_GMAIL, OWNER_PHONE, OWNER_TEST_SETTINGS } from "../helpers/ownerSettings";
import { useSettings } from "../../src/shared/boss/settings/ownerAddresses.mjs";
import { runMailAlarm } from "../../src/worker/boss/intake/mailAlarm";
import { cloudflareAuth } from "./cloudflareAuth";

describe.each([BOSS_INTAKE_MAILBOX, SIMONE_MAILBOX])("extra owners writing to %s", (to) => {
  async function receive(from: string, extra?: string, auth: string | null = cloudflareAuth(from)) {
    const runtime = { ...env, BOSS_EXTRA_OWNER_SENDERS: extra } as Env;
    const seat = (await activeRoster(runtime)).find((s) => s.role !== "Chief of Staff")!;
    const body = `hey, could you look into this when you can? ${seatTag(seat.name)} draft a short summary please`;
    const headers = new Headers({ from, subject: "a quick ask" });
    if (auth !== null) headers.set("authentication-results", auth);
    const raw = `From: ${from}\r\nSubject: a quick ask\r\n\r\n${body}`;
    const result = await handleBossInboundMail({
      from, to, headers, raw: new Response(raw).body!, rawSize: new TextEncoder().encode(raw).length,
    }, runtime);
    const arrival = await env.DB.prepare("SELECT authorised, dmarc_pass, outcome, why FROM boss_inbound_mail WHERE id = ?")
      .bind(result.mailId).first();
    return { result, arrival, seat, runtime, body };
  }

  it.each(["work@example.com", "PRODUCT@EXAMPLE.COM"])("accepts %s and routes to the requested employee", async (from) => {
    // An owner instruction must not be consumed as an outside business's errand reply.
    const now = Date.now();
    await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, created_at, updated_at)
      VALUES ('cmd_extra_owner', 'errand', 'sent', ?, ?, ?)`)
      .bind(JSON.stringify({ to: from.toLowerCase(), ask: "A sample request" }), now, now).run();
    const { result, arrival, seat, runtime, body } = await receive(from, " , Work@Example.com , product@example.com, ,");
    expect(result).toMatchObject({ outcome: "SIMONE_QUEUED", employeeId: "emp_chief", reply: null });
    expect(arrival).toMatchObject({ authorised: 1, dmarc_pass: 1, outcome: "SIMONE_QUEUED" });
    const call = await claimSimone(runtime);
    expect(call).toMatchObject({ id: result.taskId, message: { from: from.toLowerCase() } });
    expect(await finishSimoneHandoff(runtime, { ...call!, assignments: [{ employee: seat.id, words: body, delivery: "ordinary" }] }))
      .toEqual({ replied: true, refused: false });
    const tasks = await env.DB.prepare(`SELECT employee_id FROM tasks WHERE json_extract(input, '$.simone_handoff') = ?`)
      .bind(result.taskId).all();
    expect(tasks.results).toEqual([{ employee_id: seat.id }]);
  });

  it.each([
    ["unknown@example.com", "work@example.com", cloudflareAuth("unknown@example.com")],
    ["work@example.com", "work@example.com", cloudflareAuth("work@example.com", "fail")],
    ["work@example.com", "work@example.com", "mx.cloudflare.net; spf=pass; dkim=pass"],
    ["work@example.com", "work@example.com", null],
    ["work@example.com", undefined, cloudflareAuth("work@example.com")],
    ["work@example.com", "", cloudflareAuth("work@example.com")],
    ["work@example.com", " , , ", cloudflareAuth("work@example.com")],
  ])("refuses %s with extras %s and auth %s", async (from, extra, auth) => {
    const { result, arrival } = await receive(from!, extra, auth!);
    expect(result).toMatchObject({ outcome: "REFUSED_SENDER", taskId: null, reply: null });
    expect(arrival).toMatchObject({ authorised: 0, outcome: "REFUSED_SENDER" });
    if (extra === from) expect(arrival?.why).toContain("one of yours, but DMARC did not pass");
    const tasks = await env.DB.prepare("SELECT COUNT(*) AS n FROM tasks WHERE json_extract(input, '$.mail_id') = ?")
      .bind(result.mailId).first();
    expect(tasks?.n).toBe(0);
  });

  it("lets in every address on the list, however it is spaced or capitalised", async () => {
    const list = ` ${OWNER_GMAIL.toUpperCase()} ,${BROKERAGE}, ${OWNER_PHONE},`;
    for (const from of [OWNER_GMAIL, BROKERAGE, OWNER_PHONE]) {
      const { result, arrival } = await receive(from, list);
      expect(result, from).toMatchObject({ outcome: "SIMONE_QUEUED", taskId: expect.any(String) });
      expect(arrival, from).toMatchObject({ authorised: 1, dmarc_pass: 1 });
    }
  });

  it.each([undefined, "", " , , ", "o***@example.com"])("with the list %s nobody gets in, her own mail is kept, and the reason names the setting", async (list) => {
    for (const from of [OWNER_GMAIL, "stranger@example.com"]) {
      const { result, arrival } = await receive(from, list);
      expect(result, from).toMatchObject({ outcome: "REFUSED_SENDER", taskId: null, reply: null });
      expect(String(arrival?.why), from).toContain("NAMED STOP [SETTING_MISSING] BOSS_EXTRA_OWNER_SENDERS");
      expect(String(arrival?.why), from).not.toContain("@");
      const row = await env.DB.prepare("SELECT object_key FROM boss_inbound_mail WHERE id = ?").bind(result.mailId).first<{ object_key: string }>();
      expect(await env.VAULT.head(row!.object_key), from).not.toBeNull();
    }
  });

  it("without BOSS_NOTIFY_TO nobody gets in either", async () => {
    useSettings({ ...OWNER_TEST_SETTINGS, BOSS_NOTIFY_TO: undefined });
    const { arrival } = await receive(OWNER_GMAIL, OWNER_TEST_SETTINGS.BOSS_EXTRA_OWNER_SENDERS);
    expect(arrival).toMatchObject({ authorised: 0, outcome: "REFUSED_SENDER" });
    expect(String(arrival?.why)).toContain("BOSS_NOTIFY_TO is not set");
  });
});

describe("a missing address setting is told, never silent", () => {
  const NOW = Date.UTC(2026, 11, 20, 18, 0);
  const told = async () => (await env.DB.prepare("SELECT task_id, body, needs_her FROM boss_task_notices WHERE kind = 'setting_missing' ORDER BY task_id").all<{ task_id: string; body: string; needs_her: number }>()).results;

  it("the five-minute alarm writes one notice a day per setting, naming it and never a value", async () => {
    await env.DB.prepare("DELETE FROM boss_task_notices WHERE kind = 'setting_missing'").run();
    expect((await runMailAlarm(env as Env, NOW)).output).not.toContain("SETTING_MISSING");
    expect(await told()).toEqual([]);
    useSettings({ ...OWNER_TEST_SETTINGS, BOSS_EXTRA_OWNER_SENDERS: undefined, BROKERAGE_MAILBOX: "someone@example.com" });
    expect((await runMailAlarm(env as Env, NOW)).output).toContain("NAMED STOP [SETTING_MISSING] BOSS_EXTRA_OWNER_SENDERS, BROKERAGE_MAILBOX");
    await runMailAlarm(env as Env, NOW + 300_000);
    const rows = await told();
    expect(rows.map((r) => r.task_id)).toEqual(["setting-BOSS_EXTRA_OWNER_SENDERS-2026-12-20", "setting-BROKERAGE_MAILBOX-2026-12-20"]);
    for (const r of rows) { expect(r.needs_her).toBe(1); expect(r.body).not.toContain("@"); }
    // Who can put it back, and it goes to her at once: Simone has no network to push a setting.
    expect(rows[0]!.body).toContain("npm run settings:push");
    expect(rows[0]!.body).toContain("Simone cannot");
    expect(doorFor({ kind: "setting_missing", needs_her: rows[0]!.needs_her })).toBe("email");
    await runMailAlarm(env as Env, NOW + 86_400_000);
    expect(await told()).toHaveLength(4);
  });
});
