import type { spawnSync } from "node:child_process";

export function commentOnPr(pr: string, body: string, run?: typeof spawnSync, onPosted?: (url: string) => void): string | null;
