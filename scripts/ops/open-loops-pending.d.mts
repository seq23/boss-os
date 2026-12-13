type Row = Record<string, unknown> & { id: string };
type Read = (input: any) => Promise<any>;
export function readInput(row: Row, privateRead: Record<string, unknown>): Record<string, unknown>;
export function readPending(o: { read: Read; api: { list: () => Promise<Row[]>; verdict: (id: string, v: unknown) => Promise<unknown> }; privateRead: Record<string, unknown> }): Promise<{ read: number; waiting: number; failed: { id: string; why: string }[] }>;
