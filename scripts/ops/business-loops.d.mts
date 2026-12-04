export function siteUp(domain: string, fetchImpl?: (url: string, init?: any) => Promise<Response>, timeoutMs?: number): Promise<{ state: string; line: string }>;
export function readBusiness(entry: any, deps: any): Promise<Array<{ key: string; state: string; line: string }>>;
export function businessLines(entry: any, readings: any[], prev: Record<string, string>): { status: string; moved: Array<{ key: string; text: string }>; stop: Array<{ key: string; text: string }> };
export function main(argv?: string[], deps?: any): Promise<number>;
