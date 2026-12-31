/**
 * The screen's side of the owner tap: a refusal that asks for her passkey becomes one prompt and one retry of the
 * same request. The server's checks are in tests/boss/agentBridgeTap.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/client/boss/api";
import { NEEDS_TAP_HINT, TAP_HEADER } from "../src/shared/boss/bridgeTap";

const prompt = vi.hoisted(() => ({ sign: vi.fn() }));
vi.mock("../src/client/boss/lib/passkeyCeremony", () => ({
  signTap: prompt.sign,
  makePasskey: vi.fn(),
  promptFailed: () => ({ message: "The passkey check was cancelled or timed out", hint: "Nothing was changed. Tap again to try." }),
}));

interface Sent { url: string; headers: Record<string, string>; body: any }
let sent: Sent[] = [];
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const needsTap = () => answer(403, { ok: false, error: "Approve this with your passkey", hint: NEEDS_TAP_HINT });

function serving(...replies: Response[]) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ url, headers: { ...(init?.headers as Record<string, string>) }, body: init?.body ? JSON.parse(init.body as string) : null });
    return replies.shift()!;
  }));
}

beforeEach(() => {
  sent = [];
  prompt.sign.mockReset().mockResolvedValue("signed-answer");
});
afterEach(() => vi.unstubAllGlobals());

describe("an approval that needs her tap", () => {
  it("asks once, for exactly this request, and sends it again with the answer", async () => {
    serving(needsTap(), answer(200, { ok: true, data: { challenge: "c" } }), answer(200, { ok: true, data: { done: true } }));
    await expect(api.decide("apr_invented", "approved")).resolves.toEqual({ done: true });
    expect(sent.map((s) => s.url)).toEqual(["/api/boss/approvals/apr_invented/decide", "/api/boss/agent-bridge/owner/taps", "/api/boss/approvals/apr_invented/decide"]);
    // The tap is bound to the path the Worker sees and the body as it was sent.
    expect(sent[1]!.body).toEqual({ method: "POST", path: "/api/approvals/apr_invented/decide", body: { decision: "approved" } });
    expect(sent[2]!.body).toEqual(sent[0]!.body);
    expect(sent[2]!.headers[TAP_HEADER]).toBe("signed-answer");
    expect(prompt.sign).toHaveBeenCalledTimes(1);
  });

  it("a cancelled prompt sends nothing more and says so", async () => {
    prompt.sign.mockRejectedValue(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    serving(needsTap(), answer(200, { ok: true, data: { challenge: "c" } }));
    await expect(api.decide("apr_invented", "approved")).rejects.toThrow("The passkey check was cancelled or timed out");
    expect(sent).toHaveLength(2);
  });

  it("any other refusal is shown as it came, with no prompt", async () => {
    serving(answer(403, { ok: false, error: "Sign in with your passcode to do this" }));
    await expect(api.decide("apr_invented", "approved")).rejects.toMatchObject({ message: "Sign in with your passcode to do this", status: 403 });
    expect(sent).toHaveLength(1);
    expect(prompt.sign).not.toHaveBeenCalled();
  });
});
