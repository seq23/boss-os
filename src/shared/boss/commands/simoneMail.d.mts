export declare const SIMONE_OWN_MAILBOX: "simone@sequoiataylor.com";
export declare const SIMONE_OWN_SEND_DAILY_CAP: 5;
export declare const NOELLE_OWN_MAILBOX: "noelle@sequoiataylor.com";
export type AssistantKey = "simone" | "noelle";
export declare const ASSISTANT_SENDERS: Readonly<Record<AssistantKey, Readonly<{ key: AssistantKey; name: string; mailbox: string; source: string }>>>;
export declare const ASSISTANT_MAILBOXES: readonly string[];
export declare const FORBIDDEN_SIMONE_DOMAINS: readonly ["spry.vc"];
export declare function isForbiddenDomain(address: unknown): boolean;
export declare function claimsSequoiaName(subject: unknown, body: unknown): boolean;
export declare function validateSimoneOwnSend(
  input: { from?: unknown; to?: unknown; subject?: unknown; body?: unknown } | null | undefined,
  options?: { sentToday?: number; dailyCap?: number; sender?: AssistantKey },
):
  | { ok: true; from: string; replyTo: string; to: string; subject: string; body: string }
  | { ok: false; code: string; reason: string };
export declare function simoneSendDecision(input: {
  to: string;
  subject: string;
  taskId: string;
  recipientName?: string | null;
  sender?: AssistantKey;
}): {
  by: string;
  business: string;
  kind: string;
  what: string;
  why: string;
  undo: string;
  source: string;
  source_ref: string;
};
export declare function validateDraftForHer(
  input: { channel?: unknown; from?: unknown;
    business?: unknown; to?: unknown; recipient_name?: unknown; subject?: unknown; body?: unknown } | null | undefined,
):
  | { ok: true; channel: "decide" | "gmail_draft"; from: string; to: string; recipientName: string | null; subject: string; body: string; requiresTap: true; requiresGoogleAllow: boolean }
  | { ok: false; code: string; reason: string };
