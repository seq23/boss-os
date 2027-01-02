/**
 * The door in front of the shared lane state and the turn lines (plan steps p0-deadskip and r3-d1): the machine
 * token only, fixed words only, one card for a sign-in that turns dead and the card closed when it answers.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { laneStore } from "../../scripts/ops/lib/lane-store.mjs";
import { all, apiJson } from "./helpers";

const token = `olt_${"f".repeat(64)}`;
const auth = { authorization: `Bearer ${token}` };
const send = (path: string, body: unknown, headers: Record<string, string> = auth) => apiJson<any>(`/api/agent-lanes${path}`, { method: "POST", body, headers });
const read = async () => (await apiJson<any>("/api/agent-lanes/state", { headers: auth })).body.data.rows;
const cards = () => all<{ dedupe: string; closed_at: number | null; subject: string }>("SELECT dedupe, closed_at, subject FROM alert_cards WHERE kind = 'sign-in-dead' ORDER BY opened_at, id");
const row = (over: Record<string, unknown> = {}) => ({ place: "mac", family: "claude", state: "dead", reason: "SEAT_TOKEN_REFUSED", read_at: Date.now(), ...over });

beforeEach(async () => {
  await setSetting((env as any).DB, TOKEN_KEY, await sha256Hex(token));
  await (env as any).DB.prepare("DELETE FROM agent_lane_state").run();
  await (env as any).DB.prepare("UPDATE alert_cards SET closed_at = 1 WHERE kind = 'sign-in-dead' AND closed_at IS NULL").run();
});

describe("who gets in", () => {
  it("the machine token only: a browser session or a wrong token reads and writes nothing", async () => {
    for (const headers of [{}, { authorization: `Bearer olt_${"0".repeat(64)}` }] as Record<string, string>[]) {
      expect((await apiJson("/api/agent-lanes/state", { headers })).status).toBe(401);
      expect((await send("/state", { rows: [row()] }, headers)).status).toBe(401);
      expect((await send("/turn", { place: "mac", agent: "simone", line: "done" }, headers)).status).toBe(401);
    }
    expect(await read()).toEqual([]);
  });
});

describe("a dead sign-in", () => {
  it("raises one card, however often it is refused, and an answer closes it", async () => {
    const before = (await cards()).length;
    expect((await send("/state", { rows: [row()] })).status).toBe(200);
    expect((await send("/state", { rows: [row()] })).status).toBe(200);
    let now = (await cards()).slice(before);
    expect(now).toEqual([expect.objectContaining({ dedupe: "lane:mac:claude", closed_at: null, subject: "The claude sign-in was refused on her Mac" })]);
    await send("/state", { rows: [row({ state: "ok", reason: "ANSWERED" })] });
    now = (await cards()).slice(before);
    expect(now).toEqual([expect.objectContaining({ closed_at: expect.any(Number) })]);
    expect(await read()).toEqual([expect.objectContaining({ family: "claude", state: "ok" })]);
  });

  it("raises it again when the card was closed by hand and the sign-in is still dead", async () => {
    const before = (await cards()).length;
    await send("/state", { rows: [row()] });
    await (env as any).DB.prepare("UPDATE alert_cards SET closed_at = 1 WHERE kind = 'sign-in-dead' AND closed_at IS NULL").run();
    await send("/state", { rows: [row()] });
    expect((await cards()).slice(before).filter((c) => c.closed_at === null)).toHaveLength(1);
  });

  it("an older answer neither clears it nor closes the card", async () => {
    await send("/state", { rows: [row()] });
    await send("/state", { rows: [row({ state: "ok", reason: "ANSWERED", read_at: Date.now() - 60_000 })] });
    expect(await read()).toEqual([expect.objectContaining({ state: "dead" })]);
    expect((await cards()).filter((c) => c.closed_at === null)).toHaveLength(1);
  });

  it("her plan's own not-full reading never lifts a limit a turn just met", async () => {
    await send("/state", { rows: [row({ place: "plan", state: "limit", reason: "CLAUDE_LIMIT", until: Date.now() + 3_600_000 })] });
    await send("/state", { rows: [row({ place: "plan", state: "ok", reason: "READING", used_pct: 60 })] });
    expect(await read()).toEqual([expect.objectContaining({ state: "limit", reason: "CLAUDE_LIMIT" })]);
    await send("/state", { rows: [row({ place: "plan", state: "ok", reason: "ANSWERED" })] });
    expect(await read()).toEqual([expect.objectContaining({ state: "ok" })]);
  });
});

describe("only the fields the table holds", () => {
  it("has exactly these columns: none for an account name or message text", async () => {
    const columns = async (table: string) => (await all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map((c) => c.name).sort();
    expect(await columns("agent_lane_state")).toEqual(["family", "place", "read_at", "reason", "state", "until", "used_pct"]);
    expect(await columns("agent_turn_status")).toEqual(["agent", "at", "line", "place", "run_id", "skipped"]);
  });

  it("refuses the whole batch for one bad row, and never repeats what was sent", async () => {
    const got = await send("/state", { rows: [row(), row({ family: "codex", reason: "CODEX_NOT_SIGNED_IN", account: "someone@example.test" })] });
    expect(got.status).toBe(400);
    expect(JSON.stringify(got.body)).not.toContain("example.test");
    expect(await read()).toEqual([]);
    expect((await send("/state", { rows: [] })).status).toBe(400);
    expect((await send("/state", { rows: Array.from({ length: 17 }, () => row()) })).status).toBe(400);
    expect((await send("/state", "nonsense")).status).toBe(400);
  });
});

describe("the turn line (r3-d1)", () => {
  it("stores the redacted line, and refuses anything else", async () => {
    const line = "done lane=claude_seat cred=oauth output=2";
    expect((await send("/turn", { place: "cloud", agent: "noelle", line, skipped: ["agy"], run_id: "4242" })).status).toBe(201);
    for (const bad of [
      { place: "cloud", agent: "noelle", line: "done wrote to someone@example.test" },
      { place: "cloud", agent: "noelle", line, message: "the mail she sent" },
      { place: "cloud", agent: "noelle", line, account: "someone@example.test" },
      { place: "cloud", agent: "noelle", line, skipped: ["someone@example.test"] },
    ]) expect((await send("/turn", bad)).status).toBe(400);
    expect(await all("SELECT place, agent, line, skipped, run_id FROM agent_turn_status WHERE run_id = '4242'")).toEqual([
      { place: "cloud", agent: "noelle", line, skipped: "agy", run_id: "4242" },
    ]);
    expect(JSON.stringify(await all("SELECT * FROM agent_turn_status"))).not.toContain("example.test");
  });

  it("a runner's store speaks to the real door: refused once, skipped by the next turn, named in its line", async () => {
    const api = async (method: string, path: string, body?: object) => {
      const res = await apiJson<any>(`/api/agent-lanes${path}`, { method, body, headers: auth });
      if (res.status >= 300) throw new Error(`${res.status}`);
      return res.body.data;
    };
    expect(await laneStore({ api, place: "cloud" }).mark("claude_seat", "SEAT_TOKEN_REFUSED")).toBe(true);
    const next = laneStore({ api, place: "cloud" });
    expect(await next.stopOf("claude_seat")).toBe("SEAT_TOKEN_REFUSED");
    expect(await next.turn("simone", "done", "77")).toBe(true);
    expect(await all("SELECT skipped FROM agent_turn_status WHERE run_id = '77'")).toEqual([{ skipped: "claude" }]);
    expect(await laneStore({ api, place: "mac" }).stopOf("claude_seat")).toBeNull();
  });
});
