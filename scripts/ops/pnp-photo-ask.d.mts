export function sendPhotoAsk(
  email: Pick<ReturnType<typeof import("../../src/shared/boss/pnp/photoAsk.mjs").photoAskEmail>, "to" | "subject" | "owner" | "layout">,
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean; id?: string | null; error?: string }>;
