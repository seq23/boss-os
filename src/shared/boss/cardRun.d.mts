export declare const CARD_ROOT: string;
export declare const CARD_SEAT: string;
export declare const CARD_LOCK: string;
export declare function cardDir(taskId: string): string;
export declare function isCardRun(envelope: unknown): boolean;
export declare function cardShapeFault(envelope: unknown): string | null;
export declare function draftOf(reply: unknown): string;
export declare function readableReply(reply: unknown): string;
