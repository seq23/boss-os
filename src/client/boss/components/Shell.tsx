import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * THE NAV MEASURES ITSELF, AND THE PAGE READS THE MEASUREMENT.
 *
 * THE DEFECT. `.shell` reserved `--tab-h` (64px) of bottom padding for a nav declared
 * `grid-template-columns: repeat(5, 1fr)` and handed TEN tabs (nine since the People tab was scrapped). Ten items across five columns is
 * two rows, so the nav was ~128px tall and the page reserved half of it: the last 64px of every
 * scrollable screen sat underneath it, permanently. Visible on Capital ("Nothing in the pipeline"
 * cut in half), on Vault (the seventh snapshot row), on Spirit and on Team.
 *
 * WHY MEASURE RATHER THAN WRITE `calc(var(--tab-h) * 2)`. Two is the answer for ten tabs at this
 * width with this font. It is the wrong answer the moment a tab is added, the label wraps, the
 * reader has a larger text size set, or the safe-area inset changes on rotation - and it would be
 * wrong silently, in exactly the way the original 64px was wrong silently. A measurement cannot
 * drift out of agreement with the thing it measures.
 *
 * The observer writes `--nav-h` onto the shell. The static default below is a floor for the first
 * paint and for anyone running without JS layout effects; it is deliberately the two-row value, so
 * the failure mode of the fallback is a little too much space rather than a hidden row.
 */
function useMeasuredNav() {
  const navRef = useRef<HTMLElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const shell = shellRef.current;
    if (!nav || !shell) return;

    const apply = () => shell.style.setProperty("--nav-h", `${nav.offsetHeight}px`);
    apply();

    // ResizeObserver rather than a resize listener: the nav can change height without the window
    // doing so - a font finishing loading, a text-size preference, a tab label wrapping.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(apply);
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);

  return { navRef, shellRef };
}

/**
 * How far down the page the reader is, and whether there is anything left.
 *
 * Drives two things and adds no chrome for either: the rail doubles as a reading gauge, and the
 * scrim above the nav retracts once there is nothing more to see. Both answer "is something
 * hidden down there?" - which, given the defect above, this interface owed the reader an answer to.
 */
function useReadingPosition() {
  const [progress, setProgress] = useState(0);
  const [scrollable, setScrollable] = useState(false);
  const [atEnd, setAtEnd] = useState(true);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      // A page shorter than the viewport is not "0% read", it is "all of it". Reporting 0 there
      // would leave the gauge showing an empty rail on a page with nothing missing.
      if (max <= 1) {
        setScrollable(false);
        setProgress(1);
        setAtEnd(true);
        return;
      }
      const y = doc.scrollTop;
      setScrollable(true);
      setProgress(Math.min(1, Math.max(0, y / max)));
      // A couple of pixels of slack: sub-pixel layout and elastic scrolling both mean the exact
      // equality never quite lands, which would leave the end-mark forever one pixel away.
      setAtEnd(max - y <= 2);
    };

    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    // Content arriving after load changes the answer, and this app renders almost everything after
    // a fetch, so the first measurement is nearly always the wrong one on its own.
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onScroll);
    observer?.observe(document.body);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      observer?.disconnect();
    };
  }, []);

  return { progress, scrollable, atEnd };
}

export type TabId = "world" | "today" | "inbox" | "capital" | "spirit" | "team" | "agents" | "brains" | "repos" | "domains" | "sites" | "accounts" | "aikeys" | "emails" | "social" | "schedule" | "where" | "scorecard" | "growth" | "loops" | "decided" | "updates" | "validators" | "memory" | "trading" | "vault" | "systems" | "succession";

