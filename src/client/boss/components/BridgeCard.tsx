/**
 * The Agent Bridge's approval card (design 17 and "What a yes does"): who wants whom to do what, what a yes sends out,
 * Simone's recommendation, and Approve, Change, No. The Worker writes every sentence and judges every tap; this only
 * draws them. Agent-written words are drawn as plain text with who wrote them, never as HTML or a link.
 */
import { useEffect, useRef, useState } from "react";
import type { BridgeCardView, CardChoice, Written } from "@shared/boss/agentBridgeScreens";
import { ApiError, api } from "../api";
import { Loading } from "./Shell";

export function WrittenBlock({ item }: { item: Written }) {
  return (
    <div className="bridge-written">
      <p className="bridge-label">{item.label}</p>
      <p className="bridge-by">Written by {item.written_by}</p>
      <p className="bridge-text">{item.text}</p>
    </div>
  );
}

const BUTTON: Record<CardChoice, string> = { yes: "btn-approve", change: "btn-defer", no: "btn-reject" };

/** `pinned` keeps the three buttons on screen. Only for a card that is alone on the page: in a list, a pinned bar
 *  sits over its own heading and reads as the end of the card above, so a tap would settle the wrong task. */
export function BridgeCard({ approvalId, onDone, pinned }: { approvalId: string; onDone?: (said: string) => void; pinned?: boolean }) {
  const [card, setCard] = useState<BridgeCardView | null | undefined>(undefined);
  const [busy, setBusy] = useState<CardChoice | null>(null);
  const [edit, setEdit] = useState<{ title: string; brief: string; criteria: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const sending = useRef(false);

  const load = () => { api.bridgeCard(approvalId).then(setCard).catch(() => setCard(null)); };
  useEffect(load, [approvalId]);

  async function tap(choice: CardChoice, words?: { title: string; brief: string; criteria: string }) {
    if (sending.current || !card) return;
    sending.current = true;
    setBusy(choice);
    setFailed(null);
    try {
      const answer = await api.bridgeTap(approvalId, { choice, hash: card.hash, ...(words ? { edit: words } : {}) });
      setSaid(answer.said);
      onDone?.(answer.said);
    } catch (e) {
      // A refusal carries the server's own reason. No answer at all means the tap may or may not have landed.
      setFailed(e instanceof ApiError && e.status !== undefined ? e.message : "Couldn't tell whether that went through. Check what the card says now.");
      setEdit(null);
      load();
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  if (card === undefined) return <Loading />;
  if (card === null) {
    return (
      <article className="bridge-card" data-testid="bridge-card">
        <p className="eyebrow">Outside agents</p>
        <p role="alert">Couldn't check this one. Nothing on it has been decided here.</p>
        {failed && <p className="bridge-failed">{failed}</p>}
        <button className="btn" onClick={load}>Try again</button>
      </article>
    );
  }

  const done = said ?? card.settled;
  const actions = pinned ? "bridge-actions is-pinned" : "bridge-actions";
  const w = card.words;
  return (
    <article className="bridge-card" data-testid="bridge-card">
      <p className="eyebrow">Outside agents</p>
      <h3>{card.heading}</h3>
      {failed && <p className="bridge-failed" role="alert">{failed}</p>}
      {done ? (
        <p role="status" data-testid="bridge-card-said">{done}</p>
      ) : (
        <>
          <p>{card.ask}</p>
          {/* Above the agent's words: what a yes does is read before anything long enough to push it off the screen. */}
          <p className="bridge-label">What leaves Boss OS</p>
          <p data-testid="bridge-card-leaves">{card.leaves}</p>
          {!edit && w && (
            <div className="bridge-written" data-testid="bridge-card-words">
              <p className="bridge-by">Written by {w.written_by}</p>
              <p className="bridge-title">{w.title}</p>
              <p className="bridge-text">{w.brief}</p>
              <p className="bridge-label">Done means</p>
              <p className="bridge-text">{w.criteria}</p>
            </div>
          )}
          {!edit && card.notes.map((n, i) => <WrittenBlock key={i} item={n} />)}
          {card.task_id && (
            <>
              <p className="bridge-label">Simone's recommendation</p>
              <p className="bridge-text">{card.recommendation ?? "Simone has not said."}</p>
            </>
          )}
          {edit ? (
            <form className="bridge-edit" onSubmit={(e) => { e.preventDefault(); void tap("change", edit); }}>
              <label className="bridge-label" htmlFor={`bt-title-${approvalId}`}>Title</label>
              <input id={`bt-title-${approvalId}`} value={edit.title} required onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
              <label className="bridge-label" htmlFor={`bt-brief-${approvalId}`}>What to do</label>
              <textarea id={`bt-brief-${approvalId}`} rows={6} value={edit.brief} required onChange={(e) => setEdit({ ...edit, brief: e.target.value })} />
              <label className="bridge-label" htmlFor={`bt-done-${approvalId}`}>Done means</label>
              <textarea id={`bt-done-${approvalId}`} rows={3} value={edit.criteria} required onChange={(e) => setEdit({ ...edit, criteria: e.target.value })} />
              <div className={actions}>
                <button type="submit" className="btn btn-approve" disabled={busy !== null}>{busy === "change" ? "Saving" : "Save and approve"}</button>
                <button type="button" className="btn btn-defer" disabled={busy !== null} onClick={() => setEdit(null)}>Back</button>
              </div>
            </form>
          ) : (
            <div className={actions} data-testid="bridge-card-actions">
              {card.choices.map((c) => (
                <button
                  key={c.id}
                  className={`btn ${BUTTON[c.id]}`}
                  disabled={busy !== null}
                  onClick={() => (c.id === "change" && w ? (setFailed(null), setEdit({ title: w.title, brief: w.brief, criteria: w.criteria })) : void tap(c.id))}
                >
                  {busy === c.id ? "Saving" : c.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
}
