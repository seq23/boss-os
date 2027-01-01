/**
 * The secrets vault's restore drill on a scratch folder (agents plan, p0-sec): a restored copy prints its
 * entry count and no value; a plain-text, wrong-key, empty or incomplete copy is a named stop. Invented values.
 */
import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { openVault, sealVault } from "../scripts/lib/vault-format.mjs";

const VAULT = ".west-peek-os/vault/secrets.vault";
const KEY = "_vault-key/west-peek-os-vault.master-key";
const SECRETS = { INVENTED_ONE: "invented-value-aaa111", INVENTED_TWO: "invented-value-bbb222" };

const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function copy(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "secrets-drill-"));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const drill = (dir: string) => {
  const run = spawnSync(process.execPath, [join(__dirname, "../scripts/backup/secrets-drill.mjs"), dir], { encoding: "utf8" });
  return { code: run.status, out: run.stdout + run.stderr };
};

const noValue = (out: string) => {
  for (const [name, value] of Object.entries(SECRETS)) {
    expect(out).not.toContain(value);
    expect(out).not.toContain(name);
  }
};

describe("the secrets vault restore drill", () => {
  const key = randomBytes(32);
  const keyFile = `${btoa(String.fromCharCode(...key))}\n`;

  it("opens a restored copy and prints the count of entries and no name or value", () => {
    const run = drill(copy({ [VAULT]: `${sealVault(key, SECRETS)}\n`, [KEY]: keyFile }));
    expect(run).toEqual({ code: 0, out: "OUTPUT vault restore: 2 entries\n" });
    noValue(run.out);
  });

  it("fails an unencrypted copy by name, without printing it", () => {
    for (const plain of [JSON.stringify(SECRETS), "INVENTED_ONE=invented-value-aaa111\n"]) {
      const run = drill(copy({ [VAULT]: plain, [KEY]: keyFile }));
      expect(run.code).toBe(1);
      expect(run.out).toContain("NAMED STOP [VAULT_COPY_NOT_ENCRYPTED]");
      noValue(run.out);
    }
  });

  it("never passes a copy it cannot open: wrong key, changed file, nothing inside, a missing part", () => {
    const sealed = sealVault(key, SECRETS);
    const changed = Buffer.from(sealed, "base64");
    changed[changed.length - 1] ^= 1;
    const cases: Array<[Record<string, string>, string]> = [
      [{ [VAULT]: sealed, [KEY]: btoa(String.fromCharCode(...randomBytes(32))) }, "VAULT_COPY_UNREADABLE"],
      [{ [VAULT]: changed.toString("base64"), [KEY]: keyFile }, "VAULT_COPY_UNREADABLE"],
      [{ [VAULT]: sealVault(key, {}), [KEY]: keyFile }, "VAULT_COPY_EMPTY"],
      [{ [VAULT]: sealed }, "VAULT_KEY_MISSING"],
      [{ [KEY]: keyFile }, "VAULT_COPY_MISSING"],
    ];
    for (const [files, code] of cases) {
      const run = drill(copy(files));
      expect(run.code).toBe(1);
      expect(run.out).toContain(`NAMED STOP [${code}]`);
      expect(run.out).not.toContain("OUTPUT");
      noValue(run.out);
    }
  });

  it("keeps the format the vault on her Mac already uses", () => {
    expect(openVault(key, sealVault(key, SECRETS))).toEqual(SECRETS);
  });
});