const ICONS: Record<TabId, ReactNode> = {
  world: <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />,
  today: <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3.5 2" />,
  inbox: <path d="M3 13h5l1.5 3h5L16 13h5M3 13l3-8h12l3 8v6H3z" />,
  capital: <path d="M4 20V10M10 20V5M16 20v-7M22 20V8M3 20h18" />,
  spirit: <path d="M17 3a9 9 0 11-9 15.9A9 9 0 0017 3zM19.5 14l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" />,
  team: <path d="M8 11a3 3 0 100-6 3 3 0 000 6zM3 20a5 5 0 0110 0M16 12a3 3 0 100-6M15 20a5 5 0 016-4" />,
  agents: <path d="M8 11a3 3 0 100-6 3 3 0 000 6zM3 20a5 5 0 0110 0M15 14l2 2 4-4" />,
  brains: <path d="M9 4a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 002 5 3 3 0 006 1V5a3 3 0 00-3-1zM15 4a3 3 0 013 3 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-6 1" />,
  repos: <path d="M4 4h7l2 2h7v14H4zM4 9h16" />,
  domains: <path d="M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />,
  sites: <path d="M3 5h18v14H3zM3 9h18M7 7h.01M10 7h.01" />,
  accounts: <path d="M8 11a4 4 0 118 0 4 4 0 01-8 0zM14 14l6 6M17 17l2-2" />,
  aikeys: <path d="M7 14a4 4 0 100-8 4 4 0 000 8zM10.5 11.5L20 21M16 17l2-2M18 19l2-2M15 3l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" />,
  emails: <path d="M3 6h18v12H3zM3 6l9 7 9-7" />,
  social: <path d="M6 9a3 3 0 100-6 3 3 0 000 6zM18 21a3 3 0 100-6 3 3 0 000 6zM18 9a3 3 0 100-6 3 3 0 000 6zM8.6 7.5l6.8 3.5M8.6 4.5l6.8-1M15.5 16.5L8.6 9" />,
  schedule: <path d="M4 5h16v15H4zM4 10h16M9 3v4M15 3v4" />,
  where: <path d="M12 21s-7-6.5-7-12a7 7 0 0114 0c0 5.5-7 12-7 12zM12 11.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />,
  scorecard: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  growth: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  loops: <path d="M4 6h11M4 12h11M4 18h7M18 5l2 2 3-3" />,
  decided: <path d="M12 3l2.5 5 5.5.8-4 3.9.9 5.5L12 15.6 7.1 18.2l.9-5.5-4-3.9 5.5-.8zM4 21h16" />,
  updates: <path d="M6 9a6 6 0 0112 0c0 6 2 7 2 7H4s2-1 2-7zM10 20a2 2 0 004 0" />,
  validators: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5" />,
  memory: <path d="M12 4v16M12 7a3 3 0 013-3h4v13h-4a3 3 0 00-3 3M12 7a3 3 0 00-3-3H5v13h4a3 3 0 013 3" />,
  trading: <path d="M3 17l5-6 4 3 5-8M21 6h-4M21 6v4" />,
  vault: <path d="M4 4h16v16H4zM12 9a3 3 0 100 6 3 3 0 000-6zM12 15v3" />,
  succession: <path d="M6 3h11a2 2 0 012 2v16H8a2 2 0 01-2-2zM6 19a2 2 0 012-2h11M10 8h6M10 12h4" />,
  systems: <path d="M12 15a3 3 0 100-6 3 3 0 000 6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" />,
};

/** World is the first screen, and so the first tab (her words 21 Dec 2026); Today is the second. */
const LABELS: Record<TabId, string> = {
  world: "World", today: "Today", inbox: "Inbox", capital: "Capital",
  spirit: "Spirit", team: "Team", agents: "Agents", brains: "Brains", repos: "Repos", domains: "Domains", sites: "Sites", accounts: "Accounts", aikeys: "AI keys", emails: "Email Map", social: "Social Map", schedule: "On and off", where: "Where things live", scorecard: "Scorecard", growth: "Growth", loops: "Open Loops", decided: "Decided for you", updates: "Updates", validators: "Validators", memory: "Memory", trading: "Trading", vault: "Vault",
  systems: "Systems", succession: "Succession Book",
};

/*
 * FIVE TABS AND "☰ MORE" (owner approved the new Today, 31 Oct 2026). Nine tabs in two rows took
 * ~250 of the phone's 844px. World (21 Dec 2026), Today, Inbox, Capital and Spirit stay one tap away; Team, Brains, Email Map (31 Oct 2026), Social Map (8 Nov 2026), Repos, Domains, Sites and Accounts (8 Nov 2026, read in that order), Schedule (1 Nov 2026), Validators (1 Nov 2026), Memory,
 * Trading, Vault, Systems and Settings are in "☰ More", two taps away (grouped 5 Dec 2026, below).
 */
