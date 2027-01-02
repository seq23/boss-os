import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { Loading } from "../components/Shell";
import { BRAINS } from "@shared/boss/brains/brain.mjs";
import { CHECK_DAYS, CHECK_DAY_WORDS, GROWTH_LABEL, HER, ROW_TYPES, ROW_TYPE_LABELS, STATE_LABELS, boardCounts, boardOf, boardWords, checkDay, checkWords, checksWords, dayWords, fridayOf, groupLoops, inHerView, isCheckFlag, isHerType, isLongBuild, isOverdue, ownerWords, rowType, type Loop, type RowType } from "@shared/boss/openLoops/openLoops.mjs";

/**
 * OPEN LOOPS (owner ruling, 1 Nov 2026: "Open Loops is the one list of everything approved but not
 * finished"). ☰ More → Open Loops, /?tab=loops (&loop=<id> opens one row).
 *
 * Phone first, calm. HER VIEW (31 Dec 2026: "most things should be mine and your things are like checks for the day
 * after"), in this order, each row in exactly one place (`boardOf`, openLoops.mjs):
 *   Decide          rows typed Decide, her untyped rows and rows waiting on her decision; never folded. Rows behind an
 *                   earlier step are counted and listed under one fold;
 *   This Friday     the project she picked for the coming Friday, or the list to pick from;
 *   Projects        rows typed Project;
 *   Checks: N, M failed   a failed check is a visible card; the rest fold, sub-headed by day, late first;
 *   Not sorted yet  rows with no type yet, by business (long builds show; the agents' others behind ONE toggle, 4 Dec
 *                   2026: "onluy incl me when i absolutey have to click a button"); dated past 14 days under "Later";
 *   then To repair, Parked ideas, and Closed in the last 30 days.
 * Nothing is hidden without a count and a button that shows it. A deep link opens whatever fold holds its row.
 */
const LABEL: Record<string, string> = Object.fromEntries(BRAINS.map((b) => [b.slug, b.title.split(" — ")[0]!]));
const ORDER = BRAINS.map((b) => b.slug);
const OWNERS = ["claude", "codex", "sequoia"];
type Data = { loops: Loop[]; waiting: number; names: Record<string, string>; today: string };
type Kind = "work" | "broken" | "check";
const deepLink = () => (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("loop") : null);
const titleOf = (l: Loop) => l.title || "(no title)";
// A refusal's real reason is in its hint; an unreachable server has no status, and its message says so.
const saveError = (e: unknown) => (e instanceof ApiError && e.status && e.hint ? `Not saved: ${e.hint}` : (e as { message?: string } | null)?.message ?? "That did not save. Try again.");

