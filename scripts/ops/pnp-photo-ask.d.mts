export function sendPhotoAsk(
  email: { to: string; subject: string; text: string; html: string },
  send?: (who: string, msg: any) => Promise<{ ok: boolean; id?: string | null; error?: string }>,
): Promise<{ ok: boolean; id?: string | null; error?: string }>;
