import { useCallback, useEffect, useState } from "react";
import { api, type SwitchTapped } from "../api";
import { BridgeSwitches } from "../components/BridgeSwitches";
import type { SwitchItem, SwitchState, SwitchView } from "@shared/boss/switches/model.mjs";
import { PagePause } from "./PagePause";

/**
 * ON AND OFF (23 Dec 2026, her words: "shouldnt there be all jobs in one place?"). Every job with its state as read where
 * it runs (GET /api/switches, shared/boss/switches/model.mjs). A state is a word (ON, OFF, NOT CHECKED), never a colour
 * alone, and a job nobody could read is never shown as off. Off (24 Dec 2026) is a request: the word changes only when the
 * Worker or her Mac has READ it off ("Turning off" until then), and what has no switch here is named, never shown stopped.
 */
const WORD: Record<SwitchState, string> = { on: "ON", off: "OFF", unknown: "NOT CHECKED" };

const central = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", ...o }).format(new Date(ms));

/** "7:40am" today, "Tue 6:00pm" this week, "12 Dec 6:00pm" before that. Central. */
export function clockWords(ms: number, now: number): string {
  const time = central(ms, { hour: "numeric", minute: "2-digit" }).replace(/\s?([AP]M)$/, (_, m) => m.toLowerCase());
  const day = (t: number) => central(t, { year: "numeric", month: "2-digit", day: "2-digit" });
  if (day(ms) === day(now)) return time;
  return now - ms < 6 * 86_400_000 ? `${central(ms, { weekday: "short" })} ${time}` : `${central(ms, { day: "numeric" })} ${central(ms, { month: "short" })} ${time}`;
}

type Count = { on: number; off: number; unknown: number; total: number };

const count = (items: SwitchItem[]): Count => ({
  on: items.filter((i) => i.state === "on").length,
  off: items.filter((i) => i.state === "off").length,
  unknown: items.filter((i) => i.state === "unknown").length,
  total: items.length,
});

/** One word for many jobs: ON if any was seen on, OFF only when every one was seen off. */
export function stateOf(c: Count): SwitchState {
  if (c.on > 0) return "on";
  return c.total > 0 && c.off === c.total ? "off" : "unknown";
}

/** A group or card with some on and some off says so: "ON" alone would hide the ones that stopped. */
export const groupWord = (c: Count) => (c.on && c.off ? "SOME OFF" : WORD[stateOf(c)]);

export const countWords = (c: Count) => `${c.on} on · ${c.off} off${c.unknown ? ` · ${c.unknown} not checked` : ""}`;

const names = (items: SwitchItem[]) => {
  const all = [...new Set(items.map((i) => i.business))];
  return all.length > 4 ? `${all.slice(0, 4).join(", ")} and ${all.length - 4} more` : all.join(", ");
};

/** The smaller side, named, so a closed card already says which businesses differ from the rest. */
export function otherSide(items: SwitchItem[]): string | null {
  const c = count(items);
  if (!c.on || !c.off) return null;
  return c.on <= c.off ? `Still on: ${names(items.filter((i) => i.state === "on"))}` : `Off: ${names(items.filter((i) => i.state === "off"))}`;
}

const State = ({ state, word = WORD[state] }: { state: SwitchState; word?: string }) => <span className={`onoff-state onoff-${state}`}>{word}</span>;

const Head = ({ item }: { item: SwitchItem }) => (
  <span className="onoff-head"><span className="onoff-name">{item.name}</span><State state={item.state} word={item.flip?.turning_off ? "TURNING OFF" : item.flip?.turning_on ? "TURNING ON" : undefined} /></span>
);

/** Off and On for a job this page can reach: a second tap that names what stays on first; the answer is read back, never assumed. */
function FlipControls({ item, reload }: { item: SwitchItem; reload?: () => void }) {
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [said, setSaid] = useState<string | null>(null);
  const f = item.flip;
  if (!f || item.owner !== "yours") return null;
  const mine = f.holders.includes("You");
  const others = f.holders.filter((h) => h !== "You");
  const tap = (on: boolean) => {
    setStep("busy");
    setSaid(null);
    (on ? api.switchOn(item.id) : api.switchOff(item.id))
      .then((r: SwitchTapped) => setSaid(on && r.still_held_by.length ? `Still held off by ${r.still_held_by.join(", ")}.` : null))
      .catch(() => setSaid("Could not change it. Nothing was switched; check the state above."))
      .finally(() => { setStep("idle"); reload?.(); });
  };
  return (
    <span className="onoff-flip" data-testid="onoff-flip">
      {f.turning_off ? <span className="brain-card-line" role="status">Turning off. Not shown as off until it is read back.</span> : null}
      {f.turning_on ? <span className="brain-card-line" role="status">Turning on. Not shown as on until it is read back.</span> : null}
      {f.partly ? <span className="brain-card-line">Part is off and part is still on.</span> : null}
      {f.holders.length ? <span className="brain-card-line">Held off by: {f.holders.join(", ")}.</span> : null}
      {f.cannot.length ? <span className="brain-card-line" data-testid="onoff-cannot">Stays on, no switch here: {f.cannot.join(" ")}</span> : null}
      {said ? <span className="brain-card-line" role="status">{said}</span> : null}
      {step === "confirm" ? (
        <span className="onoff-confirm">
          <span className="brain-card-line" role="status" data-testid="onoff-confirm">{f.confirm}</span>
          <span className="btn-row">
            <button type="button" className="btn onoff-flip-btn" data-testid="onoff-confirm-yes" onClick={() => tap(false)}>Yes, turn off</button>
            <button type="button" className="btn onoff-flip-btn" onClick={() => setStep("idle")}>Cancel</button>
          </span>
        </span>
      ) : mine || f.turning_off ? (
        <button type="button" className="btn onoff-flip-btn" data-testid="onoff-on" disabled={step === "busy"} onClick={() => tap(true)}>Turn on</button>
      ) : others.length ? (
        <span className="brain-card-line">Turn it on from {others.join(" or ")}.</span>
      ) : (
        <button type="button" className="btn onoff-flip-btn" data-testid="onoff-off" disabled={step === "busy"} onClick={() => setStep("confirm")}>Turn off</button>
      )}
    </span>
  );
}

