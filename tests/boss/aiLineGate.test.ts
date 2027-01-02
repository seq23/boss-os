/**
 * THE AI LINE AT THE REAL SEND DOOR (owner, 1 Jan 2027). HOW IT BREAKS, on the real `sendOne`:
 *   - mail nobody approved leaves without the line;
 *   - a caller that says nothing about approval is read as approved;
 *   - partner mail is refused or changed;
 *   - the line is doubled on the way out.
 * Every name and address here is invented.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sendOne, setCommandFetch } from "../../src/worker/boss/commands/google";
import { aiLineFor } from "../../src/shared/boss/mail/aiLine.mjs";
import { WORKSPACE_MAILBOXES } from "../../src/shared/boss/commands/parse.mjs";

// A mailbox Google's send path takes, so a refusal below is the AI line's and not the mailbox's.
const FROM = WORKSPACE_MAILBOXES[0]!;
const TO = "venue@example.invalid";
const LINE = aiLineFor("Sequoia Taylor", "Simone");
let calls: { url: string; raw: string | null }[] = [];

async function fakeGoogleKey(): Promise<string> {
  const keys = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", keys.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
  return JSON.stringify({ client_email: "bot@example.iam.gserviceaccount.com", private_key: pem });
}

beforeEach(async () => {
  calls = [];
  (env as any).GSC_SERVICE_ACCOUNT_JSON = await fakeGoogleKey();
  setCommandFetch((async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    if (!u.includes("/messages/send")) return Response.json({ access_token: "t" });
    calls.push({ url: u, raw: atob(JSON.parse(String(init!.body)).raw.replace(/-/g, "+").replace(/_/g, "/")) });
    return Response.json({ id: "sent-1" });
  }) as typeof fetch);
});
afterEach(() => { setCommandFetch(null); delete (env as any).GSC_SERVICE_ACCOUNT_JSON; });

const send = (text: string, approval: unknown) => sendOne(env, { from: FROM, to: TO, subject: "TEST", text, ...(approval === undefined ? {} : { approval }) } as never);

describe("sendOne holds the AI line gate", () => {
  it("sends a partner's approved or typed words as they are, with no line", async () => {
    for (const approval of ["partner", "typed"]) expect(await send("TEST words she approved", approval)).toEqual({ ok: true, messageId: "sent-1" });
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c.raw).not.toContain("AI assistant");
  });

  it("refuses unapproved mail with no line, before Google is called", async () => {
    const out = await send("TEST words nobody approved", "none");
    expect(out).toMatchObject({ ok: false, why: expect.stringContaining("REFUSED (NO_AI_LINE)") });
    expect(calls).toEqual([]);
  });

  it("holds a send that says nothing about approval, line or no line", async () => {
    for (const approval of [undefined, "approved"]) {
      const out = await send(`TEST\n\n${LINE}`, approval);
      expect(out).toMatchObject({ ok: false, why: expect.stringContaining("HELD (APPROVAL_UNREADABLE)") });
    }
    expect(calls).toEqual([]);
  });

  it("sends unapproved mail that ends with the line, once", async () => {
    expect(await send(`TEST hello\n\nSimone\n\n${LINE}`, "none")).toEqual({ ok: true, messageId: "sent-1" });
    expect(calls).toHaveLength(1);
  });
});
