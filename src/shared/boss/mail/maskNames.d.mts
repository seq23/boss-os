export declare const MASKED: "mask-names";

export interface MaskedRead {
  instruction: string;
  source: string;
  /** Puts the real names and addresses back into a lane's answer. */
  restore: (answer: string) => string;
}

export declare function maskNames(input: { instruction?: string; source?: string; names?: readonly (string | null | undefined)[] }): MaskedRead;

/** SSN, card and bank account shapes, blanked and never restored. */
export declare function blankNumbers(text: string): string;
