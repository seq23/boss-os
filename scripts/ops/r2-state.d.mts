export declare function parseStateDirs(raw: unknown): string[];
export declare function stateKey(dir: string, prefix?: string): string;
export declare function pullState(opts: {
  dirs: string[];
  bucket: string;
  origin?: string;
  passcode: string;
  stateHome?: string;
  fetchImpl?: typeof fetch;
  tar?: (args: string[]) => unknown;
}): Promise<{ pulled: string[] }>;
export declare function pushState(opts: {
  dirs: string[];
  bucket: string;
  origin?: string;
  passcode: string;
  stateHome?: string;
  fetchImpl?: typeof fetch;
  tar?: (args: string[]) => unknown;
}): Promise<{ pushed: string[] }>;
