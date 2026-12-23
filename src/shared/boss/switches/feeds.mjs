/** Newest <pubDate> in an RSS body, as ms, or null. Used by the Social Map check and the On and off reader. */
export function newestPubDate(xml) {
  const ds = [...String(xml).matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((m) => Date.parse(m[1])).filter(Number.isFinite);
  return ds.length ? Math.max(...ds) : null;
}
