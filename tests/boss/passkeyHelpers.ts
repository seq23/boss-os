/**
 * A phone in software: a P-256 key that answers a registration and a tap byte for byte as a real passkey does, so
 * the Worker's own WebAuthn checks run on real signatures. Each option spoils one thing a forger would get wrong.
 */
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { env } from "cloudflare:test";
import { expect } from "vitest";
import { apiJson } from "./helpers";
import { ORIGIN, RP_ID } from "../../src/worker/boss/agentBridge/passkey";

export interface Spoil {
  origin?: string;
  rpId?: string;
  crossOrigin?: boolean;
  /** false: the phone did not check it was her (no Face ID). */
  verified?: boolean;
  /** Sign with a different key than the one saved under this id. */
  forge?: boolean;
  id?: string;
}

const utf8 = (s: string) => new TextEncoder().encode(s);
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>));
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
};
const b64 = (b: Uint8Array) => isoBase64URL.fromBuffer(b as Uint8Array<ArrayBuffer>);
const u8 = (b: string) => new Uint8Array(isoBase64URL.toBuffer(b));
const pair = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;

/** WebCrypto signs r and s side by side; an authenticator sends them as DER. */
function der(raw: Uint8Array): Uint8Array {
  const int = (part: Uint8Array) => {
    let i = 0;
    while (i < part.length - 1 && part[i] === 0) i++;
    const body = part.subarray(i);
    const value = body[0]! & 0x80 ? join(new Uint8Array([0]), body) : body;
    return join(new Uint8Array([0x02, value.length]), value);
  };
  const both = join(int(raw.subarray(0, 32)), int(raw.subarray(32)));
  return join(new Uint8Array([0x30, both.length]), both);
}

export interface Phone { id: string; keys: CryptoKeyPair; count: number; synced?: boolean }

export async function newPhone(): Promise<Phone> {
  return { id: b64(crypto.getRandomValues(new Uint8Array(16))), keys: await pair(), count: 0 };
}

const clientData = (type: string, challenge: string, spoil: Spoil) =>
  utf8(JSON.stringify({ type, challenge, origin: spoil.origin ?? ORIGIN, crossOrigin: spoil.crossOrigin ?? false }));

/** UP, UV (unless not verified), BE and BS (a synced passkey), and AT when a key is attached. */
async function authData(phone: Phone, spoil: Spoil, attached?: Uint8Array) {
  const flags = 0x01 | (spoil.verified === false ? 0 : 0x04) | 0x08 | 0x10 | (attached ? 0x40 : 0);
  const count = new Uint8Array(4);
  new DataView(count.buffer).setUint32(0, phone.synced ? 0 : ++phone.count);
  return join(await sha256(utf8(spoil.rpId ?? RP_ID)), new Uint8Array([flags]), count, attached ?? new Uint8Array());
}

/** The answer to "make a passkey". */
export async function attest(phone: Phone, challenge: string, spoil: Spoil = {}) {
  const point = new Uint8Array((await crypto.subtle.exportKey("raw", phone.keys.publicKey)) as ArrayBuffer);
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([
    [1, 2], [3, -7], [-1, 1], [-2, point.slice(1, 33)], [-3, point.slice(33)],
  ]));
  const id = u8(phone.id);
  const attached = join(new Uint8Array(16), new Uint8Array([id.length >> 8, id.length & 0xff]), id, new Uint8Array(cose));
  const attestationObject = isoCBOR.encode(new Map<string, unknown>([
    ["fmt", "none"], ["attStmt", new Map()], ["authData", await authData(phone, spoil, attached)],
  ]) as never);
  return {
    id: phone.id, rawId: phone.id, type: "public-key" as const, clientExtensionResults: {},
    response: { clientDataJSON: b64(clientData("webauthn.create", challenge, spoil)), attestationObject: b64(new Uint8Array(attestationObject)), transports: ["internal" as const] },
  };
}

/** The answer to "tap to say yes". */
export async function assertion(phone: Phone, challenge: string, spoil: Spoil = {}) {
  const data = clientData("webauthn.get", challenge, spoil);
  const auth = await authData(phone, spoil);
  const key = spoil.forge ? (await pair()).privateKey : phone.keys.privateKey;
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, join(auth, await sha256(data))));
  const id = spoil.id ?? phone.id;
  return {
    id, rawId: id, type: "public-key" as const, clientExtensionResults: {},
    response: { clientDataJSON: b64(data), authenticatorData: b64(auth), signature: b64(der(raw)) },
  };
}

/** The tap as the header carries it. */
export const asHeader = (response: unknown) => isoBase64URL.fromUTF8String(JSON.stringify(response));

/** Her phone, registered through the real routes. Each call it returns carries a tap for exactly that request. */
let codes = 0;
export async function herPhone() {
  const code = `invented-shared-code-${++codes}`.padEnd(40, "c");
  Object.assign(env, { BRIDGE_PASSKEY_SETUP_CODE: code });
  const phone = await newPhone();
  const asked = await apiJson<any>("/api/agent-bridge/owner/passkeys/options", { method: "POST", body: { code } });
  const saved = await apiJson<any>("/api/agent-bridge/owner/passkeys", { method: "POST", body: { response: await attest(phone, asked.body.data.challenge) } });
  expect(saved.status).toBeLessThan(300);
  return async (path: string, body: unknown) => {
    const tap = await apiJson<any>("/api/agent-bridge/owner/taps", { method: "POST", body: { method: "POST", path, body } });
    const header = asHeader(await assertion(phone, tap.body.data.challenge));
    return apiJson<any>(path, { method: "POST", body, headers: { "x-bridge-tap": header } });
  };
}
