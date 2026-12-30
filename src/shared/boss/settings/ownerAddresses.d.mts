export type OwnerSettingName = "BOSS_NOTIFY_TO" | "BOSS_EXTRA_OWNER_SENDERS" | "BROKERAGE_MAILBOX" | "BOSS_SIDE_INBOX";
export interface OwnerSettingRule { count: number; atLeast?: boolean; domain?: string; places: readonly ("vault" | "worker" | "cloud" | "mail-fanout")[] }
/** Any environment: a Worker's bindings, `process.env`, or a test's own object. */
type Settings = object | null | undefined;
export const OWNER_SETTINGS: Readonly<Record<OwnerSettingName, OwnerSettingRule>>;
export const OWNER_SETTING_NAMES: readonly OwnerSettingName[];
export class SettingStop extends Error { constructor(name: string, problem: string); setting: string }
export function useSettings(env: Settings): void;
export function addressList(raw: unknown): string[];
export function settingProblem(name: string, env?: Settings): string | null;
export function ownerGmail(env?: Settings): string;
export function brokerageMailbox(env?: Settings): string;
export function sideInbox(env?: Settings): string;
export function ownerGmailIfSet(env?: Settings): string | null;
export function ownerSenders(env?: Settings): string[];
export function senderList(raw: unknown): string[];
export function ownerDoorShut(senders: unknown, env?: Settings): string | null;
export function isBrokerageAddress(address: unknown): boolean;
export function inCloudRun(env?: Settings): boolean;
export function refuseBrokerageInCloud(subject: unknown, env?: Settings): void;
export function brokerageMailboxHere(env?: Settings): string | null;
export function ownerSenderMembershipProblem(name: string, env?: Settings): string | null;
export function settingsReport(env?: Settings, names?: readonly string[]): { name: string; problem: string | null }[];
