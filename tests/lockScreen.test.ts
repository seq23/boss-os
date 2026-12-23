// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Lock } from "../src/client/boss/pages/Lock";

/* The sign-in screen says why it refused AND how long to wait: the wait travels in the answer's hint. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function tryPasscode(status: number, answer: Record<string, unknown>) {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(answer), { status }));
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  act(() => root!.render(createElement(Lock, { onUnlock: () => {} })));
  const input = el.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "a-guess");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    el.querySelector("button")!.click();
  });
  return el.querySelector('[role="alert"]')?.textContent;
}

describe("the sign-in screen", () => {
  it("shows how long to wait when sign-in is paused", async () => {
    const said = await tryPasscode(429, { ok: false, error: "Sign-in is paused", hint: "Try again in 7 minutes." });
    expect(said).toBe("Sign-in is paused. Try again in 7 minutes.");
  });

  it("shows a refusal that has no hint on its own", async () => {
    expect(await tryPasscode(401, { ok: false, error: "That passcode does not match" })).toBe("That passcode does not match");
  });
});
