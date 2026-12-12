/** Types for the seat test-set scorer. See score.mjs. */
export interface TestSetFile { file: string; name: string; set: { agent: string; seat: string; cases: { name: string; expect: "run" | "refuse"; prompt: string; because?: string }[] } }
export declare function testSets(dir?: string): { sets: TestSetFile[]; bad: string[] };
export declare function toScore(seat: string, s: { agent: string; ok: number; total: number; rows: { name: string; ok: boolean; expect: string; got: string }[] }):
  { employee_id: string; agent: string; ok: number; total: number; gate: string; rows: { name: string; ok: boolean; want: string; got: string }[] };
