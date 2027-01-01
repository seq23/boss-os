/**
 * The Agent Bridge's switches (design 15): the whole bridge and one per agent, used on the board and on On and off.
 * Every flip is asked twice, in the page, with what it does in words. Off cannot reach into another company's app,
 * so it says work already started may go on there and links the place to pause it.
 */
import { useEffect, useRef, useState } from "react";
import type { BridgeBoard } from "@shared/boss/agentBridgeScreens";
import { api, ApiError } from "../api";

const APPS: Record<string, { app: string; url: string }> = {
  muse: { app: "Meta AI", url: "https://www.meta.ai" },
  duet: { app: "Claude", url: "https://claude.ai" },
  dot: { app: "ChatGPT", url: "https://chatgpt.com" },
};

const PauseLinks = ({ ids }: { ids: string[] }) => (
  <ul className="bridge-links">
    {ids.map((id) => (
      <li key={id}><a href={APPS[id]!.url} target="_blank" rel="noreferrer">Open {APPS[id]!.app} to pause it there</a></li>
    ))}
  </ul>
);

/** Simone and Noelle also work away from the bridge. Their switch here is only for bridge tasks, and every line says so. */
const OURS = ["simone", "noelle"];
export const switchState = (id: string, on: boolean) => (OURS.includes(id) ? `Bridge tasks ${on ? "on" : "off"}` : on ? "On" : "Off");

function words(target: string, name: string, on: boolean) {
  if (target === "bridge") {
    return on
      ? { ask: "Start the bridge", does: "The bridge opens. Each agent still needs its own switch on.", links: [] as string[] }
      : {
          ask: "Stop everything",
          does: "The bridge closes for every agent. Unfinished tasks go back in line and late work is refused. Work already started may go on in the other companies' apps.",
          links: ["muse", "duet", "dot"],
        };
  }
  if (OURS.includes(target)) {
    const own = target === "noelle" && on ? " This does not start Noelle: she takes them only while she is on herself." : " Nothing else about her changes.";
    return on
      ? { ask: `Turn bridge tasks on for ${name}`, does: `${name} can take bridge tasks while the bridge is on.${own}`, links: [] as string[] }
      : { ask: `Turn bridge tasks off for ${name}`, does: `${name} takes no more bridge tasks. Unfinished ones go back in line and late work is refused.${own}`, links: [] as string[] };
  }
  return on
    ? { ask: `Turn ${name} on`, does: `${name} can take tasks while the bridge is on.`, links: [] as string[] }
    : {
        ask: `Turn ${name} off`,
        does: `${name} stops now. Its unfinished tasks go back in line and late work is refused.${APPS[target] ? " Work already started may go on in that company's app." : ""}`,
        links: APPS[target] ? [target] : [],
      };
}

export function SwitchButton({ target, name, isOn, onChanged }: { target: string; name: string; isOn: boolean; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [links, setLinks] = useState<string[]>([]);
  const sending = useRef(false);
  const w = words(target, name, !isOn);

  async function flip() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailed(null);
    try {
      await api.bridgeSwitch(target, !isOn);
      // The place to pause the other app stays on screen after the flip: that is when she needs it.
      setLinks(w.links);
      setAsking(false);
      onChanged();
    } catch (e) {
      // A refusal says why in its own words. Only a lost answer is "couldn't tell".
      const refused = e instanceof ApiError && e.status !== undefined && e.status < 500;
      setFailed(refused ? e.message : `Couldn't tell whether that switch moved. ${e instanceof Error ? e.message : ""}`.trim());
      onChanged();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  // Off here cannot stop work the other company's app already holds, so an off switch keeps the place to pause it,
  // after a reload too. The links kept from her tap cover a board that could not be read again and still says on.
  const pause = isOn ? links : words(target, name, false).links;

  // Her yes to connect Muse has not been given, so nothing offers to switch it on. One that is on can be switched off.
  if (target === "muse" && !isOn) {
    return (
      <div className="bridge-switch" data-testid={`bridge-switch-${target}`}>
        <PauseLinks ids={[target]} />
        {failed && <p className="bridge-failed" role="alert">{failed}</p>}
      </div>
    );
  }
  return (
    <div className="bridge-switch" data-testid={`bridge-switch-${target}`}>
      {!asking && (
        <button className={`btn btn-wide${isOn && target === "bridge" ? " btn-reject" : ""}`} onClick={() => { setAsking(true); setLinks([]); }}>
          {w.ask}
        </button>
      )}
      {asking && (
        <div className="bridge-confirm">
          <p>{w.does}</p>
          {w.links.length > 0 && <PauseLinks ids={w.links} />}
          <div className="bridge-pair">
            <button className={`btn ${isOn ? "btn-reject" : "btn-approve"}`} disabled={busy} onClick={flip}>
              {busy ? "Switching" : `Yes, ${w.ask.charAt(0).toLowerCase()}${w.ask.slice(1)}`}
            </button>
            <button className="btn btn-defer" disabled={busy} onClick={() => setAsking(false)}>Keep it as it is</button>
          </div>
        </div>
      )}
      {pause.length > 0 && !asking && <PauseLinks ids={pause} />}
      {failed && <p className="bridge-failed" role="alert">{failed}</p>}
    </div>
  );
}

/** The bridge's own section on On and off: the whole bridge, then each agent. */
export function BridgeSwitches() {
  const [board, setBoard] = useState<BridgeBoard | null | undefined>(undefined);
  const load = () => { api.bridgeBoard().then(setBoard).catch(() => setBoard(null)); };
  useEffect(load, []);
  if (board === undefined) return null;
  // Folded, so it costs the page one line; it reads on its own, so it still works when the jobs list does not.
  return (
    <details className="brain-expander onoff-card" data-testid="bridge-switches">
      <summary>
        <span className="onoff-head"><span className="onoff-name">Outside agents (the bridge)</span></span>
        <span className="email-map-count">{board === null ? "Couldn't check" : board.on ? "Bridge on" : "Bridge off"}</span>
      </summary>
      {board === null ? (
        <p>Couldn't check the bridge's switches. <button className="btn btn-small" onClick={load}>Try again</button></p>
      ) : (
        <>
          <SwitchButton target="bridge" name="the bridge" isOn={board.on} onChanged={load} />
          {board.agents.map((a) => (
            <div key={a.id}>
              <p className="bridge-line">{a.name}: <strong>{switchState(a.id, a.on)}</strong></p>
              <SwitchButton target={a.id} name={a.name} isOn={a.on} onChanged={load} />
              {a.id === "muse" && !a.on && <p className="bridge-row-meta">Connecting Muse is not approved yet.</p>}
            </div>
          ))}
        </>
      )}
    </details>
  );
}
