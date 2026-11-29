export const GMAIL_TRIES: number;
export type RefusalKind = "transient" | "permission" | "mailbox" | "other";
export interface GoogleRefusal { kind: RefusalKind; status: number; reason: string; detail: string; says: string; plain: string }
export function googleReasons(body: unknown): { reasons: string[]; message: string };
export function googleRefusal(status: number, body: unknown, service?: string): GoogleRefusal;
export function refusalBody(response: Response): Promise<unknown>;
export function retryDelayMs(response: Response, attempt: number): Promise<number | null>;