function Notes({ item, now }: { item: SwitchItem; now: number }) {
  return (
    <>
      <span className="brain-card-line">{item.what}</span>
      {item.state === "on" && item.said_off ? <span className="brain-card-line onoff-warn">On, but you said off.</span> : null}
      {item.reasons.map((r, i) => <span key={i} className="brain-card-line">{r.from}: {r.why}{r.until ? ` Until ${r.until}.` : ""}</span>)}
      {item.state === "unknown" && item.was && item.at ? <span className="brain-card-line">Last seen {item.was}, {clockWords(item.at, now)}.</span> : null}
      {item.state === "on" && item.when ? <span className="brain-card-line">{item.when}</span> : null}
      {item.state !== "unknown" && item.at ? <span className="email-map-count">Checked {clockWords(item.at, now)}</span> : null}
    </>
  );
}

const Job = ({ item, now, reload }: { item: SwitchItem; now: number; reload?: () => void }) => (
  <li className="onoff-item" data-testid="onoff-item" data-job={item.id}><Head item={item} /><Notes item={item} now={now} /><FlipControls item={item} reload={reload} /></li>
);

/** A closed card: a name, one word, the counts. Opening it lists every job, under a heading per business or type. */
function Card({ testid, title, items, now, under, note, reload }: { testid: string; title: string; items: SwitchItem[]; now: number; under: (i: SwitchItem) => string; note?: string; reload?: () => void }) {
  const c = count(items);
  const heads = [...new Set(items.map(under))].sort((a, b) => a.localeCompare(b));
  const other = otherSide(items);
  return (
    <details className="brain-expander onoff-card" data-testid={testid}>
      <summary>
        <span className="onoff-head"><span className="onoff-name">{title}</span>{note ? <span className="onoff-note">{note}</span> : c.total ? <State state={c.on && c.off ? "off" : stateOf(c)} word={groupWord(c)} /> : <span className="onoff-note">No jobs</span>}</span>
        <span className="email-map-count" data-testid={`${testid}-count`}>{countWords(c)}</span>
        {other ? <span className="email-map-count">{other}</span> : null}
      </summary>
      {heads.map((h) => (
        <section key={h} aria-label={h}>
          <h4 className="onoff-under">{h}</h4>
          <ul className="onoff-list">{items.filter((i) => under(i) === h).map((i) => <Job key={i.id} item={i} now={now} reload={reload} />)}</ul>
        </section>
      ))}
    </details>
  );
}

/** A count only when the whole read answered; a partial one says so, never 0. */
const unlistedWords = ({ unlisted, unlisted_complete }: SwitchView) =>
  unlisted_complete ? String(unlisted.length) : unlisted.length ? `at least ${unlisted.length}` : "not checked";

