export function sendPhotoAsk(
  email: { to: string; subject: string; layout: { happened: string; details: string[]; postscript: string; aiLine: string } },
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean; id?: string | null; error?: string }>;
