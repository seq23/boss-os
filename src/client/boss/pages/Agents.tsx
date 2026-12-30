/**
 * AGENTS (her words 11 Dec 2026: "Agents measured: each agent gets a job description, a scored test set and a trace
 * of every run; a green OK with no output shows amber.")
 *
 * One card per seat, from GET /api/employees/measured (the Team roster's own query, on/off from the business map):
 * the job description (charter and what it owes), what it made against what it owes, the brief gate's self-test and the
 * trace of its newest run. Colour is never the only signal: every state is written as a word.
 */
import { useEffect, useState } from "react";
import { api } from "../api";
import { Loading } from "../components/Shell";
import { charterLine } from "../lib/team";
import { go } from "../nav";
import { OutsideAgents } from "./OutsideAgents";

const STATE: Record<string, { cls: string; word: string }> = {
  green: { cls: "state-good", word: "On track" },
  amber: { cls: "state-live", word: "Look at" },
  red: { cls: "state-bad", word: "Behind" },
  paused: { cls: "state-quiet", word: "Not measured" },
  "not read": { cls: "state-quiet", word: "Not read" },
};
const PER: Record<string, string> = { day: "a day", week: "a week", month: "a month" };

const ORDER: Record<string, number> = { red: 0, amber: 1, green: 2, paused: 3, "not read": 4 };
const cap = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const when = (ms: number | null | undefined) =>
  ms ? new Date(ms).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "not read";

const where = () => {
  const q = new URLSearchParams(window.location.search);
  return { outside: q.get("view") === "outside", task: q.get("bt") };
};

/** Team, Agents: our own seats, or the outside agents on the bridge. The choice is in the address, so Back works. */
export function Agents() {
  const [at, setAt] = useState(where);
  useEffect(() => {
    const onPop = () => setAt(where());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return (
    <>
      <div className="seg bridge-tabs" role="tablist" aria-label="Which agents">
        <button role="tab" className="seg-btn" aria-selected={!at.outside} onClick={() => go("?tab=agents")}>Our seats</button>
        <button role="tab" className="seg-btn" aria-selected={at.outside} onClick={() => go("?tab=agents&view=outside")}>Outside agents</button>
      </div>
      {at.outside ? <OutsideAgents taskId={at.task} /> : <Seats />}
    </>
  );
}

function Seats() {
  const [data, setData] = useState<{ read_at: number; seats: any[] } | null | undefined>(undefined);
  useEffect(() => { api.agentsMeasured().then(setData).catch(() => setData(null)); }, []);
  if (data === undefined) return <Loading />;
  if (data === null) return <p className="brain-hint" data-testid="agents-unread">Not read: the agents could not be loaded. Nothing below is a zero.</p>;
  const counted: Record<string, number> = {};
  for (const s of data.seats) counted[s.verdict.color] = (counted[s.verdict.color] ?? 0) + 1;
  return (
    <div className="brains" data-testid="agents">
      <p className="brain-hint">
        This week, per seat: what it made against what it owes, the brief gate's self-test (no agent runs in it) and its newest run. A run that said OK
        and made nothing is amber, never green.{" "}
        {["red", "amber", "green", "not read"].filter((c) => counted[c]).map((c) => `${counted[c]} ${STATE[c]!.word.toLowerCase()}`).join(" · ")}
      </p>
      <div className="brain-cards">
        {[...data.seats].sort((a: any, b: any) => (ORDER[a.verdict.color] ?? 9) - (ORDER[b.verdict.color] ?? 9))
          .map((s: any) => <SeatCard key={s.id ?? s.name} s={s} />)}
      </div>
    </div>
  );
}

function SeatCard({ s }: { s: any }) {
  const v = s.verdict;
  const st = STATE[v.color] ?? STATE["not read"]!;
  const ts = STATE[s.test?.color] ?? STATE["not read"]!;
  const { first } = charterLine(s.charter);
  return (
    <section className="brain-card" data-testid="agent-card" data-color={v.color}>
      <div className="brain-card-title">
        {s.name} <span className={`pill ${st.cls}`} data-testid="agent-state">{st.word}</span>
      </div>
      <p className="brain-card-line">{first && first.startsWith(s.role) ? first : `${s.role}${first ? ` · ${first}` : ""}`}</p>
      <p className="brain-card-line" data-testid="agent-made">
        {v.made === null ? `Made: not read (${v.why})` : `Made ${v.made} of ${v.owed} owed this week.${v.color === "green" ? "" : ` ${cap(v.why)}.`}`}
      </p>
      {v.items?.length ? (
        <details>
          <summary className="brain-card-open">What it owes</summary>
          <ul className="agent-owes">
            {v.items.map((i: any) => (
              <li key={i.duty}>
                <span className={STATE[i.color]?.cls ?? "state-quiet"}>{STATE[i.color]?.word ?? i.color}</span>{" "}
                {i.what}, {i.count} {PER[i.per]}: {i.why}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="brain-card-line" data-testid="agent-test">
        Brief gate self-test: <span className={ts.cls}>{s.test?.text ?? "not read"}</span>
      </p>
      <p className="brain-card-line" data-testid="agent-trace">
        {s.trace
          ? `Last run: ${s.trace.duty_name}, ${s.trace.started_at ? `${when(s.trace.started_at)} → ${when(s.trace.finished_at)}` : `finished ${when(s.trace.finished_at)}`}, ${s.trace.verdict}; ` +
            `steps ${s.trace.steps ? `${s.trace.steps.count} (${s.trace.steps.names.slice(0, 4).join(", ")})` : "not read"}; ` +
            `outputs ${s.trace.outputs?.count ?? "not read"}${s.trace.outputs?.refs?.length ? ` (${s.trace.outputs.refs.slice(0, 2).join(", ")})` : ""}`
          : `Last run: not read`}
      </p>
    </section>
  );
}
