import { useEffect, useState } from "react";
import type { GrowthCard } from "@shared/boss/growth/cards.mjs";
import { api, type GrowthPlanItem, type GrowthPlanResponse } from "../api";
import { Loading } from "../components/Shell";
import { shortDate } from "@shared/boss/scorecard/scorecard.mjs";
import { APART_KINDS } from "@shared/boss/growth/scoreboard.mjs";
import { moneyWords } from "@shared/boss/growth/moneyWords.mjs";
import { ENGINE_LABEL } from "@shared/boss/growth/aiAnswers.mjs";
import { whenCT } from "@shared/boss/growth/whenCT.mjs";
import { FOCUS } from "@shared/boss/growth/roster.mjs";
import { PlaysTable, allPlaysHref } from "../components/Plays";
import { go } from "../nav";

/**
 * THE GROWTH PAGE (21 Nov 2026). ☰ More → Growth, /?tab=growth. Noelle, Director of Growth.
 *
 * One section per growth business, in scoreboard order (Porch & Party first): Upcoming (her to-dos,
 * the rows her roster links — work in progress elsewhere says so — and her cards waiting in Decide),
 * Happening (this 28-day window's numbers and this week's decision with its evidence), Happened
 * (earlier decisions and finished to-dos, eight weeks). "Not read" is said, never shown as zero.
 * AI answers (ChatGPT, Gemini, Google AI Overviews citing the site, read weekly from OpenSEO) is its
 * own card beside the 28-day numbers, never added into them.
 * Upcoming also shows what Noelle last saw queued on each owned channel (Studio, Buffer, the search
 * loop): a count, or "Not read: …" when that read failed, never "Nothing queued" on a failed read.
 * Phone first, calm: line 1 says what needs her, which is only a card in Decide.
 */
type Todo = { id: string; title: string; next: string; date: string | null; elsewhere: boolean };
type Card = { id: string; title: string; status: string; requested_at: number };
type Decision = { cycle: string; state: string; decision: string; evidence: string[]; test: any; actions: any[]; next_check: string | null };
type Channel = { label: string; kind: string; value: number | null; before: number | null; hold: string | null; unread: string | null; note: string | null };
type AiRec = { n: number; unread: number } | null;
type AiEngine = { engine: string; answered: number; mentioned: number; cited: number; recommended: AiRec; before: { mentioned: number; cited: number } | null };
type AiCap = { id: string; label: string; prompts: number; answered: number; mentioned: number; recommended: number; cited: number; rec_unread: number };
type AiWrong = { prompt_id: string; engine: string; prompt: string; claims: { claim: string; fact: string }[]; lane: string; source_domain: string | null; page_url: string | null };
type AiRewrite = { prompt_id: string; prompt: string; rewrite: string; queries: string[] };
type Ai = { host: string; state: string; why?: string; week: string | null; day?: string; prompts?: number; cited?: number; mentioned?: number;
  recommended?: AiRec; before?: { week: string; cited: number; mentioned: number; recommended: number | null } | null; engines?: AiEngine[];
  capabilities?: AiCap[] | null; untagged?: number | null; facts_checked?: boolean | null; wrong?: AiWrong[] | null; rewrites?: AiRewrite[] | null };
type Queue = { unread: string | null; channels: { channel: string; value: number | null; unread: string | null; items?: { at: string; text: string }[] }[] };
type Biz = {
  key: string; label: string; paused: string | null; onRoster: boolean; ai: Ai | null; queue?: Queue;
  upcoming: { todos: Todo[]; cards: Card[] };
  happening: { board: { state: string; channels: Channel[] } | null; decision: Decision | null; last: string | null };
  happened: { decisions: Decision[]; done: { id: string; title: string; at: number; status: string }[]; answered: Card[] };
};
type Page = { day: string; problems: string[]; general: Todo[]; businesses: Biz[]; week: { decided: number; held: number } };

const num = (kind: string, v: number) => (kind === "money" ? moneyWords(v) : v.toLocaleString("en-US"));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ACT: Record<string, string> = { queued: "Queued", ordered: "Requested from the backlink network", proposal: "Asked you", held: "Held", blocked: "Blocked by a rule", refused: "Refused" };

/**
 * THREE VIEWS (Noelle plan phase 4, 4 Dec 2026), one tab row, kept in the address (?view=):
 *   Playbooks — one card per business the map gives Noelle: its playbook read from its brain (Strategy and
 *     Current bet up top, the rest one tap away, any field not written yet named), her notes newest first, and
 *     the "add a note" box that saves her words verbatim and says where they went;
 *   Bets — the bet log (phase 3); until it exists, the agreed columns' honest empty state, never sample rows;
 *   This week — the page as it was: upcoming, happening, happened per business.
 */
type View = "playbooks" | "bets" | "week";
const VIEWS: { id: View; label: string }[] = [{ id: "playbooks", label: "Playbooks" }, { id: "bets", label: "Bets" }, { id: "week", label: "This week's plan" }];
const viewFromUrl = (): View => {
  const v = new URLSearchParams(window.location.search).get("view");
  return v === "bets" || v === "week" ? v : "playbooks";
};

