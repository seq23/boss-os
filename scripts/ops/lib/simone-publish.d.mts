/** Types for simone-publish.mjs. */
export declare function readPostLedger(file?: string): { posted: any[]; held: any[] };
export declare function publishGate(check: any, opts?: Record<string, any>): Promise<any>;
export declare function mailOwner(
  mail: { subject: string; text: string; why: string; act?: string },
  opts?: { env?: Record<string, string | undefined>; send?: any; who?: string },
): Promise<boolean>;
export declare function publishWithGates(check: any, opts?: Record<string, any>): Promise<any>;
