// @vitest-environment happy-dom
/**
 * An outside agent's card is drawn from a board read before any key existed, so it says "No connection key". The
 * moment she makes one, that line is untrue: it must go while the new key is still on screen.
 */
import { describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { BridgeAgentLine } from "../src/shared/boss/agentBridgeScreens";
import { AgentBox } from "../src/client/boss/pages/OutsideAgents";
import { SwitchButton } from "../src/client/boss/components/BridgeSwitches";

const made = vi.hoisted(() => ({ next: async (): Promise<{ id: string; token: string }> => ({ id: "tok_new", token: "abk_invented_key" }) }));
vi.mock("../src/client/boss/api", async (real) => {
  const actual = await real<typeof import("../src/client/boss/api")>();
  return {
    ...actual,
    api: { ...actual.api, bridgeKey: () => made.next(), bridgeRemoveKey: async () => ({}), bridgeDotClient: async () => ({ client_id: null }) },
  };
});

// The Dot card asks whether its sign-out page answers; there is no server here.
vi.stubGlobal("fetch", async () => ({ ok: false }));

const NOTE = "No connection key, so it cannot connect.";
const duet: BridgeAgentLine = {
  id: "duet", name: "Duet", on: true, last_looked: null, key_note: NOTE, open: 0, keys: [],
  week: { accepted: 0, returned: 0, late: 0, hours_to_first_claim: null },
};

async function tapMakeKey() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const at = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(at).render(createElement(AgentBox, { a: duet, onChanged: () => {} })));
  expect(at.textContent).toContain(NOTE);
  const button = [...at.querySelectorAll("button")].find((b) => b.textContent === "Make a key for Duet")!;
  await act(async () => button.click());
  return at;
}

describe("the card and a key just made", () => {
  it("stops saying there is no key the moment one is made", async () => {
    const at = await tapMakeKey();
    expect(at.textContent).toContain("abk_invented_key");
    expect(at.textContent).not.toContain(NOTE);
  });

  it("keeps saying it when the key could not be made", async () => {
    made.next = async () => { throw new Error("offline"); };
    const at = await tapMakeKey();
    expect(at.textContent).toContain(NOTE);
    expect(at.textContent).toContain("Nothing was changed.");
  });
});

async function card(a: BridgeAgentLine) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const at = document.body.appendChild(document.createElement("div"));
  const root = createRoot(at);
  const draw = (next: BridgeAgentLine) => act(async () => root.render(createElement(AgentBox, { a: next, onChanged: () => {} })));
  await draw(a);
  const tap = async (words: string) => {
    const button = [...at.querySelectorAll("button")].find((b) => b.textContent === words)!;
    await act(async () => button.click());
  };
  return { at, draw, tap };
}
const labels = (at: Element) => [...at.querySelectorAll("button")].map((b) => b.textContent);
const newKey = async () => ({ id: "tok_new", token: "abk_invented_key" });
const OLD = { id: "tok_old", ends: "1 April" };

describe("removing a key while a new one is on screen", () => {
  it("keeps the new key on screen when an old one is removed", async () => {
    made.next = newKey;
    const { at, tap } = await card({ ...duet, keys: [OLD] });
    await tap("Make a key for Duet");
    await tap("Remove this key");
    await tap("Yes, remove it");
    expect(at.textContent).toContain("abk_invented_key");
  });

  it("hides it when the key removed is that new one", async () => {
    made.next = newKey;
    const { at, draw, tap } = await card(duet);
    await tap("Make a key for Duet");
    // Another tap on the page re-reads the board, which now lists the key just made.
    await draw({ ...duet, keys: [{ id: "tok_new", ends: "1 April" }] });
    await tap("Remove this key");
    await tap("Yes, remove it");
    expect(at.textContent).not.toContain("abk_invented_key");
  });
});

describe("what each card offers", () => {
  it("offers Muse no new key, and still lets a live one be removed", async () => {
    const { at } = await card({ ...duet, id: "muse", name: "Muse", keys: [OLD] });
    expect(labels(at)).not.toContain("Make a key for Muse");
    expect(labels(at)).toContain("Remove this key");
    expect(at.textContent).toContain("Connecting Muse is not approved yet.");
  });

  it("tells her to turn Dot on first only while Dot is off", async () => {
    const dot: BridgeAgentLine = { ...duet, id: "dot", name: "Dot", key_note: null, on: false };
    const off = await card(dot);
    expect(off.at.textContent).toContain("Turn Dot on first, then start in ChatGPT.");
    const on = await card({ ...dot, on: true });
    expect(on.at.textContent).not.toContain("Turn Dot on first");
  });

  it("never says 'again' of a first switch-on", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    for (const [target, name, ask] of [["bridge", "the bridge", "Start the bridge"], ["duet", "Duet", "Turn Duet on"]] as const) {
      const at = document.body.appendChild(document.createElement("div"));
      await act(async () => createRoot(at).render(createElement(SwitchButton, { target, name, isOn: false, onChanged: () => {} })));
      await act(async () => [...at.querySelectorAll("button")].find((b) => b.textContent === ask)!.click());
      expect(at.querySelector(".bridge-confirm p")!.textContent).not.toMatch(/again/i);
    }
  });
});
