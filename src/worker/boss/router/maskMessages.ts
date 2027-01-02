import type { ChatMessage } from "./types";

export interface MaskedMessages { messages: ChatMessage[]; restore: (answer: string) => string }

/** One routed call with every person's name masked the one way mail is (`mail/maskNames.mjs`). Throws when it cannot mask. */
export async function maskMessages(messages: ChatMessage[]): Promise<MaskedMessages> {
  const { maskNames } = await import("../../../shared/boss/mail/maskNames.mjs");
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const rest = messages.filter((m) => m.role !== "system");
  const out = maskNames({ instruction: system, source: JSON.stringify(rest.map((m) => m.content)) });
  const contents = JSON.parse(out.source) as string[];
  return {
    messages: [
      ...(out.instruction ? [{ role: "system" as const, content: out.instruction }] : []),
      ...rest.map((m, i) => ({ ...m, content: contents[i]! })),
    ],
    restore: out.restore,
  };
}
