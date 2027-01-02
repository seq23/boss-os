import { describe, expect, it } from "vitest";
import { apiJson, row } from "./helpers";
import { siteHasHold } from "../../src/shared/boss/siteAudit/domainRepos.mjs";

/** 2 Jan 2027: three held Hicks briefs, recorded the way the fixer is told to, were refused and the week's report went red. */
describe("off limits is accepted only where the site has a hold or a protected page", () => {
  const hicks = {
    project: "checklist:hicksconsulting.org", domain: "hicksconsulting.org", disposition: "off_limits", headline: "q1: held brief",
    because: "Held for the approved fix plan.", suggested_action: "Logged without changing the site.",
    repo: "hicks-consulting-canonical", mapped_by: "grid_manifest",
  };
  const porch = { ...hicks, project: "checklist:porchandparty901.com", domain: "porchandparty901.com", repo: "p-n-p", headline: "j9: not touched" };
  const send = (run: string, findings: unknown[]) => apiJson("/api/engineering/site-audit-findings", {
    method: "POST",
    body: { run_id: run, findings, searched: { mode: "queue", queue_file: "queue.json", queue_written_at: "2027-01-02T10:00:00Z", repo: "hicks-consulting-canonical", item_ids: ["sr-hicksconsulting.org-q1"] } },
  });

  it("a held brief and a held Ahrefs-mail finding are both written", async () => {
    const r = await send("run_held", [hicks, { ...hicks, project: "Hicksconsulting", headline: "a core page needs its title changed" }]);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data).toMatchObject({ written: 2, refused: [] });
    expect(await row(`SELECT disposition FROM site_audit_findings WHERE headline = 'q1: held brief'`)).toEqual({ disposition: "off_limits" });
  });

  it("a false off limits on a site with no hold is refused, and the real finding stays live", async () => {
    const real = { ...porch, disposition: "surfaced", headline: "j9: 32 pages missing" };
    expect((await send("run_real", [real])).status).toBe(201);
    const r = await send("run_false", [porch, hicks]);
    expect(r.body.data.written).toBe(1);
    expect(r.body.data.refused).toHaveLength(1);
    expect(r.body.data.refused[0]).toMatch(/finding 1: calls p-n-p off limits/);
    expect(await row(`SELECT archived_at FROM site_audit_findings WHERE headline = 'j9: 32 pages missing'`)).toEqual({ archived_at: null });
  });

  it("one site's hold never covers another site, or another repository", () => {
    expect(siteHasHold(hicks, hicks.repo)).toBe(true);
    expect(siteHasHold({ project: "checklist:billionairehighperformancecoach.com" }, "sprylabs-hpc-site")).toBe(true);
    expect(siteHasHold({ ...hicks, project: "checklist:porchandparty901.com" }, hicks.repo)).toBe(false);
    expect(siteHasHold(hicks, "p-n-p")).toBe(false);
    expect(siteHasHold(null, null)).toBe(false);
  });
});
