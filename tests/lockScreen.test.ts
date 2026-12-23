// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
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

/** How far apart two hex colours are in brightness, the web's contrast ratio. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("the sign-in screen", () => {
  it("keeps the greyed Unlock readable on its button, light and dark", () => {
    const css = readFileSync("src/client/boss/styles.css", "utf8");
    const text = css.match(/\.lock \.btn:disabled \{[^}]*color: var\((--[\w-]+)\)/)?.[1];
    expect(text, "the greyed button names its own text colour").toBeTruthy();
    const dark = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
    for (const theme of [css, dark]) {
      const value = (name: string) => theme.match(new RegExp(`${name}: (#[0-9a-f]{6})`))![1]!;
      expect(contrast(value(text!), value("--card-2"))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("shows how long to wait when sign-in is paused", async () => {
    const said = await tryPasscode(429, { ok: false, error: "Sign-in is paused", hint: "Try again in 7 minutes." });
    expect(said).toBe("Sign-in is paused. Try again in 7 minutes.");
  });

  it("shows a refusal that has no hint on its own", async () => {
    expect(await tryPasscode(401, { ok: false, error: "That passcode does not match" })).toBe("That passcode does not match");
  });
});
