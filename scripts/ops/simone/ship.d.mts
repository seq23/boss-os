import type { spawnSync } from "node:child_process";

export declare const OWNER_SOURCES: string[];
export declare const HER_YES_CLASSES: string[];
export type Asked = { covers: boolean; explicit_yes: boolean; quote: string; quote_is_public_safe: boolean };
export declare const SIMONE: { name: string; role: string };
export type AskInput = { words: string; replyingTo?: string; title: string; body: string; diff: string; agent?: { name: string; role: string } };
export declare function readAsk(input: AskInput, run?: typeof spawnSync | ((...args: any[]) => unknown)): Asked | null;
export declare const namesPr: (words: string, pr: number) => boolean;
export declare function ownerQuote(words: string, asked: { quote: string; quote_is_public_safe: boolean },
  hasCredential?: (text: string) => boolean): string | null;
export declare function shipGate(input: AskInput & { pr: number; classes: (string | null)[] },
  deps?: { readAskOf?: (input: AskInput) => unknown; hasCredential?: (text: string) => boolean }):
  Promise<{ ok: true; quote: string } | { ok: false; code: string; why: string }>;
