export function brainsNamed(map?: any): string[];
export function checkMap(map: any, readBrain: (slug: string) => string | null, opts?: { today?: string }): { verdict: "PASS" | "DRIFT" | "UNREAD"; read: number; lines: string[] };
export function brainReader(dir: string): (slug: string) => string | null;
