import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import { readContainerState, writeContainerState } from "../../src/worker/boss/routes/duties";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import { STATE_MAX_BYTES } from "../../src/shared/boss/schedule/runner.mjs";
import { uid } from "./helpers";

/**
 * R2 state endpoints for private container `--state` jobs (`GET/PUT /api/duties/state/:dir`).
 *
 * Uses Boss OS's existing VAULT R2 bucket (`boss-os-documents`, key `job-state/dirs/<dir>.tgz`)
 * behind the passcode session, strictly allowlisted to directories declared in `manifest.json`
 * container rows (`runnerStateDirs`).
 */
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
    await env.VAULT.delete("job-state/dirs/inbox-tidy.tgz");
    await env.VAULT.delete("job-state/dirs/pnp-photo-ask.tgz");
  });

  it("returns 404 STATE_NOT_SEEDED before a declared state directory is seeded", async () => {
    const res = await signedRequest("/api/duties/state/inbox-tidy");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("STATE_NOT_SEEDED");
  });

  it("round-trips tarball bytes for a declared state dir (PUT then GET)", async () => {
    const payload = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3, 4, 5]);
    const put = await signedRequest("/api/duties/state/inbox-tidy", {
      method: "PUT",
      headers: { "content-type": "application/gzip" },
      body: payload,
    });
    expect(put.status).toBe(200);
    const putJson = (await put.json()) as { ok: boolean; data: { dir: string; key: string; bytes: number } };
    expect(putJson.ok).toBe(true);
    expect(putJson.data).toMatchObject({ dir: "inbox-tidy", key: "job-state/dirs/inbox-tidy.tgz", bytes: payload.byteLength });

    const get = await signedRequest("/api/duties/state/inbox-tidy");
    expect(get.status).toBe(200);
    expect(get.headers.get("content-type")).toBe("application/gzip");
    expect(new Uint8Array(await get.arrayBuffer())).toEqual(payload);
  });

  it("refuses undeclared state directories and path traversal on both GET and PUT", async () => {
    for (const bad of ["not-declared", "lp", "owner-mail", "..%2Fetc"]) {
      const g = await signedRequest(`/api/duties/state/${bad}`);
      expect(g.status, `GET ${bad}`).toBe(400);
      expect(await g.text()).toContain("STATE_DIR_REFUSED");

      const p = await signedRequest(`/api/duties/state/${bad}`, {
        method: "PUT",
        headers: { "content-type": "application/gzip" },
        body: new Uint8Array([1, 2, 3]),
      });
      expect(p.status, `PUT ${bad}`).toBe(400);
      expect(await p.text()).toContain("STATE_DIR_REFUSED");
    }
  });

  it("refuses an empty PUT body (STATE_EMPTY) so R2 state is never wiped", async () => {
    const put = await signedRequest("/api/duties/state/pnp-photo-ask", {
      method: "PUT",
      headers: { "content-type": "application/gzip" },
      body: new Uint8Array([]),
    });
    expect(put.status).toBe(400);
    expect(await put.text()).toContain("STATE_EMPTY");
  });

  it("refuses bytes that are not gzip and keeps the good snapshot", async () => {
    const good = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 9]);
    await writeContainerState(env as any, "inbox-tidy", good.slice().buffer);
    await expect(writeContainerState(env as any, "inbox-tidy", new TextEncoder().encode("<html>error</html>").buffer as ArrayBuffer)).rejects.toThrow(/STATE_UNREADABLE/);
    expect(new Uint8Array(await (await readContainerState(env as any, "inbox-tidy")).arrayBuffer())).toEqual(good);
  });

  it("refuses an upload over the limit with 413 and keeps the good snapshot; one exactly at it is saved", async () => {
    const sized = (n: number) => { const b = new Uint8Array(n); b.set([0x1f, 0x8b, 0x08, 0x00]); return b; };
    const put = (body: Uint8Array) => signedRequest("/api/duties/state/inbox-tidy", { method: "PUT", headers: { "content-type": "application/gzip" }, body: body as BodyInit });
    const saved = async () => (await (await readContainerState(env as any, "inbox-tidy")).arrayBuffer()).byteLength;
    expect((await put(sized(STATE_MAX_BYTES))).status).toBe(200);
    await writeContainerState(env as any, "inbox-tidy", sized(5).buffer as ArrayBuffer);
    const over = await put(sized(STATE_MAX_BYTES + 1));
    expect(over.status).toBe(413);
    expect(await over.text()).toContain("STATE_TOO_LARGE");
    expect(await saved()).toBe(5);
  }, 30_000); // 64 MiB bodies: 3 s on an idle Mac, past the 5 s default on a busy one

  it("a storage outage is not reported as a directory never seeded", async () => {
    const down = { VAULT: { get: async () => { throw new Error("R2 is down"); } } };
    await expect(readContainerState(down as any, "inbox-tidy")).rejects.toThrow(/R2 is down/);
  });

  it("requires an authenticated Boss OS session (401 without cookie)", async () => {
    const req = new Request("https://boss.test/api/duties/state/inbox-tidy");
    const ctx = createExecutionContext();
    const res = await worker.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(401);
  });
});