export function OnOffView({ view, reload }: { view: SwitchView; reload?: () => void }) {
  const [by, setBy] = useState<"type" | "business">("type");
  const now = view.now;
  const yours = view.items.filter((i) => i.owner === "yours");
  const saidOff = yours.filter((i) => view.said_off.includes(i.id));
  // The headline answers "is anything posting": a job that only writes or prepares is not counted in it.
  const answer = (key: string) => count(yours.filter((i) => i.group === key && i.posts !== false));
  const social = answer("social");
  const search = answer("search");
  const safetyOff = yours.filter((i) => i.group === "always" && i.state === "off" && !i.said_off);
  const unread = view.places.filter((p) => !p.ok);
  // The oldest read on the page: the newest would vouch for places read long before it.
  const oldestRead = Math.min(...view.places.map((p) => p.at ?? now));
  const label = (key: string) => view.groups.find((g) => g.key === key)?.label ?? key;
  const businesses = [...new Set(yours.map((i) => i.business))].sort((a, b) => a.localeCompare(b));
  return (
    <>
      <p className="brain-summary" data-testid="onoff-answer">
        {social.total ? `Social posts: ${groupWord(social)}. ` : ""}{search.total ? `Search: ${groupWord(search)}.` : ""}
      </p>
      <p className="brain-summary" data-testid="onoff-look">
        {saidOff.length ? `${saidOff.length} ${saidOff.length === 1 ? "job is" : "jobs are"} on that you said off.` : view.totals.unknown ? "Nothing we could read is on that you said off." : "Nothing is on that you said off."}
        {safetyOff.length ? ` ${safetyOff.length} always-on ${safetyOff.length === 1 ? "check is" : "checks are"} off with no reason written down: ${safetyOff.map((i) => i.name).join(", ")}.` : ""}
      </p>
      <p className="brain-hint" data-testid="onoff-counts">{countWords(view.totals)} · {view.totals.total} of your jobs</p>
      <p className="brain-hint" data-testid="onoff-checked">
        {unread.length
          ? `Could not read: ${unread.map((p) => p.label).join(", ")}. What comes from there may say Not checked.`
          : `Checked ${clockWords(oldestRead, now)} Central or later.`}
      </p>
      {view.buffer.listed ? (
        <p className="brain-hint" data-testid="onoff-buffer">
          {`Buffer: ${view.buffer.checked} of ${view.buffer.listed} listed accounts checked. Only an account with a key here is covered, so posts from any other account do not show on this page.`}
        </p>
      ) : null}
      {saidOff.length ? (
        <section className="brain-expander onoff-alert" data-testid="onoff-said-off" aria-label="On, but you said off">
          <h3 className="onoff-title">On, but you said off</h3>
          <p className="brain-hint">Tap a job for its note.</p>
          <ul className="onoff-list">
            {saidOff.map((i) => (
              <li key={i.id} data-testid="onoff-item" data-job={i.id}>
                <details className="onoff-item onoff-line"><summary><Head item={i} /></summary><div className="onoff-notes"><Notes item={i} now={now} /></div></details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.pages ? <PagePause sites={view.pages} reload={reload} /> : null}
      <div className="onoff-tabs" role="group" aria-label="Sort the jobs">
        <button type="button" className="btn onoff-tab" aria-pressed={by === "type"} onClick={() => setBy("type")}>By type</button>
        <button type="button" className="btn onoff-tab" aria-pressed={by === "business"} onClick={() => setBy("business")}>By business</button>
      </div>
      {by === "type"
        ? view.groups.map((g) => <Card key={g.key} testid={`onoff-group-${g.key}`} title={g.label} items={yours.filter((i) => i.group === g.key)} now={now} under={(i) => i.business} reload={reload} />)
        : businesses.map((b) => <Card key={b} testid="onoff-business" title={b} items={yours.filter((i) => i.business === b)} now={now} under={(i) => label(i.group)} reload={reload} />)}
      <Card testid="onoff-west-peek" title="West Peek" note="See only" items={view.items.filter((i) => i.owner === "west-peek")} now={now} under={(i) => label(i.group)} />
      <Card testid="onoff-friends" title="Friends' sites" note="See only" items={view.items.filter((i) => i.owner === "friends")} now={now} under={(i) => i.business} />
      <details className="brain-expander onoff-card" data-testid="onoff-unlisted">
        <summary><span className="onoff-head"><span className="onoff-name">Not on the list yet: {unlistedWords(view)}</span></span><span className="email-map-count">Timed jobs on GitHub that this page does not describe</span></summary>
        <ul className="onoff-list">
          {view.unlisted.map((u) => (
            <li key={u.id} className="onoff-item">
              <span className="onoff-head"><span className="onoff-name">{u.name}</span><State state={u.state} /></span>
              <span className="brain-card-line">{u.repo}{u.friends ? " · a friend's site" : ""}</span>
            </li>
          ))}
        </ul>
      </details>
      <details className="brain-expander onoff-card" data-testid="onoff-places">
        <summary><span className="onoff-head"><span className="onoff-name">Where this was read</span></span><span className="email-map-count">{view.places.length - unread.length} of {view.places.length} places answered</span></summary>
        <ul className="onoff-list">
          {view.places.map((p) => (
            <li key={p.label} className="onoff-item">
              <span className="onoff-name">{p.label}</span>
              <span className="brain-card-line">{p.ok && p.at ? `Read ${clockWords(p.at, now)}.` : `Not read: ${p.error}.${p.at ? ` Last good read ${clockWords(p.at, now)}.` : ""}`}</span>
            </li>
          ))}
        </ul>
      </details>
      <p className="brain-hint">Turn off reaches only the jobs with a button, and each says what has no switch here. A job shows as off only once it has been read as off.</p>
    </>
  );
}

export function OnOff() {
  const [view, setView] = useState<SwitchView | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    api.switches().then(setView).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  return (
    <div className="brains" data-testid="onoff">
      <BridgeSwitches />
      {failed ? (
        <>
          <p className="brain-summary" role="alert" data-testid="onoff-failed">Could not read what is on. Nothing here is known right now.</p>
          <button type="button" className="btn onoff-tab" onClick={load}>Try again</button>
        </>
      ) : view ? <OnOffView view={view} reload={load} /> : <p className="brain-hint" role="status">Reading what is on…</p>}
    </div>
  );
}
