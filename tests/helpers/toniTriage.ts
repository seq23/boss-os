/**
 * Fixtures for Toni's metadata triage (toni-mail.mjs, 29 Nov 2026): a `headers` seam that answers from the
 * test's own messages, and a reader wrapper that opens every triaged message and hands full-thread reads on.
 */
type Message = { id: string; internalDate: number; headers: { from?: string; subject?: string } };
type ReadInput = { source: string; instruction?: string };

export const headersFrom = (messages: Message[]) => async (ids: string[]) => ids.map((id) => {
  const message = messages.find((m) => m.id === id);
  if (!message) throw new Error(`fixture has no message ${id}`);
  return { id, from: message.headers.from ?? "", subject: message.headers.subject ?? "", at: message.internalDate };
});

export const isTriage = (input: ReadInput) => Array.isArray(JSON.parse(input.source).messages);

/** Triage marks every message worth opening; full-thread reads go to `full`. */
export const openAll = <T>(full: (input: ReadInput) => Promise<T>) => async (input: ReadInput) => {
  if (!isTriage(input)) return full(input);
  const ids = JSON.parse(input.source).messages.map((m: { id: string }) => m.id);
  return { status: "ok", provider: "workers-ai", text: JSON.stringify({ messages: ids.map((id: string) => ({ id, worth: true })) }), inTokens: 1, outTokens: 1 } as never;
};
