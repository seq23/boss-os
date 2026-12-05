import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs, no types
import { cmdBet } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs, no types
import { VERBS } from "../scripts/ops/noelle-broker.mjs";
// @ts-expect-error plain .mjs, no types
import { FILE_ARGS } from "../scripts/ops/noelle-broker-client.mjs";

const file = (body: string) => { const d = mkdtempSync(join(tmpdir(), "bet-")); const f = join(d, "bet.json"); writeFileSync(f, body); return f; };

describe("noelle-tool bet (her bet-log tool)", () => {
  it("sends her run id with the bet and prints the opened bet", async () => {
    const sent: any[] = [];
    const api = async (m: string, p: string, b: any) => { sent.push([m, p, b]); return { written: true, id: "bet-1", judge_day: "2027-01-04" }; };
    const logs: string[] = []; const log = console.log; console.log = (s: string) => logs.push(s);
    try { await cmdBet(file('{"action":"open","business":"keepmyproof","playbook":"pb:keepmyproof:0123456789ab"}'), api, { NOELLE_RUN_ID: "noelle-test-1" }); } finally { console.log = log; }
    expect(sent).toEqual([["POST", "/bet", { action: "open", business: "keepmyproof", playbook: "pb:keepmyproof:0123456789ab", run: "noelle-test-1" }]]);
    expect(logs).toEqual(["OUTPUT bet bet-1 opened, judged on or after 2027-01-04"]);
  });

  it("a refusal or an unanswered bet log is a NAMED STOP, never a done line", async () => {
    await expect(cmdBet(file("{}"), async () => ({ written: false, why: "NAMED STOP [BET_OPEN] TEST" }), {})).rejects.toThrow("[BET_OPEN]");
    await expect(cmdBet(file("{}"), async () => null, {})).rejects.toThrow("[BET_NOT_WRITTEN]");
    await expect(cmdBet(file("not json"), async () => ({ written: true }), {})).rejects.toThrow("[BET_SHAPE]");
    await expect(cmdBet(file("[1]"), async () => ({ written: true }), {})).rejects.toThrow("[BET_SHAPE]");
  });

  it("the broker and her client both carry the verb with its file", () => {
    expect(VERBS.bet).toMatchObject({ n: [1], files: [0], via: "noelle" });
    expect(FILE_ARGS.bet).toEqual([0]);
  });
});
