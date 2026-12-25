import type { slotWork } from "../../src/shared/boss/supervision/owed.mjs";

export function slotReport(env: Record<string, string | undefined>, work?: ReturnType<typeof slotWork>): {
  skip?: string;
  body?: { key: string; phase: string; outcome?: string; why?: string; work?: ReturnType<typeof slotWork> };
};
export function runWork(path: string | undefined): Promise<ReturnType<typeof slotWork> | undefined>;
