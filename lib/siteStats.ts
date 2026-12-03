// Site numbers for the home page (server only, service role: votes are private under RLS).
// Counted at most once an hour; shown rounded down ("1.1K+"), so they never overstate.
import { unstable_cache } from "next/cache";
import { adminClient } from "./supabase";

export type SiteStats = { votes: number };

export const siteStats = unstable_cache(
  async (): Promise<SiteStats> => {
    const { count } = await adminClient().from("ratings").select("paper_id", { count: "exact", head: true });
    return { votes: count ?? 0 };
  },
  ["site-stats"],
  { revalidate: 3600, tags: ["site-stats"] },
);

// 4,616 -> "4.6K+", 23,481 -> "23K+", 812 -> "810+", 37 -> "37".
export function roundDown(n: number): string {
  if (n < 100) return String(n);
  const [div, suf] = n >= 1e6 ? [1e6, "M"] : n >= 1e3 ? [1e3, "K"] : [1, ""];
  const v = n / div;
  const step = v >= 100 ? 10 : v >= 10 ? 1 : div === 1 ? 100 : 0.1;
  const r = Math.floor(v / step) * step;
  return `${Number(r.toFixed(1))}${suf}+`;
}
