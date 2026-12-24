import { useState } from "react";
import { api, type PagesTapped } from "../api";
import type { PageRow, PageState } from "@shared/boss/switches/pages.mjs";
import { holderName } from "@shared/boss/switches/flip.mjs";

/**
 * NEW PAGES, BY SITE (B6, 24 Dec 2026): one place to pause what adds pages to each of her sites. PAUSED is said
 * only when every job on the site's list was read back as off; until then it says PAUSING.
 */
const WORD: Record<PageState, string> = { paused: "PAUSED", pausing: "PAUSING", off: "OFF", on: "ON", unchecked: "NOT CHECKED", cannot: "NO SWITCH" };
const TONE: Record<PageState, "on" | "off" | "unknown"> = { paused: "off", pausing: "unknown", off: "off", on: "on", unchecked: "unknown", cannot: "unknown" };
const SAYS: Record<PageState, string> = {
  paused: "Every job that adds pages here was read back as off.",
  pausing: "Asked, and not yet read back as off. It may still add pages.",
  off: "The jobs that add pages here are off.",
  on: "A job that adds pages here is switched on.",
  unchecked: "The job's state on GitHub could not be read.",
  cannot: "",
};

function Site({ site, reload }: { site: PageRow; reload?: () => void }) {
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [said, setSaid] = useState<string | null>(null);
  const tap = (on: boolean) => {
    setStep("busy");
    setSaid(null);
    (on ? api.pagesOn(site.domain) : api.pagesOff(site.domain))
      .then((r: PagesTapped) => setSaid([on && r.still_held_by.length ? `Still held off by ${r.still_held_by.join(", ")}.` : null, r.engine].filter(Boolean).join(" ") || null))
      .catch(() => setSaid("Could not change it. Nothing was switched; check the state above."))
      .finally(() => { setStep("idle"); reload?.(); });
  };
  const holds = site.heldBy.map(holderName);
  return (
    <li className="onoff-item" data-testid="pagepause-site" data-site={site.domain}>
      <span className="onoff-head"><span className="onoff-name">{site.domain}</span><span className={`onoff-state onoff-${TONE[site.state]}`} data-testid="pagepause-state">{WORD[site.state]}</span></span>
      <span className="brain-card-line">{site.state === "cannot" ? site.why : SAYS[site.state]}</span>
      {site.makers.length ? <span className="brain-card-line">{site.makers.map((m) => `${m.what}: ${m.own ? "off in its own settings" : m.state === "unread" ? "not checked" : m.state}`).join(" · ")}</span> : null}
      {site.note ? <span className="brain-card-line">{site.note}</span> : null}
      {site.with.length ? <span className="brain-card-line">Shares a job with {site.with.join(", ")}.</span> : null}
      {holds.length ? <span className="brain-card-line">Also held off by {holds.join(", ")}.</span> : null}
      {said ? <span className="brain-card-line" role="status">{said}</span> : null}
      {step === "confirm" ? (
        <span className="onoff-confirm">
          <span className="brain-card-line" role="status" data-testid="pagepause-confirm">{site.confirm}</span>
          <span className="onoff-tabs">
            <button type="button" className="btn onoff-flip-btn" data-testid="pagepause-yes" onClick={() => tap(false)}>Yes, pause</button>
            <button type="button" className="btn onoff-flip-btn" onClick={() => setStep("idle")}>Keep them on</button>
          </span>
        </span>
      ) : site.state === "cannot" ? null : (
        <span className="onoff-tabs">
          {site.pausable ? <button type="button" className="btn onoff-flip-btn" data-testid="pagepause-off" disabled={step === "busy"} onClick={() => setStep("confirm")}>Pause new pages</button> : null}
          {site.resumable ? <button type="button" className="btn onoff-flip-btn" data-testid="pagepause-on" disabled={step === "busy"} onClick={() => tap(true)}>Resume</button> : null}
        </span>
      )}
    </li>
  );
}

export function PagePause({ sites, reload }: { sites: PageRow[]; reload?: () => void }) {
  const stopped = sites.filter((s) => s.state === "paused" || s.state === "off").length;
  const open = sites.filter((s) => s.state === "pausing" || s.state === "unchecked").length;
  return (
    <details className="brain-expander onoff-card" data-testid="pagepause">
      <summary>
        <span className="onoff-head"><span className="onoff-name">New pages, by site</span></span>
        <span className="email-map-count">{sites.length} sites · {stopped} stopped{open ? ` · ${open} not confirmed` : ""}</span>
      </summary>
      <p className="brain-hint">Pausing switches off every job that adds pages to the site. Pages already live stay up. Your Mac does the switching while it is awake, and GitHub is read once an hour, so PAUSED can take over an hour to show.</p>
      <ul className="onoff-list">
        {sites.map((s) => <Site key={s.domain} site={s} reload={reload} />)}
      </ul>
    </details>
  );
}
