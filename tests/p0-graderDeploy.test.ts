/**
 * THE GRADER'S MAIL RULE AND ITS SCHEDULE. HOW IT BREAKS:
 *   - the deploy overwrites a rule that sends the address somewhere else, or touches anything but that one address;
 *   - a rule that could not be made reads as made;
 *   - the cron on the Schedule is not the one the Worker really has.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureRule } from "../scripts/deploy/grader.mjs";
import schedule from "../src/shared/boss/schedule/manifest.json";
import { GRADER_ADDRESS } from "../src/grader/grade";

function cloudflare(rules: unknown[], ok = true) {
  const writes: Array<{ method: string; url: string; body: { matchers: unknown; actions: unknown } }> = [];
  const impl = (async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method) writes.push({ method: init.method, url, body: JSON.parse(init.body!) });
    const result = url.includes("/zones?") ? [{ id: "zone-invented" }] : init?.method ? { id: "rule-invented" } : rules;
    return new Response(JSON.stringify({ success: ok, result }), { status: ok ? 200 : 403 });
  }) as typeof fetch;
  return { impl, writes };
}

describe("the grader's mail rule", () => {
  it("adds one literal rule for its own address and nothing else", async () => {
    const cf = cloudflare([]);
    expect(await ensureRule("token-invented", cf.impl)).toBe("made");
    expect(cf.writes).toHaveLength(1);
    expect(cf.writes[0]).toMatchObject({
      method: "POST",
      body: { matchers: [{ type: "literal", field: "to", value: GRADER_ADDRESS }], actions: [{ type: "worker", value: ["boss-os-grader"] }] },
    });
  });

  it("never rewrites a rule that sends the address elsewhere", async () => {
    const cf = cloudflare([{ enabled: true, matchers: [{ type: "literal", value: GRADER_ADDRESS }], actions: [{ type: "worker", value: ["another"] }] }]);
    expect(await ensureRule("token-invented", cf.impl)).toContain("NOT MADE");
    expect(cf.writes).toEqual([]);
  });

  it("says when Cloudflare refused or there is no token", async () => {
    expect(await ensureRule("token-invented", cloudflare([], false).impl)).toBe("NOT MADE: Cloudflare answered 403");
    expect(await ensureRule("", cloudflare([]).impl)).toContain("NOT MADE");
  });
});

describe("the grader's Schedule row", () => {
  it("binds each OS's own grader door and nothing else", () => {
    const toml = readFileSync(new URL("../workers/grader/wrangler.toml", import.meta.url), "utf8");
    const live = toml.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(live).toContain('binding = "BOSS"\nservice = "boss-os"\nentrypoint = "GraderDoor"');
    expect(live).toContain('binding = "WPOS"\nservice = "west-peek-os"\nentrypoint = "GraderDoor"');
    expect(live.match(/\[\[services\]\]/g)).toHaveLength(2);
    expect(live).not.toMatch(/d1_databases|r2_buckets|kv_namespaces/);
  });

  // A grader that never started has no run to watch: her morning email says "could not check"
  // (tests/morningMemory.test.ts). Once it has run, the run-record watch flags it going quiet.
  it("names the cron the Worker really has, and keeps the forced drill", () => {
    const toml = readFileSync(new URL("../workers/grader/wrangler.toml", import.meta.url), "utf8");
    const row = schedule.rows.find((r) => r.id === "boss-os-grader") as unknown as { trigger: { crons: string[] } };
    expect(toml).toContain(`crons = ${JSON.stringify(row.trigger.crons)}`);
    expect(toml).toMatch(/FORCE_RED = "\d{4}-\d{2}-\d{2}:simone"/);
  });
});
