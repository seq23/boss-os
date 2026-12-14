import type { ReplyMode } from "./lane.mjs";
export function businessOfRepo(repo: string | null | undefined): string | null;
export function correctionIn(text: string | null | undefined, mode: ReplyMode | "empty"): { kind: "change" | "hold"; note: string } | null;
