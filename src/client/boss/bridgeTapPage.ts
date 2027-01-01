/**
 * The passkey tap on Dot's sign-in page. That page is served by the Worker, not by this app, so its
 * one script is built on its own as /bridge-tap.js (vite.config.ts). It only asks for the tap: the
 * Worker refuses Allow without one (routes/agentBridgeOAuth.ts), so a page without it connects nothing.
 */
import { promptFailed, signTap, type PublicKeyCredentialRequestOptionsJSON } from "./lib/passkeyCeremony";

type Field = { value: string };
export type TapForm = {
  dataset: { tapPath?: string };
  elements: { namedItem(name: string): unknown };
  addEventListener(type: "submit", listener: (event: { submitter?: unknown; preventDefault(): void }) => void): void;
  requestSubmit(button: unknown): void;
};
type Deps = { send: typeof fetch; sign: (options: PublicKeyCredentialRequestOptionsJSON) => Promise<string> };

export function wireAllow(form: TapForm, say: (words: string) => void, { send, sign }: Deps) {
  const field = (name: string) => form.elements.namedItem(name) as Field;
  const path = form.dataset.tapPath ?? "";
  let asking = false;
  let tapped = false;

  async function ask(allow: unknown) {
    // Exactly the fields the Worker binds: everything the form posts but the passcode and the tap itself.
    const action = { method: "POST", path, body: { handle: field("handle").value, identity: field("identity").value, decision: "allow" } };
    let said: { ok?: boolean; data?: PublicKeyCredentialRequestOptionsJSON; error?: string; hint?: string };
    let status = 0;
    try {
      const res = await send("/api/boss/agent-bridge/owner/taps", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      status = res.status;
      said = await res.json();
    } catch {
      return say("Boss OS could not be reached. Nothing was connected. Check your connection and tap Allow again.");
    }
    if (status === 401) return say("You are signed out. Nothing was connected. Open Boss OS, sign in, then press Connect again in ChatGPT.");
    if (!said.ok || !said.data) return say(`${said.error ?? "Boss OS refused"}. ${said.hint ? `${said.hint} ` : ""}Nothing was connected.`);
    let tap: string;
    try {
      tap = await sign(said.data);
    } catch (error) {
      const why = promptFailed(error);
      return say(`${why.message}. ${why.hint}`);
    }
    field("tap").value = tap;
    tapped = true;
    form.requestSubmit(allow); // The same button again, so the post says Allow as she tapped it.
  }

  form.addEventListener("submit", (event) => {
    if ((event.submitter as Field | undefined)?.value !== "allow") return; // Deny goes straight through.
    if (tapped) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    say("");
    void ask(event.submitter).finally(() => { asking = false; });
  });
}

if (typeof document !== "undefined") {
  const form = document.querySelector<HTMLFormElement>("form[data-tap-path]");
  const alert = document.querySelector<HTMLElement>("[data-tap-said]");
  if (form && alert) {
    wireAllow(form as unknown as TapForm, (words) => { alert.textContent = words; alert.hidden = !words; }, { send: fetch.bind(window), sign: signTap });
  }
}
