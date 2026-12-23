import type { CSSProperties } from "react";
import manifest from "@shared/boss/schedule/manifest.json";
import REPOS from "@shared/boss/maps/repos.json";
import { scheduleRepos } from "@shared/boss/maps/chain.mjs";
import { FromRepoLine, repoOnly } from "./Maps";
import { slotWords } from "@shared/boss/schedule/clock.mjs";
import { mapEntries, findEntry, reasonOf } from "@shared/boss/businessMap.mjs";
import { OnOff } from "./OnOff";

/**
 * THE SCHEDULE (owner approved the rebalanced week, 1 Nov 2026: "a Schedule page in Boss OS, next to
 * the Email Map ... it stays true on its own"). ☰ More → On and off, /?tab=schedule. Since 23 Dec 2026 it opens on
 * what is on (pages/OnOff.tsx); the week is underneath as "When things run".
 *
 * Rendered from the ONE list, src/shared/boss/schedule/manifest.json, never a copy. Phone first
 * (390px), calm: the approved week as she approved it — one section per day, each line with its
 * time (Central), whose it is, one plain sentence, and "emails you" when it does — then "Every day",
 * "Not shown on this page", and, folded away, every scheduled job with where it runs and when.
 * tests/schedule.test.ts and `npm run schedule:check` fail when a job runs at a time this page does
 * not show. Client sites are never listed here.
 */
export interface ScheduleRow {
  id: string; name: string; what: string; business: string; brand?: string; system: string;
  slots: string[]; emails: boolean; heavy: boolean;
  /** Why it is switched off (her pause, a parked repo); held to GitHub's live workflow state by schedule-check.mjs. */
  paused?: string;
  trigger: { duty?: string; launchd?: string[]; repo?: string; file?: string; crons?: string[]; wpos?: string; clock?: string; event?: string };
}
export interface WeekItem { time: string; tag: string; text: string; emails: boolean; refs: string[]; pending?: boolean }
export interface ScheduleManifest {
  approved: { on: string; artifact: string; doc: string };
  tags: Record<string, { label: string; color: string }>;
  week: Array<{ day: string; label: string; items: WeekItem[] }>;
  everyDay: string[];
  notShown: string[];
  businesses: Array<{ key: string; label: string }>;
  systems: Record<string, string>;
  rows: ScheduleRow[];
}

export const SCHEDULE = manifest as unknown as ScheduleManifest;

export function summaryLine(s: ScheduleManifest = SCHEDULE): string {
  const lines = s.week.reduce((a, d) => a + d.items.length, 0);
  const mails = s.week.reduce((a, d) => a + d.items.filter((i) => i.emails).length, 0);
  const paused = s.rows.filter((r) => r.paused).length;
  return `Your week, one theme a day: ${lines} weekly jobs, ${mails} of them email you. All times are Central. ${s.rows.length} scheduled jobs in all${paused ? ` (${paused} paused)` : ""}, listed at the bottom.`;
}

/** A line of the week is paused when every job it names is paused (a line naming no job never is). */
export function itemPaused(it: Pick<WeekItem, "refs">, s: ScheduleManifest = SCHEDULE): boolean {
  const paused = new Set(s.rows.filter((r) => r.paused).map((r) => r.id));
  return it.refs.length > 0 && it.refs.every((id) => paused.has(id));
}

function Tag({ tag }: { tag: string }) {
  const t = SCHEDULE.tags[tag];
  return <span className="schedule-tag" style={{ "--tag": t?.color } as CSSProperties}>{t?.label ?? tag}</span>;
}

/** Who starts a GitHub job, in her words: Boss OS's own clock (21 Nov 2026) or GitHub's schedule. */
export function firedBy(r: { system: string; trigger: { clock?: string } }): string {
  if (r.trigger.clock === "worker") return " · started by Boss OS's own clock";
  return r.system === "github" ? " · started by GitHub" : "";
}

/** The card title names the brand once: a name that already says it, in any case, stands alone. */
export function jobTitle({ brand, name }: Pick<ScheduleRow, "brand" | "name">): string {
  if (!brand || name.toLowerCase().includes(brand.toLowerCase())) return name;
  return `${brand}: ${name}`;
}

/**
 * A business's label with its status from the one business map (business-map.json, redo plan item 7): "Brokerage ·
 * paused until Fri 11 Dec 2026 — …". A live business is its label alone; a key the map does not know says so.
 */
export function businessWords(key: string): string {
  const label = SCHEDULE.businesses.find((b) => b.key === key)?.label ?? key;
  const e = findEntry(key);
  if (!e) return `${label} · not on the business map`;
  return e.status === "live" ? label : `${label} · ${e.status} ${reasonOf(e)}`;
}

