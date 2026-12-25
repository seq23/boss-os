/** The one pure piece of the credential prober, exported so a Node test can hold it to its wording. */
export interface CredentialProbe {
  id: string;
  state: "live" | "dead" | "unknown";
  detail: string;
}

export declare function connectorStartFailure(error: { code?: string } | undefined | null): CredentialProbe;
export declare function connectorVerdict(stdout: string, stderr?: string): CredentialProbe;
export declare const CONNECTOR_TRIES: number;
export declare function retryable(v: CredentialProbe, error?: { code?: string } | null): boolean;
export declare function probeConnector(opts?: {
  run?: (cmd: string, args: string[], opts: object) => { stdout?: string; stderr?: string; error?: { code?: string } };
  tries?: number;
  pause?: () => void;
}): CredentialProbe;
export declare function feedState(text: unknown): { state: "live" | "dead"; detail: string };
/** The read-only grant on her personal Gmail: OK / MISSING / REJECTED / UNKNOWN, never an address. */
export declare function probePersonalGrant(opts?: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch }): Promise<CredentialProbe>;
/** The sentinel the seat probe asks its one tool-less turn to print. */
export declare const SEAT_SENTINEL: string;
/** A short reason from the CLI's own words, with no `@` and no part of the token. */
export declare function seatReason(text: unknown, token?: string | null): string;
/** Which account Boss OS's unattended seat runs use: one turn on the plan token; live only on the sentinel. */
export declare function probeSeat(opts?: {
  env?: Record<string, string | undefined>;
  mac?: boolean;
  run?: (cmd: string, args: string[], opts: any) => any;
}): CredentialProbe;
/** The run's census: a NOTE naming probes with no answer, then `OUTPUT <n> logins checked` (live or dead only). */
export declare function outputLines(probes: { id: string; state: string }[], applied?: ({ id: string; state?: string } | null)[]): string[];
/** The logins this run set out to check: its own probes plus the Worker's, each once. */
export declare function loginsOwed(probes: { id: string; state: string }[], applied?: ({ id: string; state?: string } | null)[]): number;
