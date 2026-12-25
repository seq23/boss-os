export declare function macRow(label: string, rows?: unknown[]): { id: string; trigger?: { duty?: string; launchd?: string[] } } | null;
export declare function macWork(text: string | null, exit: number): {
  owed_count: number | null; output_count: number | null; why: string | null;
  owed_why?: string; wait_until: number | null; wait_for: string | null;
};
