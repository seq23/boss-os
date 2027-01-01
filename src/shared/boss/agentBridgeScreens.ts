// What the Agent Bridge screens are handed (design 17). The Worker builds these; the client only draws them.
// Every field named written_by says who wrote the words beside it: they are shown as plain text, never as HTML or a link.

export interface BridgeRow {
  id: string; title: string; written_by: string; business: string; has: string; gave: string; due: string; state: string;
}
export interface BridgeNeed {
  key: string; approval_id: string | null; heading: string; task: BridgeRow | null;
}
export interface BridgeAgentLine {
  id: string; name: string; on: boolean; last_looked: string | null; key_note: string | null; open: number;
  /** Live keys, never their values. Dot signs in instead, so its list stays empty. */
  keys: { id: string; ends: string }[];
  week: { accepted: number; returned: number; late: number; hours_to_first_claim: number | null };
}
export interface BridgeBoard {
  on: boolean; headline: string; noelle_off: string | null;
  /** What she pastes into an outside app. */
  address: string;
  needs_you: BridgeNeed[]; stuck: BridgeRow[]; moving: BridgeRow[]; done: BridgeRow[];
  agents: BridgeAgentLine[];
}

export interface Written { label: string; text: string; written_by: string }
export interface BridgeTask extends BridgeRow {
  brief: string; criteria: string; evidence_wanted: string;
  evidence: Written[]; notes: Written[];
  recommendation: string | null; card: string | null;
  history: { at: string; text: string }[];
}

export type CardChoice = "yes" | "change" | "no";
export interface BridgeCardView {
  approval_id: string; hash: string; heading: string;
  /** Set when there is nothing left to choose: the sentence that says why. */
  settled: string | null;
  task_id: string | null; business: string | null; ask: string;
  words: { title: string; brief: string; criteria: string; written_by: string } | null;
  notes: Written[];
  leaves: string; recommendation: string | null;
  choices: { id: CardChoice; label: string }[];
}
