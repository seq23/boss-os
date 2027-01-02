export const LANE_CALL_MS: number;

type Row = Record<string, unknown>;

export interface LaneStore {
  stopOf(lane: string): Promise<string | null>;
  mark(lane: string, stop: string): Promise<boolean>;
  clear(lane: string): Promise<boolean>;
  reading(reading: unknown): Promise<boolean>;
  rateEvent(log: string): Promise<boolean>;
  dead(): Promise<Row[] | null>;
  probed(probes: Array<{ id?: string; state: string; refused?: boolean }>): Promise<boolean | null>;
  skipped(): string[];
  turn(agent: string, line: string, runId?: string | number): Promise<boolean>;
}

export function laneStore(options: {
  api: (method: string, path: string, body?: object) => Promise<unknown>;
  place: "mac" | "cloud";
  now?: () => number;
  ms?: number;
}): LaneStore;
