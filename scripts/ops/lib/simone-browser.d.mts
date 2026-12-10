export const SIMONE_BROWSER_PROFILE: string;
export const ACTIONS: readonly string[];
export const EFFECTS: readonly string[];
export const STOP_TEXT: Readonly<Record<"PASSWORD" | "CAPTCHA" | "PAYMENT" | "TERMS", string>>;
export function extractBookingProof(text: string): { confirmation_number: string | null; cancellation_policy: string | null };
export function blockedRequest(url: string): boolean;
export function normalUrl(url: string): string | null;
export function urlsInText(text: string): string[];
export function searchResultUrls(log: string): string[];
export function actionStop(input: {
  action: string;
  effect: string;
  element: Record<string, unknown>;
  page: Record<string, unknown>;
}): "PASSWORD" | "CAPTCHA" | "PAYMENT" | "TERMS" | null;
export function createSimoneBrowser(input?: {
  ownerText?: string;
  searchLog?: string | null;
  hasCredential?: (text: string) => boolean;
  agent?: "simone" | "noelle";
  onlyAccounts?: boolean;
  launchOpen?: () => Promise<{ context: unknown }>;
  launch?: () => Promise<{ context: unknown }>;
  lookup?: (host: string, o: { all: true }) => Promise<{ address: string }[]>;
}): { handle: (task: unknown) => Promise<Record<string, any>>; close: () => Promise<void> };
export function privateIp(ip: string): boolean;
export function resolvesPrivate(url: string, lookup?: (host: string, o: { all: true }) => Promise<{ address: string }[]>): Promise<boolean>;
