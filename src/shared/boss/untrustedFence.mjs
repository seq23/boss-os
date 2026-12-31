/**
 * Wrap untrusted text so that nothing inside it can be read as an instruction.
 *
 * THE SENTINEL IS RANDOM PER RUN. A fixed delimiter is a delimiter the text can simply type, closing
 * the fence early and continuing as if it were the operator. A 128-bit random one cannot be guessed
 * by text written before the run existed. Any literal that does look like the sentinel — or like a
 * fence marker at all — is neutralised on the way in, so even a leaked one cannot be reused.
 *
 * The text is NOT edited otherwise. Mangling the instruction to make it "safe" produces a run that
 * did something other than what was approved, which is its own failure.
 */
export function fenceUntrusted(text, { sentinel = randomSentinel() } = {}) {
  const raw = typeof text === "string" ? text : String(text ?? "");
  const neutralised = raw
    .replaceAll(sentinel, "[fence-marker-removed]")
    .replace(/BOSS_UNTRUSTED_[A-Za-z0-9]+/g, "[fence-marker-removed]");
  return {
    sentinel,
    fenced:
      `<<<${sentinel}\n${neutralised}\n${sentinel}>>>`,
  };
}

function randomSentinel() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `BOSS_UNTRUSTED_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
