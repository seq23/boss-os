/**
 * boss-jobs-runner: the private Cloudflare Container runner for Boss OS's private Mac jobs.
 *
 * No public route (workers_dev = false, no routes): only the boss-os Worker reaches it, through its
 * JOBS_RUNNER service binding, with `{ job, key }`. Everything else (command, time limit, which
 * secrets) comes from the reviewed Schedule this Worker was built from (runnerSpec). One Durable
 * Object, so one container, per job: a job never overlaps itself, and each container holds only its
 * own job's secrets.
 */
import { DurableObject } from "cloudflare:workers";
import schedule from "../../../src/shared/boss/schedule/manifest.json";
import { runnerSpec } from "../../../src/shared/boss/schedule/runner.mjs";
import { agentTurn, type AgentRunner } from "./agentRunner";
export { AgentRunner } from "./agentRunner";

interface Env {
  RUNNER: DurableObjectNamespace<JobRunner>;
  AGENT: DurableObjectNamespace<AgentRunner>;
  [secret: string]: unknown;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export class JobRunner extends DurableObject<Env> {
  async begin(job: string, key: string): Promise<{ status: number; detail: string }> {
    const container = this.ctx.container;
    if (!container) return { status: 500, detail: "NAMED STOP [RUNNER_NO_CONTAINER] this Durable Object has no container" };
    if (container.running) return { status: 409, detail: `NAMED WAIT [RUNNER_BUSY] ${job} is still running its last slot` };
    const spec = runnerSpec(schedule, job, key, this.env as Record<string, unknown>);
    if ("stop" in spec) return { status: 422, detail: spec.stop as string };
    // The slot and its time limit are set BEFORE the start: the alarm of this job's last run may be due this very second,
    // and it would destroy the new container (14 Dec 2026, 07:25: the inbox clean-out was killed as it started).
    const started = Date.now();
    const until = started + spec.timeoutMin * 60_000;
    await this.ctx.storage.put("slot", { job, key, started, until });
    await this.ctx.storage.setAlarm(until);
    container.start({ entrypoint: ["/usr/local/bin/container-job"], env: spec.env, enableInternet: true });
    // Without this Cloudflare stops the container shortly after this object goes idle, which is seconds after it answers
    // (14 Dec 2026: all three first cloud jobs vanished about a minute in, with no end report). At most 6 hours.
    // https://developers.cloudflare.com/durable-objects/api/container/
    await container.setInactivityTimeout(spec.timeoutMin * 60_000);
    this.watch(container, key);
    return { status: 202, detail: `started ${key}` };
  }

  /** Says in the private log how the container ended; holding it also keeps this object awake (up to 15 minutes). */
  private watch(container: NonNullable<DurableObjectState["container"]>, key: string): void {
    this.ctx.waitUntil(container.monitor().then(
      () => console.log(`container ${key}: exit 0`),
      (err) => console.error(`NAMED STOP [RUNNER_EXIT] ${key}: ${String((err as { exitCode?: number })?.exitCode ?? err).slice(0, 200)}`),
    ));
  }

  /** The time limit is the runner's, not the job's: it destroys a container that outlives its OWN slot's limit. */
  override async alarm(): Promise<void> {
    const container = this.ctx.container;
    if (container?.running) {
      const slot = await this.ctx.storage.get<{ key: string; until?: number }>("slot");
      if (slot?.until && Date.now() < slot.until) { await this.ctx.storage.setAlarm(slot.until); return; }
      console.error(`NAMED STOP [RUNNER_TIMEOUT] ${slot?.key ?? "a slot"} passed its time limit; container destroyed`);
      await container.destroy("time limit");
    }
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/agent-turn") return agentTurn(req, env.AGENT);
    if (req.method === "POST" && url.pathname === "/agent-turn/stop") return agentTurn(req, env.AGENT, true);
    if (req.method !== "POST" || url.pathname !== "/run") return json(404, { error: "not found" });
    const body = (await req.json().catch(() => null)) as { job?: unknown; key?: unknown } | null;
    const job = typeof body?.job === "string" ? body.job : "";
    const key = typeof body?.key === "string" ? body.key : "";
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(job)) return json(400, { error: "NAMED STOP [RUNNER_BAD_JOB] not a job id" });
    const stub = env.RUNNER.get(env.RUNNER.idFromName(job));
    const r = await stub.begin(job, key);
    return json(r.status, { detail: r.detail });
  },
};
