export const POWERS_TITLE: string;
export const POWERS_DAYS: number;
export const POWER_TOOLS: Readonly<Record<string, string[]>>;
export function shortDay(day: string): string;
export function weekOf(day: string): string;

export type PowerUse = {
  agent: string;
  power: string;
  name: string;
  state: "used" | "unused" | "no_record" | "unread" | "off" | "not_held";
  lastDay: string | null;
};

export function agentUse(input: {
  today: string;
  log: { agent: string; tool: string; last: string }[] | null;
  firsts: { agent: string; first: string }[] | null;
  scheduled: { agent: string; last: string | null }[] | null;
  registry?: { capabilities: { id: string }[]; agents: Record<string, Record<string, { state: string }>> };
  map?: { agents?: { name: string; status: string }[] };
}): { rows: PowerUse[]; lines: string[] };
