/**
 * THE TEAM'S PAGES, AS PLAIN DATA (5 Dec 2026, hostile review items 8 and 9).
 *
 * - agentStatus: on or off comes from the one business map (business-map.json `agents`), never from
 *   this file. An agent the map does not list reads from her own duties: all paused is "Paused",
 *   any running is "On", none is no pill at all.
 * - recentWork: the rows a person did for her. Two kinds of row are machine-made and are dropped:
 *   a marked TEST row (every TEST submission is titled "TEST …" by rule) and Simone's automatic
 *   daily check-in ("Simone's daily work: …", written by src/worker/boss/agents/simone.ts).
 * - charterLine: "What she is for" as one line under her name; the rest is one tap away.
 */
import { mapEntries, reasonOf } from "@shared/boss/businessMap.mjs";

export type AgentStatus = { word: "On" | "Off" | "Paused" | "Parked"; on: boolean; why: string | null };

export function agentStatus(name: string, duties?: { total: number; paused: number }, entries = mapEntries()): AgentStatus | null {
  const n = String(name ?? "").trim().toLowerCase();
  const e = entries.find((x: any) => x.kind === "agent" && String(x.label ?? "").toLowerCase() === n);
  if (e) {
    if (e.status === "live") return { word: "On", on: true, why: null };
    const word = e.status === "off" ? "Off" : e.status === "parked" ? "Parked" : "Paused";
    return { word, on: false, why: reasonOf(e).replace(/^—\s*/, "") };
  }
  if (!duties || duties.total === 0) return null;
  if (duties.paused >= duties.total) return { word: "Paused", on: false, why: "every duty is paused" };
  return { word: "On", on: true, why: null };
}

const MACHINE_ROW = [/^TEST\b/, /^Simone[’']s daily work:/];
export function isMachineRow(title: unknown): boolean {
  const t = String(title ?? "").trim();
  return MACHINE_ROW.some((re) => re.test(t));
}
export function recentWork<T extends { title?: unknown }>(rows: T[] | null | undefined, max = 20): T[] {
  return (rows ?? []).filter((r) => !isMachineRow(r.title)).slice(0, max);
}

/** The charter's first sentence, and the rest (empty when there is none). */
export function charterLine(charter: unknown): { first: string; rest: string } {
  const text = String(charter ?? "").trim();
  if (!text) return { first: "", rest: "" };
  const m = /^(.+?[.!?])(\s+)(?=[A-Z"“(])/.exec(text);
  const first = m ? (m[1] ?? text) : text;
  const after = m ? text.slice(m[0].length).trim() : "";
  // ONE LINE (5 Dec 2026: Noelle's first sentence alone wrapped to 6 lines at 390 px). A first sentence over
  // ONE_LINE_MAX is cut at its first clause break (" — ", ": ", "; ", ", "), never mid-word and never with "…";
  // the cut part leads "rest", so "Show more" still shows every word.
  if (first.length <= ONE_LINE_MAX) return { first, rest: after };
  const cut = /^(.{20,}?)(?: — |: |; |, )/.exec(first.slice(0, ONE_LINE_MAX + 4));
  if (!cut) return { first, rest: after };
  const head = cut[1]!.replace(/[,;:]$/, "");
  const tail = first.slice(cut[0].length).trim();
  return { first: head + ".", rest: [tail.charAt(0).toUpperCase() + tail.slice(1), after].filter(Boolean).join(" ") };
}

/** The longest "what she is for" line shown before "Show more" (about one line at 390 px). */
export const ONE_LINE_MAX = 90;

/**
 * HOW NOELLE WORKS (her ask, 5 Dec 2026: "all of this should be locked into the noelle one page artifact and in
 * the boss os UX somewhere"). Her week and her tools live on that one page; Boss OS links to it, never copies it.
 */
export const NOELLE_HOW_SHE_WORKS_URL = "https://claude.ai/artifact/DspvSJ9PqdksQLwrCdW5fq#calendar";
