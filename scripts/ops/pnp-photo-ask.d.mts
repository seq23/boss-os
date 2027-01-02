export function sendPhotoAsk(
  email: { to: string; subject: string; layout: { happened: string; details: string[]; postscript: string; aiLine: string } },
  send?: (who: string, msg: any) => Promise<{ ok: boolean; id?: string | null; error?: string }>,
): Promise<{ ok: boolean; id?: string | null; error?: string }>;
