import { describe, it, expect } from "vitest";
import { softMax, softMin } from "../scripts/lib/soft-limit.mjs";

/*
 * Her rule no-petty-tests: a count or size of our own text never fails a build; at most it warns,
 * with a 10%+ cushion. These pin the helper every such check goes through.
 */
const recorder = () => { const said: string[] = []; return { said, warn: (m: string) => { said.push(m); } }; };

describe("softMax: never throws on a count, warns near and past the limit", () => {
  it("well under the limit is silent", () => {
    const r = recorder();
    expect(softMax("x", 89, 100, r.warn)).toBe("ok");
    expect(r.said).toEqual([]);
  });
  it("within 10% of the limit warns, the build still passes", () => {
    const r = recorder();
    expect(softMax("x", 90, 100, r.warn)).toBe("near");
    expect(softMax("x", 100, 100, r.warn)).toBe("near");
    expect(r.said).toHaveLength(2);
  });
  it("past the limit warns and names the label and both numbers, never throws", () => {
    const r = recorder();
    expect(() => softMax("card title", 101, 100, r.warn)).not.toThrow();
    expect(softMax("card title", 500, 100, r.warn)).toBe("over");
    expect(r.said.at(-1)).toMatch(/card title.*500.*100/);
  });
});

describe("softMin: never throws on a count, warns near and under the floor", () => {
  it("well over the floor is silent; within 10% warns; under warns", () => {
    const r = recorder();
    expect(softMin("x", 111, 100, r.warn)).toBe("ok");
    expect(r.said).toEqual([]);
    expect(softMin("x", 110, 100, r.warn)).toBe("near");
    expect(softMin("x", 99, 100, r.warn)).toBe("under");
    expect(r.said).toHaveLength(2);
  });
});

describe("a value that is not a number is broken output, and still fails", () => {
  it("undefined, NaN, a string or an Infinity throws, for either side", () => {
    for (const bad of [undefined, NaN, "12", Infinity, null]) {
      expect(() => softMax("x", bad as any, 100, () => {})).toThrow(/not a number/);
      expect(() => softMin("x", bad as any, 100, () => {})).toThrow(/not a number/);
    }
    expect(() => softMax("x", 1, NaN, () => {})).toThrow(/not a number/);
    expect(() => softMax("", 1, 2, () => {})).toThrow(/label/);
  });
});
