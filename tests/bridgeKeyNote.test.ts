// @vitest-environment happy-dom
/**
 * An outside agent's card is drawn from a board read before any key existed, so it says "No connection key". The
 * moment she makes one, that line is untrue: it must go while the new key is still on screen.
 */
import { describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { BridgeAgentLine } from "../src/shared/boss/agentBridgeScreens";
import { AgentBox, Board } from "../src/client/boss/pages/OutsideAgents";
import { BridgeSwitches, SwitchButton } from "../src/client/boss/components/BridgeSwitches";

const made = vi.hoisted(() => ({ next: async (): Promise<{ id: string; token: string }> => ({ id: "tok_new", token: "abk_invented_key" }) }));
const boards = vi.hoisted(() => ({ next: async (): Promise<unknown> => null }));
vi.mock("../src/client/boss/api", async (real) => {
  const actual = await real<typeof import("../src/client/boss/api")>();
  return {
    ...actual,
    api: { ...actual.api, bridgeKey: () => made.next(), bridgeRemoveKey: async () => ({}), bridgeSwitch: async () => ({}), bridgeDotClient: async () => ({ client_id: null }), bridgeBoard: () => boards.next() },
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
  await act(async () => createRoot(at).render(createElement(AgentBox, { a: duet, bridgeOn: true, onChanged: () => {} })));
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

async function card(a: BridgeAgentLine, bridgeOn = true) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const at = document.body.appendChild(document.createElement("div"));
  const root = createRoot(at);
  const draw = (next: BridgeAgentLine) => act(async () => root.render(createElement(AgentBox, { a: next, bridgeOn, onChanged: () => {} })));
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

  it("makes no key and no client ID until the bridge and that agent are on", async () => {
    const button = (at: Element) => [...at.querySelectorAll("button")].find((b) => b.textContent === "Make a key for Duet")!;
    for (const [on, bridge, line] of [[false, true, "Turn Duet on first."], [true, false, "Start the bridge first."], [false, false, "Start the bridge and turn Duet on first."]] as const) {
      const { at } = await card({ ...duet, on }, bridge);
      expect(button(at).disabled).toBe(true);
      expect(at.textContent).toContain(line);
    }
    const ready = await card(duet);
    expect(button(ready.at).disabled).toBe(false);
    expect(ready.at.textContent).not.toContain("on first");

    const dot: BridgeAgentLine = { ...duet, id: "dot", name: "Dot", key_note: null, on: false };
    for (const [on, bridge, blocked] of [[false, true, true], [true, false, true], [true, true, false]] as const) {
      const { at } = await card({ ...dot, on }, bridge);
      const address = at.querySelector("input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(address, "https://chatgpt.com/return");
        address.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect([...at.querySelectorAll("button")].find((b) => b.textContent === "Get Dot's client ID")!.disabled).toBe(blocked);
    }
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

const boardWith = (agent: BridgeAgentLine) => ({
  on: true, headline: "Nothing needs you.", noelle_off: null, address: "https://example.test/mcp",
  needs_you: [], stuck: [], moving: [], done: [], agents: [agent],
});

async function mount(what: () => ReturnType<typeof createElement>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const at = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(at).render(what()));
  const tap = async (words: string) => {
    const button = [...at.querySelectorAll("button")].find((b) => b.textContent === words)!;
    await act(async () => button.click());
  };
  return { at, tap };
}

describe("the board cannot be re-read right after a tap", () => {
  it("keeps the new key on screen and says what is shown is from before", async () => {
    made.next = newKey;
    boards.next = async () => boardWith({ ...duet, keys: [OLD] });
    const { at, tap } = await mount(() => createElement(Board));
    await tap("Make a key for Duet");
    boards.next = async () => { throw new Error("offline"); };
    await tap("Remove this key");
    await tap("Yes, remove it");
    expect(at.textContent).toContain("abk_invented_key");
    expect(at.textContent).toContain("What you see is from before. This is not an all clear.");
    expect(at.textContent).not.toContain("Nothing needs you.");
    expect(at.textContent).not.toContain("Nothing is with an outside agent.");

    boards.next = async () => boardWith(duet);
    await tap("Try again");
    expect(at.textContent).not.toContain("What you see is from before.");
    expect(at.textContent).toContain("Nothing needs you.");
    expect(at.textContent).toContain("abk_invented_key");
  });

  it("shows no board at all when the first read fails", async () => {
    boards.next = async () => { throw new Error("offline"); };
    const { at } = await mount(() => createElement(Board));
    expect(at.querySelector('[data-testid="bridge-unread"]')).not.toBeNull();
    expect(at.querySelector('[data-testid="bridge-board"]')).toBeNull();
  });
});

// A card drawn afresh is the card after a reload: nothing she tapped is remembered.
describe("an off switch keeps the place to pause it in the other app", () => {
  const links = (at: Element) => [...at.querySelectorAll(".bridge-links a")].map((a) => `${a.textContent} ${a.getAttribute("href")}`);
  const CLAUDE = "Open Claude to pause it there https://claude.ai";
  const CHATGPT = "Open ChatGPT to pause it there https://chatgpt.com";

  it("keeps it on an off Duet card and an off Dot card, and an on card has none", async () => {
    for (const [id, name, link] of [["duet", "Duet", CLAUDE], ["dot", "Dot", CHATGPT]] as const) {
      const agent: BridgeAgentLine = { ...duet, id, name, key_note: null };
      expect(links((await card({ ...agent, on: false })).at)).toEqual([link]);
      expect(links((await card({ ...agent, on: true })).at)).toEqual([]);
    }
  });

  it("keeps all three on the switched-off bridge", async () => {
    const { at } = await mount(() => createElement(SwitchButton, { target: "bridge", name: "the bridge", isOn: false, onChanged: () => {} }));
    expect(links(at)).toEqual(["Open Meta AI to pause it there https://www.meta.ai", CLAUDE, CHATGPT]);
  });

  it("shows it after the tap even when the board cannot be read again", async () => {
    const { at, tap } = await mount(() => createElement(SwitchButton, { target: "duet", name: "Duet", isOn: true, onChanged: () => {} }));
    await tap("Turn Duet off");
    await tap("Yes, turn Duet off");
    // The confirm box shows the same link, so it has to be gone before the link counts.
    expect(at.querySelector(".bridge-confirm")).toBeNull();
    expect(links(at)).toEqual([CLAUDE]);
  });
});

describe("Muse waits for her yes", () => {
  const muse: BridgeAgentLine = { ...duet, id: "muse", name: "Muse", key_note: null };

  it("offers no switch-on on its card, and still switches an on Muse off", async () => {
    const off = await card({ ...muse, on: false });
    expect(labels(off.at)).not.toContain("Turn Muse on");
    expect(off.at.textContent).toContain("Connecting Muse is not approved yet.");
    const on = await card({ ...muse, on: true });
    expect(labels(on.at)).toContain("Turn Muse off");
  });

  it("keeps the link for pausing it in Meta AI on an off Muse", async () => {
    const off = await card({ ...muse, on: false });
    expect(off.at.querySelector('a[href="https://www.meta.ai"]')?.textContent).toBe("Open Meta AI to pause it there");
  });

  it("offers no switch-on on the On and off page either", async () => {
    boards.next = async () => boardWith({ ...muse, on: false });
    const { at } = await mount(() => createElement(BridgeSwitches));
    expect(labels(at)).not.toContain("Turn Muse on");
    expect(at.textContent).toContain("Connecting Muse is not approved yet.");
  });
});