export const PRIMARY_TABS: readonly TabId[] = ["world", "today", "inbox", "capital", "spirit"];
/*
 * ☰ MORE IN FOUR GROUPS (her yes to the layout, 5 Dec 2026; hostile review item 11). It opens on the
 * team's faces (each opens that teammate's page), then Growth and Team first, so Growth and any
 * teammate are two taps from Today. Memory (empty) and Trading (paper only) are folded into Systems,
 * which links to both; their addresses (/?tab=memory, /?tab=trading) still open them.
 */
export const MORE_GROUPS: readonly { label: string; tabs: readonly TabId[] }[] = [
  { label: "People & growth", tabs: ["growth", "team", "agents", "decided", "updates", "loops"] },
  { label: "Maps", tabs: ["brains", "repos", "domains", "sites", "accounts", "aikeys", "emails", "social", "schedule", "where"] },
  { label: "Health", tabs: ["scorecard", "validators", "systems", "vault"] },
  { label: "Rarely", tabs: ["succession"] },
];
/** Reached from Systems, not tiled in More. */
export const IN_SYSTEMS: readonly TabId[] = ["memory", "trading"];
export const MORE_TABS: readonly TabId[] = [...MORE_GROUPS.flatMap((g) => g.tabs), ...IN_SYSTEMS];

