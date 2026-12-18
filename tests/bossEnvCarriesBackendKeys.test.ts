/**
 * EVERY KEY BOSS OS DECLARES CROSSES THE MOUNT (26 Oct 2026, widened 18 Dec 2026). The Anthropic and
 * OpenAI keys were Worker secrets that toBossEnv never passed; so was the SAM.gov key, which made
 * every gov scan stop with SAM_KEY_MISSING while the secret was set. No hand list: the keys come
 * from src/worker/boss/env.ts and the reader's credentials interface, so a new key that is declared
 * and not passed fails here.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toBossEnv } from "../src/worker/bossMount";
import { CLOUD_BACKENDS } from "../src/worker/boss/router/backends";

const keysOf = (file: string, iface: string): string[] => {
  const src = readFileSync(file, "utf8");
  const start = src.indexOf(`export interface ${iface}`);
  expect(start, `${iface} not found in ${file}`).toBeGreaterThan(-1);
  const body = src.slice(start, src.indexOf("\n}\n", start));
  return [...body.matchAll(/^ {2}([A-Za-z0-9_]+)\??:/gm)].map((m) => m[1]!);
};

/** Bindings the mount builds or renames on purpose; every other declared key must arrive under its own name. */
const BUILT_OR_RENAMED: Record<string, string | null> = {
  DB: "WP_OS_DB", VAULT: "WP_OS_DOCUMENTS", SESSIONS: "WP_OS_KV", TASKS: null,
  SESSION_SECRET: "BOSS_SESSION_SECRET", DEFAULT_PROVIDER: "BOSS_DEFAULT_PROVIDER",
};

describe("toBossEnv carries every credential Boss OS declares", () => {
  it("each `env` credential set on the chassis reaches Boss OS under the same name", () => {
    const names = CLOUD_BACKENDS.filter((b) => b.credential.kind === "env").map((b) => b.credential.name);
    expect(names).toEqual(expect.arrayContaining(["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]));
    const chassis: any = { WP_OS_DB: {}, WP_OS_DOCUMENTS: {}, WP_OS_KV: {} };
    for (const n of names) chassis[n] = `value-of-${n}`;
    const boss: any = toBossEnv(chassis);
    for (const n of names) expect(boss[n], `${n} does not cross the mount`).toBe(`value-of-${n}`);
  });

  it("every key src/worker/boss/env.ts declares (and the reader's credentials) crosses the mount", () => {
    const declared = [
      ...keysOf("src/worker/boss/env.ts", "Env"),
      ...keysOf("src/worker/boss/router/freeModel.ts", "WorkerReadingCredentials"),
    ];
    expect(declared).toEqual(expect.arrayContaining(["SAM_GOV_API_KEY", "BOSS_DOMAIN", "ANTHROPIC_API_KEY"]));
    const chassis: any = { WP_OS_DB: {}, WP_OS_DOCUMENTS: {}, WP_OS_KV: {} };
    const want: string[] = [];
    for (const k of new Set(declared)) {
      if (k in BUILT_OR_RENAMED) { const from = BUILT_OR_RENAMED[k]; if (from && !(from in chassis)) chassis[from] = `value-of-${k}`; continue; }
      chassis[k] = `value-of-${k}`;
      want.push(k);
    }
    const boss: any = toBossEnv(chassis);
    const missing = want.filter((k) => boss[k] !== `value-of-${k}`);
    expect(missing, `declared in Boss OS's Env but not passed by toBossEnv: ${missing.join(", ")}`).toEqual([]);
  });
});
