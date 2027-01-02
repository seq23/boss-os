/**
 * The one fact every other claim door needs: is a live container turn holding this agent? Kept free of
 * imports so the claim statements in simone.ts and noelle.ts can carry it without a cycle.
 */
export type Agent = "simone" | "noelle";

export const leaseKey = (agent: Agent) => `agent-lease@${agent}`;

/**
 * Goes inside the claim statement itself, so a claim and a container's lease cannot both win. Bind with
 * `notHeld`. The turn that holds the lease claims through it; every other claim gets nothing while the
 * lease is live, and gets the work again once it expires.
 */
export const NOT_HELD_SQL = `NOT EXISTS (SELECT 1 FROM duty_claims WHERE claim_key = ? AND state = 'claimed' AND runner = 'cloud' AND expires_at > ? AND local_job IS NOT ?)`;
export const notHeld = (agent: Agent, now: number, turn: string | null): [string, number, string] => [leaseKey(agent), now, turn ?? ""];
