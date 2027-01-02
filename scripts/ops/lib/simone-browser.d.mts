export const SIMONE_BROWSER_PROFILE: string;
export const ACTIONS: readonly string[];
export const EFFECTS: readonly string[];
export const STOP_TEXT: Readonly<Record<"PASSWORD" | "CAPTCHA" | "PAYMENT" | "TERMS" | "POST" | "DELETE", string>>;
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
  acting?: boolean;
  value?: string;
}): "PASSWORD" | "CAPTCHA" | "PAYMENT" | "TERMS" | "POST" | "DELETE" | null;
export function uploadFile(path: string, roots: string[]): string | null;
export function createSimoneBrowser(input?: {
  ownerText?: string;
  searchLog?: string | null;
  hasCredential?: (text: string) => boolean;
  agent?: "simone" | "noelle";
  onlyAccounts?: boolean;
  launchOpen?: () => Promise<{ context: unknown }>;
  launch?: () => Promise<{ context: unknown }>;
  lookup?: (host: string, o: { all: true }) => Promise<{ address: string }[]>;
  textLimit?: number;
  linksShown?: number;
  uploadRoots?: string[];
  /** Asked before a form is sent: true only when no other run of this item may have sent it. */
  sending?: ((form: string) => boolean | Promise<boolean>) | null;
}): { handle: (task: unknown) => Promise<Record<string, any>>; close: () => Promise<void> };
export function pageData(seen: { title?: string; text?: string; links?: { text: string; url: string }[]; controls?: { kind: string; type: string; label: string }[] }, linksShown?: number): string;
export function privateIp(ip: string): boolean;
export function resolvesPrivate(url: string, lookup?: (host: string, o: { all: true }) => Promise<{ address: string }[]>): Promise<boolean>;
