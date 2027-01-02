export const RECHECK_MS: number;

type Probe = { id?: string; state: string };

export const CHECKS: Readonly<Record<string, () => Probe | Promise<Probe>>>;

export function isDue(
  row: { read_at?: number | string | null },
  input: { now: number; vaultAt: number; tried?: number },
): boolean;

export function recheck(input: {
  store: {
    dead(): Promise<Array<Record<string, unknown>> | null>;
    probed(probes: Probe[]): Promise<boolean | null | void>;
  };
  vaultAt: number;
  stamps: Record<string, number>;
  now?: number;
  checks?: Record<string, () => Probe | Promise<Probe>>;
}): Promise<string[] | null>;
