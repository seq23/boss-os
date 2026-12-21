/**
 * YOUR WORLD, THE FIRST SCREEN (her words 21 Dec 2026: "i need an overview of my world when i log in to
 * boss os … noelle is still not moving b/c i havent really turned her on so i should seee that visually").
 *
 * Read only. Everything here is GET /api/world (src/worker/boss/world/read.ts), and every number carries
 * its source and its age. A source that did not read says "not read" and why; it is never a 0 and never green.
 * Order: since you were last here, waiting on you, not moving and why, moving on its own, offices, businesses.
 */
import { useEffect, useState } from "react";
import { api } from "../api";
import { ErrorNotice } from "../components/Notice";
import { Loading, type TabId } from "../components/Shell";
import { agentHref, go } from "../nav";

type Src = { label: string; state: "read" | "stale" | "not read"; reason: string | null; age: string | null };
/** A source's name and age, in one quiet line. */
export const sourceWords = (s: Src) =>
  s.state === "not read" ? `${s.label}: not read (${s.reason ?? "no reason given"})` : s.state === "stale" ? `${s.label}: ${s.reason}` : `${s.label}, read ${s.age}`;
/** The seat colour in words, so colour is never the only signal. */
export const HEALTH: Record<string, { word: string; cls: string }> = {
  green: { word: "On track", cls: "state-good" }, amber: { word: "Slower than owed", cls: "state-live" }, red: { word: "Behind", cls: "state-bad" },
  paused: { word: "Nothing due", cls: "state-quiet" },
};
export const healthOf = (seat: { status?: string; here?: boolean; color?: string }) =>
  seat.here === false ? { word: "In West Peek OS", cls: "state-quiet" }
    : seat.status === "off" ? { word: "Off", cls: "state-bad" }
    : seat.status && seat.status !== "live" ? { word: seat.status, cls: "state-quiet" }
    : HEALTH[seat.color ?? ""] ?? { word: "Not read", cls: "state-quiet" };

const SHOWN = 4;
/** A business by its name: the map's bracketed note is for the map. */
const short = (label: string) => String(label).replace(/\s*\(.*\)\s*$/, "");