export function Shell({
  tab, onTab, title, lane, pending, onSettings, settingsOpen, offline, waiting, onBack, children,
  needsYou = 0, onTellSimone, sheet = null, backLabel = "← Back to World", moreTop,
}: {
  /** The one Back's words: "← Back to World", or "← Back to Your team" on a teammate's page. */
  backLabel?: string;
  /** Drawn at the top of ☰ More (the team's faces); `close` shuts the panel. */
  moreTop?: (close: () => void) => ReactNode;
  /** Today's one "needs you" count (/practice/list), on the Today tab. */
  needsYou?: number;
  /** The "✎ Tell Simone" button, on every tab. */
  onTellSimone?: () => void;
  /** An overlay sheet (Tell Simone, a coach talk) drawn above the page. */
  sheet?: ReactNode;
  tab: TabId;
  onTab: (t: TabId) => void;
  title: string;
  lane: "ops" | "trading";
  pending: number;
  onSettings: () => void;
  settingsOpen: boolean;
  /** The browser says there is no connection. */
  offline?: boolean;
  /** Captures written offline and not yet sent. */
  waiting?: number;
  /** Make it calm (Builder U): "← Back to World" on every screen that is not World. */
  onBack?: () => void;
  children: ReactNode;
}) {
  const { navRef, shellRef } = useMeasuredNav();
  const [moreOpen, setMoreOpen] = useState(false);
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [tab, title]);
  const { progress, scrollable, atEnd } = useReadingPosition();

  return (
    <div
      className="shell"
      ref={shellRef}
      data-scrollable={scrollable ? "yes" : "no"}
      data-at-end={atEnd ? "yes" : "no"}
      style={{
        ["--lane" as string]: lane === "trading" ? "var(--lane-trading)" : "var(--lane-ops)",
        ["--read" as string]: String(progress),
      }}
    >
      {/*
        * The lane rail, doing a second job.
        *
        * The stripe down the left edge is already the one element that is always on screen and
        * always means something - gold for operations, plum for trading. Giving it a brighter
        * travelling segment turns it into a reading gauge without adding a scrollbar, a widget or
        * a percentage anywhere. It is the only ornament in this interface that earns its place by
        * answering a question the reader actually has.
        *
        * aria-hidden: it is a restatement of scroll position, which assistive technology already
        * conveys properly. Announcing it again would be noise.
        */}
      <div className="railgauge" aria-hidden="true" />
      <header className="topbar">
        <h1>{title}</h1>
        {onTellSimone && !settingsOpen && !sheet && !moreOpen && (
          <button className="fab" onClick={onTellSimone} data-testid="tell-simone-fab">✎ Tell Simone</button>
        )}
        {settingsOpen && (
          <button className="lane-chip" onClick={onSettings} aria-pressed="true" aria-label="Close settings">✕ Close</button>
        )}
      </header>

      {/*
        * Batch 7 requires the offline and sync state to be VISIBLE. Silence here is the failure
        * mode: a person who cannot tell "saved" from "kept" either stops trusting the app or
        * writes the same thing twice. It says nothing at all when there is nothing to say.
        */}
      {(offline || (waiting ?? 0) > 0) && (
        <div className="syncbar" role="status">
          {offline ? "Offline" : "Back online"}
          {(waiting ?? 0) > 0 && (
            <span className="syncbar-count">
              {waiting} waiting to send
            </span>
          )}
        </div>
      )}

      <main className="page">
        {onBack && (
          <div className="page-back">
            <button className="btn btn-small" onClick={onBack} data-testid="back-to-today">{backLabel}</button>
          </div>
        )}
        {children}
        {/*
          * The page says it has finished, rather than just stopping.
          *
          * With the nav overlapping content, "the end" and "cut off" looked identical, which is
          * what made the defect survive - you could not tell a short page from a clipped one.
          *
          * ALWAYS RENDERED, HIDDEN BY CSS. Rendering it conditionally froze the renderer, and the
          * loop is worth writing down because it is easy to rebuild: the mark is ~41px tall, so
          * mounting it makes the page taller, which can flip `scrollable` from false to true;
          * ResizeObserver reports the height change, the mark unmounts, the page shrinks, and the
          * two states oscillate inside the observer callback forever. Keeping it in the layout at
          * all times means no state this component holds can change the document's height, which
          * is what breaks the cycle at the source rather than damping it with a threshold.
          */}
        <div className="page-end" aria-hidden="true" />
      </main>

      {/*
        * A scrim, not a wall. Content dissolves into the page edge instead of being guillotined by
        * the nav's top border, and it retracts at the bottom so the last row is never left looking
        * like there is something beyond it.
        */}
      <div className="page-scrim" aria-hidden="true" />

      {sheet}

      <nav className="tabs" aria-label="Sections" ref={navRef}>
        {moreOpen && (
          <div className="more-panel" data-testid="more-panel">
            {moreTop?.(() => setMoreOpen(false))}
            {MORE_GROUPS.map((g) => (
              <section key={g.label} className="more-group" aria-label={g.label}>
                <p className="more-group-label">{g.label}</p>
                <div className="more-grid">
                  {g.tabs.map((id) => (
                    <button key={id} className="more-item" aria-current={tab === id ? "page" : undefined} onClick={() => { setMoreOpen(false); onTab(id); }}>
                      {LABELS[id]}
                    </button>
                  ))}
                  {g.label === "Rarely" && (
                    <button className="more-item" aria-label="Open settings" aria-current={settingsOpen ? "page" : undefined} onClick={() => { setMoreOpen(false); onSettings(); }}>Settings</button>
                  )}
                </div>
              </section>
            ))}
          </div>
        )}
        {PRIMARY_TABS.map((id) => (
          <button
            key={id}
            className="tab"
            aria-current={tab === id ? "page" : undefined}
            onClick={() => { setMoreOpen(false); onTab(id); }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
                 strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {ICONS[id]}
            </svg>
            {id === "inbox" && pending > 0 && <span className="tab-badge">{pending}</span>}
            {id === "today" && needsYou > 0 && <span className="tab-badge" data-testid="today-badge">{needsYou}</span>}
            {LABELS[id]}
          </button>
        ))}
        <button
          className="tab"
          aria-current={MORE_TABS.includes(tab) ? "page" : undefined}
          aria-expanded={moreOpen}
          aria-label="☰ More"
          onClick={() => setMoreOpen((v) => !v)}
        >
          <span className="tab-more-icon" aria-hidden="true">☰</span>
          More
        </button>
      </nav>
    </div>
  );
}

export function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {hint}
    </div>
  );
}

export function Loading() {
  return <>{[0, 1, 2].map((i) => <div className="skel" key={i} />)}</>;
}
