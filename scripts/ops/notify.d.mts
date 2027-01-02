export interface EmployeeSender { from: string; key: string | undefined; reply_to: string; tag: string | null; name?: string; fallback?: boolean }
export type FallbackSender = (who: { label: string; local: string; tag: string | null }) => EmployeeSender;
export const FALLBACK_FROM: string;
export const FALLBACK_STOP: string;
export function sendersFor(who: string | null | undefined, opts?: { fallback?: FallbackSender }): EmployeeSender[];
export function employeeMail(
  sender: EmployeeSender,
  msg: {
    to: string | string[]; subject: string; text?: string; html?: string; refs?: string[];
    files?: Array<{ name: string; bytes: number; path?: string | null; drive_url?: string | null }>;
    layout?: { happened: string; needs?: string[]; details?: Array<string | { heading: string }>; sections?: unknown[]; footer?: string | null } | null;
    prelaid?: { subject: string; text: string; html: string; refs: string[]; layout?: string; minimum?: import("../../src/shared/boss/mail/ownerLayout.mjs").OwnerMinimum } | null;
    /** The owner layout (7 Nov 2026): why she is getting it, whether she must act, the layout. */
    owner?: Omit<import("../../src/shared/boss/mail/ownerLayout.mjs").OwnerSpec, "who" | "subject"> | null;
    context?: string | null;
    /** Message-IDs this answers, oldest first: In-Reply-To the newest, References all. */
    thread?: string[];
  },
): { from: string; to: string[]; reply_to: string; subject: string; text: string; html: string; headers?: Record<string, string>; attachments?: Array<{ filename: string; content: string }> };
export function postEmployeeMail(sender: EmployeeSender, payload: ReturnType<typeof employeeMail>, fetchImpl?: typeof fetch, opts?: { context?: string | null; seen?: Set<string>; idempotencyKey?: string | null; approval?: "none" | "partner" | "typed" | null }): Promise<Response>;
/** The door on what would be sent: every repair made, what is still wrong, and whether it must go anyway. */
export function throughTheDoor(sender: Partial<EmployeeSender> | null, payload: Record<string, any>, approval?: string | null): { payload: Record<string, any>; repaired: string[]; problems: string[]; mustGo: boolean };
/** Her address, from BOSS_NOTIFY_TO (the vault or a cloud run's secret); never written in this repo. */
export function ownerTo(env?: Record<string, string | undefined>): string;
export const NO_OWNER_ADDRESS: string;
export function sendAsEmployee(who: string, msg: Parameters<typeof employeeMail>[1] & { approval?: "none" | "partner" | "typed" | null; context?: string | null; alert?: string; alertKey?: string }, fetchImpl?: typeof fetch): Promise<{ ok: boolean; id?: string | null; from?: string; fallback?: boolean; error?: string }>;
export function namesOnce(names: readonly string[]): string;
export function filesAt(paths: readonly string[]): Array<{ name: string; bytes: number; path: string | null }>;
export const EMPLOYEE_LOCAL_PARTS: string[];
export const FUND_SIDE_CHASSIS_SENDERS: string[];
export function mailGate(payload: { subject?: string; text?: string; html?: string; headers?: Record<string, string> }): string[];
export function heldDir(): string;
export function mailStateDir(envName: string, leaf: string, env?: Record<string, string | undefined>): string;
export function holdMail(sender: EmployeeSender, payload: ReturnType<typeof employeeMail>, problems: string[], fetchImpl?: typeof fetch, opts?: { sentAnyway?: boolean }): Promise<Response>;

export function plainOrSimplified(payload: any): { payload: any; simplified: string[] | null; held: string[] | null; best?: any };
export const ERRAND_FROM: string;
export const ERRAND_REPLY_TO: string;
export function errandMail(i: { to: string; subject: string; text: string; cc?: string[]; inReplyTo?: string | null; unsubscribe?: string | null; business?: string | null; sender?: string }): { from: string; to: string[]; reply_to: string; subject: string; text: string; html?: string; cc?: string[]; headers?: Record<string, string> };
export function errandPayloadProblems(p: Record<string, any>, o?: { owner?: string }): string[];
export function postErrandMail(payload: Record<string, any>, fetchImpl?: typeof fetch, o?: { key?: string; commandId?: string | null; idempotencyKey?: string | null }): Promise<{ ok: true; id: string } | { ok: false; error: string; duplicate?: "sent_elsewhere" | "busy" }>;
export function resendDuplicate(status: number, body: unknown): "sent_elsewhere" | "busy" | null;
export function responseDuplicate(res: Response): Promise<"sent_elsewhere" | "busy" | null>;

export function archiveSentMail(payload: Record<string, any>, id: string, fetchImpl?: typeof fetch, opts?: { commandId?: string | null; key?: string | null; trackErrandThread?: boolean }): Promise<boolean>;
export function flushSentMail(fetchImpl?: typeof fetch, directory?: string, opts?: { errandKey?: string | null }): Promise<boolean>;
export function resendRecord(id: string, key: string | null | undefined, fetchImpl?: typeof fetch): Promise<{ message_id?: string; last_event?: string } & Record<string, unknown>>;
export function raiseCard(sender: { name: string }, card: { kind: string; subject: string; key?: string | null }, fetchImpl: typeof fetch, seen: Set<string>, after?: string): Promise<boolean>;
