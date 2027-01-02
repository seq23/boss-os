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
    .prepare(`SELECT service_id, amount_cents, every, proof, charged_on, renews_on, source, checked_on FROM service_costs ORDER BY service_id`)
    .all<ServiceCost>();
  return ok(c, { rows: (results ?? []).filter((r) => IDS.has(r.service_id)) });
});

/** Saves the rows sent and leaves every other service alone. One bad row refuses them all. */
serviceCosts.post("/", async (c) => {
  const body = await c.req.json<{ rows?: ServiceCost[] }>().catch(() => null);
  const problems = costProblems(body?.rows, IDS);
  if (problems.length) throw badRequest("The costs were not saved", problems.slice(0, 8).join("; "));
  const now = Date.now();
  await c.env.DB.batch(body!.rows!.map((r) => c.env.DB
    .prepare(`INSERT INTO service_costs (service_id, amount_cents, every, proof, charged_on, renews_on, source, checked_on, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(service_id) DO UPDATE SET amount_cents = excluded.amount_cents, every = excluded.every,
      proof = excluded.proof, charged_on = excluded.charged_on, renews_on = excluded.renews_on, source = excluded.source,
      checked_on = excluded.checked_on, updated_at = excluded.updated_at`)
    .bind(r.service_id, r.amount_cents, r.every, r.proof, r.charged_on ?? null, r.renews_on ?? null,
      r.source == null ? null : String(r.source).slice(0, 200), r.checked_on, now)));
  return ok(c, { saved: body!.rows!.length });
});
