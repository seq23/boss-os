import { describe, it, expect } from "vitest";
import map from "../src/shared/boss/business-map.json";

// Her words 21 Dec 2026: "this was my own fucking yt channels in my business brains ...not creator studios".
// A paused unit's alias that is a bare platform name blocks every brief that mentions the platform
// (brief-gate parkedProblem matches aliases as whole words). Aliases name HER unit, never the platform.
const PLATFORMS = ["youtube", "yt", "tiktok", "instagram", "facebook", "pinterest", "threads", "linkedin", "x"];

describe("business map aliases", () => {
  it("no alias is a bare platform name", () => {
    const bad: string[] = [];
    const walk = (o: unknown): void => {
      if (Array.isArray(o)) return o.forEach(walk);
      if (o && typeof o === "object") {
        const e = o as { key?: string; aliases?: unknown[] };
        for (const a of e.aliases ?? []) if (PLATFORMS.includes(String(a).trim().toLowerCase())) bad.push(`${e.key}: ${a}`);
        Object.values(o).forEach(walk);
      }
    };
    walk(map);
    expect(bad).toEqual([]);
  });
});
