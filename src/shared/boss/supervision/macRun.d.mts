export declare function macRow(label: string, rows?: unknown[]): { id: string; run_record?: "mac"; output?: { metric?: string }; trigger?: { duty?: string; launchd?: string[] } } | null;
export declare function reportsAsMacRun(row: { run_record?: string; trigger?: { duty?: string } }): boolean;
export declare function macWork(text: string | null, exit: number): {
  owed_count: number | null; output_count: number | null; why: string | null;
  owed_why?: string; wait_until: number | null; wait_for: string | null;
};
