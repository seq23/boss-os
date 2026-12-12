import type { Env } from "../env";
import type { GroundedOutcome, runGroundedResearch } from "./grounded";

/** Owner's order for free search. OpenRouter writes from Brave results without its paid web plugin. */
export const FREE_SEARCH_RUNGS = [
  { engine: "google", backend: "bk_gemini", label: "free Google search" },
  { engine: "brave", backend: "bk_openrouter", label: "OpenRouter free models with Brave Search" },
] as const;

type Rung = (typeof FREE_SEARCH_RUNGS)[number];
type Run = typeof runGroundedResearch;
type Done = Extract<GroundedOutcome, { state: "done" }>;
type Cap = Pick<Extract<GroundedOutcome, { state: "stop" }>, "code" | "why" | "resumeAt">;
type Step = {
  backend_id: Rung["backend"];
  next: string;
  why?: string;
  refused?: string;
  code?: string;
  resume_at?: number | null;
};

export async function walkFreeSearchRungs<T>(
  env: Env,
  { task, ask, run, step, accept }: {
    task: Parameters<Run>[1];
    ask: string;
    run: Run;
    step: (detail: Step) => Promise<unknown>;
    accept: (outcome: Done, rung: Rung) => Promise<{ value: T } | { refused: string; reason?: string }>;
  },
): Promise<
  | { state: "accepted"; value: T; rung: Rung; model: string }
  | { state: "out"; capped: (Cap & { all: boolean }) | null; reasons: string[] }
> {
  const reasons: string[] = [];
  let cap: Cap | null = null;
  let cappedCount = 0;
  for (const [i, rung] of FREE_SEARCH_RUNGS.entries()) {
    const backend_id = rung.backend;
    const next = FREE_SEARCH_RUNGS[i + 1]?.label ?? "the seats";
    if (rung.engine === "brave" && !env.BRAVE_SEARCH_API_KEY) {
      await step({ backend_id, refused: "no free search source for OpenRouter (BRAVE_SEARCH_API_KEY is not on this Worker); its web plugin costs money", next });
      reasons.push("no free search source for OpenRouter (Brave Search key is missing)");
      continue;
    }
    await step({ backend_id, next: rung.label, why: "research walks the free tiers first, then the subscription seats" });
    let out: GroundedOutcome;
    try {
      out = await run(env, task, ask, Date.now, rung.engine);
    } catch (err) {
      out = { state: "unavailable", why: err instanceof Error ? err.message : String(err) };
    }
    if (out.state === "stop") {
      const { code, why, resumeAt } = out;
      await step({ backend_id, refused: why, code, resume_at: resumeAt, next });
      reasons.push(`${rung.label}: ${why.replace(/^NAMED STOP \[[^\]]+\]\s*/, "").slice(0, 240)}`);
      cappedCount++;
      if (!cap || (resumeAt !== null && (cap.resumeAt === null || resumeAt < cap.resumeAt))) cap = { code, why, resumeAt };
      continue;
    }
    if (out.state === "unavailable") {
      await step({ backend_id, refused: out.why, next });
      reasons.push(`${rung.label}: ${out.why.slice(0, 160)}`);
      continue;
    }
    const accepted = await accept(out, rung);
    if ("value" in accepted) return { state: "accepted", value: accepted.value, rung, model: out.model };
    await step({ backend_id, refused: accepted.refused, next });
    reasons.push(`${rung.label}: ${accepted.reason ?? accepted.refused}`);
  }
  return { state: "out", capped: cap && { ...cap, all: cappedCount === FREE_SEARCH_RUNGS.length }, reasons };
}
