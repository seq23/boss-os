/** Types for the triage's pure half. See open-loops-triage.mjs. */
export function triageActions(
  loops: Array<Record<string, any>>,
  verdicts: Record<string, any>,
  plan: { owners?: Record<string, string>; long_build?: string[] },
): { acts: Array<{ id: string; act: "close" | "edit"; body: Record<string, any> }>; tally: Record<string, number> };
