// The TEST ring through the REAL send path, with only Google faked: the door tests replace sendOne,
// so they could not see that the sender address it was given may not send at all.
import { env } from "cloudflare:test";
import { afterEach, expect, it } from "vitest";
import { sendTestRing } from "../../src/worker/boss/commands/run";
import { setCommandFetch } from "../../src/worker/boss/commands/google";
import { GRADER_ADDRESS } from "../../src/grader/grade";
import type { Env as BossEnv } from "../../src/worker/boss/env";

afterEach(() => setCommandFetch(null));

const fakeKey = async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: "invented@example.com", private_key: pem });
};

it("the ring really leaves: a mailbox that may send, to the grader only, marked TEST", async () => {
  const mails: string[] = [];
  setCommandFetch((async (url: string, init?: RequestInit) => {
    if (String(url).includes("messages/send")) mails.push(atob((JSON.parse(String(init!.body)).raw as string).replace(/-/g, "+").replace(/_/g, "/")));
    return Response.json(String(url).includes("/token") ? { access_token: "t" } : { id: "msg-invented" });
  }) as typeof fetch);
  const boss = { ...(env as unknown as BossEnv), GSC_SERVICE_ACCOUNT_JSON: await fakeKey() };

  expect(await sendTestRing(boss, "a1b2c3d4", "lantern-42")).toMatchObject({ ok: true });
  expect(mails).toHaveLength(1);
  const [head, ...body] = mails[0]!.split("\r\n\r\n");
  expect(head).toContain(`To: ${GRADER_ADDRESS}\r\n`);
  expect(head).toContain(`=?UTF-8?B?${btoa("TEST a1b2c3d4 lantern-42")}?=`);
  // Nobody approved the ring's words, so it ends with the AI line, once.
  expect(atob(body.join("").replace(/\s+/g, ""))).toBe(
    "TEST: the outside grader's morning check. Nothing to do.\n\nSent by Simone, an AI assistant for Sequoia Taylor.",
  );
});