export function OpenLoops() {
  const [data, setData] = useState<Data | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [agentWork, setAgentWork] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  // An answer with no list of rows is a failed read too, never an empty board.
  const load = useCallback(() => api.openLoops().then((d) => { if (!Array.isArray(d?.loops)) throw new Error("no rows"); setData(d); setFailed(false); }).catch(() => { setFailed(true); }), []);
  useEffect(() => { void load(); }, [load]);
  // Never loaded: say so and draw nothing else. An empty board would read as "nothing is open".
  if (data === undefined) {
    return failed
      ? <div className="brains" data-testid="open-loops"><p className="brain-summary" data-testid="open-loops-summary">Could not check: open loops did not load. Try again in a minute.</p></div>
      : <Loading />;
  }
  const board = boardOf(data.loops, data.today);
  const counts = boardCounts(board);
  const deepId = deepLink();
  const holds = (rows: Loop[]) => rows.some((l) => l.id === deepId);
  const allWork = [...board.work, ...board.later];
  // ONE count of every agent row this view leaves out (work, later, parked and growth), behind one button.
  const hidden = [...allWork, ...board.parked].filter((l) => !inHerView(l));
  const agentCount = hidden.length;
  const showAgent = agentWork || holds(hidden);
  const seen = (rows: Loop[]) => (showAgent ? rows : rows.filter(inHerView));
  const work = seen(board.work);
  const later = seen(board.later);
  const decide = board.needs.filter((l) => l.section === "decide");
  const mine = board.needs.filter((l) => l.section !== "decide");
  const parkedAll = board.parked.filter((l) => l.section === "parked");
  const parked = seen(parkedAll);
  const growth = seen(board.parked).filter((l) => l.section === "growth");
  // Repairs show in every view, hers included: a row moved back twice, or with no owner that exists.
  const repairs = data.loops.filter((l) => l.status === "open" && (l.repair?.length ?? 0) > 0);
  const closed = [...board.closed].sort((a, b) => (b.closed_at ?? 0) - (a.closed_at ?? 0));
  const friday = fridayOf(data.loops, data.today);
  // The picked project is drawn once, under This Friday, even when it later waits on a step.
  const waiting = board.waiting.filter((l) => l.id !== friday.picked?.id);
  const fridayWords = dayWords(friday.day);
  const projects = board.projects.filter((l) => l.id !== friday.picked?.id);
  // A project waiting on a step is still a project: "none to pick" and "no projects" would both be untrue.
  const held = waiting.filter((l) => rowType(l) === "project");
  const titleById = new Map(data.loops.map((l) => [l.id, titleOf(l)]));
  const pick = (id: string, on: boolean) => api.pickFriday(id, on).then(() => { setPickError(null); return load(); }).catch((e) => setPickError(saveError(e)));
  const row = (kind: Kind) => (l: Loop) => <Row key={l.id} loop={l} kind={kind} data={data} friday={friday.day} onChanged={load} />;
  const parkedCard = (l: Loop) => <Parked key={l.id} loop={l} onChanged={load} />;
  const byBusiness = (rows: Loop[]) => groupLoops(rows, ORDER, data.today).map((g) => (
    <section key={g.key} className="scorecard-business" data-testid={`open-loops-business-${g.key}`}>
      <h3 className="loops-business">{LABEL[g.key] ?? g.key}</h3>
      <div className="brain-cards">{g.rows.map(row("work"))}</div>
    </section>
  ));
  return (
    <div className="brains loops-board" data-testid="open-loops">
      <p className="brain-summary" data-testid="open-loops-summary">
        {failed ? "Could not check: open loops did not load. Try again in a minute. What shows below is from before." : boardWords(counts)}
      </p>

      <h2 className="email-map-business-name">Decide ({counts.needs})</h2>
      {counts.needs === 0 && <p className="brain-hint">Nothing to decide.</p>}
      <div className="brain-cards" data-testid="open-loops-needs">{mine.map(row("work"))}</div>
      {decide.length > 0 && (
        <>
          <h3 className="loops-business">{STATE_LABELS.decide}</h3>
          <p className="brain-hint">Rows nobody could place yet: decide how, then bring one back with a day.</p>
          <div className="brain-cards" data-testid="open-loops-decide">{decide.map(parkedCard)}</div>
        </>
      )}
      {waiting.length > 0 && (
        <details className="brain-expander loops-fold" data-testid="open-loops-waiting" open={holds(waiting) || undefined}>
          <summary>{waiting.length} of yours waiting on earlier steps · Show ▾</summary>
          <div className="brain-cards">{waiting.map((l) => <Row key={l.id} loop={l} kind="work" data={data} friday={friday.day} onChanged={load} after={titleById.get(l.blocked_by ?? "") ?? "an earlier step"} />)}</div>
        </details>
      )}

      <h2 className="email-map-business-name loops-parked-h">This Friday · {fridayWords}</h2>
      {friday.picked ? (
        <div data-testid="open-loops-friday">
          {friday.picked.status === "closed"
            ? <p className="brain-hint">Done: {titleOf(friday.picked)}.</p>
            : (
              <>
                <div className="brain-cards">{row("work")(friday.picked)}</div>
                <button className="done-btn loops-add" onClick={() => void pick(friday.picked!.id, false)}>Unpick</button>
              </>
            )}
        </div>
      ) : friday.choices.length === 0 ? (
        <p className="brain-hint" data-testid="open-loops-friday">
          {held.length === 0
            ? "No projects to pick from yet. Give a row the type Project and it shows here."
            : `Nothing to pick yet: every project is waiting on an earlier step. ${held.map((l) => `${titleOf(l)} is after ${titleById.get(l.blocked_by ?? "") ?? "an earlier step"}`).join("; ")}.`}
        </p>
      ) : (
        <details className="brain-expander loops-fold" data-testid="open-loops-friday" open={data.today === friday.day || undefined}>
          <summary>Pick one ({friday.choices.length}) ▾</summary>
          <div className="brain-cards">
            {friday.choices.map((l) => (
              <div key={l.id} className="brain-card email-map-card" data-testid={`friday-choice-${l.id}`}>
                <span className="email-map-what">{titleOf(l)}</span>
                <div className="t-actions"><button className="done-btn" onClick={() => void pick(l.id, true)}>Pick for {fridayWords}</button></div>
              </div>
            ))}
          </div>
        </details>
      )}
      {pickError && <p className="brain-card-line" role="alert">{pickError}</p>}

      <h2 className="email-map-business-name loops-parked-h">{friday.picked ? "Other projects" : "Projects"} ({projects.length})</h2>
      {projects.length === 0 && <p className="brain-hint">{held.length > 0 ? "None ready: they are waiting on earlier steps." : friday.picked ? "No other projects." : "No projects yet."}</p>}
      <div className="brain-cards" data-testid="open-loops-projects">{projects.map(row("work"))}</div>

      <h2 className="email-map-business-name loops-parked-h">{checksWords(counts)}</h2>
      {board.broken.length > 0 && <div className="brain-cards" data-testid="open-loops-broken">{board.broken.map(row("broken"))}</div>}
      {counts.checks > 0 && (
        <details className="brain-expander loops-fold" data-testid="open-loops-checks" open={CHECK_DAYS.some((d) => holds(board.checks[d])) || undefined}>
          <summary>Still to be proven ({counts.checks}) · Show ▾</summary>
          <p className="brain-hint">A live check closes a pass and marks a fail as failed; a check with no pull request closes with Done.</p>
          {CHECK_DAYS.filter((d) => board.checks[d].length > 0).map((d) => (
            <section key={d} className="scorecard-business" data-testid={`open-loops-checks-${d}`}>
              <h3 className="loops-business">{CHECK_DAY_WORDS[d]} ({board.checks[d].length})</h3>
              <div className="brain-cards">{board.checks[d].map(row("check"))}</div>
            </section>
          ))}
        </details>
      )}

      {adding
        ? <Editor data={data} onDone={() => { setAdding(false); void load(); }} />
        : <button className="done-btn loops-add" onClick={() => setAdding(true)} data-testid="open-loops-add">+ Add a loop</button>}

      {counts.work > 0 && <h2 className="email-map-business-name loops-parked-h">Not sorted yet ({counts.work})</h2>}
      {counts.work > 0 && work.length + later.length === 0 && <p className="brain-hint">Only agents' rows are unsorted.</p>}
      {agentCount > 0 && (
        <button className="done-btn loops-add" onClick={() => setAgentWork(!showAgent)} data-testid="open-loops-agent-toggle">{showAgent ? "Hide agent work" : `Agent work (${agentCount}) · Show`}</button>
      )}
      {counts.work > 0 && (
        <>
          {byBusiness(work)}
          {later.length > 0 && (
            <details className="brain-expander loops-fold" data-testid="open-loops-later" open={holds(later) || undefined}>
              <summary>Later, with a date ({later.length === board.later.length ? later.length : `${later.length} of ${board.later.length}`}) · Show ▾</summary>
              {byBusiness(later)}
            </details>
          )}
        </>
      )}

      {repairs.length > 0 && (
        <details className="brain-expander loops-fold" data-testid="open-loops-repairs">
          <summary>To repair ({repairs.length}) · Show ▾</summary>
          <p className="brain-hint">Each was moved back twice or has no owner that exists. Split it, unblock it, give it an owner or close it.</p>
          <ul className="schedule-list">{repairs.map((l) => <li key={l.id}>{titleOf(l)} ({ownerWords(l.owner, data.names)}): {l.repair!.join("; ")}.</li>)}</ul>
        </details>
      )}

      <h2 className="email-map-business-name loops-parked-h">Parked ideas</h2>
      <p className="brain-hint">No dates and no chasing. Bring one back when you want it.</p>
      {parked.length === 0 ? <p className="brain-hint">{parkedAll.length > 0 ? "Only agents' rows are parked." : "Nothing parked."}</p> : (
        <div className="brain-cards" data-testid="open-loops-parked">{parked.map(parkedCard)}</div>
      )}

      {growth.length > 0 && (
        <details className="brain-expander loops-fold" data-testid="open-loops-growth" open={holds(growth) || undefined}>
          <summary>{GROWTH_LABEL} ({growth.length}) · Show ▾</summary>
          <p className="brain-hint">Every growth row, in one place. Noelle is paused; nothing here is dated or chased until you plan her purview and turn her on.</p>
          <div className="brain-cards">{growth.map(parkedCard)}</div>
        </details>
      )}

      {closed.length > 0 && (
        <details className="brain-expander loops-fold">
          <summary>Closed in the last 30 days ({closed.length}) · Show ▾</summary>
          <ul className="schedule-list">{closed.map((l) => <li key={l.id}>{titleOf(l)}: {l.closed_reason}</li>)}</ul>
        </details>
      )}
      <p className="brain-hint">A loop closes on the real outcome (live, selling, in store), then it moves to the Scorecard.</p>
    </div>
  );
}

/** The finish line and what was last seen: either may hold a shell command, so both are folded. */
function HowChecked({ loop }: { loop: Loop }) {
  return (
    <details className="loops-how" data-testid="open-loop-how">
      <summary>How it is checked ▾</summary>
      <p className="brain-card-line">{loop.finish_line}</p>
      {loop.next_step && <p className="brain-card-line">Last note: {loop.next_step}</p>}
    </details>
  );
}

function ProofLink({ pr }: { pr: string }) {
  const m = /^([^/]+\/[^#]+)#(\d+)$/.exec(pr);
  return m ? <a className="t-link" href={`https://github.com/${m[1]}/pull/${m[2]}`} target="_blank" rel="noreferrer">{pr}</a> : <>{pr}</>;
}

function Row({ loop, kind, data, friday, onChanged, after }: { loop: Loop; kind: Kind; data: Data; friday: string; onChanged: () => void; after?: string }) {
  const [mode, setMode] = useState<"view" | "edit" | "done">("view");
  const [why, setWhy] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const late = isOverdue(loop, data.today);
  const deep = deepLink() === loop.id;
  useEffect(() => { if (deep) document.getElementById(`loop-${loop.id}`)?.scrollIntoView({ block: "center" }); }, [deep, loop.id]);
  const act = (p: Promise<unknown>) => p.then(() => { setMode("view"); onChanged(); }).catch((e) => setErr(saveError(e)));
  if (mode === "edit") return <Editor data={data} loop={loop} onDone={() => { setMode("view"); onChanged(); }} />;
  const due = late && loop.due_date ? ` · was due ${dayWords(loop.due_date)}` : loop.next_date ? ` · by ${dayWords(loop.next_date)}` : " · no date yet";
  return (
    <div className={`brain-card email-map-card${deep ? " loops-focus" : ""}`} id={`loop-${loop.id}`} data-testid={`${kind === "check" ? "check" : "open"}-loop-${loop.id}`}>
      <span className="email-map-what">{titleOf(loop)}</span>
      {after && <span className="brain-card-line">Waiting: after {after}.</span>}
      {kind === "check" && <span className={checkDay(loop, data.today) === "late" ? "loops-nudge" : "brain-card-line"}>{checkWords(loop, data.today)}</span>}
      {kind === "broken" && <span className="loops-nudge">{loop.check_result === "failed" ? "The last check failed." : "FAILED: 3 or more days past its day."}</span>}
      {kind === "work" && late && <span className="loops-nudge">Did this happen? It was due {dayWords(loop.due_date)}.</span>}
      {kind === "work" && loop.check_result === "failed" && <span className="loops-nudge">The last check failed.</span>}
      {rowType(loop) === "project" && loop.friday_pick && loop.friday_pick < friday && <span className="brain-card-line">Had {dayWords(loop.friday_pick)}.</span>}
      {(loop.repair?.length ?? 0) > 0 && <span className="loops-nudge" data-testid="open-loop-repair">To repair: {loop.repair!.join("; ")}.</span>}
      {kind !== "work" || loop.proof_pr ? <HowChecked loop={loop} /> : (
        <>
          <span className="brain-card-line">Finish line: {loop.finish_line}</span>
          {loop.next_step && <span className="brain-card-line">Next: {loop.next_step}</span>}
        </>
      )}
      <span className="email-map-runs">{ownerWords(loop.owner, data.names)}{kind !== "check" ? due : loop.proof_pr ? <> · <ProofLink pr={loop.proof_pr} /></> : null}</span>
      {mode === "done" ? (
        <div className="loops-confirm">
          <label className="field"><span>What's the real outcome?</span>
            <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Live in both stores and selling" autoFocus />
          </label>
          <div className="t-actions">
            <button className="done-btn send-btn" disabled={!why.trim()} onClick={() => act(api.closeOpenLoop(loop.id, why.trim()))}>✓ Close it</button>
            <button className="done-btn" onClick={() => setMode("view")}>Keep it open</button>
          </div>
        </div>
      ) : (
        <div className="t-actions loops-actions">
          <button className="done-btn" onClick={() => setMode("edit")}>Edit ✎</button>
          <button className="done-btn" onClick={() => setMode("done")}>✓ Done</button>
          {kind === "check"
            ? <button className="done-btn loops-quiet" onClick={() => act(api.updateOpenLoop(loop.id, { section: "not_finished", check_result: "failed" }))}>↑ Bring back as not working</button>
            : <button className="done-btn loops-quiet" onClick={() => act(api.updateOpenLoop(loop.id, { section: "parked" }))}>Move to parked</button>}
        </div>
      )}
      {err && <span className="brain-card-line" role="alert">{err}</span>}
    </div>
  );
}

function Parked({ loop, onChanged }: { loop: Loop; onChanged: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="brain-card email-map-card" data-testid={`parked-loop-${loop.id}`}>
      <span className="email-map-what">{titleOf(loop)}</span>
      {loop.proof_pr ? <HowChecked loop={loop} /> : (
        <>
          <span className="brain-card-line">{loop.finish_line}</span>
          {loop.next_step && <span className="brain-card-line">When it comes back: {loop.next_step}</span>}
        </>
      )}
      <div className="t-actions">
        <button className="done-btn" onClick={() => api.updateOpenLoop(loop.id, { state: "open" }).then(onChanged).catch((e) => setErr(saveError(e)))}>↑ Bring back</button>
      </div>
      {err && <span className="brain-card-line">{err}</span>}
    </div>
  );
}

function Editor({ data, loop, onDone }: { data: Data; loop?: Loop; onDone: () => void }) {
  const [f, setF] = useState({
    title: loop?.title ?? "", finish_line: loop?.finish_line ?? "", next_step: loop?.next_step ?? "",
    // A row added here is a decision unless she says otherwise.
    owner: loop?.owner ?? HER, next_date: loop?.next_date ?? "", business: loop?.business ?? "personal",
  });
  // An older row marked "only waiting to be checked" reads as Check until she changes it.
  const shownType: RowType | "" = !loop ? "decide" : rowType(loop) ?? (isCheckFlag(loop) && loop.owner !== HER ? "check" : "");
  const [picked, setPicked] = useState<RowType | "">(shownType);
  // Type follows Who, so the form never holds a pair the server refuses: Decide and Project are hers, a Check never is.
  const type: RowType | "" = f.owner === HER ? (picked === "check" ? "decide" : picked) : (isHerType(picked || null) ? "" : picked);
  const typeChosen = (t: RowType | "") => {
    setPicked(t);
    if (isHerType(t || null)) setF((now) => ({ ...now, owner: HER }));
    else if (t === "check") setF((now) => ({ ...now, owner: now.owner === HER ? "claude" : now.owner }));
  };
  const [longBuild, setLongBuild] = useState(isLongBuild(loop));
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const owners = [...OWNERS, ...Object.keys(data.names)];
  const save = () => {
    // An untouched next step is not sent: it may carry a check's stamp, and the server keeps what it holds.
    const { next_step, ...rest } = f;
    const body = { ...rest, ...(loop && next_step === (loop.next_step ?? "") ? {} : { next_step: next_step || null }), next_date: f.next_date || null, long_build: longBuild, ...(loop && type === shownType ? {} : { row_type: type || null }) };
    (loop ? api.updateOpenLoop(loop.id, body) : api.createOpenLoop(body)).then(onDone).catch((e) => setErr(saveError(e)));
  };
  return (
    <div className="brain-card email-map-card" data-testid="open-loop-editor">
      <label className="field"><span>What it is</span><input value={f.title} onChange={set("title")} /></label>
      <label className="field"><span>Finish line (the real outcome)</span><input value={f.finish_line} onChange={set("finish_line")} placeholder="Live, selling, in store" /></label>
      <label className="field"><span>Next step</span><input value={f.next_step} onChange={set("next_step")} /></label>
      <label className="field"><span>Type</span>
        <select value={type} onChange={(e) => typeChosen(e.target.value as RowType | "")} data-testid="open-loop-type">
          <option value="">Not sorted yet</option>
          {ROW_TYPES.map((t) => <option key={t} value={t}>{ROW_TYPE_LABELS[t]}</option>)}
        </select>
      </label>
      <label className="field"><span>Who</span>
        <select data-testid="open-loop-who" value={f.owner} onChange={set("owner")}>{owners.map((o) => <option key={o} value={o}>{ownerWords(o, data.names)}</option>)}</select>
      </label>
      <label className="field"><span>Next date</span><input type="date" value={f.next_date} onChange={set("next_date")} /></label>
      <label className="field"><span>Business</span>
        <select value={f.business} onChange={set("business")}>{ORDER.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}</select>
      </label>
      <label className="field loops-long"><input type="checkbox" checked={longBuild} onChange={(e) => setLongBuild(e.target.checked)} data-testid="open-loop-long-build" />
        <span>Long build (a store build, a release, a device check): stays in your view whoever owns it</span></label>
      <div className="t-actions">
        <button className="done-btn send-btn" onClick={save} disabled={!f.title.trim() || !f.finish_line.trim()}>Save</button>
        <button className="done-btn" onClick={onDone}>Cancel</button>
      </div>
      {err && <span className="brain-card-line" role="alert">{err}</span>}
    </div>
  );
}
