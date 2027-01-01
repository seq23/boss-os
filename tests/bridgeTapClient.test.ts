/**
 * The screen's side of the owner tap: a refusal that asks for her passkey becomes one prompt and one retry of the
 * same request. The server's checks are in tests/boss/agentBridgeTap.test.ts.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/client/boss/api";
import { wireAllow, type TapForm } from "../src/client/boss/bridgeTapPage";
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

/** Dot's sign-in page, as its one script sees it. The Worker's side is in tests/boss/agentBridgeOAuth.test.ts. */
function signInPage() {
  const fields: Record<string, { value: string }> = {
    handle: { value: "invented-handle" }, identity: { value: "dot" }, passcode: { value: "invented-passcode" }, tap: { value: "" },
  };
  const allow = { value: "allow" };
  const said: string[] = [];
  const posted: string[] = [];
  let listener: (event: { submitter?: unknown; preventDefault(): void }) => void = () => {};
  const press = (submitter: unknown) => {
    let held = false;
    listener({ submitter, preventDefault: () => { held = true; } });
    if (!held) posted.push((submitter as { value: string }).value);
    return new Promise((done) => setTimeout(done, 0));
  };
  const form: TapForm = {
    dataset: { tapPath: "/api/agent-bridge/oauth/authorize" },
    elements: { namedItem: (name) => fields[name] },
    addEventListener: (_type, on) => { listener = on; },
    requestSubmit: (button) => { void press(button); },
  };
  wireAllow(form, (words) => said.push(words), { send: (...args) => fetch(...args), sign: prompt.sign });
  return { fields, allow, deny: { value: "deny" }, said, posted, press };
}

describe("Allow on Dot's sign-in page", () => {
  it("asks for a tap for exactly what the page posts, never the passcode, and posts Allow with it", async () => {
    serving(answer(200, { ok: true, data: { challenge: "c" } }));
    const page = signInPage();
    await page.press(page.allow);
    expect(sent.map((s) => [s.url, s.body])).toEqual([["/api/boss/agent-bridge/owner/taps", {
      method: "POST", path: "/api/agent-bridge/oauth/authorize", body: { handle: "invented-handle", identity: "dot", decision: "allow" },
    }]]);
    expect(prompt.sign).toHaveBeenCalledWith({ challenge: "c" });
    expect(page.fields.tap!.value).toBe("signed-answer");
    expect(page.posted).toEqual(["allow"]);
  });

  it("Deny goes straight through with no prompt", async () => {
    serving();
    const page = signInPage();
    await page.press(page.deny);
    expect(page.posted).toEqual(["deny"]);
    expect(sent).toEqual([]);
    expect(prompt.sign).not.toHaveBeenCalled();
  });

  it("a cancelled prompt posts nothing and says so, and Allow can be tapped again", async () => {
    prompt.sign.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    serving(answer(200, { ok: true, data: { challenge: "c" } }), answer(200, { ok: true, data: { challenge: "d" } }));
    const page = signInPage();
    await page.press(page.allow);
    expect(page.posted).toEqual([]);
    expect(page.said.at(-1)).toBe("The passkey check was cancelled or timed out. Nothing was changed. Tap again to try.");
    await page.press(page.allow);
    expect(page.posted).toEqual(["allow"]);
  });

  it("a refusal from Boss OS is shown in its words, with no prompt and nothing posted", async () => {
    serving(answer(403, { ok: false, error: "No passkey is set up yet, so this stays off", hint: "Set one up on your phone." }));
    const page = signInPage();
    await page.press(page.allow);
    expect(page.said.at(-1)).toBe("No passkey is set up yet, so this stays off. Set one up on your phone. Nothing was connected.");
    expect(page.posted).toEqual([]);
    expect(prompt.sign).not.toHaveBeenCalled();
  });

  it("signed out since the page opened: says how to get back, with no prompt and nothing posted", async () => {
    serving(answer(401, { ok: false, error: "Locked" }));
    const page = signInPage();
    await page.press(page.allow);
    expect(page.said.at(-1)).toBe("You are signed out. Nothing was connected. Open Boss OS, sign in, then press Connect again in ChatGPT.");
    expect(page.posted).toEqual([]);
    expect(prompt.sign).not.toHaveBeenCalled();
  });

  it("no network posts nothing and says so", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const page = signInPage();
    await page.press(page.allow);
    expect(page.said.at(-1)).toContain("Nothing was connected.");
    expect(page.posted).toEqual([]);
  });
});

describe("the app's service worker and the sign-in page script", () => {
  it("leaves /bridge-tap.js to the network: its name never changes, so a cached copy would outlive a deploy", () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    const self = { location: { origin: "https://boss.invalid" }, addEventListener: (type: string, on: (event: unknown) => void) => { listeners[type] = on; } };
    const caches = { match: async () => new Response("cached"), open: async () => ({ put: async () => {} }) };
    new Function("self", "caches", readFileSync(new URL("../src/client/public/sw.js", import.meta.url), "utf8"))(self, caches);
    const answersFor = (path: string) => {
      let answered = false;
      listeners.fetch!({ request: { url: `https://boss.invalid${path}`, mode: "no-cors" }, respondWith: () => { answered = true; } });
      return answered;
    };
    expect(answersFor("/assets/App-invented.js")).toBe(true);
    expect(answersFor("/bridge-tap.js")).toBe(false);
  });
});
