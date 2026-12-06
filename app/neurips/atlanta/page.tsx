import type { Metadata } from "next";
import Link from "next/link";
import { AtlantaFood } from "@/components/AtlantaFood";

export const metadata: Metadata = {
  title: "Coffee and food near NeurIPS Atlanta",
  description: "Cafés, restaurants and bars around Hall C of the Georgia World Congress Center, on a map with walking times, for coffee chats and dinners at NeurIPS 2026 Atlanta.",
};

const PICKS: [string, string][] = [
  ["A quick coffee chat", "Highball in the Signia lobby is about 4 minutes from Hall C. For proper espresso and a quieter table, walk to Spiller Park in Castleberry Hill (about 18 minutes)."],
  ["Lunch between sessions", "Homespun and Capolinea are in the Signia next door. The Marietta St strip by the park (Der Biergarten, Max's, Big Dave's) is about 7 minutes away."],
  ["Dinner for a big group", "Der Biergarten's long tables or Max's next door. For Chinese with round tables, Hsu's Gourmet in Peachtree Center. Book anything over six people."],
  ["Dinner, then coffee", "Castleberry Hill: Bottle Rocket or Tyde Tate Kitchen, then Spiller Park a few doors down, all on Mitchell St."],
  ["Drinks with a view", "Nest on Four is closest. Polaris (the blue dome on the Hyatt) and the Sun Dial (top of the Westin) are about 20 minutes on foot or a short ride."],
  ["Late night", "Waffle House on Andrew Young Intl Blvd, open around the clock. Chick-fil-A is closed on Sunday, Dec 13."],
];

export default function AtlantaPage() {
  return (
    <main className="wrap page atl">
      <p className="atl-back"><Link href="/neurips">← NeurIPS 2026</Link></p>
      <h1 className="page-title">Coffee, food and drinks near NeurIPS Atlanta</h1>
      <p className="page-sub">
        For coffee chats and dinners between poster sessions. Distances are from Hall C at the Georgia World Congress Center, where
        the Atlanta posters are; walking time is the straight line plus a third for streets, at an easy pace.
      </p>
      <AtlantaFood />
      <section className="atl-picks" aria-label="Where to meet">
        <h2 className="section-title">Where to meet</h2>
        <div className="atl-pk">
          {PICKS.map(([h, t]) => (
            <div key={h}><h3>{h}</h3><p>{t}</p></div>
          ))}
        </div>
        <p className="atl-fine">
          Places and coordinates from OpenStreetMap; picks and ratings from Discover Atlanta, Yelp, Tripadvisor and OpenTable listings.
          Opening hours were not checked: confirm before you go, especially on Dec 12–13. Map data © OpenStreetMap contributors.
        </p>
      </section>
    </main>
  );
}
