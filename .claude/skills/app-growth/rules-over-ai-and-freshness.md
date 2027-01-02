# Content freshness and deterministic rules over AI

Two silent retention killers in modern apps are **(1) repetitive home feeds** (showing the exact same card, prompt, or track every day) and **(2) calling an LLM for decisions a 20-line deterministic rule solves better**.

Simple deterministic rules beat AI for **sequencing, freshness, eligibility, cooldowns, and fallback copy**: zero API cost, zero network latency, works 100% offline, never hallucinates a policy violation, and is trivially unit-testable.

## 1. When deterministic rules beat AI

| Decision | Use deterministic rules | Use AI (LLM) only when |
|---|---|---|
| Which growth prompt or paywall to show | Always (`OfferArbitrator` + cooldowns) | Never |
| Which feed item, daily prompt, or track to show next | Always (recency decay + category diversity window) | Never for simple library ranking |
| Lapsed-user re-entry bucket (7 / 14 / 30+ days) | Always (`evaluateLapse`) | Never |
| Free-limit / quota / entitlement checks | Always (local + RevenueCat state) | Never |
| Legal, safety, crisis, or renewal disclosures | Always (pinned deterministic copy) | Never |
| Personalized free-text answers, coaching replies, or custom drafts | Never — use AI strictly inside validated guardrails | User explicitly asks for a tailored answer or generated draft |

## 2. Preventing repetitive feeds (recency decay + diversity window)

Why feeds feel stale: random shuffling (`Math.random()`) repeats items back-to-back and clusters the same category three days in a row; static lists always open on item #1.

Top consumer apps fix this with a **deterministic recency + diversity score**:
1. **Hard recency exclude:** Exclude any item shown in the last `N` impressions (e.g., last 7 shown items, or half the library size if the library is small).
2. **Category diversity penalty:** Penalize items sharing the same `category` or `theme` as the last 2 shown items so consecutive days feel fresh and varied.
3. **Time-of-day / context boost (optional):** Boost calm/short items at night and action items in the morning using local clock hour — zero server call required.
4. **Honest freshness only:** Never bump a fake "Updated today" label on unchanged content; rotate genuinely distinct items from the catalog.

## 3. Drop-in TypeScript deterministic freshness ranker (zero cost, offline-safe)

```ts
export interface FeedItem {
  id: string;
  category: string;
  tags?: string[];
}

export interface ImpressionRecord {
  id: string;
  category: string;
  shownAtMs: number;
}

export interface RankOptions {
  nowMs: number;
  recentImpressions: ImpressionRecord[]; // ordered newest-first
  preferredTags?: string[];
  excludeWindowCount?: number;
}

export function rankFreshFeed<T extends FeedItem>(items: T[], options: RankOptions): T[] {
  if (items.length <= 1) return [...items];

  const recent = options.recentImpressions;
  const excludeCount = Math.min(options.excludeWindowCount ?? 5, Math.max(0, items.length - 1));
  const hardExcludedIds = new Set(recent.slice(0, excludeCount).map((r) => r.id));
  const lastTwoCategories = new Set(recent.slice(0, 2).map((r) => r.category));
  const preferred = new Set(options.preferredTags ?? []);

  const lastShownMap = new Map<string, number>();
  for (const rec of recent) {
    if (!lastShownMap.has(rec.id)) lastShownMap.set(rec.id, rec.shownAtMs);
  }

  const scored = items.map((item, index) => {
    let score = 0;

    // 1. Strongly push recently seen items to the back.
    if (hardExcludedIds.has(item.id)) score -= 1000;

    // 2. Reward items never shown or shown longest ago (bounded recency decay).
    const lastSeen = lastShownMap.get(item.id);
    if (lastSeen === undefined) {
      score += 50;
    } else {
      const daysAgo = Math.max(0, (options.nowMs - lastSeen) / (24 * 3_600_000));
      score += Math.min(40, daysAgo * 4);
    }

    // 3. Penalize repeating the exact same category as the last 2 shown items.
    if (lastTwoCategories.has(item.category)) score -= 25;

    // 4. Context boost (e.g., time-of-day tag).
    if (item.tags && item.tags.some((t) => preferred.has(t))) score += 15;

    return { item, score, index };
  });

  // Deterministic tie-break by original index (no flaky Math.random in tests).
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  return scored.map((s) => s.item);
}
```

## 4. Required tests before shipping

- Never returns an empty list when `items` is non-empty, even if every item was recently shown.
- An unseen item outranks an item shown yesterday; an item in the hard-exclude window drops to the back.
- Consecutive picks avoid repeating the exact same `category` whenever another category is available.
- Identical inputs produce identical output order (100% deterministic, zero `Math.random()`).
- Zero network calls and zero AI model calls are triggered by feed ranking.
