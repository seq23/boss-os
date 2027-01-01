// Nothing may be filed or sent from an address Google's send path refuses. Google is faked; `sendOne` is the real one.
import { env } from "cloudflare:test";
import { afterEach, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { approveAndSend, getCommand, sendAsSimoneCommand } from "../../src/worker/boss/commands/run";
import { mailboxAllowed, setCommandFetch } from "../../src/worker/boss/commands/google";
import { validateDraftForHer } from "../../src/shared/boss/commands/simoneMail.mjs";
import { DEFAULT_MAILBOX, WORKSPACE_MAILBOXES } from "../../src/shared/boss/commands/parse.mjs";
import type { Env as BossEnv } from "../../src/worker/boss/env";

afterEach(() => setCommandFetch(null));

const draft = { to: "alex@example.com", subject: "TEST Coffee", body: "TEST: Thursday works." };
let mails: string[] = [];

const withFakeGoogle = async (): Promise<BossEnv> => {
  mails = [];
  setCommandFetch((async (url: string, init?: RequestInit) => {
    if (String(url).includes("messages/send")) mails.push(atob((JSON.parse(String(init!.body)).raw as string).replace(/-/g, "+").replace(/_/g, "/")));
    return Response.json(String(url).includes("/token") ? { access_token: "t" } : { id: "msg-invented" });
  }) as typeof fetch);
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  return { ...(env as unknown as BossEnv), GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "invented@example.com", private_key: pem }) };
};

const fileDraft = async (boss: BossEnv, args: object, key: string) => {
  await fileSimoneMessage(boss as never, { source: "boss_page", subject: "TEST reply", body: "TEST: draft a reply to Alex." }, key, Date.now());
  const call = (await claimSimone(boss as never, Date.now()))!;
  return simoneTool(boss as never, { id: call.id, lease: call.lease, tool: "draft_for_her", task: JSON.stringify(args) }, Date.now());
};

it("a West Peek draft Simone files really leaves on her Send, from the fund's mailbox", async () => {
  const boss = await withFakeGoogle();
  const filed = (await fileDraft(boss, { ...draft, business: "west-peek" }, "rs_leaves")) as { ok: boolean; receipt: string };
  expect(filed).toMatchObject({ ok: true, state: "shown" });

  await approveAndSend(boss, (await getCommand(boss, filed.receipt))!);

  expect((await getCommand(boss, filed.receipt))!.state).toBe("sent");
  expect(mails).toHaveLength(1);
  expect(mails[0]).toContain(`<${DEFAULT_MAILBOX}>\r\n`);
});

it("a Gmail draft, which draft_for_her cannot write, is refused in plain words instead of failing on the insert", async () => {
  const boss = await withFakeGoogle();
  const filed = await fileDraft(boss, { ...draft, channel: "gmail_draft" }, "rs_gmail");
  expect(filed).toMatchObject({ ok: false, code: "GMAIL_DRAFT_NOT_SET_UP" });
});

it("a draft for her Send is accepted only from an address Google's send path takes, and no refusal points at Gmail drafts", () => {
  for (const from of [...WORKSPACE_MAILBOXES, "sequoia@sequoiataylor.com", "info@westpeek.ventures", "hello@example.com"]) {
    const said = validateDraftForHer({ ...draft, from });
    expect([from, said.ok]).toEqual([from, mailboxAllowed(from)]);
    expect(!said.ok && said.reason).not.toContain("gmail_draft");
  }
});

it("the retired own-address send asks Google for nothing and says where that mail goes", async () => {
  const boss = await withFakeGoogle();
  await boss.DB.prepare(`INSERT INTO boss_commands (id, mail_id, kind, state, spec, result, created_at, updated_at)
    VALUES ('cmd_invented_own', NULL, 'email', 'sending', '{}', '{}', 1, 1)`).run();

  const sent = await sendAsSimoneCommand(boss, { command_id: "cmd_invented_own", from: "simone@sequoiataylor.com", to: draft.to, subject: draft.subject, text: draft.body });

  expect(sent).toMatchObject({ ok: false, why: expect.stringContaining("send_outreach") });
  expect(mails).toHaveLength(0);
  expect((await getCommand(boss, "cmd_invented_own"))!.state).toBe("failed");
});
