import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, notFound } from "../lib/http";
import { readWorld, readOffice } from "../world/read";

/**
 * THE WORLD (her words 21 Dec 2026: "i need an overview of my world when i log in to boss os").
 * Two GETs, both read-only: the whole page, and one employee's office strip. No route here writes.
 */
export const world = new Hono<{ Bindings: Env; Variables: Vars }>();

world.get("/", async (c) => ok(c, await readWorld(c.env)));

world.get("/office/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw notFound("No such employee");
  const o = await readOffice(c.env, id);
  if (o.seats_read && !o.found) throw notFound("No such employee");
  return ok(c, o);
});
