// A MISSING ADDRESS SETTING ON THE LIVE WORKER (#815, 13 Dec 2026): each use stops by name, sends nothing, and the
// brokerage mailbox stays refused. The intake and the alarm are in extraOwnerSenders.test.ts.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../../src/shared/boss/settings/ownerAddresses.mjs";
import { createGmailDraft } from "../../src/worker/boss/wealth/gmailDraft";
import { needsSickDay, simoneAccountGate, switchSimoneAccount } from "../../src/worker/boss/agents/simoneAccounts";
import { readSickDayAsk, setSickDayReader } from "../../src/worker/boss/agents/simoneSickDay";
import { sendTest } from "../../src/worker/boss/outreach/engine";
import { BUSINESSES } from "../../src/worker/boss/outreach/catalog";
import { throughOwnerDoor } from "../../src/worker/boss/mail/ownerDoor";
import { DEFAULT_MAILBOX } from "../../src/shared/boss/commands/parse.mjs";
import { BROKERAGE, OWNER_GMAIL, OWNER_TEST_SETTINGS } from "../helpers/ownerSettings";
import { apiJson } from "./helpers";

const without = (name: keyof typeof OWNER_TEST_SETTINGS) => useSettings({ ...OWNER_TEST_SETTINGS, [name]: undefined });
const NOW = Date.UTC(2026, 11, 20, 18, 0);

describe("without BROKERAGE_MAILBOX", () => {
  beforeEach(() => without("BROKERAGE_MAILBOX"));

  it("a letter's draft is blocked by name and Google is never asked", async () => {
    const asked = vi.fn();
    const out = await createGmailDraft({ ...env, GSC_SERVICE_ACCOUNT_JSON: "{}" } as any, { subject: "s", body: "b" }, asked as any);
    expect(out).toMatchObject({ state: "blocked", failure_code: "no_brokerage_mailbox", failure_detail: expect.stringContaining("NAMED STOP [SETTING_MISSING] BROKERAGE_MAILBOX") });
    expect(asked).not.toHaveBeenCalled();
  });

  it("every spry.vc address stays refused for Simone, and none can be switched on", async () => {
    for (const address of [BROKERAGE, "someone.else@spry.vc"]) {
      for (const use of ["mail", "calendar", "drive"] as const) {
        expect(needsSickDay(address, use), `${address} ${use}`).toBe(true);
        await expect(simoneAccountGate(env as any, address, use, NOW)).resolves.toBeNull();
      }
      await expect(switchSimoneAccount(env as any, address, true, NOW)).rejects.toMatchObject({ status: 403 });
    }
  });

  it("her sick-day email can name only the West Peek inbox", async () => {
    const offered: Array<readonly string[]> = [];
    setSickDayReader(async (_env, input) => { offered.push(input.mailboxes); return { cover: true, mailbox: BROKERAGE, until: null }; });
    await expect(readSickDayAsk(env as any, "cover spry until friday", NOW)).resolves.toEqual({ kind: "none" });
    setSickDayReader(null);
    expect(offered).toEqual([[DEFAULT_MAILBOX]]);
  });
});

it("with the setting in place, another spry.vc address still gets nothing", async () => {
  await expect(simoneAccountGate(env as any, "someone.else@spry.vc", "mail", NOW)).resolves.toBeNull();
});

it("without BOSS_SIDE_INBOX a test send goes to nobody and says why, and the desk page still opens", async () => {
  without("BOSS_SIDE_INBOX");
  const send = vi.fn();
  expect(await sendTest(env as any, { send } as any, BUSINESSES[0]!, 0, NOW, "Test send")).toEqual({ ok: false, detail: expect.stringContaining("NAMED STOP [SETTING_MISSING] BOSS_SIDE_INBOX is not set") });
  expect(send).not.toHaveBeenCalled();
  const desk = await apiJson("/api/outreach") as any;
  expect(desk.body?.data?.test_recipients ?? desk.data?.test_recipients).toEqual(["not set (the BOSS_SIDE_INBOX setting)"]);
});

it("without the owner list, mail still goes but is logged as not checked, never taken for a stranger's", async () => {
  const mail = { to: OWNER_GMAIL, subject: "Synthetic unchecked", text: "Hello" };
  expect(await throughOwnerDoor({ DB: env.DB, BOSS_EXTRA_OWNER_SENDERS: "" } as any, mail, { where: "synthetic-door" })).toBe(mail);
  const row = await env.DB.prepare("SELECT detail FROM system_events WHERE event = 'owner_mail_not_checked' LIMIT 1").first<{ detail: string }>();
  expect(row?.detail).toContain("synthetic-door");
  expect(row?.detail).not.toContain("@");
});
