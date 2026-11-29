/** Types for copiedText.mjs: word runs a draft copied from what a run read. */
export declare const SHINGLE: number;
export declare function wordsOf(text: string): string[];
export interface CopyLedger {
  add(text: string): void;
  copiedInto(draft: string): string | null;
  readonly size: number;
}
export declare function copyLedger(): CopyLedger;
export declare function addedLines(patch: string): string;
