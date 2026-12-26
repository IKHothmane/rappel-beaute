import type { RevenueDailyPoint } from "@/types/analytics";

/** Aggregate long periods without dropping any recorded days, including refunds. */
export function mobileRevenueBuckets(points: RevenueDailyPoint[], maxBuckets = 10, bounds?: {from: string; to: string}) {
  let valid = points.filter(p => Number.isFinite(p.revenue) && /^\d{4}-\d{2}-\d{2}$/.test(p.date))
    .sort((a,b) => a.date.localeCompare(b.date));
  if (bounds && /^\d{4}-\d{2}-\d{2}$/.test(bounds.from) && /^\d{4}-\d{2}-\d{2}$/.test(bounds.to)) {
    const start = Date.parse(bounds.from + "T00:00:00Z");
    const end = Date.parse(bounds.to + "T00:00:00Z");
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 366 * 86400000) {
      const amounts = new Map<string,number>();
      for (const point of valid) amounts.set(point.date,(amounts.get(point.date) ?? 0)+point.revenue);
      valid = Array.from({length: Math.floor((end-start)/86400000)+1},(_,i)=>{
        const date = new Date(start+i*86400000).toISOString().slice(0,10);
        return {date,label:date,revenue:amounts.get(date)??0};
      });
    }
  }
  const size = Math.max(1, Math.ceil(valid.length / Math.max(1, maxBuckets)));
  const out: { label: string; revenue: number; from: string; to: string }[] = [];
  for (let i = 0; i < valid.length; i += size) {
    const group = valid.slice(i, i + size);
    const first = group[0]!, last = group[group.length - 1]!;
    const short = (date: string) => date.slice(8,10) + "/" + date.slice(5,7);
    out.push({label: first.date === last.date ? short(first.date) : short(first.date) + "–" + short(last.date), revenue: group.reduce((sum, p) => sum + p.revenue, 0), from:first.date, to:last.date});
  }
  return out;
}

/** Only HTTPS links with recognized Google hostnames may be opened from the management UI. */
export function googleReviewLink(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    return ["g.page", "maps.app.goo.gl", "share.google", "search.google.com", "maps.google.com", "www.google.com", "google.com"].includes(url.hostname) ? url.toString() : null;
  } catch { return null; }
}
