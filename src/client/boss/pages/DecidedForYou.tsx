import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { Loading } from "../components/Shell";
import { BRAINS } from "@shared/boss/brains/brain.mjs";
import { KIND_WORDS, groupByDay, type Decision } from "@shared/boss/decisions/decisions.mjs";

/**
 * DECIDED FOR YOU (owner, 28 Nov 2026: "an central place to look for all decisions you made for me (that
 * are consequential in any way)"). ☰ More → Decided for you, /?tab=decided (&decision=<id> opens one row).
 *
 * Phone first, the Open Loops look. Line 1 says how many since when and how many she has not answered.
 * Newest first, grouped by day; each row says what, why, who and when, a kind chip, the link, the other
 * options and how to undo it, with Keep / Change / Undo. Change asks "What should it be instead?" first;
 * Undo asks once. A row she kept can still be changed or undone; a changed or undone row says so. A list
 * that did not load says so, never "nothing decided". Rules: decisions.mjs.
 */
const LABEL: Record<string, string> = { all: "Everything", ...Object.fromEntries(BRAINS.map((b) => [b.slug, b.title.split(" — ")[0]!])) };
type Data = { decisions: Decision[]; since: string; today: string };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const sinceWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
const timeWords = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

export function DecidedForYou() {
  const [data, setData] = useState<Data | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => api.decidedForYou().then((d) => { setData(d); setFailed(false); }).catch(() => { setFailed(true); setData((d) => d ?? { decisions: [], since: "", today: "" }); }), []);
  useEffect(() => { void load(); }, [load]);
  if (data === undefined) return <Loading />;
  const open = data.decisions.filter((d) => d.status === "standing" && !d.her_answer).length;
  return (
    <div className="brains decided-page" data-testid="decided">
      <p className="brain-summary" data-testid="decided-summary">
        {failed ? "Decided for you couldn't load. Nothing is lost; try again in a minute."
          : data.decisions.length === 0 ? `Nothing decided for you since ${sinceWords(data.since)}.`
          : `${plural(data.decisions.length, "decision")} since ${sinceWords(data.since)} · ${open ? `${open} not answered yet` : "all answered"}`}
      </p>
      <p className="brain-hint">Everything consequential the team decided for you: money, anything public, people's data, accounts, business rules, anything hard to undo, and choices you'd have taste on. Keep it, change it, or undo it; a change or undo goes into that business's brain and Claude does the work.</p>
      {failed && <button className="done-btn loops-add" onClick={() => void load()}>Try again</button>}
      {groupByDay(data.decisions).map((g) => (
        <section key={g.day} className="scorecard-business" data-testid={`decided-day-${g.day}`}>
          <h3 className="loops-business">{g.words}</h3>
          <div className="brain-cards">{g.rows.map((d) => <Row key={d.id} d={d} onChanged={load} />)}</div>
        </section>
      ))}
    </div>
  );
}

function answeredWords(d: Decision): string | null {
  if (d.status === "changed") return `You changed it: ${String(d.her_answer ?? "").replace(/^change:\s*/, "")}`;
  if (d.status === "undone") return "You undid it. Claude has the job on Open Loops.";
  if (d.her_answer === "keep") return "You kept it.";
  return null;
}

function Row({ d, onChanged }: { d: Decision; onChanged: () => void }) {
  const [mode, setMode] = useState<"view" | "change" | "undo">("view");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const deep = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("decision") === d.id;
  useEffect(() => { if (deep) document.getElementById(`decision-${d.id}`)?.scrollIntoView({ block: "center" }); }, [deep, d.id]);
  const answer = (body: { answer: "keep" | "change" | "undo"; text?: string }) => {
    setBusy(true); setErr(null);
    api.answerDecision(d.id, body).then(() => { setMode("view"); onChanged(); })
      .catch((e) => setErr(e instanceof ApiError ? `${e.message}${e.hint ? `. ${e.hint}` : ""}` : "That did not save. Try again."))
      .finally(() => setBusy(false));
  };
  const done = answeredWords(d);
  const final = d.status !== "standing";
  return (
    <div className={`brain-card email-map-card${deep ? " loops-focus" : ""}`} id={`decision-${d.id}`} data-testid={`decision-${d.id}`}>
      <span className="email-map-what">{d.what}</span>
      <span className="decided-meta">
        <span className="decided-kind" data-kind={d.kind}>{KIND_WORDS[d.kind] ?? d.kind}</span>
        <span className="email-map-runs">{d.by} · {timeWords(d.at)} · {LABEL[d.business] ?? d.business}</span>
      </span>
      <span className="brain-card-line">Why: {d.why}</span>
      {d.alternatives && <span className="brain-card-line">Other options: {d.alternatives}</span>}
      <span className="brain-card-line">To undo: {d.undo}</span>
      {d.link && <a className="t-link decided-link" href={d.link} target="_blank" rel="noreferrer">See it ›</a>}
      {done && <span className="loops-nudge" data-testid={`decision-answer-${d.id}`}>{done}</span>}
      {!final && mode === "view" && (
        <div className="t-actions loops-actions">
          {d.her_answer !== "keep" && <button className="done-btn" disabled={busy} onClick={() => answer({ answer: "keep" })}>✓ Keep</button>}
          <button className="done-btn" disabled={busy} onClick={() => setMode("change")}>Change ✎</button>
          <button className="done-btn loops-quiet" disabled={busy} onClick={() => setMode("undo")}>↺ Undo</button>
        </div>
      )}
      {!final && mode === "change" && (
        <div className="loops-confirm">
          <label className="field"><span>What should it be instead?</span>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Keep the old price for existing buyers" autoFocus />
          </label>
          <div className="t-actions">
            <button className="done-btn send-btn" disabled={busy || !text.trim()} onClick={() => answer({ answer: "change", text: text.trim() })}>Save the change</button>
            <button className="done-btn" disabled={busy} onClick={() => setMode("view")}>Cancel</button>
          </div>
        </div>
      )}
      {!final && mode === "undo" && (
        <div className="loops-confirm">
          <span className="brain-card-line">Undo it? Your brain records it and Claude gets the job: {d.undo}</span>
          <div className="t-actions">
            <button className="done-btn send-btn" disabled={busy} onClick={() => answer({ answer: "undo" })}>↺ Yes, undo it</button>
            <button className="done-btn" disabled={busy} onClick={() => setMode("view")}>Keep it as is</button>
          </div>
        </div>
      )}
      {err && <span className="brain-card-line decided-error" role="alert">{err}</span>}
    </div>
  );
}
