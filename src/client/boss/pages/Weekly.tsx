/**
 * THE WEEKLY BRIEFING PAGE (21 Dec 2026), /?view=weekly: the Monday email's one button opens it. It reads
 * GET /api/weekly-briefing and draws the issue with the daily's own section renderer, so a figure, a date and a
 * citation look the same on both. Her order: what changed since the last issue and what it means for her sit
 * on top, then the numbered parts, then what could not be verified, then the sources.
 *
 * Every state is a sentence: no issue yet, an issue that failed, one that shipped partial, a store that did not answer.
 */
import { useCallback, useEffect, useState } from "react";
import { brokeragePauseLine } from "@shared/boss/businessMap.mjs";
import { api } from "../api";
import { Loading } from "../components/Shell";
import { ErrorNotice } from "../components/Notice";
import { renderSection as drawSection, type ItemField } from "./Today";

const DUTY_ID = "duty_exec_weekly";
const FOOTER = "Internal research, not an offer or a recommendation. Do not forward.";
/** The item fields the weekly's parts carry beyond headline and summary, in the order a reader needs them. Said in plain words. */
export const WEEKLY_ITEM_FIELDS: ItemField[] = [
  { key: "date", label: "Date" },
  { key: "open_date", label: "Opens" },
  { key: "close_date", label: "Closes" },
  { key: "seller_angle", label: "Seller's side" },
  { key: "buyer_angle", label: "Buyer's side" },
  { key: "execution_risk", label: "Risk" },
  { key: "action", label: "Next step" },
  { key: "what_would_make_it_matter", label: "What would make it matter" },
  { key: "watch_next", label: "Watch next" },
];
export const renderSection = (sec: any, i: number) => drawSection(sec, i, undefined, WEEKLY_ITEM_FIELDS);
const TOP_KEYS = ["since_last_issue", "what_this_means_for_you"];

type Issue = {
  for_day: string; issue_no: number; window_start: string; window_end: string; generated_at: number; status: string;
  headline: string | null; summary: string | null; sections: any[]; gaps: { wanted?: string; why?: string }[]; sources: { name?: string; url?: string; read_at?: string }[];
  grade: { graded: boolean; failed: { q: number; fault: string }[]; tries: number; note?: string } | null; shortfalls: string[]; written_by: string | null;
};

const issueNo = (n: number) => String(n).padStart(3, "0");

/** The sentence under the title: what kind of issue this is, in words. Never blank, never "complete" unless it was. */
export function statusLine(i: Issue): string {
  const who = i.written_by ? ` Written by ${i.written_by}.` : "";
  if (i.status === "failed") return `This issue did not get written.${who}`;
  if (i.status === "partial") return `Partial issue: some parts below are missing or unchecked, and the end of the page says which.${who}`;
  if (!i.grade) return `Not graded by a second reader.${who}`;
  if (!i.grade.graded) return `Not graded: ${i.grade.note ?? "the second reader did not answer every question"}.${who}`;
  if (i.grade.failed.length) return `Graded by a second reader: ${i.grade.failed.length} of the checks still failed after ${i.grade.tries} repair${i.grade.tries === 1 ? "" : "s"}.${who}`;
  return `Graded by a second reader: every check passed.${who}`;
}

