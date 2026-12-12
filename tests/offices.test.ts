// @vitest-environment happy-dom
/**
 * EVERY OFFICE (her words 11 Dec 2026: "each needs an office"; panel go-with-changes 12 Dec 2026). Pins the meaning of
 * the office's two new rows and the retired-seat rule, never their wording:
 *   - every live seat's email line is an address the routing rules deliver, from the one map notify.mjs sends with;
 *   - the owes row is "not read" without data, amber for a run that said OK and made nothing, green only with output;
 *   - a retired seat (the five GMs, intake, router) is never rendered as a live office.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { SEAT_ADDRESSES, seatAddresses, owesLine, isRetiredSeat, businessesRunBy } from "../src/shared/boss/seats/office.mjs";
import { seatVerdict, parseOwes } from "../src/shared/boss/agents/measured.mjs";
import { findEntry } from "../src/shared/boss/businessMap.mjs";

const ROOT = join(__dirname, "..");
const RETIRED = ["emp_biz_wkys", "emp_biz_time_2_read", "emp_biz_industry_guides", "emp_biz_youtube", "emp_biz_kdp", "emp_intake", "emp_router"];

describe("the email line: one map, and every address in it is delivered", () => {
  const seats: { id: string; name: string }[] = JSON.parse(
    spawnSync(process.execPath, [join(ROOT, "scripts/validate/every-employee-has-a-reachable-tag.mjs"), "--print-roster"], { encoding: "utf8" }).stdout || "[]",
  );
  const rules: any[] = JSON.parse(readFileSync(join(ROOT, "scripts/validate/fixtures/email-routing-rules.json"), "utf8")).rules;
  const routes = (addr: string) => rules.some((r) => r.enabled && (r.matchers ?? []).some((m: any) => m.type === "literal" && String(m.value).toLowerCase() === addr)
    && (r.actions ?? [])[0]?.type === "worker" && (r.actions[0].value ?? []).includes("boss-os"));

  it("every active seat has an office address, it is her own name, and the routing rules deliver it", () => {
    expect(seats.length).toBeGreaterThanOrEqual(10); // Rule 0: an empty replay is a broken read, never a pass
    for (const s of seats) {
      const addrs = seatAddresses(s.id);
      expect(addrs.length, s.id).toBeGreaterThan(0);
      expect(addrs[0]!.split("@")[0], s.id).toBe(s.name.toLowerCase());
      for (const a of addrs) expect(routes(a), a).toBe(true);
    }
  });

  it("the map holds only active seats; a retired seat has no address and no office line", () => {
    const active = new Set(seats.map((s) => s.id));
    for (const id of Object.keys(SEAT_ADDRESSES)) expect(active.has(id), id).toBe(true);
    for (const id of RETIRED) expect(seatAddresses(id), id).toEqual([]);
  });

  it("the sender roster is built from the same map, so the office never shows an address mail is not sent from", async () => {
    const { EMPLOYEE_LOCAL_PARTS } = await import("../scripts/ops/notify.mjs");
    expect([...EMPLOYEE_LOCAL_PARTS].sort()).toEqual(Object.values(SEAT_ADDRESSES).sort());
  });
});

const NOW = Date.UTC(2026, 11, 12, 18);
const DAY = 86_400_000;
const duty = (id: string) => ({ id, created_at: NOW - 60 * DAY, suspended: 0, removed_at: null, weekdays: null });
const seatWith = (runs: any[] | null, status = "live") => {
  const owes = parseOwes([{ duty: "duty_x", what: "the weekly thing", per: "week", count: 1 }])!;
  return { id: "emp_knowledge", status, owes, verdict: seatVerdict({ owes, items: [{ item: owes[0]!, duty: duty("duty_x"), runs }], now: NOW }) };
};

describe("the owes row reads the Agents page's measured verdict", () => {
  it("with output: owes and made from the verdict, green", () => {
    const o = owesLine(seatWith([{ outcome: "ok", output_count: 4, finished_at: NOW - DAY }]));
    expect(o.tone).toBe("green");
    expect(o.text).toMatch(/1\D+1/); // owed 1, made 1: the measured numbers
  });

  it("no data is 'not read': never a 0 and never green", () => {
    for (const o of [owesLine(null), owesLine(seatWith(null)), owesLine({ id: "x", status: "live", owes: null, verdict: seatVerdict({ owes: null, items: [], now: NOW }) })]) {
      expect(o.tone).toBe("quiet");
      expect(o.text).toMatch(/not read/i);
      expect(o.text).not.toMatch(/\b0\b/);
    }
  });

  it("a run that said OK and made nothing is amber, never green", () => {
    expect(owesLine(seatWith([{ outcome: "ok", output_count: 0, finished_at: NOW - DAY }])).tone).toBe("amber");
    // Even a verdict that arrived green with nothing made is amber here.
    expect(owesLine({ status: "live", verdict: { color: "green", made: 0, owed: 1, why: "", items: [] } }).tone).toBe("amber");
  });

  it("an off seat owes nothing while off (Noelle), with no counts", () => {
    const o = owesLine({ ...seatWith([]), status: "off", verdict: { color: "paused", made: null, owed: null, why: "off", items: [] } });
    expect(o.tone).toBe("quiet");
    expect(o.text).toMatch(/off/);
    expect(o.text).not.toMatch(/\d/);
  });

  it("Noelle's business loops come from the kit and their status from the business map", () => {
    const runs = businessesRunBy("emp_growth");
    expect(runs.length).toBe(5);
    for (const b of runs) expect(b.status).not.toBe("not on the map");
    expect(runs.find((b) => /Time-2-Read/.test(b.name))?.status).toBe(findEntry("time-2-read")?.status);
    expect(businessesRunBy("emp_knowledge")).toEqual([]);
  });
});

// ─── The page itself, with the API answered the way the Worker answers ─────────────────────────────────────────
const api = vi.hoisted(() => ({ employeeDuties: vi.fn(), employee: vi.fn(), agentsMeasured: vi.fn() }));
// Any other read on the page (Zora's waiting-on register, …) stays pending: not what these tests judge.
vi.mock("../src/client/boss/api", () => ({ api: new Proxy(api as any, { get: (t, k) => t[k] ?? (t[k] = vi.fn(() => new Promise(() => {}))) }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
beforeEach(() => { api.employee.mockResolvedValue({ recent_work: [] }); });
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.clearAllMocks(); });

async function mount(id: string) {
  const { EmployeePage } = await import("../src/client/boss/pages/EmployeePage");
  document.body.innerHTML = '<div id="root"></div>';
  const el = document.getElementById("root") as HTMLElement;
  root = createRoot(el);
  await act(async () => { root!.render(createElement(EmployeePage, { id, onBack: () => {} })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return el;
}
const zora = { id: "emp_knowledge", name: "Zora", role: "Knowledge Keeper", charter: "Keep what the system knows true.", lifecycle: "active", status: "active", merged_into: null, merged_into_name: null };

describe("the office page", () => {
  it("a live seat shows a tappable address from the map and the measured owes row", async () => {
    api.employeeDuties.mockResolvedValue({ employee: zora, duties: [], removed: [] });
    api.agentsMeasured.mockResolvedValue({ read_at: NOW, seats: [seatWith([{ outcome: "ok", output_count: 0, finished_at: NOW - DAY }])] });
    const el = await mount("emp_knowledge");
    const mail = el.querySelector('[data-testid="office-email"] a');
    expect(mail?.getAttribute("href")).toBe(`mailto:${seatAddresses("emp_knowledge")[0]}`);
    const owes = el.querySelector('[data-testid="office-owes"]');
    expect(owes?.getAttribute("data-tone")).toBe("amber");
    expect(el.querySelector('[data-testid="office-retired"]')).toBeNull();
  });

  it("a measured read that fails shows 'not read', never 0", async () => {
    api.employeeDuties.mockResolvedValue({ employee: zora, duties: [], removed: [] });
    api.agentsMeasured.mockRejectedValue(new Error("503"));
    const el = await mount("emp_knowledge");
    const owes = el.querySelector('[data-testid="office-owes"]');
    expect(owes?.textContent).toMatch(/not read/i);
    expect(owes?.textContent).not.toMatch(/\b0\b/);
  });

  it("a retired seat is shown merged into the seat that took her work: no portrait, no address, no duties, no forms", async () => {
    api.employeeDuties.mockResolvedValue({
      employee: { id: "emp_biz_wkys", name: "Celeste", role: "General Manager, We Keep You Spry", charter: "x", lifecycle: "merged", status: "retired", merged_into: "emp_growth", merged_into_name: "Noelle" },
      duties: [], removed: [],
    });
    api.agentsMeasured.mockResolvedValue({ read_at: NOW, seats: [] });
    const el = await mount("emp_biz_wkys");
    expect(el.querySelector('[data-testid="office-retired"]')?.textContent).toContain("Noelle");
    expect(el.querySelector('[data-testid="office-merged-into"]')).not.toBeNull();
    for (const sel of ["img", '[data-testid="office-email"]', '[data-testid="office-owes"]', '[data-testid="office-status"]', '[data-testid="employee-tell-simone"]', "form"]) {
      expect(el.querySelector(sel), sel).toBeNull();
    }
    expect(isRetiredSeat({ lifecycle: "merged" })).toBe(true);
  });
});
