// The errand-reminders job reads Simone's follow-ups with a normal session (bossApi), not the
// machine token: the follow-up routes must open for either, and stay shut for neither (9 Dec 2026,
// REMINDER_NOT_SENT simone-followups → 401 "Locked" on the first production run).
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/worker/boss/auth", async (orig) => ({
  ...(await orig<object>()),
  readSession: vi.fn(async (_env: unknown, token?: string) => (token === "good" ? { id: "s1" } : null)),
}));
vi.mock("../src/worker/boss/routes/openLoops", async (orig) => ({
  ...(await orig<object>()),
  machineTokenOk: vi.fn(async (c: { req: { header: (n: string) => string | undefined } }) => c.req.header("authorization") === "Bearer machine"),
}));
vi.mock("../src/worker/boss/agents/simoneAsks", async (orig) => ({
  ...(await orig<object>()),
  dueFollowups: vi.fn(async () => []),
  markFollowupChased: vi.fn(async () => true),
}));

const { simone } = await import("../src/worker/boss/routes/simone");
const { AppError } = await import("../src/worker/boss/lib/http");
// The app's error handler turns an AppError into its status; mirror just that here.
simone.onError((err, c) => c.json({ error: err.message }, (err instanceof AppError ? (err as { status: number }).status : 500) as 401));
const env = { DB: {} } as never;
const post = (path: string, headers: Record<string, string>, body?: unknown) =>
  simone.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body ?? {}) }, env);

describe("Simone follow-up routes: session or machine token", () => {
  it("open for a signed-in session (the errand-reminders job)", async () => {
    expect((await post("/followups/due", { cookie: "boss_session=good" })).status).toBe(200);
  });
  it("open for the machine token", async () => {
    expect((await post("/followups/due", { authorization: "Bearer machine" })).status).toBe(200);
  });
  it("shut with neither, or a bad session", async () => {
    expect((await post("/followups/due", {})).status).toBe(401);
    expect((await post("/followups/due", { cookie: "boss_session=bad" })).status).toBe(401);
    expect((await post("/followups/chased", {}, { id: "a" })).status).toBe(401);
  });
});
