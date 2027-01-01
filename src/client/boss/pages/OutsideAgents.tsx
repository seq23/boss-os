/**
 * Team, Agents, "Outside agents" (design 17): the board and the task page. The Worker writes the headline, the state
 * words and the history; this draws them. Words an agent wrote are plain text with who wrote them, never HTML or a link.
 * A read that fails says it could not check: an empty board here would read as all clear.
 */
import { useEffect, useState } from "react";
import type { BridgeAgentLine, BridgeBoard, BridgeNeed, BridgeRow, BridgeTask } from "@shared/boss/agentBridgeScreens";
import { ApiError, api } from "../api";
import { go } from "../nav";
import { Empty, Loading } from "../components/Shell";
import { SwitchButton, switchState } from "../components/BridgeSwitches";
import { WrittenBlock } from "../components/BridgeCard";
import { CopyLine, DotSetup, KeyBox, type MadeKey } from "../components/BridgeConnect";

const BOARD = "?tab=agents&view=outside";
const openTask = (id: string) => go(`${BOARD}&bt=${encodeURIComponent(id)}`);
const decide = (approvalId: string) => go(`?tab=inbox&approval=${encodeURIComponent(approvalId)}`);
const tone = (state: string) =>
  state === "Done" ? "state-good" : state === "Stuck" || state === "Late" ? "state-bad" : state === "Waiting for you" ? "state-live" : "state-quiet";

function RowWords({ r }: { r: BridgeRow }) {
  return (
    <>
      <span className="bridge-row-title">{r.title}</span>
      <span className="bridge-row-meta">Written by {r.written_by}</span>
      <span className="bridge-row-meta">{r.business} · Has it: {r.has} · Given by {r.gave} · Due {r.due}</span>
      <span className={`pill ${tone(r.state)}`}>{r.state}</span>
    </>
  );
}

function Group({ title, rows }: { title: string; rows: BridgeRow[] }) {
  if (!rows.length) return null;
  return (
    <section data-testid={`bridge-group-${title}`}>
      <p className="eyebrow">{title} ({rows.length})</p>
      <ul className="bridge-rows">
        {rows.map((r) => (
          <li key={r.id}><button className="bridge-row" onClick={() => openTask(r.id)}><RowWords r={r} /></button></li>
        ))}
      </ul>
    </section>
  );
}

function NeedsYou({ needs }: { needs: BridgeNeed[] }) {
  if (!needs.length) return null;
  return (
    <section data-testid="bridge-group-Needs you">
      <p className="eyebrow">Needs you ({needs.length})</p>
      {needs.map((n) => (
        <article className="bridge-card" key={n.key} data-testid="bridge-need">
          <p className="bridge-title">{n.heading}</p>
          {n.task && <button className="bridge-row" onClick={() => openTask(n.task!.id)}><RowWords r={n.task} /></button>}
          {n.approval_id
            ? <button className="btn btn-primary btn-wide" onClick={() => decide(n.approval_id!)}>Decide</button>
            : <p>Its card is not ready yet. Open this page again in a minute.</p>}
        </article>
      ))}
    </section>
  );
}

/** Ending Dot's sign-in has its own page, served by the sign-in code. The link shows only when that page answers. */
const DOT_PAGE = "/api/boss/agent-bridge/oauth/dot";
function DisconnectDot() {
  const [there, setThere] = useState(false);
  useEffect(() => { fetch(DOT_PAGE, { method: "HEAD" }).then((r) => setThere(r.ok)).catch(() => setThere(false)); }, []);
  return there ? <ul className="bridge-links"><li><a href={DOT_PAGE}>Disconnect Dot</a></li></ul> : null;
}

export function AgentBox({ a, bridgeOn, onChanged }: { a: BridgeAgentLine; bridgeOn: boolean; onChanged: () => void }) {
  const w = a.week;
  // A key just made and still on screen. The board was read before it existed, so its "no key" line is out of date.
  const [made, setMade] = useState<MadeKey | null>(null);
  return (
    <article className="bridge-card" data-testid={`bridge-agent-${a.id}`}>
      <h3>{a.name} <span className={`pill ${a.on ? "state-good" : "state-quiet"}`}>{switchState(a.id, a.on)}</span></h3>
      <p>{a.last_looked ? `Last looked ${a.last_looked}.` : "Has not looked yet."} {a.open} unfinished.</p>
      {a.key_note && !made && <p className="bridge-failed">{a.key_note}</p>}
      <p className="bridge-row-meta">
        Last 7 days: {w.accepted} accepted, {w.returned} sent back, {w.late} late.
        {w.hours_to_first_claim === null ? "" : ` ${w.hours_to_first_claim} hours to first pick-up.`}
      </p>
      <SwitchButton target={a.id} name={a.name} isOn={a.on} onChanged={onChanged} />
      {a.id === "dot" && <><DotSetup a={a} bridgeOn={bridgeOn} /><DisconnectDot /></>}
      {(a.id === "muse" || a.id === "duet") && <KeyBox a={a} bridgeOn={bridgeOn} made={made} setMade={setMade} onChanged={onChanged} />}
    </article>
  );
}

