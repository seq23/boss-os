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

interface Env {
  RUNNER: DurableObjectNamespace<JobRunner>;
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
    container.start({ entrypoint: ["/usr/local/bin/container-job"], env: spec.env, enableInternet: true });
    // The time limit is the runner's, not the job's: an alarm destroys a container that outlives it.
    await this.ctx.storage.setAlarm(Date.now() + spec.timeoutMin * 60_000);
    await this.ctx.storage.put("slot", { job, key, started: Date.now() });
    return { status: 202, detail: `started ${key}` };
  }

  async alarm(): Promise<void> {
    const container = this.ctx.container;
    if (container?.running) {
      const slot = await this.ctx.storage.get<{ key: string }>("slot");
      console.error(`NAMED STOP [RUNNER_TIMEOUT] ${slot?.key ?? "a slot"} passed its time limit; container destroyed`);
      await container.destroy("time limit");
    }
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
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
