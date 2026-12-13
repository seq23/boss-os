/** Types for Zora's Open Loops owners duty. See open-loops-owners.mjs. */
export declare const BATCH: number;
export declare const TOOL_OWNERS: readonly string[];
export declare const OWNER_INSTRUCTION: string;
export declare const OWNER_JSON: Record<string, unknown>;
export function rowsNeedingSeat(loops: any[], seatIds: string[]): any[];
export function seatChoices(employees: any[]): { id: string; name: string; role: string; job: string }[];
export function checkOwners(answer: any, rowIds: string[], seatIds: string[]): Map<string, { seat: string; why: string }>;
export function batchInput(batch: any[], seats: any[], priv: boolean, privateRead: Record<string, unknown>): Record<string, unknown>;
export function nameOwners(deps: { loops: any[]; employees: any[]; read: (input: any) => Promise<any>; parse: (text: string) => any; put: (id: string, body: any) => Promise<unknown>; privateRead: Record<string, unknown> }): Promise<any>;
