export function header(at?: Date): string;
export function topicLine(slug: string): string;
export function fileFor(brain: { slug?: string; body_md: string }, at?: Date): string;
export function pull(opts?: { out?: string; passcode?: string; fetchImpl?: typeof fetch; origin?: string; now?: Date; say?: (line: string) => void }): Promise<string[]>;
