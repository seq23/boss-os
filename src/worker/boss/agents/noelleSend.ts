/**
 * Noelle's business email: the same gated send as Simone's (gatedSend.ts), from Noelle's own address. Only
 * noelle.mjs calls it, outside her sandbox, with the machine token: her session gives the words, never the gate.
 */
import type { Env } from "../env";
import { noelleStop } from "../lib/noelleRunning";
import { readJsonObject } from "../router/types";
import { sendOutreach, type GateAnswer } from "./gatedSend";

const ALLOWED = ["business", "to", "subject", "body", "recipient_name"];
const refuse = (code: string, why?: string) => ({ ok: false as const, code, ...(why ? { why } : {}) });

export async function noelleSendTool(env: Env, request: unknown, now: number) {
  const switchOff = await noelleStop(env);
  if (switchOff) return refuse("NOELLE_NOT_RUNNING", switchOff);
  const body = (request && typeof request === "object" ? request : {}) as { run?: unknown; task?: unknown; gate?: unknown };
  if (typeof body.run !== "string" || !/^noelle-[A-Za-z0-9._-]{1,80}$/.test(body.run)) return refuse("NOELLE_RUN_REQUIRED");
  const task = body.task && typeof body.task === "object" && !Array.isArray(body.task) ? JSON.stringify(body.task) : "";
  const args = task && task.length <= 8000 ? readJsonObject(task) : null;
  if (!args) return refuse("NOELLE_ARGUMENTS_REQUIRED");
  if (Object.keys(args).some((k) => !ALLOWED.includes(k))) return refuse("NOELLE_ARGUMENTS_UNKNOWN");
  const gate = body.gate && typeof body.gate === "object" && !Array.isArray(body.gate) ? body.gate as GateAnswer : null;
  return sendOutreach(env, { taskId: body.run, mailId: null, args, gate, sender: "noelle" }, now);
}