export function WeeklyPage() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.weeklyBriefing>> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (day?: string) => {
    try { setData(await api.weeklyBriefing(day)); setError(null); } catch (e) { setError(e); }
  }, []);
  useEffect(() => { void load(new URLSearchParams(window.location.search).get("day") ?? undefined); }, [load]);
  const run = async () => {
    setBusy(true); setSaid(null);
    try {
      const r = await api.runDutyNow(DUTY_ID);
      setSaid(r.fired ? "Queued. Your Mac picks it up on its next check; reload this page when it lands." : (r.note ?? `Not queued: ${r.reason ?? "no reason recorded"}.`));
    } catch (e) { setSaid(e instanceof Error ? `Could not queue it: ${e.message}` : "Could not queue it."); }
    finally { setBusy(false); }
  };
  if (!data) return error ? <ErrorNotice error={error} /> : <Loading />;
  const issue = data.issue as Issue | null;
  const top = issue ? TOP_KEYS.map((k) => issue.sections.find((s) => s?.key === k)).filter(Boolean) : [];
  const rest = issue ? issue.sections.filter((s) => !TOP_KEYS.includes(s?.key)) : [];
  return (
    <div data-testid="weekly-page">
      <ErrorNotice error={error} onDismiss={() => setError(null)} />
      <div className="docket" style={{ paddingBottom: 12 }}>
        {!issue ? (
          <>
            <h3 style={{ margin: 0 }}>Weekly briefing</h3>
            <p className="today-4" data-testid="weekly-none">No issue yet. The first one writes on Monday 28 Dec 2026 at 2:30 am Central; Run now writes one for the week just ended.</p>
          </>
        ) : (
          <>
            <h3 style={{ margin: 0 }} data-testid="weekly-title">Weekly briefing {issueNo(issue.issue_no)}</h3>
            <p className="row-sub">{issue.window_start} to {issue.window_end}</p>
            {issue.headline && <p className="today-2">{issue.headline}</p>}
            {issue.summary && <p className="today-4">{issue.summary}</p>}
            <p className="brief-absent" data-testid="weekly-status">{statusLine(issue)}</p>
            {brokeragePauseLine() ? <p className="row-sub">{brokeragePauseLine()}</p> : null}
          </>
        )}
        {data.issues.length > 1 && (
          <p className="row-sub" data-testid="weekly-issues">
            {data.issues.map((x) => (
              <a key={x.for_day} href={`/?view=weekly&day=${x.for_day}`} style={{ marginRight: 12 }} onClick={(e) => { e.preventDefault(); window.history.pushState({}, "", `/?view=weekly&day=${x.for_day}`); void load(x.for_day); }}>
                {issueNo(x.issue_no)}{x.status === "failed" ? " (failed)" : ""}
              </a>
            ))}
          </p>
        )}
        <div style={{ marginTop: 8 }}>
          {data.duty?.suspended ? <div className="row-sub">This duty is paused.</div> : null}
          {data.duty?.task_status && data.duty.task_status !== "done" && <div className="row-sub" data-testid="weekly-run-status">Last run: {data.duty.task_status}{data.duty.task_error ? `, ${data.duty.task_error}` : ""}.</div>}
          <button type="button" className="btn" data-testid="run-weekly-now" disabled={busy} onClick={run}>{busy ? "Queuing…" : issue ? "Run the weekly again" : "Run the weekly now"}</button>
          {said && <div className="row-sub" style={{ marginTop: 6 }} data-testid="run-weekly-now-said">{said}</div>}
        </div>
      </div>
      {issue && (
        <div className="docket">
          {top.map((s, i) => renderSection(s, i))}
          {rest.map((s, i) => renderSection(s, top.length + i))}
          {issue.gaps.length > 0 && (
            <div data-testid="weekly-gaps" style={{ marginBottom: 12 }}>
              <p className="today-2">What could not be verified</p>
              <ul className="brief-list">{issue.gaps.map((g, i) => <li key={i}>{g.wanted ?? "Something"}{g.why ? ` — ${g.why}` : ""}</li>)}</ul>
            </div>
          )}
          {(issue.shortfalls.length > 0 || (issue.grade?.failed.length ?? 0) > 0) && (
            <div data-testid="weekly-shortfalls" style={{ marginBottom: 12 }}>
              <p className="today-2">What is still wrong with this issue</p>
              <ul className="brief-list">
                {issue.shortfalls.map((s, i) => <li key={`s${i}`}>{s}</li>)}
                {(issue.grade?.failed ?? []).map((f) => <li key={`g${f.q}`}>{f.fault}</li>)}
              </ul>
            </div>
          )}
          {issue.sources.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <p className="today-2">Sources</p>
              <ol className="brief-list" data-testid="weekly-sources">
                {issue.sources.map((s, i) => <li key={i} id={`brief-src-${i + 1}`}>{/^https:\/\//.test(String(s.url ?? "")) ? <a href={String(s.url)} target="_blank" rel="noreferrer noopener">{s.name ?? s.url}</a> : (s.name ?? "unnamed")}{s.read_at ? ` (read ${String(s.read_at).slice(0, 10)})` : ""}</li>)}
              </ol>
            </div>
          )}
          <p className="row-sub" data-testid="weekly-footer">{FOOTER}</p>
        </div>
      )}
    </div>
  );
}
