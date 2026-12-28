export declare const NOELLE: { name: string; role: string };
type Env = Record<string, string | undefined>;
export declare function herWords(deps?: {
  env?: Env;
  call?: (method: string, path: string, body: unknown) => Promise<unknown>;
}): Promise<string>;
export declare function startShip(argv: string[], env?: Env, run?: (...args: any[]) => unknown): void;
export type ShipAnswer = { ok: boolean; code?: string; why?: string; status?: string; quote?: string };
export declare function shipStatus(repo: string, pr: number, deps?: { tasksDir?: string }): ShipAnswer;
export declare function noelleShip(
  input: { repo: string; pr: number | string; head: string },
  deps?: {
    env?: Env;
    tasksDir?: string;
    own?: (...args: any[]) => unknown;
    words?: (...args: any[]) => unknown;
    gh?: (args: string[]) => unknown;
    git?: (args: string[]) => unknown;
    readClassOf?: (input: any) => unknown;
    readAskOf?: (input: any) => unknown;
    detach?: (...args: any[]) => unknown;
  },
): Promise<ShipAnswer>;
export declare function noelleLand(
  input: { repo: string; pr: number | string; task: string },
  deps?: {
    env?: Env;
    own?: (...args: any[]) => unknown;
    gh?: (args: string[]) => unknown;
    map?: any;
    verdictOf?: (...args: any[]) => unknown;
    judge?: (pr: any, opts: any) => unknown;
    landAfter?: (args: string[], env: Env) => unknown;
    guardDir?: string;
  },
): Promise<{ ok: boolean; code?: string; why?: string; receipt?: string; head?: string; state?: string; out?: string }>;