export function Growth() {
  const [view, setView] = useState<View>(viewFromUrl);
  const pick = (v: View) => {
    setView(v);
    const q = new URLSearchParams(window.location.search);
    if (v === "playbooks") q.delete("view"); else q.set("view", v);
    window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
  };
  return (
    <div data-testid="growth-views">
      <p className="brain-hint" data-testid="growth-all-plays-link">Every business's plays in one table, with filters: <a href={allPlaysHref} onClick={(ev) => { ev.preventDefault(); go(allPlaysHref); }}>All plays on Noelle's page ›</a></p>
      <div className="seg" role="tablist" aria-label="Growth">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="tab" className="seg-btn" aria-selected={view === v.id} data-testid={`growth-tab-${v.id}`} onClick={() => pick(v.id)}>{v.label}</button>
        ))}
      </div>
      {view === "week" ? <ThisWeek /> : <Playbooks view={view} />}
    </div>
  );
}

type PlaybookData = Awaited<ReturnType<typeof api.growthPlaybooks>>;

function Playbooks({ view }: { view: "playbooks" | "bets" }) {
  const [data, setData] = useState<PlaybookData | null | undefined>(undefined);
  useEffect(() => { api.growthPlaybooks().then(setData).catch(() => setData(null)); }, []);
  // All plays links each business here (/?tab=growth&business=<key>): open on its card.
  useEffect(() => {
    const key = data ? new URLSearchParams(window.location.search).get("business") : null;
    if (key) jumpTo(key);
  }, [data]);
  if (data === undefined) return <Loading />;
  if (data === null) return <div className="brains"><p className="brain-summary">The playbooks did not load. Try again in a minute.</p></div>;
  if (view === "bets") return <Bets bets={data.bets} />;
  const written = data.cards.filter((c) => c.playbook).length;
  const blank = data.cards.length - written;
  const { focus, rest } = focusOrder(data.cards);
  return (
    <div className="brains" data-testid="growth-playbooks">
      <p className="brain-summary" data-testid="growth-playbooks-summary">
        {data.cards.length} {data.cards.length === 1 ? "business" : "businesses"} Noelle grows{blank ? ` · ${blank} without a playbook yet` : ""}
      </p>
      <label className="field growth-jump">
        <span>Jump to a business</span>
        <select value="" data-testid="growth-jump" onChange={(ev) => { if (ev.target.value) jumpTo(ev.target.value); }}>
          <option value="">Choose one…</option>
          {[...focus, ...rest].map((c) => <option key={c.key} value={c.key}>{c.label}{FOCUS.includes(c.key) ? " (focus)" : ""}</option>)}
        </select>
      </label>
      <p className="brain-hint">Each card is that business's playbook, read from its brain. Add a note on any card: your words are saved as written, dated, at the top of its Sequoia's notes, and Noelle starts her next session for it there. You can also email Simone "note for Noelle: KeepMyProof: …".</p>
      {focus.length ? <h2 className="growth-group" data-testid="growth-focus-head">Focus bets</h2> : null}
      {focus.map((c) => <PlaybookCard key={`${c.brain}:${c.key}`} card={c} />)}
      {rest.length ? <h2 className="growth-group">On autopilot (tap one to open)</h2> : null}
      {rest.map((c) => (
        <details key={`${c.brain}:${c.key}`} className="growth-autopilot" id={`growth-wrap-${c.key}`} data-testid={`growth-autopilot-${c.key}`}>
          <summary><span className="email-map-business-name">{c.label}</span><span className="row-sub">{c.held ? c.held : c.playbook ? "Open ▾" : "No playbook yet ▾"}</span></summary>
          <PlaybookCard card={c} />
        </details>
      ))}
    </div>
  );
}

/**
 * FOCUS BETS FIRST (5 Dec 2026, hostile review item 10). The page used to open on whichever card the brains
 * listed first (a friend's site) and run 40,000px at 390. The focus bets (FOCUS in roster.mjs) come first, open;
 * every other business is one closed row; a jump list at the top opens and scrolls to any of them.
 */
export function focusOrder<T extends { key: string }>(cards: T[], focus: readonly string[] = FOCUS): { focus: T[]; rest: T[] } {
  const f = focus.map((k) => cards.find((c) => c.key === k)).filter((c): c is T => Boolean(c));
  return { focus: f, rest: cards.filter((c) => !focus.includes(c.key)) };
}

function jumpTo(key: string) {
  const wrap = document.getElementById(`growth-wrap-${key}`) as HTMLDetailsElement | null;
  if (wrap) wrap.open = true;
  (wrap ?? document.getElementById(`growth-card-${key}`))?.scrollIntoView({ block: "start" });
}

