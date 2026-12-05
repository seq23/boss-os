import { useEffect, useRef, useState } from "react";
import type { GrowthCard } from "@shared/boss/growth/cards.mjs";
import { FOCUS, PLAY_STATUSES, type Play } from "@shared/boss/growth/roster.mjs";
import { api } from "../api";
import { Loading } from "./Shell";
import { go } from "../nav";

/**
 * THE PLAYS (5 Dec 2026, her ask: "where is the work flow ... what she will adj once data is in"). Each business's
 * `- plays:` lines, read from its brain by roster.mjs parsePlays and served on the Growth cards
 * (GET /api/boss/growth/playbooks): there is no second copy. Two places show them:
 *   - PlaysTable, on each business's Growth card;
 *   - AllPlays, on Noelle's page (Team → Noelle, /?tab=team&agent=emp_growth), at its top: every business's plays in one table, filtered by status
 *     and business, grouped by business with the 3 focus bets first, each group linking to its Growth card.
 * On a phone the table becomes one card per play (`phone-cards`), each cell named.
 */

/** Noelle's page on the Team tab, scrolled to All plays. */
export const allPlaysHref = "/?tab=team&agent=emp_growth#all-plays";
/** The Growth page. */
export const growthHref = "/?tab=growth";
/** A business's card on the Growth page. */
export const growthCardHref = (key: string) => `/?tab=growth&business=${encodeURIComponent(key)}`;

const STATUS_WORD: Record<string, string> = { live: "Live", next: "Next", testing: "Testing", paused: "Paused" };

export function PlaysTable({ plays, business }: { plays: Play[]; business?: string }) {
  return (
    <table className="brain-table phone-cards plays-table" data-testid={business ? `plays-${business}` : undefined}>
      <thead><tr><th>Channel</th><th>Series</th><th>Cadence</th><th>Status</th></tr></thead>
      <tbody>
        {plays.map((p, i) => (
          <tr key={i} data-testid="play-row" data-status={p.status}>
            <td data-label="Channel">{p.channel}</td>
            <td data-label="Series">{p.series}
              <span className="row-sub plays-sub">Made by {p.madeBy} · judged on {p.judgedOn}</span></td>
            <td data-label="Cadence">{p.cadence}</td>
            <td data-label="Status"><span className={`pill plays-status plays-${p.status}`}>{STATUS_WORD[p.status]}</span>{p.statusNote ? <span className="row-sub"> {p.statusNote}</span> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Focus bets first, then the map's order. */
export function playGroups(cards: GrowthCard[], status: string, business: string) {
  const rank = (k: string) => (FOCUS.includes(k) ? FOCUS.indexOf(k) : FOCUS.length);
  return cards
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.plays?.length && (business === "all" || c.key === business))
    .sort((a, b) => rank(a.c.key) - rank(b.c.key) || a.i - b.i)
    .map(({ c }) => ({ key: c.key, label: c.label, focus: FOCUS.includes(c.key), plays: c.plays.filter((p) => status === "all" || p.status === status) }))
    .filter((g) => g.plays.length);
}

type Data = Awaited<ReturnType<typeof api.growthPlaybooks>>;

const dayOf = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "America/Chicago", day: "numeric", month: "short", year: "numeric" });

/** The header line: Noelle's newest plays edit and its reason, from the brains' revision log. */
export function lastEditLine(e: Data["lastPlaysEdit"]) {
  if (e === "unread") return "Last change by Noelle: not read (the edit log could not be read).";
  if (!e) return "Noelle has not changed any plays yet.";
  return `Last changed by Noelle: ${dayOf(e.at)}, ${e.business}: ${e.why}`;
}

export function AllPlays({ initial }: { initial?: Data }) {
  const [data, setData] = useState<Data | null | undefined>(initial);
  const [status, setStatus] = useState("all");
  const [business, setBusiness] = useState("all");
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (!initial) api.growthPlaybooks().then(setData).catch(() => setData(null)); }, [initial]);
  useEffect(() => { if (data && typeof window !== "undefined" && window.location.hash === "#all-plays") ref.current?.scrollIntoView(); }, [data]);
  const head = <p className="eyebrow" style={{ marginTop: 18 }}>All plays: what runs where, how often, judged on what</p>;
  if (data === undefined) return <section id="all-plays" ref={ref}>{head}<Loading /></section>;
  if (data === null) return <section id="all-plays" ref={ref}>{head}<p className="brain-hint brain-warn">The plays did not load. Try again in a minute.</p></section>;
  const withPlays = data.cards.filter((c) => c.plays?.length);
  const groups = playGroups(data.cards, status, business);
  const count = withPlays.reduce((n, c) => n + c.plays.length, 0);
  const without = data.cards.filter((c) => c.playbook && !c.plays?.length && !c.held).map((c) => c.label);
  const broken = data.cards.filter((c) => c.playProblems?.length);
  return (
    <section id="all-plays" ref={ref} className="panel" data-testid="all-plays" aria-label="All plays">
      <p className="row-title" style={{ marginTop: 0 }}>All plays</p>
      <p className="row-sub" data-testid="all-plays-summary">{count} {count === 1 ? "play" : "plays"} across {withPlays.length} {withPlays.length === 1 ? "business" : "businesses"}. Noelle changes them as the numbers come in.</p>
      <p className="row-sub" data-testid="all-plays-last-edit">{lastEditLine(data.lastPlaysEdit)}</p>
      {broken.map((c) => <p key={c.key} className="brain-hint brain-warn">{c.label}: {c.playProblems.length} play {c.playProblems.length === 1 ? "line does" : "lines do"} not read ({c.playProblems[0]}).</p>)}
      {count ? (
        <div className="plays-filters">
          <div className="seg" role="group" aria-label="Status">
            {["all", ...PLAY_STATUSES].map((s) => (
              <button key={s} type="button" className="seg-btn" aria-pressed={status === s} data-testid={`plays-status-${s}`} onClick={() => setStatus(s)}>{s === "all" ? "All" : STATUS_WORD[s]}</button>
            ))}
          </div>
          <label className="field plays-business"><span>Business</span>
            <select value={business} data-testid="plays-business" onChange={(e) => setBusiness(e.target.value)}>
              <option value="all">Every business</option>
              {withPlays.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
        </div>
      ) : null}
      {count && !groups.length ? <p className="brain-hint" data-testid="plays-none-match">No {status === "all" ? "" : `${(STATUS_WORD[status] ?? status).toLowerCase()} `}plays{business === "all" ? "" : ` for ${withPlays.find((c) => c.key === business)?.label ?? business}`}.</p> : null}
      {groups.map((g) => (
        <div key={g.key} className="plays-group" data-testid={`plays-group-${g.key}`}>
          <h3 className="growth-when">
            <a href={growthCardHref(g.key)} onClick={(ev) => { ev.preventDefault(); go(growthCardHref(g.key)); }}>{g.label} ›</a>
            {g.focus ? <span className="pill">Focus</span> : null}
          </h3>
          <PlaysTable plays={g.plays} business={g.key} />
        </div>
      ))}
      {without.length ? <p className="brain-hint" data-testid="plays-without">No plays written yet: {without.join(", ")}.</p> : null}
    </section>
  );
}
