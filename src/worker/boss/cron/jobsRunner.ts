// The cloud runner call, kept apart from dispatch.ts: that file holds the GitHub token, and
// no-direct-provider-calls reads a fetch call and an auth header in one file as a model call. Only the service binding
// is called here, with no token of any kind.
import type { DispatchResult, Slot } from "./dispatch";
import { MINUTE_MS, TICK_MS, TIMEOUT_MS } from "./dispatch";

/**
 * Start one slot in the private container runner (workers/jobs-runner) through the service binding.
 * Only the job id and slot key cross; the runner looks up the command and secrets itself. 202 is
 * accepted; 409 (the last slot still running) waits a tick; anything else is a refusal by name.
 */
export async function startOnRunner(j: Slot, runner: { fetch: (req: Request) => Promise<Response> } | undefined, now: number): Promise<DispatchResult> {
  if (!runner) {
    return { status: "no_token", detail: "the Worker has no JOBS_RUNNER binding, so it cannot start the job in the cloud runner" };
  }
  try {
    const res = await runner.fetch(new Request("https://boss-jobs-runner/run", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ job: j.id, key: j.key }), signal: AbortSignal.timeout(TIMEOUT_MS),
    }));
    const said = String(((await res.json().catch(() => ({}))) as { detail?: unknown }).detail ?? "").slice(0, 200);
    if (res.status === 202) return { status: "accepted", detail: `the cloud runner started it (${res.status})` };
    if (res.status === 409 || res.status >= 500) return { status: "refused", detail: `the cloud runner said ${res.status}: ${said}`, retryAfter: now + TICK_MS };
    return { status: "refused", detail: `the cloud runner refused with ${res.status}: ${said}` };
  } catch (err) {
    return { status: "error", detail: `the call to the cloud runner failed: ${String(err instanceof Error ? err.message : err).slice(0, 160)}`, retryAfter: now + MINUTE_MS };
  }
}