export function World({ onTab }: { onTab: (t: TabId) => void }) {
  const [w, setW] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [allStopped, setAllStopped] = useState(false);
  const load = () => { setError(null); api.world().then(setW).catch(setError); };
  useEffect(load, []);
  if (!w) return error ? <><ErrorNotice error={error} onDismiss={() => setError(null)} /><button className="btn" onClick={load}>Try again</button></> : <Loading />;

  // An off seat has its own card, so it is not listed a second time.
  const stopped = w.stopped.items.filter((i: any) => i.kind !== "off");
  const waiting = w.waiting;
  const idOf = (name: string) => w.seats.find((s: any) => s.name === name && s.here)?.id ?? null;
  const here = w.seats.filter((s: any) => s.here), away = w.seats.filter((s: any) => !s.here);
  const live = w.tiles.filter((t: any) => !t.quiet), quiet = w.tiles.filter((t: any) => t.quiet);

  return (
    <div className="world" data-testid="world">
      <p className="world-since" data-testid="world-since">{w.since.line}</p>

      <section className="panel" data-testid="world-waiting" aria-labelledby="world-waiting-h">
        <h2 id="world-waiting-h" className="world-h">Waiting on you <span className="world-n">{waiting.count ?? "not read"}</span></h2>
        {waiting.count === 0 && <p className="row-sub">Nothing needs you right now.</p>}
        <ul className="world-list">
          {waiting.items.slice(0, SHOWN).map((i: any, n: number) => <li key={n}>{i.href ? <button className="link-btn" onClick={() => go(i.href)}>{i.title} ›</button> : i.title}</li>)}
        </ul>
        {waiting.count > SHOWN && waiting.items.length > SHOWN && <p className="row-sub">And {waiting.count - SHOWN} more on Today.</p>}
        {waiting.count !== 0 && <button className="btn btn-primary" onClick={() => onTab("today")}>Open Today ›</button>}
        <p className="world-src">{sourceWords(waiting.source)}</p>
      </section>

      <section className="panel" data-testid="world-stopped" aria-labelledby="world-stopped-h">
        <h2 id="world-stopped-h" className="world-h">Not moving, and why</h2>
        {w.offs.map((o: any) => (
          <div className="world-off" key={o.id} data-testid="world-off">
            <div className="world-off-head">
              <img src={`/employees-boss/${o.name.toLowerCase()}.jpg`} alt="" onError={(ev) => { ev.currentTarget.style.visibility = "hidden"; }} />
              <p className="row-title"><span className="state-bad">Off</span> · {o.name}, {o.role}</p>
            </div>
            <div>
              <p className="world-line">Waiting for you to switch {o.name} on, the day you pick.</p>
              {o.waits.length > 0 && <p className="world-line"><strong>Waits because of it:</strong> {o.waits.map((b: any) => short(b.label)).join(", ")}{o.duties ? ` (${o.duties} ${o.duties === 1 ? "duty" : "duties"})` : ""}</p>}
              <p className="world-line"><strong>Runs anyway:</strong> {o.runs_anyway ? `${o.runs_anyway.ok} job runs finished in the last 24 hours${o.runs_anyway.who.length ? `, by ${o.runs_anyway.who.join(", ")}` : ""}` : "not read"}</p>
              <button className="btn btn-small" onClick={() => go(agentHref(o.id))}>Open {o.name}&apos;s office ›</button>
            </div>
          </div>
        ))}
        {stopped.length === 0 && w.offs.length === 0 && w.stopped.unread.length === 0 && <p className="row-sub">Nothing is stopped.</p>}
        <ul className="world-list">
          {(allStopped ? stopped : stopped.slice(0, SHOWN)).map((i: any, n: number) => (
            <li key={n}>
              <strong>{i.title}</strong>
              <span className="world-why">{i.why}{i.age ? `, ${i.age}` : ""}. Who fixes it: {i.unblocks}.</span>
              {idOf(i.who) && <button className="link-btn" onClick={() => go(agentHref(idOf(i.who)))}>{i.who}&apos;s office ›</button>}
            </li>
          ))}
        </ul>
        {stopped.length > SHOWN && <button className="link-btn" aria-expanded={allStopped} onClick={() => setAllStopped((v) => !v)}>{allStopped ? "Show fewer" : `Show all ${stopped.length}`}</button>}
        <p className="world-src">{w.stopped.sources.map(sourceWords).join(" · ")}</p>
      </section>

      <section className="panel" data-testid="world-moving" aria-labelledby="world-moving-h">
        <h2 id="world-moving-h" className="world-h">Moving on its own <span className="world-n">{w.moving.ok ?? "not read"}</span></h2>
        {w.moving.ok !== null && <p className="row-sub">{w.moving.ok} job runs finished in the last 24 hours, {w.moving.failed} failed.</p>}
        <ul className="world-who">
          {w.moving.items.map((i: any) => <li key={i.who}><span>{i.who}</span><span>{i.ok} done{i.failed ? <span className="state-bad"> · {i.failed} failed</span> : null}</span></li>)}
        </ul>
        <button className="link-btn" onClick={() => onTab("schedule")}>Everything on the schedule ›</button>
        <p className="world-src">{sourceWords(w.moving.source)}</p>
      </section>

      <section data-testid="world-offices" aria-labelledby="world-offices-h">
        <h2 id="world-offices-h" className="world-h">Offices: tap anyone to go in</h2>
        {here.length === 0 && <p className="row-sub">{sourceWords(w.sources.find((s: any) => s.key === "seats"))}</p>}
        <div className="world-offices">
          {here.map((s: any) => {
            const h = healthOf(s);
            return (
              <button key={s.id} className="world-office" data-status={s.status} onClick={() => go(agentHref(s.id))} aria-label={`${s.name}, ${s.role}, ${h.word}. Open the office`}>
                <img src={`/employees-boss/${s.name.toLowerCase()}.jpg`} alt="" loading="lazy" onError={(ev) => { ev.currentTarget.style.visibility = "hidden"; }} />
                <span className="world-office-name">{s.name}</span>
                <span className={h.cls}>{h.word}</span>
              </button>
            );
          })}
        </div>
        {away.length > 0 && <p className="row-sub">{away.map((s: any) => s.name).join(", ").replace(/, ([^,]*)$/, " and $1")} {away.length === 1 ? "works" : "work"} in West Peek OS, not here.</p>}
      </section>

      <section data-testid="world-businesses" aria-labelledby="world-businesses-h">
        <h2 id="world-businesses-h" className="world-h">Your businesses</h2>
        <div className="world-tiles">
          {live.map((t: any) => (
            <div className="panel world-tile" key={t.key}>
              <p className="row-title">{short(t.label)}</p>
              <p className="row-sub"><span className="state-good">Live</span>{t.lead ? ` · ${t.lead} leads it` : ""}</p>
              <p className="world-line">{t.line}</p>
            </div>
          ))}
        </div>
        {quiet.length > 0 && (
          <details className="world-quiet" data-testid="world-quiet">
            <summary>Paused or parked on purpose: {quiet.length}</summary>
            <ul className="world-list">{quiet.map((t: any) => <li key={t.key}><strong>{t.label}</strong><span className="world-why">{t.status}{t.line && t.line !== t.status ? `: ${t.line}` : ""}</span></li>)}</ul>
          </details>
        )}
        <button className="link-btn" onClick={() => onTab("growth")}>Open Growth ›</button>
        <p className="world-src">{sourceWords(w.sources.find((s: any) => s.key === "growth"))}</p>
      </section>
    </div>
  );
}

