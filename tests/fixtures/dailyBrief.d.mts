/** An invented report the size of a real one, for the briefing email's tests. */
export function inventedBriefing(day?: string): {
  status: string;
  for_day: string;
  headline: string;
  summary: string;
  sections: { heading: string; bullets?: unknown[]; [key: string]: unknown }[];
  sources: { name: string; url: string }[];
  [key: string]: unknown;
};
