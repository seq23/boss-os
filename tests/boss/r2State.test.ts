import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import { readContainerState, writeContainerState } from "../../src/worker/boss/routes/duties";
import { uid } from "./helpers";

/**
 * R2 state endpoints for private container `--state` jobs (`GET/PUT /api/duties/state/:dir`).
 *
 * Uses Boss OS's existing VAULT R2 bucket (`boss-os-documents`, key `job-state/dirs/<dir>.tgz`)
 * behind the passcode session, strictly allowlisted to directories declared in `manifest.json`
 * container rows (`runnerStateDirs`).
 */
const FIXTURE_MANIFEST = {
  rows: [
    {
      id: "demo-state-job",
      trigger: {
        clock: "worker",
        event: "container-demo-state-job",
        state: ["demo-state"],
      },
    },
  ],
};

async function signedRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const token = uid("ses");
  await env.SESSIONS.put(
    `session:${token}`,
    JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(env as any) }),
  );
  const req = new Request(`https://boss.test${path}`, {
    ...init,
    headers: { cookie: `boss_session=${token}`, ...(init.headers ?? {}) },
  });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("container R2 state routes (/api/duties/state/:dir)", () => {
  afterEach(async () => {
    await env.VAULT.delete("job-state/dirs/demo-state.tgz");
  });

  it("requires an authenticated Boss OS session (401 without cookie)", async () => {
    const req = new Request("https://boss.test/api/duties/state/inbox-tidy");
    const ctx = createExecutionContext();
    const res = await worker.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(401);
  });

  it("refuses every directory on the live HTTP route while zero container rows are declared", async () => {
    for (const dir of ["inbox-tidy", "not-declared", "lp", "..%2Fetc"]) {
      const g = await signedRequest(`/api/duties/state/${dir}`);
      expect(g.status, `GET ${dir}`).toBe(400);
      expect(await g.text()).toContain("STATE_DIR_REFUSED");

      const p = await signedRequest(`/api/duties/state/${dir}`, {
        method: "PUT",
        headers: { "content-type": "application/gzip" },
        body: new Uint8Array([1, 2, 3]),
      });
      expect(p.status, `PUT ${dir}`).toBe(400);
      expect(await p.text()).toContain("STATE_DIR_REFUSED");
    }
  });

  it("returns 404 STATE_NOT_SEEDED before a declared state directory is seeded", async () => {
    await expect(readContainerState(env, "demo-state", FIXTURE_MANIFEST))
      .rejects.toMatchObject({ status: 404, message: expect.stringContaining("STATE_NOT_SEEDED") });
  });

  it("round-trips tarball bytes for a declared state dir in R2 (PUT then GET)", async () => {
    const payload = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3, 4, 5]);
    const saved = await writeContainerState(env, "demo-state", payload.buffer, FIXTURE_MANIFEST);
    expect(saved).toMatchObject({ dir: "demo-state", key: "job-state/dirs/demo-state.tgz", bytes: payload.byteLength });

    const res = await readContainerState(env, "demo-state", FIXTURE_MANIFEST);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/gzip");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(payload);
  });

  it("refuses undeclared dirs, path traversal, and empty PUT bodies (STATE_EMPTY)", async () => {
    await expect(readContainerState(env, "not-declared", FIXTURE_MANIFEST))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("STATE_DIR_REFUSED") });
    await expect(writeContainerState(env, "../etc", new Uint8Array([1, 2]).buffer, FIXTURE_MANIFEST))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("STATE_DIR_REFUSED") });
    await expect(writeContainerState(env, "demo-state", new Uint8Array([]).buffer, FIXTURE_MANIFEST))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("STATE_EMPTY") });
  });
});