export function Board() {
  const [board, setBoard] = useState<BridgeBoard | null | undefined>(undefined);
  // A re-read that fails keeps the board that was on screen: a key just made is shown once and lives on its card.
  const [stale, setStale] = useState(false);
  const load = () => {
    api.bridgeBoard().then((b) => { setBoard(b); setStale(false); }).catch(() => { setBoard((last) => last ?? null); setStale(true); });
  };
  useEffect(load, []);
  if (board === undefined) return <Loading />;
  if (board === null) {
    return (
      <div className="bridge-card" data-testid="bridge-unread">
        <p role="alert">Couldn't check what the outside agents are doing. This is not an all clear.</p>
        <button className="btn" onClick={load}>Try again</button>
      </div>
    );
  }
  const nothing = !board.needs_you.length && !board.stuck.length && !board.moving.length && !board.done.length;
  return (
    <div data-testid="bridge-board">
      {!stale && <p className="bridge-headline" data-testid="bridge-headline">{board.headline}</p>}
      {!board.on && <p className="bridge-failed" data-testid="bridge-off">The bridge is off. No outside agent can take work until you start it.</p>}
      {board.noelle_off && <p className="bridge-failed" data-testid="bridge-noelle-off">{board.noelle_off}</p>}
      <NeedsYou needs={board.needs_you} />
      <Group title="Stuck" rows={board.stuck} />
      <Group title="Moving" rows={board.moving} />
      <Group title="Done this week" rows={board.done} />
      {nothing && !stale && <Empty title="Nothing is with an outside agent." hint=" Nothing is waiting, moving or finished this week." />}
      <p className="eyebrow">Agents and switches</p>
      <SwitchButton target="bridge" name="the bridge" isOn={board.on} onChanged={load} />
      <div className="bridge-card"><CopyLine label="Bridge address" value={board.address} button="Copy address" testid="bridge-address" /></div>
      {board.agents.map((a) => <AgentBox key={a.id} a={a} bridgeOn={board.on} onChanged={load} />)}
      {stale && (
        <div className="bridge-card bridge-stale" data-testid="bridge-stale">
          <p role="alert">Couldn't check what the outside agents are doing. What you see is from before. This is not an all clear.</p>
          <button className="btn" onClick={load}>Try again</button>
        </div>
      )}
    </div>
  );
}

function TaskPage({ id }: { id: string }) {
  const [task, setTask] = useState<BridgeTask | null | "gone" | undefined>(undefined);
  const load = () => {
    setTask(undefined);
    api.bridgeTask(id).then(setTask).catch((e) => setTask(e instanceof ApiError && e.status === 404 ? "gone" : null));
  };
  useEffect(load, [id]);
  const back = <button className="link-back" onClick={() => go(BOARD)}>← Back to outside agents</button>;
  if (task === undefined) return <>{back}<Loading /></>;
  if (task === "gone") return <>{back}<p>That task isn't on the bridge.</p></>;
  if (task === null) {
    return <>{back}<div className="bridge-card"><p role="alert">Couldn't check this task.</p><button className="btn" onClick={load}>Try again</button></div></>;
  }
  return (
    <div data-testid="bridge-task">
      {back}
      <article className="bridge-card">
        <h3 className="bridge-text">{task.title}</h3>
        <p className="bridge-by">Written by {task.written_by}</p>
        <p>{task.business} · Has it: {task.has} · Given by {task.gave} · Due {task.due}</p>
        <span className={`pill ${tone(task.state)}`}>{task.state}</span>
        {task.card && <button className="btn btn-primary btn-wide" onClick={() => decide(task.card!)}>Decide</button>}
        <p className="bridge-label">What to do</p>
        <p className="bridge-text">{task.brief}</p>
        <p className="bridge-label">Done means</p>
        <p className="bridge-text">{task.criteria}</p>
        <p className="bridge-label">Proof asked for</p>
        <p>{task.evidence_wanted}</p>
        <p className="bridge-label">Simone's recommendation</p>
        <p className="bridge-text">{task.recommendation ?? "Simone has not said."}</p>
      </article>
      <article className="bridge-card">
        <p className="eyebrow">Proof</p>
        {task.evidence.length ? task.evidence.map((e, i) => <WrittenBlock key={i} item={e} />) : <p>Nothing has been handed in.</p>}
        {task.notes.map((n, i) => <WrittenBlock key={i} item={n} />)}
      </article>
      <article className="bridge-card">
        <p className="eyebrow">History</p>
        {task.history.length
          ? <ul className="bridge-rows">{task.history.map((h, i) => <li key={i}><span className="bridge-row-meta">{h.at}</span> {h.text}</li>)}</ul>
          : <p>Nothing has happened to it yet.</p>}
      </article>
    </div>
  );
}

export function OutsideAgents({ taskId }: { taskId: string | null }) {
  return taskId ? <TaskPage key={taskId} id={taskId} /> : <Board />;
}
