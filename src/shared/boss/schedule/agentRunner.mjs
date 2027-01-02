/**
 * One agent turn in the private runner: what its container is given and how long it may live.
 * One Durable Object per agent, so one container at a time. Boss OS takes the shared lease before it
 * asks, and the container does nothing unless that lease is still its own. Pure: `ctx` is passed in.
 */
export const TURN_MINUTES = 60;
export const TURN_ENTRY = ["node", "/app/scripts/ops/container-agent-turn.mjs"];

const AGENTS = ["simone", "noelle"];
const ID = /^[A-Za-z0-9:_-]{1,100}$/;

/** The container's whole environment: this turn's values and its two secrets, nothing else the Worker holds. */
export function agentTurnSpec(turn, env) {
  const { agent, turn_id: turnId, id, lease } = turn ?? {};
  if (!AGENTS.includes(agent) || !ID.test(turnId ?? "") || !ID.test(id ?? "") || !Number.isSafeInteger(lease) || lease < 1) {
    return { stop: "NAMED STOP [RUNNER_BAD_TURN] not an agent turn" };
  }
  const machine = env.BOSS_OPEN_LOOPS_TOKEN;
  const claude = env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN;
  if (!machine) return { stop: "NAMED STOP [RUNNER_NO_SECRET] BOSS_OPEN_LOOPS_TOKEN is not set on the runner" };
  if (!claude) return { stop: "NAMED STOP [RUNNER_NO_SECRET] CLAUDE_CODE_OAUTH_TOKEN is not set on the runner" };
  return {
    env: {
      BOSS_OPEN_LOOPS_TOKEN: String(machine),
      CLAUDE_CODE_OAUTH_TOKEN: String(claude),
      AGENT_NAME: agent,
      AGENT_TURN_ID: id,
      AGENT_TURN_LEASE: String(lease),
      AGENT_TURN_TOKEN: turnId,
      // Read by agent-turn.mjs: its prompt names the place, and the lanes that need a sign-in say they have none.
      AGENT_PLACE: "container",
      // TEST turn 2 only: Boss OS says so for one ask she marked TEST (cloud/turns.ts), and it ends with this container.
      ...(turn.no_fetch === true ? { AGENT_TEST_NO_FETCH: "1" } : {}),
    },
  };
}

export async function beginTurn(ctx, env, turn, now = Date.now()) {
  const container = ctx.container;
  if (!container) return { status: 500, detail: "NAMED STOP [RUNNER_NO_CONTAINER] this Durable Object has no container" };
  const spec = agentTurnSpec(turn, env);
  if (spec.stop) return { status: 422, detail: spec.stop };
  if (container.running) {
    const held = await ctx.storage.get("turn");
    if (held?.turn === turn.turn_id) return { status: 202, detail: "already running" };
    // Boss OS asks only while it holds the lease for the new turn, so the old one may no longer work.
    await container.destroy("a newer turn holds the lease");
  }
  // The limit is set before the start, so the last turn's alarm cannot destroy this one (runner, 14 Dec 2026).
  const until = now + TURN_MINUTES * 60_000;
  await ctx.storage.put("turn", { turn: turn.turn_id, until });
  await ctx.storage.setAlarm(until);
  container.start({ entrypoint: TURN_ENTRY, env: spec.env, enableInternet: true });
  await container.setInactivityTimeout(TURN_MINUTES * 60_000);
  ctx.waitUntil(container.monitor().then(
    () => console.log("agent turn: exit 0"),
    (err) => console.error(`NAMED STOP [RUNNER_EXIT] agent turn: ${Number(err?.exitCode ?? -1)}`),
  ));
  return { status: 202, detail: "started" };
}

/**
 * Her switch went off. destroy() stops the container at once, with no grace period, and resolves once it is gone
 * (developers.cloudflare.com/durable-objects/api/container/), so a 200 means nothing of this turn is still working.
 */
export async function stopTurn(ctx) {
  const container = ctx.container;
  if (!container) return { status: 500, detail: "NAMED STOP [RUNNER_NO_CONTAINER] this Durable Object has no container" };
  if (!container.running) return { status: 200, detail: "nothing running" };
  await container.destroy("switched off");
  return { status: 200, detail: "stopped" };
}

/** The time limit: a container that outlives its own turn's 60 minutes is destroyed. */
export async function turnAlarm(ctx, now = Date.now()) {
  const container = ctx.container;
  if (!container?.running) return;
  const held = await ctx.storage.get("turn");
  if (held?.until && now < held.until) {
    await ctx.storage.setAlarm(held.until);
    return;
  }
  console.error(`NAMED STOP [RUNNER_TIMEOUT] an agent turn passed ${TURN_MINUTES} minutes; container destroyed`);
  await container.destroy("time limit");
}
