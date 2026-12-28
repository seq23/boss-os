export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Every comment on one PR ("owner/repo#n"), or null when GitHub did not give them all: a caller then leaves things as they are. */
export async function prComments(pr: string, token: string | undefined, fetchImpl: Fetch): Promise<unknown[] | null> {
  const [repo, n] = pr.split("#");
  const out: unknown[] = [];
  for (let page = 1; page <= 5; page++) {
    let r: Response;
    try {
      r = await fetchImpl(`https://api.github.com/repos/${repo}/issues/${n}/comments?per_page=100&page=${page}`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "boss-os-open-loops", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      });
    } catch { return null; }
    if (!r.ok) return null;
    const got = await r.json().catch(() => null);
    if (!Array.isArray(got)) return null;
    out.push(...got);
    if (got.length < 100) return out;
  }
  // Comments come oldest first, so a PR past the last page may hold a newer verdict: unread, never "all of them".
  return null;
}
