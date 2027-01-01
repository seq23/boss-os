import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type PasskeyState } from "../api";
import type { PublicKeyCredentialCreationOptionsJSON } from "../lib/passkeyCeremony";
import { MIN_CODE } from "../../../shared/boss/bridgeTap";

const SECRET = "BRIDGE_PASSKEY_SETUP_CODE";

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** A code nobody can guess, made on her own device and never sent anywhere until she types it back. */
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

const said = (e: unknown) =>
  e instanceof ApiError ? [e.message, e.hint].filter(Boolean).join(". ") : "Something went wrong. Nothing was changed.";

/**
 * HER PASSKEY for the Agent Bridge (docs/boss/FEATURE_RULES.md "The Agent Bridge"). Face ID or Touch ID is what
 * says yes to bridge work. A list that could not be read is never shown as "no passkey".
 */
export function BridgePasskeys() {
  const [state, setState] = useState<PasskeyState | null>(null);
  const [code, setCode] = useState("");
  const [made, setMade] = useState<string | null>(null);
  const [ready, setReady] = useState<PublicKeyCredentialCreationOptionsJSON | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const read = () => api.passkeys().then(setState, () => {
    setState(null);
    setNote("Could not check your passkey. Reload to try again.");
  });
  useEffect(() => { void read(); }, []);

  async function run(step: () => Promise<void>) {
    setBusy(true); setNote(null);
    try {
      await step();
    } catch (e) {
      setNote(said(e));
    } finally { setBusy(false); }
  }

  /* Two presses: a phone browser will not open a second passkey prompt on its own after the first. */
  const prepare = (withCode?: string) => run(async () => {
    setReady(null);
    setReady(await api.passkeyOptions(withCode));
  });

  const save = () => run(async () => {
    const done = await api.savePasskey(ready!);
    setReady(null); setCode(""); setMade(null);
    await read();
    setNote(done.emailed
      ? "Saved. An email is on its way to you about it."
      : "Saved. The email is tried again within the hour.");
  });

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote("Copied.");
    } catch {
      setNote("Could not copy. Press and hold the code to copy it.");
    }
  }

  const active = state?.passkeys.filter((p) => p.retired_at === null) ?? [];

  /** Where the first passkey, or a replacement for lost ones, starts. */
  const byCode = (label: string): ReactNode => (
    <>
      <p className="row-sub">
        In Cloudflare, open the boss-os Worker, then Settings, then Variables and Secrets, and add a secret called{" "}
        <code style={{ overflowWrap: "anywhere" }}>{SECRET}</code>. Use a code of your own, {MIN_CODE} characters or more, or make one here. Then type the same code below.
      </p>
      {made && <p className="row-sub" data-testid="passkey-made-code"><code style={{ overflowWrap: "anywhere" }}>{made}</code></p>}
      <div className="btn-row">
        <button className="btn" type="button" disabled={busy} onClick={() => setMade(newCode())}>Make me a code</button>
        {made && <button className="btn" type="button" onClick={() => void copy(made)}>Copy code</button>}
      </div>
      <label className="field"><span>Setup code</span>
      <input
        id="passkey-code" type="password" autoComplete="off" value={code}
        onChange={(e) => setCode(e.target.value)}
      /></label>
      <div className="btn-row">
        <button className={ready ? "btn" : "btn btn-primary"} type="button" disabled={busy || !code.trim()} onClick={() => void prepare(code.trim())}>{label}</button>
      </div>
    </>
  );

  return (
    <section className="panel" data-testid="bridge-passkeys" aria-label="Agent Bridge passkey">
      <h2 className="tell-simone-h">Agent Bridge passkey</h2>
      <p className="row-sub">
        Only your own Face ID or Touch ID can approve work from outside agents, make them a key or turn them on. Turning things off never needs it.
      </p>

      {state && active.length === 0 && (
        <>
          <p className="row-sub"><strong>No passkey yet, so approving, keys and switching on are refused.</strong></p>
          {byCode("Set up my passkey")}
        </>
      )}

      {active.map((p) => (
        <p className="row-sub" key={p.created_at}>
          Passkey saved {day(p.created_at)}{p.synced ? ", synced to your other devices" : ", on one device only"}.{" "}
          {p.last_used_at ? `Last used ${day(p.last_used_at)}.` : "Not used yet."}
          {p.notified_at === null && " The email about it has not gone yet."}
        </p>
      ))}

      {state && active.length > 0 && (
        <>
          <div className="btn-row">
            <button className="btn" type="button" disabled={busy} onClick={() => void prepare()}>Add another passkey</button>
          </div>
          <details>
            <summary className="row-sub">I lost the device with my passkey</summary>
            <p className="row-sub">
              A new setup code replaces every passkey. It also cancels every agent key and turns the bridge off, so nothing stays open.
            </p>
            {byCode("Replace my passkeys")}
          </details>
        </>
      )}

      {ready && (
        <div className="btn-row">
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void save()}>Save the passkey on this device</button>
        </div>
      )}
      {note && <p className="row-sub" role="status">{note}</p>}
    </section>
  );
}
