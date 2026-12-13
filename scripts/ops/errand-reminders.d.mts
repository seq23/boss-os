export function ancestralReminder(api: any, fetchImpl?: typeof fetch, senders?: (who: string) => any[]): Promise<{ line: string; sent: boolean; failed?: string }>;
export function hicksUpdateNotice(api: any, fetchImpl?: typeof fetch, senders?: (who: string) => any[]): Promise<{ line: string; sent: boolean; failed?: string }>;
export function ancestralMail(notice: Record<string, any>): any;
export function hicksMail(notice: Record<string, any>, version?: number | null): any;
export function followupMail(notice: Record<string, any>): any;
export function simoneFollowupsDue(api: any, fetchImpl?: typeof fetch, senders?: (who: string) => any[]): Promise<{ line: string; sent: number; failed: string[] }>;
export function govMail(row: { lane: string; kind: string; subject: string; body: string; to: string | null }, ownerTo?: string): { to: string; subject: string; layout: import("../../src/shared/boss/gov/core").GovLayout; owner?: { layout: string; why: string } } | null;
export function govOutbox(api: any, fetchImpl?: typeof fetch, senders?: (who: string) => any[]): Promise<{ line: string; failed: string[] }>;
