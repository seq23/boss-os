/**
 * One plain line after Team → New task: what the task was read as, and by what (the first read, a model, or the
 * keyword rules when no model answered). Pure; pinned by tests/boss/firstReadEveryDoor.test.ts.
 */
export function readLine(c: { intakeKind: string; risk: string; audience?: string }, read: { by?: string } | null | undefined): string {
  const what = `${c.intakeKind.replace(/_/g, " ")}, ${c.risk} risk${c.audience ? `, ${c.audience === "external" ? "goes outside" : "stays inside"}` : ""}`;
  return read?.by === "FIRST_READ" ? `Read by a model as ${what}.` : `No model could read it, so the keyword rules set it: ${what}.`;
}
