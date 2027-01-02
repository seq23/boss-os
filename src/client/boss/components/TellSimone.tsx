import { useEffect, useRef, useState } from "react";
import { api, ApiError, type SimoneMessageResult, type VoiceAsk, type VoiceNoted } from "../api";
import { canReadAloud, readAloud, speechSupport, startListening, stopReading, KEYBOARD_HINT } from "../lib/voice";

export const TELL_SIMONE_ID = "tell-simone";

export function TellSimone({ focus = false, onOpenRecentWork, page = false }: { focus?: boolean; onOpenRecentWork?: () => void; page?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(() => sessionStorage.getItem(page ? "simone-page-message" : "tell-simone-message"));
  const [result, setResult] = useState<SimoneMessageResult | null>(null);
  const label = page ? "Message Simone" : "Tell Simone";
  const storageKey = page ? "simone-page-message" : "tell-simone-message";
  const finished = result?.status === "done" || result?.status === "failed" || result?.status === "cancelled";
  const [failed, setFailed] = useState<string | null>(null);
  const [stopped, setStopped] = useState<boolean | null>(null);
  const [changingStop, setChangingStop] = useState(false);
  // "Stop everything" pauses all of Boss OS, so it takes a second tap (#582 review finding 7).
  const [confirmingStop, setConfirmingStop] = useState(false);
  const [stopWords, setStopWords] = useState<string | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  const [stopNote, setStopNote] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLElement>(null);
  const [hearing, setHearing] = useState<string | null>(null);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const stopListening = useRef<(() => void) | null>(null);
  const canSpeak = speechSupport(window) !== null;

  // Leaving the screen ends the listening: the microphone is never on where she cannot see it.
  useEffect(() => () => stopListening.current?.(), []);

  function speak() {
    setVoiceNote(null);
    setHearing("");
    stopListening.current = startListening(window, {
      onHearing: setHearing,
      onDone: (words, note) => {
        stopListening.current = null;
        setHearing(null);
        if (words) setText((before) => (before.trim() ? `${before.trimEnd()} ${words}` : words));
        setVoiceNote(note ?? "Check what I heard, names and numbers most of all, then tap Send.");
      },
    });
  }

  // "Tell Simone ↑" on an employee's page opens Today here, with the cursor in the box.
  useEffect(() => {
    if (!focus) return;
    section.current?.scrollIntoView({ block: "start" });
    box.current?.focus();
  }, [focus]);

  useEffect(() => {
    if (!page) return;
    let active = true;
    api.simoneStop().then(({ stopped, note }) => {
      if (!active) return;
      setStopped(stopped);
      setStopNote(note ?? null);
    }).catch(() => {
      if (active) setStopError("Couldn’t read the stop switch.");
    });
    return () => { active = false; };
  }, [page]);

  // The still-stopping line is the server's, so it is re-read until the server drops it. A read that fails keeps it.
  useEffect(() => {
    if (!page || !stopNote) return;
    let active = true;
    const timer = window.setInterval(() => {
      api.simoneStop().then(({ stopped, note }) => {
        if (!active) return;
        setStopped(stopped);
        setStopNote(note ?? null);
      }).catch(() => {});
    }, 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page, stopNote]);

  // The words before a stop come from the same table that does the stopping: what stays on first, then what is switched off.
  // If they cannot be read, the sentence says so and promises nothing.
  function openStopConfirm() {
    setStopWords(null);
    setConfirmingStop(true);
    api.stopConfirm()
      .then((r) => setStopWords(r.everything))
      .catch(() => setStopWords("Could not read what stays on. Some jobs may keep running; the On and off page shows which."));
  }

  async function changeStop(next: boolean) {
    setChangingStop(true);
    setStopError(null);
    setStopNote(null);
    setConfirmingStop(false);
    try {
      const state = await api.setSimoneStop(next);
      setStopped(state.stopped);
      setStopNote(state.note ?? null);
    } catch {
      setStopped(null);
      setStopError("Couldn’t verify the stop switch. Reload to check its current state.");
    } finally {
      setChangingStop(false);
    }
  }

  useEffect(() => {
    if (!taskId || finished) return;
    let active = true;
    let timer: number | undefined;
    async function check() {
      try {
        const next = await api.simoneMessage(taskId!);
        if (active) setResult(next);
      } catch { /* A dropped connection leaves the message on the server. */ }
      if (active) timer = window.setTimeout(check, 5_000);
    }
    void check();
    return () => { active = false; window.clearTimeout(timer); };
  }, [taskId, finished]);

  async function send() {
    setBusy(true);
    setFailed(null);
    try {
      setVoiceNote(null);
      const { taskId: id } = await (page ? api.messageSimone(text) : api.tellSimone(text));
      sessionStorage.setItem(storageKey, id);
      setTaskId(id);
      setText("");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const hint = (e as { hint?: string })?.hint;
      setFailed(`${msg}.${hint ? ` ${hint}` : ""} Your words are still in the box.`);
    } finally {
      setBusy(false);
    }
  }

  function again() {
    sessionStorage.removeItem(storageKey);
    setTaskId(null);
    setResult(null);
    setFailed(null);
    requestAnimationFrame(() => box.current?.focus());
  }

  return (
    <section ref={section} id={page ? undefined : TELL_SIMONE_ID} className="panel tell-simone" data-testid={page ? "employee-message-simone" : "tell-simone"} aria-label={label}>
      <h2 className="tell-simone-h">{label}</h2>
      {page && stopped !== null && (
        <div className="btn-row tell-simone-btns">
          {stopped || !confirmingStop ? (
            <button type="button" className="btn" disabled={changingStop}
              onClick={() => (stopped ? void changeStop(false) : openStopConfirm())}>
              {stopped ? "Resume Boss OS operations" : "Stop everything"}
            </button>
          ) : (
            <>
              <span role="status" data-testid="stop-confirm-words">{stopWords ?? "Reading what stays on…"}</span>
              <button type="button" className="btn" data-testid="confirm-stop" disabled={changingStop || stopWords === null} onClick={() => void changeStop(true)}>
                Yes, stop everything
              </button>
              <button type="button" className="btn" disabled={changingStop} onClick={() => setConfirmingStop(false)}>Cancel</button>
            </>
          )}
          {stopped && <span role="status">Boss OS operations are paused.</span>}
        </div>
      )}
      {stopError && <p role="alert">{stopError}</p>}
      {stopNote && <p role="status">{stopNote}</p>}
      {!taskId ? (
        <>
          <p className="row-sub tell-simone-hint">What can Simone take care of for you?</p>
          <textarea
            ref={box}
            className="tell-simone-box"
            rows={4}
            value={text}
            onChange={(ev) => setText(ev.target.value)}
            aria-label="What should Simone do?"
            disabled={busy}
          />
          {hearing !== null && <p className="tell-simone-hearing" role="status"><strong>Listening…</strong> {hearing}</p>}
          {voiceNote && <p className="row-sub" role="status" data-testid="voice-note">{voiceNote}</p>}
          {failed && (
            <div className="notice notice-hint-box" role="alert" style={{ marginTop: 10 }}>
              Simone did not get that. {failed}
              <div style={{ marginTop: 8 }}>
                <button className="btn btn-small" onClick={send} disabled={busy || !text.trim()}>Try again</button>
              </div>
            </div>
          )}
          <div className="btn-row tell-simone-btns">
            <button className="btn btn-primary" onClick={send} disabled={busy || hearing !== null || !text.trim()}>
              {busy ? "Sending to Simone…" : "Send to Simone"}
            </button>
            {canSpeak && (hearing === null
              ? <button type="button" className="btn" onClick={speak} disabled={busy}>Speak</button>
              : <button type="button" className="btn" onClick={() => stopListening.current?.()}>Stop listening</button>)}
          </div>
          {!canSpeak && <p className="row-sub">To talk instead of type, {KEYBOARD_HINT}.</p>}
          <p className="row-sub">Same as emailing simone@sequoiataylor.com.</p>
        </>
      ) : (
        <div className="tell-simone-done" role="status">
          <p className="tell-simone-ok">{result?.reply ? "Simone replied" : finished ? "This message stopped before Simone could reply" : "Simone has your message"}</p>
          {result?.reply && <p className="tell-simone-reply" style={{ whiteSpace: "pre-wrap" }}>{result.reply}</p>}
          {result?.reply && <ReadAloud text={result.reply} />}
          <div className="btn-row tell-simone-btns">
            {finished && <button className="btn" onClick={again}>Tell Simone something else</button>}
            {onOpenRecentWork && <button className="btn" onClick={onOpenRecentWork}>Open Recent work</button>}
          </div>
        </div>
      )}
      <SaidByVoice />
    </section>
  );
}

function ReadAloud({ text }: { text: string }) {
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => () => stopReading(window), []);
  if (!canReadAloud(window)) return null;
  function toggle() {
    if (reading) { stopReading(window); setReading(false); return; }
    const refused = readAloud(window, text, () => setReading(false));
    setNote(refused);
    setReading(!refused);
  }
  return (
    <>
      <button type="button" className="btn btn-small tell-simone-read" onClick={toggle}>{reading ? "Stop reading" : "Read aloud"}</button>
      {note && <p className="row-sub" role="status">{note}</p>}
    </>
  );
}

const VOICE_STATE: Record<VoiceAsk["state"], string> = {
  waiting: "Waiting for Simone", working: "Simone is working on it", answered: "Answered", stopped: "Stopped before an answer",
};

/** What she told Siri, so a mis-heard name or number is seen: the words, the time, where it stands, the whole answer. */
function SaidByVoice() {
  const [asks, setAsks] = useState<VoiceAsk[]>([]);
  const [noted, setNoted] = useState<VoiceNoted[]>([]);
  const [unread, setUnread] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [settled, setSettled] = useState<string | null>(null);
  const [notSaved, setNotSaved] = useState<{ id: string; why: string } | null>(null);
  async function settle(id: string, action: "confirm" | "close") {
    setSaving(`${id}:${action}`);
    setSettled(null);
    setNotSaved(null);
    try {
      const { state, changed } = await api.settleVoiceNote(id, action);
      setNoted((list) => list.filter((note) => note.id !== id));
      setSettled(!changed ? `That one was already ${state}. Nothing changed.`
        : state === "confirmed" ? "Confirmed. Simone follows up on it like anything you typed." : "Closed. Nothing more happens with it.");
    } catch (err) {
      // No status means the request never got an answer; a 401 means this browser is signed out.
      const { status, message } = err instanceof ApiError ? err : { status: undefined, message: "" };
      setNotSaved({ id, why: status === 401 ? "Not saved: you are signed out. Sign in again, then tap once more."
        : `Could not save that. ${status ? `${message}. Tap again` : "Check your connection and tap again"}; it is never saved twice.` });
    } finally {
      setSaving(null);
    }
  }
  const open = asks.some((ask) => ask.state === "waiting" || ask.state === "working");
  useEffect(() => {
    let active = true;
    const read = () => Promise.all([api.voiceAsks(), api.voiceNoted()]).then(
      ([next, kept]) => { if (active) { setAsks(next); setNoted(kept); setUnread(false); } },
      () => { if (active) setUnread(true); },
    );
    void read();
    const timer = open ? window.setInterval(read, 15_000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [open]);
  if (unread && !asks.length) return <p className="row-sub" role="alert">Could not read what you said by voice. Nothing is lost; reload to try again.</p>;
  if (!asks.length && !noted.length && !settled) return null;
  return (
    <div className="voice-asks" data-testid="voice-asks">
      {settled && <p className="row-sub" role="status">{settled}</p>}
      {noted.length > 0 && (
        <div data-testid="voice-noted">
          <p className="eyebrow">Noted by voice, not confirmed</p>
          <p className="row-sub">Simone's other runs are not shown these. Confirm keeps one as a real note she follows up on; it does not start the work. Close drops it.</p>
          {noted.map((note) => (
            <div className="voice-ask" key={note.id}>
              <p className="voice-ask-said">{note.subject.replace(/^By voice, unconfirmed: /, "")}</p>
              <p className="row-sub">
                {note.kind === "reminder" && note.remind_at
                  ? `Reminder for ${new Date(note.remind_at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
                  : "Note"}
              </p>
              <p className="row-sub">{note.summary.replace(/^\(Said by voice, not yet confirmed\.\) /, "")}</p>
              <div className="voice-ask-actions">
                <button type="button" className="btn btn-small" disabled={saving !== null} onClick={() => void settle(note.id, "confirm")}>{saving === `${note.id}:confirm` ? "Saving…" : "Confirm"}</button>
                <button type="button" className="btn btn-small" disabled={saving !== null} onClick={() => void settle(note.id, "close")}>{saving === `${note.id}:close` ? "Saving…" : "Close"}</button>
              </div>
              {notSaved?.id === note.id && <p className="row-sub" role="alert">{notSaved.why}</p>}
            </div>
          ))}
        </div>
      )}
      {asks.length > 0 && <p className="eyebrow">Said by voice</p>}
      {asks.map((ask) => (
        <div className="voice-ask" key={ask.id}>
          <p className="voice-ask-said">{ask.said}</p>
          <p className="row-sub">
            {new Date(ask.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })} · {VOICE_STATE[ask.state]}
          </p>
          {ask.reply && <p className="tell-simone-reply">{ask.reply}</p>}
          {ask.reply && <ReadAloud text={ask.reply} />}
        </div>
      ))}
    </div>
  );
}
