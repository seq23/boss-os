/**
 * NO SENDER GOES AROUND THE ALERT DOOR. Reads the Mac scripts from disk, which the Workers test pool cannot do, so it
 * lives here and not in tests/boss/alertDoor.test.ts.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALERT_KINDS, NOT_ALERTS } from "../src/shared/boss/alertRing.mjs";

describe("no sender goes around the door", () => {
  const ops = new URL("../scripts/ops/", import.meta.url);
  const files = [...readdirSync(ops), ...readdirSync(new URL("lib/", ops)).map((f) => `lib/${f}`)].filter((f) => f.endsWith(".mjs"));
  const source = (f: string) => readFileSync(new URL(f, ops), "utf8");

  it("only notify.mjs talks to the mail provider", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => source(f).includes("api.resend.com"))).toEqual(["notify.mjs"]);
  });

  it("every file that sends names a kind the table knows", () => {
    const senders = files.filter((f) => f !== "notify.mjs" && /\b(postEmployeeMail|sendAsEmployee|sendAs)\s*\(/.test(source(f)));
    expect(senders.length).toBeGreaterThan(8);
    for (const f of senders) expect(source(f), f).toMatch(/\balert: "[a-z-]+"/);
    const named = files.flatMap((f) => [...source(f).matchAll(/\balert: "([a-z-]+)"/g)].map((m) => m[1]!));
    expect(named.filter((k) => !(k in ALERT_KINDS) && !NOT_ALERTS.includes(k))).toEqual([]);
  });
});
