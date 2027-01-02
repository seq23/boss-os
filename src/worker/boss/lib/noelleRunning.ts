import type { Env } from "../env";
import { getSetting } from "./settings";
import { operatingStopped } from "./operatingStop";
import { NOELLE_CONTROL_KEY, switchStop } from "../../../shared/boss/growth/noelleControl.mjs";

/** Why Noelle may not act now, as a named reason; "" only when her switch and Boss OS both say run.
 * It never throws: a switch that could not be read is a stop (her ruling: off is the failure). */
export async function noelleStop(env: Env): Promise<string> {
  try {
    if (await operatingStopped(env.DB)) return "BOSS_STOPPED";
    return switchStop(await getSetting(env.DB, NOELLE_CONTROL_KEY));
  } catch {
    return "NOELLE_SWITCH_UNREAD";
  }
}

/** May Noelle act now? The one yes or no every Worker path that acts for her asks. */
export async function noelleRunning(env: Env): Promise<boolean> {
  return !await noelleStop(env);
}
