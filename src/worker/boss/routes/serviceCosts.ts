/** What each service on the Accounts map costs: the private half of that page, behind the Boss OS sign-in. */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";
import accounts from "../../../shared/boss/maps/accounts.json";
import { costProblems, type ServiceCost } from "../../../shared/boss/maps/serviceCosts.mjs";

export const serviceCosts = new Hono<{ Bindings: Env; Variables: Vars }>();
const IDS = new Set(accounts.rows.map((r) => r.id));

serviceCosts.get("/", async (c) => {
  const { results } = await c.env.DB
    .prepare(`SELECT service_id, amount_cents, every, proof, charged_on, renews_on, note, source, checked_on FROM service_costs ORDER BY service_id, every`)
    .all<ServiceCost>();
  return ok(c, { rows: (results ?? []).filter((r) => IDS.has(r.service_id)) });
});

/** The rows sent for a service become its whole cost, in one step; every other service is left alone. One bad row refuses them all. */
serviceCosts.post("/", async (c) => {
  const body = await c.req.json<{ rows?: ServiceCost[] }>().catch(() => null);
  const problems = costProblems(body?.rows, IDS);
  if (problems.length) throw badRequest("The costs were not saved", problems.slice(0, 8).join("; "));
  const rows = body!.rows!, now = Date.now(), text = (v: unknown) => v == null ? null : String(v).slice(0, 200);
  await c.env.DB.batch([
    ...[...new Set(rows.map((r) => r.service_id))].map((id) => c.env.DB.prepare("DELETE FROM service_costs WHERE service_id = ?").bind(id)),
    ...rows.map((r) => c.env.DB
      .prepare(`INSERT INTO service_costs (service_id, amount_cents, every, proof, charged_on, renews_on, note, source, checked_on, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .bind(r.service_id, r.amount_cents, r.every, r.proof, r.charged_on ?? null, r.renews_on ?? null, text(r.note), text(r.source), r.checked_on, now)),
  ]);
  return ok(c, { saved: rows.length });
});

/** Takes one service back to "not tracked yet": a wrong figure is cleared, never left standing. */
serviceCosts.delete("/:id", async (c) => {
  const done = await c.env.DB.prepare("DELETE FROM service_costs WHERE service_id = ?").bind(c.req.param("id")).run();
  return ok(c, { cleared: done.meta.changes });
});
