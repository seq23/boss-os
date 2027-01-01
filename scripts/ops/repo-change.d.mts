export function withUnreported(queuePath: string, root?: string): string;
export function phaseCount(): {
  owe(key: string): void;
  start(key: string): void;
  putOff(key: string, at: number): void;
  finish(key: string): void;
  lines(): string[];
};
