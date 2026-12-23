import { useState } from "react";
import { api, ApiError } from "../api";

export function Lock({ onUnlock }: { onUnlock: () => void }) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!passcode) return;
    setBusy(true);
    try {
      await api.unlock(passcode);
      onUnlock();
    } catch (e) {
      // The hint carries how long to wait, so it is shown too.
      setError([(e as Error).message, e instanceof ApiError ? e.hint : null].filter(Boolean).join(". "));
      setPasscode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lock">
      <div>
        <h1>Boss OS</h1>
        <p>Private</p>
      </div>
      <input
        type="password"
        inputMode="text"
        // A placeholder is not an accessible name: it is announced inconsistently and disappears
        // the moment anything is typed, which leaves a screen reader on an unlabelled field on the
        // one screen that gates the entire app.
        aria-label="Passcode"
        autoFocus
        value={passcode}
        placeholder="passcode"
        onChange={(e) => { setPasscode(e.target.value); setError(null); }}
        onKeyDown={(e) => e.key === "Enter" && submit()}
      />
      <button className="btn" onClick={submit} disabled={busy || !passcode}>
        {busy ? "Checking…" : "Unlock"}
      </button>
      {error && <div role="alert" style={{ color: "var(--reject)", fontSize: 14, maxWidth: 300, justifySelf: "center" }}>{error}</div>}
    </div>
  );
}
