export declare const MAX_MAIL_NEEDS_YOU: 5;
export declare const INBOX_TIDY_MODE: "dry-run";
export interface PersonalMailThread {
  id: string;
  from: string;
  fromName?: string | null;
  subject: string;
  summary?: string | null;
  receivedAt?: number;
  hasListUnsubscribe?: boolean;
  lastMessageFromOwner?: boolean;
  isAutomated?: boolean;
  ownerRepliedBefore?: boolean;
  ownerOpenedBefore?: boolean;
  important?: boolean;
  directQuestion?: boolean;
  draftText?: string | null;
  tapToken?: string | null;
}
export declare function isHumanThreadNeedingReply(thread: PersonalMailThread | null | undefined): boolean;
export declare function buildMailNeedsYouSection(
  threads: PersonalMailThread[] | null | undefined,
  options?: { inboxUnreadError?: string | null; tapBaseUrl?: string },
): { stop: string | null; section: { title: string; note: string; cards: unknown[] } | null; count: number | null };
