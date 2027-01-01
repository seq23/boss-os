/**
 * NO SENDER GOES AROUND THE ALERT DOOR. Reads the Mac scripts from disk, which the Workers test pool cannot do, so it
 * lives here and not in tests/boss/alertDoor.test.ts.
 */
import { readFileSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALERT_KINDS, NOT_ALERTS } from "../src/shared/boss/alertRing.mjs";
import { sendAsEmployee } from "../scripts/ops/notify.mjs";

describe("no sender goes around the door", () => {
  const ops = new URL("../scripts/ops/", import.meta.url);
  const files = [...readdirSync(ops), ...readdirSync(new URL("lib/", ops)).map((f) => `lib/${f}`)].filter((f) => f.endsWith(".mjs"));
  const source = (f: string) => readFileSync(new URL(f, ops), "utf8");

  it("only notify.mjs talks to the mail provider", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => source(f).includes("api.resend.com"))).toEqual(["notify.mjs"]);
  });

  it("every file that sends names a kind the table knows", () => {
    // lib/duty-kit.mjs only defines sendAs and passes the kind on; its callers are the senders.
    const senders = files.filter((f) => f !== "notify.mjs" && f !== "lib/duty-kit.mjs" && /\b(postEmployeeMail|sendAsEmployee|sendAs)\s*\(/.test(source(f)));
    expect(senders.length).toBeGreaterThan(8);
    for (const f of senders) expect(source(f), f).toMatch(/\balert: "[a-z-]+"/);
    const named = files.flatMap((f) => [...source(f).matchAll(/\balert: "([a-z-]+)"/g)].map((m) => m[1]!));
    expect(named.filter((k) => !(k in ALERT_KINDS) && !NOT_ALERTS.includes(k))).toEqual([]);
  });
});

describe("a card that cannot be raised", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(["refuses it", "cannot be reached"])("still sends the email, and says so, when Boss OS %s", async (how) => {
    const dir = await mkdtemp(join(tmpdir(), "held-"));
    for (const [k, v] of [["VITEST", ""], ["NODE_ENV", ""], ["BOSS_OS_MAIL_KEY", "re_fixture_key_for_the_send_gate"],
      ["BOSS_PASSCODE", "fixture"], ["BOSS_OS_HELD_MAIL_DIR", dir]] as const) vi.stubEnv(k, v);
    const said: string[] = [];
    vi.spyOn(console, "error").mockImplementation((words) => void said.push(String(words)));
    const mails: unknown[] = [];
    const fake = (async (url: unknown, init: any) => {
      if (String(url).includes("resend")) mails.push(JSON.parse(init.body));
      if (String(url).endsWith("/api/boss/alarms/alert")) {
        if (how === "cannot be reached") throw new Error("network down");
        return new Response("no", { status: 500 });
      }
      return Response.json({ id: "re_fixture", data: {} });
    }) as typeof fetch;
    try {
      await sendAsEmployee("Simone", { to: "owner@example.com", subject: `TEST note, Boss OS ${how}`,
        text: "TEST. Nothing is wrong; these words are invented.", owner: { layout: "note", why: "TEST" }, alert: "job-alert" } as any, fake);
      expect(mails).toHaveLength(1);
      expect(said.filter((words) => words.includes("ALERT_CARD_NOT_RAISED"))).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
