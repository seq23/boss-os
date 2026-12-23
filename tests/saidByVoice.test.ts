// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TellSimone } from "../src/client/boss/components/TellSimone";

/* Confirm and Close on a spoken note: the tap reaches the server, and a failed save says so. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const NOTE = {
  id: "ask_1",
  subject: "By voice, unconfirmed: call the printer",
  summary: "(Said by voice, not yet confirmed.) call the printer",
  kind: "note",
  remind_at: null,
};

const answer = (data: unknown, status = 200) => new Response(JSON.stringify({ ok: status < 300, data }), { status });

/** The screen with one noted note; `save` answers each POST. */
async function open(save: () => Promise<Response>) {
  const posts: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(url);
      return save();
    }
    return answer(url.endsWith("/simone/voice/asks") ? { asks: [], noted: [NOTE] } : {});
  });
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  await act(async () => root!.render(createElement(TellSimone, {})));
  const button = (label: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === label)!;
  return { el, posts, button };
}

describe("a spoken note on the screen", () => {
  it("sends the tap, holds both buttons while saving, and keeps the note when the save fails", async () => {
    let fail!: () => void;
    const replies: Array<() => Promise<Response>> = [
      () => new Promise<Response>((_, reject) => { fail = () => reject(new TypeError("offline")); }),
      async () => answer({ state: "confirmed", changed: true }),
    ];
    const { el, posts, button } = await open(() => replies.shift()!());
    await act(async () => button("Confirm").click());
    expect(posts).toEqual(["/api/boss/simone/voice/asks/ask_1/confirm"]);
    expect(button("Confirm"), "the tapped button says it is saving").toBeUndefined();
    expect([button("Saving…").disabled, button("Close").disabled]).toEqual([true, true]);

    await act(async () => fail());
    expect(el.querySelector('[role="alert"]')?.textContent).toMatch(/Could not save that/);
    expect(el.textContent).toContain("call the printer");
    expect(button("Confirm").disabled).toBe(false);

    await act(async () => button("Confirm").click());
    expect(el.querySelector('[role="status"]')?.textContent).toMatch(/^Confirmed\./);
    expect(button("Confirm")).toBeUndefined();
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it("closes on its own route, and says when it had already been settled elsewhere", async () => {
    const { el, posts, button } = await open(async () => answer({ state: "confirmed", changed: false }));
    await act(async () => button("Close").click());
    expect(posts).toEqual(["/api/boss/simone/voice/asks/ask_1/close"]);
    expect(el.querySelector('[role="status"]')?.textContent).toBe("That one was already confirmed. Nothing changed.");
  });

  it("says to sign in again when the session ended, and gives the server's reason for any other refusal", async () => {
    const replies = [
      async () => new Response(JSON.stringify({ ok: false, error: "Session expired" }), { status: 401 }),
      async () => new Response(JSON.stringify({ ok: false, error: "No noted ask with that id" }), { status: 404 }),
    ];
    const { el, button } = await open(() => replies.shift()!());
    const alert = () => el.querySelector('[role="alert"]')?.textContent;
    await act(async () => button("Close").click());
    expect(alert()).toBe("Not saved: you are signed out. Sign in again, then tap once more.");
    await act(async () => button("Close").click());
    expect(alert()).toBe("Could not save that. No noted ask with that id. Tap again; it is never saved twice.");
  });
});
