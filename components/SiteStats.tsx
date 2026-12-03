// Reader votes so far, rounded down (lib/siteStats.ts), at the end of the hero's lede line.
import { roundDown, type SiteStats as Stats } from "@/lib/siteStats";

export function SiteStats({ s }: { s: Stats }) {
  if (s.votes < 1) return null;
  return (
    <span className="site-stats">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3z" />
        <path d="M7 11l4-8a2.5 2.5 0 0 1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.3l-1.3 7.5a2 2 0 0 1-2 1.7H7" />
      </svg>{" "}
      <b>{roundDown(s.votes)}</b> votes so far.
    </span>
  );
}
