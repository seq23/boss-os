/** Numbers shaped like an SSN, a card or a bank account, blanked and never restored. */
export declare function blankNumbers(text: string): string;

/** Every text value of parsed JSON through `visit`, ids left alone; a number that could be an ID, card or account is blanked. */
export declare function walkValues(value: unknown, visit: (text: string) => string, key?: string): unknown;

/** The parsed object when the source is JSON, or null when it is plain text. */
export declare function parsedSource(source: string): object | null;

/** A whole source, JSON or plain text, with those numbers blanked. */
export declare function blankSource(source: string): string;
