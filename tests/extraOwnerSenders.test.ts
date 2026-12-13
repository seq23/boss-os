import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isOwner } from "../src/shared/boss/intake/mail.mjs";
import { OWNER_SETTING_NAMES } from "../src/shared/boss/settings/ownerAddresses.mjs";
import { toBossEnv } from "../src/worker/bossMount";
import { bossOsProcessEnv, syncPlan } from "../scripts/lib/vault-env.mjs";

describe("extra owner sender configuration", () => {
  beforeEach(() => vi.stubEnv("BOSS_EXTRA_OWNER_SENDERS", ""));
  afterEach(() => vi.unstubAllEnvs());
  it("trims and case-folds every address on the list", () => {
    const extra = " , Work@Example.com, product@example.com , ,";
    for (const address of ["work@example.com", " PRODUCT@EXAMPLE.COM "]) {
      expect(isOwner(address, extra), address).toBe(true);
    }
    for (const address of ["unknown@example.com", "", " ", null, undefined, "other-work@example.com"]) {
      expect(isOwner(address, extra)).toBe(false);
    }
  });

  it.each([undefined, "", " , , "])("an empty list (%s) lets nobody in", (extra) => {
    expect(isOwner("owner@example.com", extra)).toBe(false);
    expect(isOwner("work@example.com", extra)).toBe(false);
    expect(isOwner("", extra)).toBe(false);
  });

  it("passes the Worker binding through the Boss mount", () => {
    const boss = toBossEnv({
      WP_OS_DB: {}, WP_OS_DOCUMENTS: {}, WP_OS_KV: {},
      BOSS_EXTRA_OWNER_SENDERS: "work@example.com",
    } as never);
    expect(boss.BOSS_EXTRA_OWNER_SENDERS).toBe("work@example.com");
  });

  it("allows the same private setting through the vault's Mac and Worker paths", () => {
    const extra = "work@example.com";
    expect(bossOsProcessEnv({ BOSS_EXTRA_OWNER_SENDERS: extra }).BOSS_EXTRA_OWNER_SENDERS).toBe(extra);
    const mapping = JSON.parse(readFileSync("scripts/vault/cloudflare-mapping.json", "utf8"));
    expect(mapping.secret_names).toContain("BOSS_EXTRA_OWNER_SENDERS");
    expect(mapping.not_synced).not.toHaveProperty("BOSS_EXTRA_OWNER_SENDERS");
  });

  it("the Worker sync refuses a vault that lacks any of the four (no built-in list is left to fall back to)", () => {
    const mapping = JSON.parse(readFileSync("scripts/vault/cloudflare-mapping.json", "utf8"));
    const held = Object.fromEntries(mapping.secret_names.map((n: string) => [n, "x"]));
    expect(syncPlan(mapping, held)).toMatchObject({ skipped: [], missing: [], strayOptional: [] });
    for (const name of OWNER_SETTING_NAMES) {
      const { [name]: _gone, ...lacking } = held;
      expect(syncPlan(mapping, lacking).missing, name).toEqual([name]);
    }
    const { BOSS_LEDGER_TOKEN_WESTPEEK: _optional, ...without } = held;
    expect(syncPlan(mapping, without)).toMatchObject({ skipped: ["BOSS_LEDGER_TOKEN_WESTPEEK"], missing: [] });
    const { ANTHROPIC_API_KEY: _gone, ...lacking } = held;
    expect(syncPlan(mapping, lacking).missing).toEqual(["ANTHROPIC_API_KEY"]);
    expect(syncPlan({ secret_names: ["A"], optional_secret_names: ["B"] }, { A: "x" }).strayOptional).toEqual(["B"]);
  });

  it("reads the same environment variable in Mac-side Node callers", () => {
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { isOwner } from './src/shared/boss/intake/mail.mjs';
      console.log(JSON.stringify([isOwner('work@example.com'), isOwner('unknown@example.com'), isOwner('')]));
      process.env.BOSS_EXTRA_OWNER_SENDERS = 'product@example.com';
      console.log(JSON.stringify([isOwner('work@example.com'), isOwner('product@example.com')]));
      console.log(JSON.stringify([isOwner('product@example.com', '')]));
      delete process.env.BOSS_EXTRA_OWNER_SENDERS;
      console.log(JSON.stringify([isOwner('work@example.com'), isOwner('')]));
      process.env.BOSS_EXTRA_OWNER_SENDERS = ' , , ';
      console.log(JSON.stringify([isOwner('work@example.com'), isOwner('')]));
    `], { env: { ...process.env, BOSS_EXTRA_OWNER_SENDERS: " , WORK@EXAMPLE.COM , " }, encoding: "utf8" });
    expect(output.trim().split("\n")).toEqual(["[true,false,false]", "[false,true]", "[false]", "[false,false]", "[false,false]"]);
  });
});
