/**
 * The owner's passkey tap for Agent Bridge writes: the two names the Worker and the screen both use
 * (docs/boss/FEATURE_RULES.md "The Agent Bridge").
 */
export const TAP_HEADER = "x-bridge-tap";

/**
 * The hint on the refusal a write gets when it carries no tap. The screen reads it, asks for her passkey and sends
 * the same request again; any other refusal is shown as it is.
 */
export const NEEDS_TAP_HINT = "Use your passkey on your own phone or computer.";

/** The shortest setup code accepted; the screen says it before she makes one. */
export const MIN_CODE = 20;
