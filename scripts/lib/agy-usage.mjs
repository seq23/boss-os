/**
 * `agy usage` read one way, for every caller: the weekly percent left per model group, or null when it cannot be read.
 * A null is UNKNOWN, never "there is room": every caller refuses the lane on it.
 */
export function parseAgyUsage(stdout) {
  const groups = {};
  for (const line of String(stdout ?? "").split("\n")) {
    const [group, limit, value] = line.split("\t").map((s) => s?.trim());
    if (!group || !/weekly/i.test(limit ?? "")) continue;
    const pct = /^(\d+(?:\.\d+)?)%$/.exec(value ?? "")?.[1];
    if (pct !== undefined) groups[group] = Number(pct);
  }
  return Object.keys(groups).length ? groups : null;
}
