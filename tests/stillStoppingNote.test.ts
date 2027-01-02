// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TellSimone } from "../src/client/boss/components/TellSimone";

/* "Stop everything" while a cloud turn would not stop: the Simone page says it is still stopping. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const answer = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200 });

describe("the stop button on the Simone page", () => {
  it("shows the still-stopping line the server sends, and drops it on resume", async () => {
    const replies = [
      { stopped: true, note: "A turn in the cloud is still stopping." },
      { stopped: false },
    ];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return answer(replies.shift());
      if (url.endsWith("/simone/stop")) return answer({ stopped: false });
      if (url.endsWith("/simone/voice/asks")) return answer({ asks: [], noted: [] });
      return answer({ everything: "Stays on: fixtures." });
    });
    const el = document.body.appendChild(document.createElement("div"));
    root = createRoot(el);
    await act(async () => root!.render(createElement(TellSimone, { page: true })));
    const press = (label: string) => act(async () => [...el.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
    const said = () => [...el.querySelectorAll('[role="status"]')].map((n) => n.textContent);

    await press("Stop everything");
    await press("Yes, stop everything");
    expect(said()).toContain("A turn in the cloud is still stopping.");
    await press("Resume Boss OS operations");
    expect(said()).not.toContain("A turn in the cloud is still stopping.");
  });
});
