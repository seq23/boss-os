export function isCreditChild(childArgs: unknown): boolean;
export function creditGate(childArgs: string[], env: Record<string, string | undefined>, ledger?: { gate(): Promise<{ allow: boolean; line: string }> } | null): Promise<string | null>;
export function withoutKeyAtCap<T extends Record<string, string | undefined>>(env: T, now?: number): Promise<Partial<T>>;
