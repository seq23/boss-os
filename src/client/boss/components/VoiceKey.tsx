import { useEffect, useState } from "react";
import { api } from "../api";

/** The file the shortcut script writes (scripts/shortcut/boss-simone.mjs). The name is the Siri phrase. */
export const SHORTCUT_HREF = "/Boss%20Simone.shortcut";

/**
 * TALK TO SIMONE BY VOICE. Make the Siri key (shown this once), turn it off, add the shortcut.
 * A status that could not be read is never shown as "off".
 */
export function VoiceKey() {
  const [status, setStatus] = useState<{ on: boolean; madeAt: number | null } | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const read = () => api.voiceKeyStatus().then(setStatus, () => {
    setStatus(null);
    setNote("Could not check the Siri key. Reload to try again.");
  });
  useEffect(() => { void read(); }, []);

  async function make() {
    setBusy(true); setNote(null); setKey(null);
    try {
      const made = await api.makeVoiceKey();
      setKey(made.key);
      await read();
    } catch {
      setNote("Could not make a key. Try again.");
    } finally { setBusy(false); }
  }

  async function turnOff() {
    setBusy(true); setNote(null);
    try {
      setStatus(await api.turnOffVoiceKey());
      setKey(null);
      setNote("The Siri key is off. The shortcut can no longer reach Simone.");
    } catch {
      setNote("Could not turn it off. It may still be on. Try again.");
    } finally { setBusy(false); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(key!);
      setNote("Copied.");
    } catch {
      setNote("Could not copy. Press and hold the key to copy it.");
    }
  }

  return (
    <section className="panel voice-key" data-testid="voice-key" aria-label="Talk to Simone by voice">
      <h2 className="tell-simone-h">Talk to Simone by voice</h2>
      <p className="row-sub">
        Say “Hey Simone”, tell her one thing, and hear her answer. If she needs longer than two minutes, she reads it to you the next time you say it. It also lands in Tell Simone and your email.
      </p>
      {status && (
        <p className="row-sub" role="status">
          {status.on ? `The Siri key is on${status.madeAt ? `, made ${new Date(status.madeAt).toLocaleDateString()}` : ""}.` : "No Siri key yet."}
        </p>
      )}
      {key && (
        <>
          <p>Your key, shown only now:</p>
          <code data-testid="voice-key-value">{key}</code>
          <button type="button" className="btn btn-primary" onClick={copy}>Copy key</button>
        </>
      )}
      {note && <p className="row-sub" role="status">{note}</p>}
      <div className="btn-row">
        <button type="button" className="btn" onClick={make} disabled={busy}>{status?.on ? "Make a new Siri key" : "Make Siri key"}</button>
        {status?.on !== false && <button type="button" className="btn btn-reject" onClick={turnOff} disabled={busy}>Turn off Siri key</button>}
        <a className="btn" href={SHORTCUT_HREF} download="Boss Simone.shortcut">Add shortcut</a>
      </div>
      {status?.on && <p className="row-sub">A new key stops the old one at once.</p>}
      <p className="eyebrow">One-minute setup, on your iPhone</p>
      <ol>
        <li>Here, tap Make Siri key, then Copy key.</li>
        <li>Tap Add shortcut. Open the downloaded file, tap Add Shortcut, and paste the key when it asks.</li>
        <li>With the phone unlocked, open Shortcuts, run Boss Simone once and say something that starts with TEST. If it asks to connect to boss.sequoiataylor.com, tap Always Allow.</li>
        <li>In iPhone Settings, let Siri work when locked, and keep “Improve Siri &amp; Dictation” off.</li>
        <li>In iPhone Settings, Accessibility, Vocal Shortcuts, add an action: pick Boss Simone and record “Hey Simone” three times.</li>
        <li>Lock the phone and say “Hey Simone”.</li>
      </ol>
      <p className="row-sub">Anyone holding your phone, maybe even locked, can ask Simone something and hear the answer, your calendar included. She leaves out what your brains mark confidential. A spoken yes approves nothing. Lost your phone? Turn off the Siri key.</p>
    </section>
  );
}
