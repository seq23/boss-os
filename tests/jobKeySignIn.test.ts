/**
 * A scheduled job signs in with its own key (BOSS_JOB_KEY), so wrong passcodes from strangers cannot
 * pause it. Every script that signs in sends the key beside the passcode; while no key is set the
 * field is absent and the passcode is used as before. The Worker's side is tests/boss/signInGuard.test.ts.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bossApi } from "../scripts/ops/lib/duty-kit.mjs";
import { envForRepoRun } from "../scripts/lib/vault-env.mjs";
import { secretNameProblem } from "../src/shared/boss/service/secretLines.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
/** These sign in to a local or test Worker with a made-up passcode, so the real key stays out of them. */
const LOCAL_ONLY = ["scripts/e2e/render-simone-reply.mjs", "scripts/ops/practice.mjs"];

const signingScripts = execFileSync("git", ["grep", "-l", "auth/unlock", "--", "scripts"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((file) => file && !LOCAL_ONLY.includes(file));

/** The bodies sent to the sign-in by one signed-in client made from this environment. */
async function sentBy(env: Record<string, string>) {
  const bodies: unknown[] = [];
  const signIn = bossApi as unknown as (fetcher: unknown, env: Record<string, string>) => Promise<unknown>;
  await signIn(async (_url: unknown, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return new Response("{}", { headers: { "set-cookie": "boss_session=x" } });
  }, env);
  return bodies;
}

describe("every script that signs in to Boss OS", () => {
  it("sends the job key beside the passcode", () => {
    expect(signingScripts.length).toBeGreaterThan(40);
    const without = signingScripts.filter((file) => {
      const bodies = readFileSync(join(root, file), "utf8").match(/JSON\.stringify\(\{ *passcode[^{}]*\}\)/g) ?? [];
      return bodies.length === 0 || bodies.some((body) => !body.includes("jobKey:"));
    });
    expect(without).toEqual([]);
  });

  it("sends the key when the environment holds one, and only the passcode when it does not", async () => {
    expect(await sentBy({ BOSS_PASSCODE: "p", BOSS_JOB_KEY: "k" })).toEqual([{ passcode: "p", jobKey: "k" }]);
    expect(await sentBy({ BOSS_PASSCODE: "p" })).toEqual([{ passcode: "p" }]);
  });
});

describe("the job key stays with the jobs", () => {
  it("is not handed to a run of another repo's code", () => {
    const run = envForRepoRun({ BOSS_JOB_KEY: "k", PATH: "/bin" }, [], new Set<string>()) as Record<string, string>;
    expect(run.PATH).toBe("/bin");
    expect(run).not.toHaveProperty("BOSS_JOB_KEY");
  });

  it("cannot be set by email", () => {
    expect(secretNameProblem("BOSS_JOB_KEY")).toMatch(/reserved/);
  });
});
