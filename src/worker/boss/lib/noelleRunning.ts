import type { Env } from "../env";
import { getSetting } from "./settings";
import { operatingStopped } from "./operatingStop";
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";

/** May Noelle act now? Paused, stopped, the whole-system stop and an unreadable control row all say no. */
export async function noelleRunning(env: Env): Promise<boolean> {
  return !await operatingStopped(env.DB) && readControl(await getSetting(env.DB, NOELLE_CONTROL_KEY)).state === "run";
}
