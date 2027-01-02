import { describe, expect, it } from "vitest";
import { apiJson, row } from "./helpers";

/** 2 Jan 2027: three held Hicks briefs, recorded the way the fixer is told to, were refused and the week's report went red. */
describe("a held or protected brief is recorded as the fixer is told to record it", () => {
  const held = {
    project: "checklist:hicksconsulting.org", domain: "hicksconsulting.org", disposition: "off_limits", headline: "q1: held brief",
    because: "Held for the approved fix plan.", suggested_action: "Logged without changing the site.",
    repo: "hicks-consulting-canonical", mapped_by: "grid_manifest",
  };
  const searched = { mode: "queue", queue_file: "queue.json", queue_written_at: "2027-01-02T10:00:00Z", repo: "hicks-consulting-canonical", item_ids: ["sr-hicksconsulting.org-q1"] };
  it("the brief is written; a whole site called off limits when it is not is still refused", async () => {
    const wholeSite = { ...held, project: "Hicksconsulting", headline: "the site is off limits" };
    const r = await apiJson("/api/engineering/site-audit-findings", { method: "POST", body: { run_id: "run_held_brief", searched, findings: [held, wholeSite] } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const data = r.body.data;
    expect(data.written).toBe(1);
    expect(data.refused).toHaveLength(1);
    expect(data.refused[0]).toMatch(/finding 2: calls hicks-consulting-canonical off limits/);
    expect(await row(`SELECT disposition FROM site_audit_findings WHERE headline = 'q1: held brief'`)).toEqual({ disposition: "off_limits" });
  });
});
