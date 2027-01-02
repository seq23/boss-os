export function askToBrowse(
  ask: { account: string; business: string; language: string; topic: string },
  o: { api: (method: string, path: string) => Promise<unknown>; mark: (account: string) => unknown; to: string; send: (who: string, msg: any) => Promise<{ ok: boolean; error?: string }> },
): Promise<{ ok: boolean; error?: string; marked?: boolean }>;
