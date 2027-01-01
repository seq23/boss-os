/**
 * What connecting an outside app takes from her, beyond the switches: the bridge's address, a key shown once for
 * the apps that take one, and Dot's sign-in setup. The Worker asks for her passkey on each write that lets an app
 * in (agentBridge/passkey.ts); taking access away never does.
 */
import { useEffect, useState } from "react";
import type { BridgeAgentLine } from "@shared/boss/agentBridgeScreens";
import { api, ApiError } from "../api";

const said = (e: unknown) =>
  e instanceof ApiError ? [e.message, e.hint].filter(Boolean).join(". ") : "Something went wrong. Nothing was changed.";

/** One value to paste elsewhere, whole on a small phone, with its own copy button. */
export function CopyLine({ label, value, button, testid }: { label: string; value: string; button: string; testid: string }) {
  const [note, setNote] = useState<string | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNote("Copied.");
    } catch {
      setNote("Could not copy. Press and hold it to copy.");
    }
  }
  return (
    <div data-testid={testid}>
      <p className="bridge-label">{label}</p>
      <p className="bridge-value"><code>{value}</code></p>
      <button className="btn" type="button" onClick={() => void copy()}>{button}</button>
      {note && <p className="bridge-row-meta" role="status">{note}</p>}
    </div>
  );
}

/** Removing access is asked twice, in the page, like a switch. */
function Remove({ ask, does, yes, onYes }: { ask: string; does: string; yes: string; onYes: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button className="btn" type="button" onClick={() => setAsking(true)}>{ask}</button>;
  return (
    <div className="bridge-confirm">
      <p>{does}</p>
      <div className="bridge-pair">
        <button className="btn btn-reject" type="button" onClick={() => { setAsking(false); onYes(); }}>{yes}</button>
        <button className="btn btn-defer" type="button" onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  );
}

/** A key just made: its words are shown once, its id says which row on the card is this one. */
export interface MadeKey { id: string; token: string }

/** What must be switched on before this agent can be connected, or null. */
function switchesFirst(a: { name: string; on: boolean }, bridgeOn: boolean): string | null {
  if (bridgeOn) return a.on ? null : `Turn ${a.name} on first`;
  return a.on ? "Start the bridge first" : `Start the bridge and turn ${a.name} on first`;
}

export function KeyBox({ a, bridgeOn, made, setMade, onChanged }: {
  a: BridgeAgentLine; bridgeOn: boolean; made: MadeKey | null; setMade: (key: MadeKey | null) => void; onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function run(step: () => Promise<void>) {
    setBusy(true); setFailed(null);
    try { await step(); } catch (e) { setFailed(said(e)); } finally { setBusy(false); }
  }
  // A key used while a switch is off is refused, and the app calling says only that it cannot reach the server.
  const first = switchesFirst(a, bridgeOn);

  return (
    <div data-testid={`bridge-keys-${a.id}`}>
      {made ? (
        <>
          <CopyLine label={`${a.name}'s key, shown only now`} value={made.token} button="Copy key" testid="bridge-new-key" />
          <p className="bridge-row-meta">Paste it only into the app's own key box, never into a chat.</p>
          <button className="btn btn-wide" type="button" onClick={() => { setMade(null); onChanged(); }}>Done, hide the key</button>
        </>
      ) : a.id === "muse" ? (
        // Her yes to connect Muse has not been given, so its card offers no new key. A live one can still be removed.
        <p className="bridge-row-meta">Connecting Muse is not approved yet.</p>
      ) : (
        <>
          <button className="btn btn-wide" type="button" disabled={busy || first !== null} onClick={() => void run(async () => setMade(await api.bridgeKey(a.id)))}>
            Make a key for {a.name}
          </button>
          {first && <p className="bridge-row-meta">{first}.</p>}
        </>
      )}
      {a.keys.map((k) => (
        <div key={k.id}>
          <p className="bridge-row-meta">A key that runs out {k.ends}</p>
          <Remove ask="Remove this key" does={`${a.name} can no longer connect with this key.`} yes="Yes, remove it"
            onYes={() => void run(async () => { await api.bridgeRemoveKey(k.id); if (made?.id === k.id) setMade(null); onChanged(); })} />
        </div>
      ))}
      {failed && <p className="bridge-failed" role="alert">{failed}</p>}
    </div>
  );
}

/** ChatGPT shows a return address; saving it here gives the client ID she pastes back. Dot holds no key. */
export function DotSetup({ a, bridgeOn }: { a: BridgeAgentLine; bridgeOn: boolean }) {
  const first = switchesFirst(a, bridgeOn);
  // undefined: still reading. null: could not be read, which is never shown as "not set up".
  const [client, setClient] = useState<{ client_id: string | null } | null | undefined>(undefined);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const read = () => api.bridgeDotClient().then(setClient, () => setClient(null));
  useEffect(() => { void read(); }, []);

  async function run(step: () => Promise<unknown>) {
    setBusy(true); setFailed(null);
    try { await step(); await read(); } catch (e) { setFailed(said(e)); } finally { setBusy(false); }
  }

  if (client === undefined) return null;
  return (
    <div data-testid="bridge-dot-setup">
      {first && <p className="bridge-row-meta">{first}, then start in ChatGPT.</p>}
      {client === null && <p className="bridge-failed">Couldn't check Dot's sign-in setup. <button className="btn" type="button" onClick={() => void read()}>Try again</button></p>}
      {client && !client.client_id && (
        <>
          <label className="field"><span>The return address ChatGPT shows</span>
            <input type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
              placeholder="https://chatgpt.com/…" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <button className="btn btn-wide" type="button" disabled={busy || first !== null || !address.trim()}
            onClick={() => void run(() => api.bridgeSetDotClient(address.trim()))}>Get Dot's client ID</button>
        </>
      )}
      {client?.client_id && (
        <>
          <CopyLine label="Client ID for ChatGPT" value={client.client_id} button="Copy client ID" testid="bridge-dot-client" />
          <Remove ask="Remove the client ID" does="This signs Dot out. Connecting again starts from the return address." yes="Yes, remove it"
            onYes={() => void run(() => api.bridgeRemoveDotClient())} />
        </>
      )}
      {failed && <p className="bridge-failed" role="alert">{failed}</p>}
    </div>
  );
}
