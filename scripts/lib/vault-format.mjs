/**
 * The vault file's format, in one place: AES-256-GCM over a JSON map, as base64 of nonce(12) | tag(16) | text.
 * Used by scripts/vault/vault.mjs and by the restore drill (scripts/backup/secrets-drill.mjs).
 * `openVault` throws on a wrong key, a changed file or a wrong shape; it never returns part of a vault.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const AAD = Buffer.from("west-peek-os-vault:v1", "utf8");

export function sealVault(key, secrets) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(JSON.stringify(secrets), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ct]).toString("base64");
}

export function openVault(key, payloadB64) {
  const raw = Buffer.from(payloadB64, "base64");
  if (raw.length < 28) throw new Error("Vault payload is corrupt (too short).");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAAD(AAD);
  decipher.setAuthTag(raw.subarray(12, 28));
  let secrets;
  try {
    secrets = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
  } catch {
    throw new Error("Vault decryption failed (wrong key or tampered payload). Fail closed.");
  }
  if (typeof secrets !== "object" || secrets === null || Array.isArray(secrets)) throw new Error("Vault payload shape invalid.");
  return secrets;
}
