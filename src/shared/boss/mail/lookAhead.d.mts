export const LOOK_AHEAD_TITLE: string;
export const OPEN_TASK_STATUSES: readonly string[];
export interface LookAheadSection {
  title: string;
  items: { text: string; links: { label: string; url: string }[] }[];
  link: { label: string; url: string } | null;
  empty: null;
}
export function lookAheadSection(input: {
  facts: { tasks: any[] | null; loops: any[] | null } | null;
  events: any[] | null;
  calendarFailed?: number;
  today: string;
  shown?: { loopIds?: Set<string>; saidTitle?: (title: string) => boolean };
  decideCount?: number;
  her?: string[];
  time: (at: number) => string;
  guestName: (guest: any) => string | null;
  origin: string;
}): LookAheadSection | null;
export function lookAheadBroke(): LookAheadSection;