/** Every business, unit, agent and switch the map holds that is not live, one line each, in the map's words. */
export function notLiveLines(): string[] {
  return mapEntries().filter((e) => e.status !== "live").map((e) => `${e.label}: ${e.status} ${reasonOf(e)}`);
}

export function Schedule() {
  const only = repoOnly();
  const today = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "short" }).toLowerCase().slice(0, 3);
  return (
    <div className="brains" data-testid="schedule">
      <FromRepoLine tab="schedule" />
      {only ? null : <>
      <OnOff />
      <h2 className="onoff-when">When things run</h2>
      <p className="brain-summary">{summaryLine()}</p>
      <p className="brain-hint">Tap a day to open it. "✉ emails you" marks the jobs that write to you.</p>
      {SCHEDULE.week.map((d) => {
        const mails = d.items.filter((i) => i.emails).length;
        return (
          <details key={d.day} className="brain-expander schedule-day" open={d.day === today} data-testid={`schedule-day-${d.day}`}>
            <summary>
              <span className="email-map-business-name">{d.label}</span>
              <span className="email-map-count">{d.items.length} weekly jobs · {mails} {mails === 1 ? "email" : "emails"} to you — tap to open ▾</span>
            </summary>
            <div className="schedule-rows">
              {d.items.map((it, i) => (
                <div key={i} className="schedule-row" data-testid={`schedule-item-${d.day}-${i}`}>
                  <span className="schedule-time">{it.time}</span>
                  <div className="schedule-body">
                    <Tag tag={it.tag} />
                    <span className="schedule-text">{it.text}</span>
                    {itemPaused(it) ? <span className="pill" data-testid="schedule-item-paused">Paused</span> : null}
                    {it.emails ? <span className="schedule-mail">✉ emails you</span> : null}
                  </div>
                </div>
              ))}
            </div>
          </details>
        );
      })}
      <details className="brain-expander email-map-business" data-testid="schedule-not-live">
        <summary><span className="email-map-business-name">Paused, parked or off</span><span className="email-map-count">{notLiveLines().length} from the business map — tap to open ▾</span></summary>
        <ul className="schedule-list">{notLiveLines().map((t, i) => <li key={i}>{t}</li>)}</ul>
      </details>
      <details className="brain-expander email-map-business" data-testid="schedule-every-day">
        <summary><span className="email-map-business-name">Every day</span><span className="email-map-count">Not moving — tap to open ▾</span></summary>
        <ul className="schedule-list">{SCHEDULE.everyDay.map((t, i) => <li key={i}>{t}</li>)}</ul>
      </details>
      <details className="brain-expander email-map-business" data-testid="schedule-not-shown">
        <summary><span className="email-map-business-name">Not shown on this page</span><span className="email-map-count">Tap to open ▾</span></summary>
        <ul className="schedule-list">{SCHEDULE.notShown.map((t, i) => <li key={i}>{t}</li>)}</ul>
      </details>
      </>}
      <details className="brain-expander email-map-business" data-testid="schedule-all-jobs" open={Boolean(only)}>
        <summary><span className="email-map-business-name">Every scheduled job</span><span className="email-map-count">{only ? SCHEDULE.rows.filter((r) => scheduleRepos(r, REPOS as any).includes(only)).length : SCHEDULE.rows.length} jobs, by where they run — tap to open ▾</span></summary>
        {Object.entries(SCHEDULE.systems).map(([key, label]) => {
          const rows = SCHEDULE.rows.filter((r) => r.system === key && (!only || scheduleRepos(r, REPOS as any).includes(only)));
          if (!rows.length) return null;
          return (
            <details key={key} className="brain-expander schedule-system" open={Boolean(only)}>
              <summary><span className="schedule-text">{label}</span><span className="email-map-count">{rows.length} jobs ▾</span></summary>
              <div className="brain-cards">
                {rows.map((r) => (
                  <div key={r.id} className="brain-card email-map-card" data-testid={`schedule-job-${r.id}`}>
                    <span className="email-map-what">{jobTitle(r)}{r.paused ? <> <span className="pill" data-testid="schedule-paused-job">Paused</span></> : null}</span>
                    <span className="brain-card-line">{r.what}</span>
                    {r.paused ? <span className="brain-card-line">{r.paused}</span> : null}
                    <span className="brain-card-line">{r.paused ? `Not running (was ${r.slots.map(slotWords).join(" · ")})` : r.slots.map(slotWords).join(" · ")}</span>
                    <span className="email-map-runs">{businessWords(r.business)}{r.emails ? " · emails you" : ""}{r.heavy ? " · heavy" : ""}{firedBy(r)}</span>
                  </div>
                ))}
              </div>
            </details>
          );
        })}
      </details>
      <p className="brain-hint">Approved {SCHEDULE.approved.on}. This page is built from the Schedule list in Boss OS. A job that runs at a time this page does not show fails the build.</p>
    </div>
  );
}
