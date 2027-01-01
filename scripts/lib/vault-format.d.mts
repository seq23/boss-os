/** Types for scripts/lib/vault-format.mjs (the Mac scripts are plain ESM; tests import them). */
export declare function sealVault(key: Uint8Array, secrets: Record<string, string>): string;
export declare function openVault(key: Uint8Array, payloadB64: string): Record<string, string>;
