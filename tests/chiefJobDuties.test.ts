/**
 * THE OWNER OF A PROGRAMME HOLDS ITS RESULT AND PLAN (migration 0437, and the persona and charter files an agent loads).
 * The Team screen shows employees.charter; Simone runs on persona.md, Noelle on charter.md. All must carry the duties.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const sql = read("migrations/0437_boss_chief_jobs_duties.sql");

describe("Simone and Noelle own each programme's result and plan", () => {
  it("adds the duties to both seats' job descriptions once, without rewriting them", () => {
    for (const seat of ["emp_chief", "emp_growth"]) {
      const update = sql.split("UPDATE employees SET charter = charter || ").find((u) => u.includes(`WHERE id = '${seat}'`));
      expect(update, seat).toBeTruthy();
      expect(update).toMatch(/result and the plan/);
      expect(update).toMatch(/hostile review/);
      expect(update).toContain("AND charter NOT LIKE '%You own the result and the plan%'");
    }
    expect(sql).toContain("VALUES ('0437_boss_chief_jobs_duties')");
  });

  it("is in the instructions each one loads", () => {
    const simone = read("scripts/ops/simone/persona.md");
    expect(simone).toMatch(/result and the plan of every programme/);
    expect(simone).toMatch(/review it hostile/);
    const noelle = read("scripts/ops/noelle/charter.md");
    expect(noelle).toContain("## You own each programme's result and plan");
    expect(noelle).toContain("## A hostile review of every plan");
    // She has no tool that sends Simone a note, so the charter never promises one.
    expect(noelle).not.toContain("goes to Simone that day as its own note");
  });
});
