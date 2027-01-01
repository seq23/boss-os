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

const made = vi.hoisted(() => ({ next: async (): Promise<{ token: string }> => ({ token: "abk_invented_key" }) }));
vi.mock("../src/client/boss/api", async (real) => {
  const actual = await real<typeof import("../src/client/boss/api")>();
  return { ...actual, api: { ...actual.api, bridgeKey: () => made.next() } };
});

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