export function PlaybookCard({ card }: { card: GrowthCard }) {
  const [notes, setNotes] = useState(card.notes);
  const [text, setText] = useState("");
  const [state, setState] = useState<{ busy: boolean; said: string | null; error: string | null }>({ busy: false, said: null, error: null });
  const top = card.fields.filter((f) => f.name === "strategy" || f.name === "current bet");
  const rest = card.fields.filter((f) => !top.includes(f));
  const save = async () => {
    setState({ busy: true, said: null, error: null });
    try {
      const r = await api.growthNote(card.key, text);
      if (!r.already) setNotes([`${r.day}: ${text.trim()}`, ...notes]);
      setText("");
      setState({ busy: false, said: r.where, error: null });
    } catch (err) {
      setState({ busy: false, said: null, error: err instanceof Error ? err.message : "The note was not saved. Try again." });
    }
  };
  return (
    <section className="scorecard-business" id={`growth-card-${card.key}`} data-testid={`growth-card-${card.key}`}>
      <h2 className="email-map-business-name">{card.label}</h2>
      {card.held ? <p className="brain-hint">{card.held.charAt(0).toUpperCase() + card.held.slice(1)}.</p> : null}
      {card.unread ? <p className="brain-hint brain-warn">Playbook {card.unread}.</p>
        : !card.playbook ? <p className="brain-hint">No playbook written yet in the {card.brain} brain{notes.length ? "" : "; the note box opens once it is"}.</p> : (
        <>
          {card.problem ? <p className="brain-hint brain-warn">{card.problem}.</p> : null}
          {top.length ? <dl className="playbook-fields">{top.map((f) => <FieldRow key={f.name} label={f.label} text={f.text} />)}</dl> : null}
          {card.plays?.length ? (
            <details className="brain-expander" data-testid={`plays-fold-${card.key}`}><summary>{plural(card.plays.length, "play")} ▾</summary>
              <PlaysTable plays={card.plays} business={card.key} />
            </details>
          ) : <><h3 className="growth-when">Plays</h3><p className="brain-hint" data-testid={`plays-none-${card.key}`}>No plays written yet.</p></>}
          {card.playProblems?.length ? <p className="brain-hint brain-warn">{card.playProblems.length === 1 ? "A play line does" : `${card.playProblems.length} play lines do`} not read: {card.playProblems[0]}.</p> : null}
          {rest.length ? (
            <details className="brain-expander"><summary>The whole playbook ▾</summary>
              <dl className="playbook-fields">{rest.map((f) => <FieldRow key={f.name} label={f.label} text={f.text} />)}</dl>
            </details>
          ) : null}
          {card.missing.length ? <p className="brain-hint">Not written yet: {card.missing.join(", ")}.</p> : null}
        </>
      )}
      {card.playbook || notes.length ? <h3 className="growth-when">Sequoia's notes</h3> : null}
      {notes.length === 0 ? (card.playbook ? <p className="brain-hint">No notes yet.</p> : null) : (
        <ul className="schedule-list playbook-notes" data-testid={`growth-notes-${card.key}`}>
          {notes.slice(0, 3).map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}
      {notes.length > 3 ? (
        <details className="brain-expander"><summary>{plural(notes.length - 3, "older note")} ▾</summary>
          <ul className="schedule-list playbook-notes">{notes.slice(3).map((n, i) => <li key={i}>{n}</li>)}</ul>
        </details>
      ) : null}
      {card.playbook ? (
        <div className="playbook-note-box">
          <label className="field"><span>Add a note for Noelle</span>
            <textarea rows={3} value={text} maxLength={4000} data-testid={`growth-note-input-${card.key}`}
              onChange={(e) => { setText(e.target.value); if (state.said || state.error) setState({ busy: false, said: null, error: null }); }} />
          </label>
          <button type="button" className="btn btn-wide" disabled={state.busy || !text.trim()} data-testid={`growth-note-save-${card.key}`} onClick={save}>
            {state.busy ? "Saving…" : "Save note"}
          </button>
          {state.said ? <p className="brain-saved" role="status" data-testid={`growth-note-saved-${card.key}`}>{state.said}</p> : null}
          {state.error ? <p className="brain-hint brain-warn" role="alert">{state.error} Your words are still in the box.</p> : null}
        </div>
      ) : notes.length ? <p className="brain-hint">The note box opens once this playbook is written.</p> : null}
    </section>
  );
}

/**
 * LONG FIELDS FOLD (5 Dec 2026, found live after #723: the focus cards kept the page at 25,920 px at 390, the
 * KeepMyProof card alone 10,875 px). A field longer than FIELD_FOLD_AT shows its first sentence (or that many
 * characters, cut at a word) and "Show more ▾"; every word is one tap away, nothing is cut.
 */
export const FIELD_FOLD_AT = 220;
export function foldText(text: string, at = FIELD_FOLD_AT): { head: string; tail: string } {
  if (text.length <= at) return { head: text, tail: "" };
  const sentence = /^(.{40,}?[.!?])\s/.exec(text.slice(0, at + 1));
  const cut = sentence ? sentence[1]!.length : Math.max(text.lastIndexOf(" ", at), 1);
  return { head: text.slice(0, cut).trim(), tail: text.slice(cut).trim() };
}
function FieldRow({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const { head, tail } = foldText(text);
  return (
    <><dt>{label}</dt><dd>{open || !tail ? text : head}{tail ? (
      <> <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Show less ▴" : "Show more ▾"}</button></>
    ) : null}</dd></>
  );
}

function Bets({ bets }: { bets: PlaybookData["bets"] }) {
  return (
    <div className="brains" data-testid="growth-bets">
      <p className="brain-summary" data-testid="growth-bets-summary">{bets.rows.length ? plural(bets.rows.length, "bet") : bets.why}</p>
      <p className="brain-hint">Each bet shows {bets.columns.map((c) => c.label.toLowerCase()).join(", ")}. Until 1 Jul 2027 bets are judged on reach and intent; money is recorded, never the reason to stop.</p>
      {/* One card per bet, every agreed column a line: a phone reads the verdict and judge date without a sideways swipe. */}
      {bets.rows.map((r, i) => (
        <section key={i} className="scorecard-business" data-testid="growth-bet">
          <h2 className="email-map-business-name">{r.business ?? ""} · {r.verdict ?? ""}</h2>
          <dl className="playbook-fields">{bets.columns.filter((c) => c.key !== "business" && c.key !== "verdict").map((c) => <FieldRow key={c.key} label={c.label} text={r[c.key] || "none yet"} />)}</dl>
        </section>
      ))}
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = {
  planned: "Planned",
  running: "Running",
  done: "Done",
  stopped: "Stopped",
  refused: "Refused",
};
const KIND_LABEL: Record<string, string> = {
  order: "Order",
  test: "Test",
  strategy: "Strategy",
};
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function addDays(ymd: string, offset: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function ThisWeek() {
  const [plan, setPlan] = useState<GrowthPlanResponse | null | undefined>(undefined);
  const [selectedWeek, setSelectedWeek] = useState<string | undefined>(undefined);
  const [mode, setMode] = useState<"cards" | "calendar">("cards");
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlErr, setControlErr] = useState<string | null>(null);
  const [data, setData] = useState<Page | null | undefined>(undefined);

  useEffect(() => {
    setPlan(undefined);
    api.growthPlan(selectedWeek).then(setPlan).catch(() => setPlan(null));
  }, [selectedWeek]);

  useEffect(() => {
    api.growthPage().then(setData).catch(() => setData(null));
  }, []);

  useEffect(() => {
    if (mode === "cards" && highlightId) {
      const el = document.getElementById(`plan-item-${highlightId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [mode, highlightId]);

  const onItemUpdated = (updated: GrowthPlanItem) => {
    setPlan((prev) => (prev ? { ...prev, items: prev.items.map((x) => (x.id === updated.id ? updated : x)) } : prev));
  };

  const toggleNoelle = async () => {
    if (!plan || controlBusy) return;
    const isRunning = plan.control.state === "run";
    const nextState = isRunning ? "paused" : "run";
    setControlBusy(true);
    setControlErr(null);
    try {
      const res = await api.setNoelleControl({ state: nextState });
      setPlan((prev) => (prev ? { ...prev, control: { ...prev.control, state: res.state } } : prev));
    } catch (err) {
      setControlErr(err instanceof Error ? err.message : "Could not update Noelle's status.");
    } finally {
      setControlBusy(false);
    }
  };

  const jumpFromCalendar = (id: string) => {
    setHighlightId(id);
    setMode("cards");
  };

  if (plan === undefined && data === undefined) return <Loading />;

  const weekOptions = plan
    ? (plan.weeks.includes(plan.week) ? plan.weeks : [plan.week, ...plan.weeks])
    : [];
  const isRunning = plan?.control?.state === "run";
  const itemsByBiz = new Map<string, GrowthPlanItem[]>();
  for (const item of plan?.items ?? []) {
    const list = itemsByBiz.get(item.business) ?? [];
    list.push(item);
    itemsByBiz.set(item.business, list);
  }
  const focusKeys = plan?.focusKeys ?? [...FOCUS];
  const autopilotKeys = plan?.autopilotKeys ?? [];
  const labels = plan?.labels ?? {};
  const activeAutopilot = autopilotKeys.filter((k) => (itemsByBiz.get(k)?.length ?? 0) > 0);
  const quietAutopilot = autopilotKeys.filter((k) => (itemsByBiz.get(k)?.length ?? 0) === 0);

  const cards = data ? data.businesses.reduce((n, b) => n + b.upcoming.cards.length, 0) : 0;
  const decided = data?.week.decided ?? 0;
  const held = data?.week.held ?? 0;

  return (
    <div className="brains" data-testid="growth">
      {/* Line 1 says what needs her, outside the metrics fold: a phone user sees it without opening anything. */}
      {data && (
        <p className="brain-summary" data-testid="growth-summary">
          {cards ? `${plural(cards, "growth idea")} waiting for you in Decide` : "Nothing needs you here"}
          {decided + held ? ` · this week ${decided} decided, ${held} held` : " · no decision written yet this week"}
        </p>
      )}
      {plan === null ? (
        <p className="brain-summary">Noelle's weekly plan did not load. Try again in a minute.</p>
      ) : plan ? (
        <div className="noelle-plan-wrap" data-testid="noelle-plan">
          <div className="noelle-plan-bar" data-testid="noelle-plan-bar">
            <label className="noelle-week-picker">
              <span>Week of</span>
              <select
                value={plan.week}
                data-testid="noelle-week-select"
                onChange={(ev) => setSelectedWeek(ev.target.value)}
              >
                {weekOptions.map((w, i) => (
                  <option key={w} value={w}>{shortDate(w)}{i === 0 ? " (latest)" : ""}</option>
                ))}
              </select>
            </label>

            <div className="seg noelle-view-toggle" role="tablist" aria-label="Plan view">
              <button
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={mode === "cards"}
                data-testid="plan-mode-cards"
                onClick={() => setMode("cards")}
              >
                By Business
              </button>
              <button
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={mode === "calendar"}
                data-testid="plan-mode-calendar"
                onClick={() => setMode("calendar")}
              >
                Posting Calendar
              </button>
            </div>

            <div className="noelle-plan-actions">
              <a
                className="noelle-ext-link"
                href="https://publish.buffer.com"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="link-buffer"
              >
                Buffer ↗
              </a>
              <a
                className="noelle-ext-link"
                href="https://pnpstudio.spryexecutiveos.com"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="link-pnp-studio"
              >
                P&amp;P Studio ↗
              </a>
              <button
                type="button"
                className={`noelle-control-btn ${isRunning ? "is-running" : "is-paused"}`}
                disabled={controlBusy}
                data-testid="noelle-control-toggle"
                onClick={toggleNoelle}
              >
                {controlBusy ? "Saving…" : isRunning ? "Noelle: Running" : `Noelle: ${plan.control.state === "stopped" ? "Stopped" : "Paused"}`}
              </button>
            </div>
          </div>

          {controlErr ? <p className="brain-hint brain-warn" role="alert">{controlErr}</p> : null}

          <p className="brain-hint">
            Noelle runs her weekly expert plan every Sunday and executes non-stopped items under Simone (plus on-demand calls). Stop any item or add a redirect note below — she reads it before acting. Past weeks clear automatically after 8 weeks.
          </p>

          {mode === "calendar" ? (
            <PlanCalendar week={plan.week} items={plan.items} onPick={jumpFromCalendar} />
          ) : (
            <>
              <h2 className="growth-group" data-testid="plan-focus-head">Current Focus Bets</h2>
              {focusKeys.map((key) => {
                const bizItems = itemsByBiz.get(key) ?? [];
                return (
                  <section key={key} className="scorecard-business" data-testid={`plan-biz-${key}`}>
                    <h3 className="email-map-business-name">{labels[key] ?? key}</h3>
                    {bizItems.length === 0 ? (
                      <p className="brain-hint">No items published yet for the week of {shortDate(plan.week)}.</p>
                    ) : (
                      <div className="noelle-plan-cards">
                        {bizItems.map((item) => (
                          <PlanItemCard
                            key={item.id}
                            item={item}
                            highlighted={highlightId === item.id}
                            onUpdated={onItemUpdated}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}

              <h2 className="growth-group" data-testid="plan-autopilot-head">Autopilot</h2>
              {activeAutopilot.map((key) => {
                const bizItems = itemsByBiz.get(key) ?? [];
                return (
                  <section key={key} className="scorecard-business" data-testid={`plan-biz-${key}`}>
                    <h3 className="email-map-business-name">{labels[key] ?? key}</h3>
                    <div className="noelle-plan-cards">
                      {bizItems.map((item) => (
                        <PlanItemCard
                          key={item.id}
                          item={item}
                          highlighted={highlightId === item.id}
                          onUpdated={onItemUpdated}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}

              {quietAutopilot.length > 0 && (
                <section className="scorecard-business" data-testid="plan-autopilot-quiet">
                  <ul className="schedule-list noelle-quiet-list">
                    {quietAutopilot.map((key) => (
                      <li key={key} className="noelle-quiet-row">
                        <strong>{labels[key] ?? key}</strong> — Evergreen engines running — no new Noelle changes this week
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      ) : null}

      {data ? (
        <details className="brain-expander noelle-metrics-fold" data-testid="growth-metrics-details">
          <summary>Weekly metrics, queues &amp; past decisions ▾</summary>
          <div className="noelle-metrics-body">
            <p className="brain-hint">Noelle, Director of Growth, runs her weekly expert plan every Sunday (and answers on-demand calls), updates playbooks, and queues Porch &amp; Party's Studio posts, each passed by a fresh reviewer before it goes out. She never spends money or opens a paid account without your yes.</p>
            {data.problems.length > 0 && <p className="brain-hint" data-testid="growth-problems">The Growth roster needs a fix: {data.problems.slice(0, 3).map((p) => p.replace(/NAMED STOP \[[A-Z0-9_]+\]\s*/g, "")).join(" · ")}</p>}
            {data.general.length > 0 && (
              <section className="scorecard-business" data-testid="growth-general">
                <h2 className="email-map-business-name">Across the businesses</h2>
                <div className="brain-cards">{data.general.map((t) => <TodoCard key={t.id} t={t} />)}</div>
              </section>
            )}
            {data.businesses.map((b) => <Business key={b.key} b={b} />)}
          </div>
        </details>
      ) : data === null ? (
        <p className="brain-hint">Weekly metrics did not load. Try again in a minute.</p>
      ) : null}
    </div>
  );
}

function PlanItemCard({
  item,
  highlighted,
  onUpdated,
}: {
  item: GrowthPlanItem;
  highlighted: boolean;
  onUpdated: (updated: GrowthPlanItem) => void;
}) {
  const [noteOpen, setNoteOpen] = useState(Boolean(item.owner_note));
  const [note, setNote] = useState(item.owner_note ?? "");
  const [busy, setBusy] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setNote(item.owner_note ?? "");
  }, [item.owner_note]);

  const isStopped = item.status === "stopped";
  const isDone = item.status === "done";

  const toggleStop = async () => {
    if (busy || isDone) return;
    setBusy(true);
    setErr(null);
    setSavedMsg(null);
    try {
      const updated = await api.updateGrowthPlanItem(item.id, { status: isStopped ? "planned" : "stopped" });
      onUpdated(updated);
      setSavedMsg(updated.status === "stopped" ? "Stopped — Noelle will skip this." : "Resumed — back in Noelle's queue.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update item.");
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setSavedMsg(null);
    try {
      const updated = await api.updateGrowthPlanItem(item.id, { owner_note: note.trim() || null });
      onUpdated(updated);
      setSavedMsg(updated.owner_note ? "Redirect note saved for Noelle." : "Note cleared.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save note.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      id={`plan-item-${item.id}`}
      className={`brain-card noelle-plan-card ${isStopped ? "is-stopped" : ""} ${highlighted ? "is-highlighted" : ""}`}
      data-testid={`plan-item-${item.id}`}
    >
      <div className="noelle-plan-card-head">
        <div className="noelle-plan-badges">
          <span className="noelle-badge noelle-badge-kind">{KIND_LABEL[item.kind] ?? item.kind}</span>
          {item.channel ? <span className="noelle-badge">{item.channel}</span> : null}
          {item.engine ? <span className="noelle-badge">{item.engine}</span> : null}
          {item.scheduled_day ? <span className="noelle-badge">{shortDate(item.scheduled_day)}</span> : null}
        </div>
        <span className={`noelle-status noelle-status-${item.status}`} data-testid={`plan-status-${item.id}`}>
          {STATUS_LABEL[item.status] ?? item.status}
        </span>
      </div>

      <p className="email-map-what noelle-plan-what">
        {item.what}
        {item.count > 1 ? <span className="noelle-plan-count"> (×{item.count})</span> : null}
      </p>

      {item.status_why ? <p className="brain-card-line">{item.status_why}</p> : null}

      <div className="noelle-plan-card-controls">
        <button
          type="button"
          className={`btn noelle-stop-btn ${isStopped ? "is-resume" : ""}`}
          disabled={busy || isDone}
          data-testid={`plan-stop-${item.id}`}
          onClick={toggleStop}
        >
          {isStopped ? "Resume" : "Stop / Hold"}
        </button>
        <button
          type="button"
          className="link-btn"
          data-testid={`plan-comment-toggle-${item.id}`}
          onClick={() => setNoteOpen((v) => !v)}
        >
          {noteOpen ? "Hide comment ▴" : item.owner_note ? "Edit comment ▾" : "Comment / Redirect ▾"}
        </button>
      </div>

      {noteOpen ? (
        <div className="noelle-plan-note-box">
          <label className="field">
            <span>Redirect or comment for Noelle</span>
            <textarea
              rows={2}
              value={note}
              maxLength={2000}
              placeholder="e.g., Shift angle to weekend hosts, or hold until Friday…"
              data-testid={`plan-note-input-${item.id}`}
              onChange={(e) => { setNote(e.target.value); setSavedMsg(null); setErr(null); }}
            />
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy}
            data-testid={`plan-note-save-${item.id}`}
            onClick={saveNote}
          >
            {busy ? "Saving…" : "Save comment"}
          </button>
        </div>
      ) : null}

      {savedMsg ? <p className="brain-saved" role="status">{savedMsg}</p> : null}
      {err ? <p className="brain-hint brain-warn" role="alert">{err}</p> : null}
    </article>
  );
}

function PlanCalendar({
  week,
  items,
  onPick,
}: {
  week: string;
  items: GrowthPlanItem[];
  onPick: (id: string) => void;
}) {
  const days = WEEKDAYS.map((name, idx) => ({ name, ymd: addDays(week, idx) }));
  const daySet = new Set(days.map((d) => d.ymd));
  const unscheduled = items.filter((i) => !i.scheduled_day || !daySet.has(i.scheduled_day));

  return (
    <div className="noelle-calendar-wrap" data-testid="plan-calendar">
      <div className="noelle-calendar-grid">
        {days.map((d) => {
          const dayItems = items.filter((i) => i.scheduled_day === d.ymd);
          return (
            <div key={d.ymd} className="noelle-cal-day" data-testid={`cal-day-${d.ymd}`}>
              <div className="noelle-cal-head">
                <span className="noelle-cal-dow">{d.name}</span>
                <span className="noelle-cal-date">{shortDate(d.ymd)}</span>
              </div>
              {dayItems.length === 0 ? (
                <p className="noelle-cal-empty">—</p>
              ) : (
                <ul className="noelle-cal-list">
                  {dayItems.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={`noelle-cal-item is-${item.status}`}
                        data-testid={`cal-item-${item.id}`}
                        onClick={() => onPick(item.id)}
                      >
                        <span className="noelle-cal-biz">{item.label}</span>
                        <span className="noelle-cal-what">{item.what}</span>
                        <span className="noelle-cal-meta">
                          {item.channel ?? KIND_LABEL[item.kind]} · {STATUS_LABEL[item.status]}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      {unscheduled.length > 0 && (
        <div className="noelle-cal-unscheduled">
          <h3 className="growth-when">Unscheduled / other dates</h3>
          <div className="noelle-cal-list">
            {unscheduled.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`noelle-cal-item is-${item.status}`}
                onClick={() => onPick(item.id)}
              >
                <span className="noelle-cal-biz">{item.label}</span>
                <span className="noelle-cal-what">{item.what}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TodoCard({ t, label }: { t: Todo; label?: string }) {
  return (
    <div className="brain-card email-map-card">
      <span className="email-map-what">{t.title.replace(/^Growth Director:\s*/, "").replace(label ? `${label} — ` : "\u0000", "")}</span>
      {t.next ? <span className="brain-card-line">{t.next}</span> : null}
      <span className="brain-card-line">{t.elsewhere ? "In progress elsewhere · " : ""}{t.date ? `Next ${shortDate(t.date)}` : "No date"}</span>
    </div>
  );
}

export function Business({ b }: { b: Biz }) {
  const d = b.happening.decision;
  const ch = (b.happening.board?.channels ?? []).filter((c) => !APART_KINDS.includes(c.kind));
  const read = ch.filter((c) => c.value != null);
  const unread = ch.filter((c) => c.value == null);
  return (
    <section className="scorecard-business" data-testid={`growth-business-${b.key}`}>
      <h2 className="email-map-business-name">{b.label}</h2>
      {b.paused ? <p className="brain-hint">Paused: {b.paused}. Nothing is measured, queued or posted.</p>
        : !b.onRoster ? <p className="brain-hint">Not on the Growth roster yet, so nothing acts for it.</p> : null}

      <h3 className="growth-when">Upcoming</h3>
      {b.queue && !b.paused ? <QueueLine q={b.queue} /> : null}
      {b.upcoming.cards.length + b.upcoming.todos.length === 0 ? (b.queue?.unread || b.queue?.channels.length ? null : <p className="brain-hint">Nothing queued.</p>) : (
        <div className="brain-cards">
          {b.upcoming.cards.map((c) => (
            <a key={c.id} className="brain-card email-map-card" href="/?tab=today">
              <span className="email-map-what">{c.title}</span><span className="scorecard-state scorecard-gold">In Decide</span>
            </a>
          ))}
          {b.upcoming.todos.map((t) => <TodoCard key={t.id} t={t} label={b.label} />)}
        </div>
      )}

      {b.paused && !d ? null : <h3 className="growth-when">Happening</h3>}
      <div className="brain-cards">
        {b.paused && !d ? null : <div className="brain-card email-map-card">
          <span className="email-map-what">{d ? d.decision : b.happening.last ? `No decision this week yet (last: ${shortDate(b.happening.last)}). Noelle runs her weekly plan on Sundays and answers on-demand calls.` : "No decision yet: Noelle runs her weekly plan on Sundays and answers on-demand calls."}</span>
          {d ? <span className="brain-card-line">Week of {shortDate(d.cycle)}{d.next_check ? ` · next check ${shortDate(d.next_check)}` : ""}</span> : null}
          {d?.evidence?.length ? <ul className="schedule-list">{d.evidence.slice(0, 4).map((e, i) => <li key={i}>{e}</li>)}</ul> : null}
          {d?.test ? <span className="brain-card-line">Test recorded, not yet started: {d.test.what}{d.test.channel ? ` on ${d.test.channel}` : ""}, to be judged by {d.test.number}, stops {d.test.stop}</span> : null}
          {d?.actions?.length ? (
            <details className="brain-expander"><summary>What she did with it ▾</summary>
              <ul className="schedule-list">{d.actions.map((a, i) => <li key={i}>{ACT[a.kind] ?? a.kind}{a.item ? `: ${a.item.channel} ${a.item.format}${a.item.topic ? `, “${a.item.topic}”` : ""}` : a.proposal ? `: ${a.proposal.what}` : ""}{a.why ? ` — ${a.why}` : ""}</li>)}</ul>
            </details>
          ) : null}
        </div>}
        {!b.paused && (
          <div className="brain-card email-map-card">
            <span className="email-map-what">Last 28 days</span>
            {read.length === 0 ? <span className="brain-card-line">Not read yet</span>
              : <ul className="schedule-list">{read.map((c, i) => <li key={i}>{c.label}: {num(c.kind, c.value!)}{c.before != null ? ` (was ${num(c.kind, c.before)})` : ""}{c.hold ? ` · ${c.hold}` : ""}{c.note ? ` · ${c.note}` : ""}</li>)}</ul>}
            {unread.length > 0 && <details className="brain-expander"><summary>{plural(unread.length, "number")} not read ▾</summary>
              <ul className="schedule-list">{unread.map((c, i) => <li key={i}>{c.label}: {(c.unread ?? "not read").replace(/^not read: /, "")}</li>)}</ul></details>}
          </div>
        )}
        {!b.paused && b.ai ? <AiAnswers ai={b.ai} /> : null}
      </div>

      <h3 className="growth-when">Happened</h3>
      {b.happened.decisions.length + b.happened.done.length + b.happened.answered.length === 0 ? <p className="brain-hint">Nothing yet.</p> : (
        <ul className="schedule-list">
          {b.happened.done.map((t) => <li key={t.id}>Done: {t.title.replace(/^[^:]+:\s*/, "")}</li>)}
          {b.happened.answered.map((c) => <li key={c.id}>You answered: {c.title} ({c.status})</li>)}
          {b.happened.decisions.slice(0, 8).map((x) => <li key={x.cycle}>{shortDate(x.cycle)}: {x.decision}</li>)}
        </ul>
      )}
    </section>
  );
}

/** What Noelle last saw queued per owned channel; a failed read is "Not read", never an empty queue. */
function QueueLine({ q }: { q: Queue }) {
  if (q.unread) return <p className="brain-hint" data-testid="growth-queue-unread">Queued posts {q.unread.replace(/^not read/, "not read")}</p>;
  if (!q.channels.length) return null;
  return (
    <ul className="schedule-list" data-testid="growth-queue">
      {q.channels.map((c) => (
        <li key={c.channel}>{c.channel}: {c.value == null ? (c.unread ?? "not read").replace(/^not read/, "Not read") : `${plural(c.value, "post")} queued`}
          {c.value != null && (c.items ?? []).length > 0 && (
            <details className="brain-expander"><summary>When each goes out ▾</summary>
              <ul className="schedule-list" data-testid="growth-queue-items">{(c.items ?? []).map((x, i) => <li key={i}>{whenCT(x.at)}{x.text ? ` · ${x.text}` : ""}</li>)}</ul>
              {(c.value ?? 0) > (c.items ?? []).length && <p className="brain-hint">and {(c.value ?? 0) - (c.items ?? []).length} more after these</p>}
            </details>)}
        </li>))}
    </ul>
  );
}

/** "recommended in 2", "recommended in 2 (1 answer not read)", or "recommended: not read" (unread is never 0). */
function recText(r: AiRec | undefined): string {
  if (!r) return "recommended: not read";
  return `recommended in ${r.n}${r.unread ? ` (${plural(r.unread, "answer")} that named us not read)` : ""}`;
}

/** One tracked capability's line: its counts (a capability with no question is listed apart, never 0% or 100%). */
function capText(c: AiCap): string {
  return `${c.label}: named in ${c.mentioned}, recommended in ${c.recommended}${c.rec_unread ? ` (${c.rec_unread} not read)` : ""}, cited for ${c.cited} of ${plural(c.prompts, "question")}`;
}

/**
 * The site's AI answers week: cited, named and recommended out of its buyer questions, per engine, beside last week;
 * then per capability, the wrong facts to fix and the buyer-word rewrites Noelle applies (her Saved Links gems, 5 Dec 2026).
 */
function AiAnswers({ ai }: { ai: Ai }) {
  const old = ai.state === "read" && ai.capabilities == null;
  return (
    <div className="brain-card email-map-card" data-testid={`growth-ai-${ai.host}`}>
      <span className="email-map-what">AI answers{ai.state === "read" && ai.day ? `, ${shortDate(ai.day)}` : ""}</span>
      {ai.state !== "read" ? <span className="brain-card-line">Not read: {ai.why}</span> : (
        <>
          <span className="brain-card-line">
            Cited for {ai.cited} of {plural(ai.prompts!, "buyer question")}, named in {ai.mentioned}, {recText(ai.recommended)}
            {ai.before ? ` (last week cited ${ai.before.cited}, named ${ai.before.mentioned}${ai.before.recommended !== null ? `, recommended ${ai.before.recommended}` : ""})` : " · first week read"}
          </span>
          <ul className="schedule-list">
            {(ai.engines ?? []).map((e) => (
              <li key={e.engine}>{ENGINE_LABEL[e.engine] ?? e.engine}: cited {e.cited}, named {e.mentioned} of {e.answered} answered, {recText(e.recommended)}{e.before ? ` (was ${e.before.cited} and ${e.before.mentioned})` : ""}</li>
            ))}
          </ul>
          {old ? <span className="brain-card-line" data-testid={`growth-ai-extras-${ai.host}`}>Recommended, what it does, wrong facts and buyer words: not read this week (this week was read before they were added).</span> : (
            <>
              <span className="brain-card-line">By what it does</span>
              <ul className="schedule-list" data-testid={`growth-ai-caps-${ai.host}`}>
                {(ai.capabilities ?? []).filter((c) => c.prompts > 0).map((c) => <li key={c.id}>{capText(c)}</li>)}
                {(ai.capabilities ?? []).some((c) => !c.prompts) ? <li>No question tracked: {(ai.capabilities ?? []).filter((c) => !c.prompts).map((c) => c.label).join(", ")}</li> : null}
                {ai.untagged ? <li>{plural(ai.untagged, "question")} not about any of these</li> : null}
              </ul>
              <span className="brain-card-line" data-testid={`growth-ai-wrong-${ai.host}`}>
                {!ai.facts_checked ? "Wrong facts: not checked (no facts on file for this site)"
                  : !ai.wrong?.length ? (ai.mentioned ? `Wrong facts: none in the answers that named us${ai.recommended?.unread ? " that were read" : ""}` : "Wrong facts: none to check (no answer named us)")
                  : `Wrong facts to fix: ${ai.wrong.length}`}
              </span>
              {ai.wrong?.length ? (
                <ul className="schedule-list">
                  {ai.wrong.map((w) => (
                    <li key={`${w.prompt_id}-${w.engine}`}>
                      {ENGINE_LABEL[w.engine] ?? w.engine} on “{w.prompt}”: {w.claims.map((c) => c.claim).join(" ")} Fix: {w.lane === "contest" ? `contest ${w.source_domain ?? "the cited page"}` : `state it on ${w.page_url ?? "our page"}`}.
                    </li>
                  ))}
                </ul>
              ) : null}
              <span className="brain-card-line" data-testid={`growth-ai-words-${ai.host}`}>
                {ai.rewrites == null ? "Buyer words: Search Console not read" : !ai.rewrites.length ? "Buyer words: the tracked questions already use what people search" : "Buyer words, for Noelle to apply to the tracker"}
              </span>
              {ai.rewrites?.length ? (
                <ul className="schedule-list">
                  {ai.rewrites.map((r) => <li key={r.prompt_id}>“{r.prompt}” → “{r.rewrite}” (searched: {r.queries.join(", ")})</li>)}
                </ul>
              ) : null}
            </>
          )}
        </>
      )}
      <span className="brain-card-line">ChatGPT, Gemini and Google AI Overviews, read every Tuesday; kept apart from Google search numbers.</span>
    </div>
  );
}