/** One office's strip (ruling 4: what they do, what they are doing now, their health), at the top of the office. */
export function OfficeStrip({ id }: { id: string }) {
  const [o, setO] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { let on = true; setO(null); setFailed(false); api.worldOffice(id).then((r) => { if (on) setO(r); }).catch(() => { if (on) setFailed(true); }); return () => { on = false; }; }, [id]);
  if (failed) return <p className="row-sub" data-testid="office-strip">How this office is doing: not read. The rest of the page still works.</p>;
  if (!o) return <div className="skel" aria-busy="true" />;
  const h = healthOf({ status: o.can_change.length ? "off" : "live", color: o.health.color });
  const part = (label: string, p: any, none: string, line: (i: any) => string) => (
    <div>
      <dt>{label}</dt>
      <dd>{p.state === "not read" ? `Not read${p.reason ? ` (${p.reason})` : ""}` : p.items.length === 0 ? none : <ul>{p.items.map((i: any, n: number) => <li key={n}>{line(i)}</li>)}</ul>}</dd>
    </div>
  );
  return (
    <section className="panel" data-testid="office-strip" aria-label="How this office is doing">
      <p className="row-title"><span className={h.cls}>{h.word}</span>{o.health.why ? <span className="world-why">{o.health.why}</span> : null}</p>
      {o.can_change.map((c: string) => <p key={c} className="world-line"><strong>Yours to do:</strong> {c}</p>)}
      <dl className="office-strip">
        {part("Doing now", o.doing_now, "Nothing running this minute.", (i) => `${i.what}, started ${i.since}`)}
        {part("Last results", o.last_results, "No finished work on record.", (i) => `${i.what}: ${i.outcome === "ok" ? "done" : i.outcome}${i.age ? `, ${i.age}` : ""}`)}
        {part("Stuck", o.blocked, "Nothing stuck.", (i) => `${i.what}. ${i.why}. Who fixes it: ${i.unblocks}`)}
      </dl>
    </section>
  );
}
