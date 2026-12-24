/**
 * The business map with Time-2-Read LIVE, for the suites that prove its outreach behaviour (campaign, Monique's
 * tick, the groups duty). Time-2-Read is parked on the real map since 5 Dec 2026 ("this app is parked until
 * further notice anyway!!!"), which holds every one of its sends; these suites prove what resumes the day she
 * unparks it. The hold itself is proven against the real map in tests/boss/t2rParked.test.ts.
 * The six guide sites' provider outreach is live here too: paused on the real map since 22 Dec 2026 for the
 * Memphis family test, and that hold is proven against the real map in tests/businessMap.test.ts.
 *   vi.mock("../../src/shared/boss/businessMap.mjs", async (orig) => (await import("./t2rLiveMap")).t2rLive(await orig()));
 */
export function t2rLive(real: any) {
  const live: any = JSON.parse(JSON.stringify(real.BUSINESS_MAP));
  for (const b of live.businesses) if (b.key === "time-2-read") b.status = "live";
  for (const u of live.businesses.flatMap((b: any) => b.units ?? [])) if (u.key === "guides-provider-outreach" || u.key === "memphis-senior-outreach") u.status = "live";
  return {
    ...real,
    BUSINESS_MAP: live,
    mapEntries: (m = live) => real.mapEntries(m),
    findEntry: (n: string, m = live) => real.findEntry(n, m),
    pausedReason: (k: string, m = live) => real.pausedReason(k, m),
    statusOf: (k: string, m = live) => real.statusOf(k, m),
    mapLinesFor: (d: string, m = live) => real.mapLinesFor(d, m),
    pausedBy: (kind: string, id: string, m = live) => real.pausedBy(kind, id, m),
  };
}

/** Sets Time-2-Read's status on the (mocked) map the code reads, for a parked-then-live test in these suites. */
export function setT2r(map: any, status: "live" | "parked") {
  map.businesses.find((b: any) => b.key === "time-2-read").status = status;
}
