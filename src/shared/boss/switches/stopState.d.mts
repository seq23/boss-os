import type { ByHand, StopCommand } from "./cover.mjs";
import type { SwitchRead, SwitchView } from "./model.mjs";

export type StopChannelState = "off" | "still_on" | "checking" | "not_checked";
export type StopChannel = { id: string; name: string; state: StopChannelState; why?: string };
export type StopAnswer = {
  command: StopCommand;
  asked_at: number;
  /** True only when every covered channel was read back off. */
  stopped: boolean;
  line: string;
  totals: Record<StopChannelState, number> & { total: number };
  channels: StopChannel[];
};
export const WAIT_MS: number;
export function stopState(input: {
  command: StopCommand;
  askedAt: number;
  keepsSearch?: boolean;
  view: SwitchView;
  reads: Map<string, SwitchRead>;
  manifest: { rows: any[] };
  operatingStopped: boolean;
  now: number;
  hands?: readonly ByHand[];
}): StopAnswer;
