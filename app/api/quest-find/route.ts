// Find a NeurIPS poster in any session by a few words of its title or an author's name
// (components/NeuripsQuest.tsx asks here when the session on screen has no match).
import { NextResponse } from "next/server";
import { questIndex } from "@/lib/quest";

export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 120);
  if (q.length < 3) return NextResponse.json({ hits: [] });
  const index = await questIndex();
  const inTitle = index.filter((h) => h.t.toLowerCase().includes(q));
  const byAuthor = index.filter((h) => !inTitle.includes(h) && h.au.toLowerCase().includes(q));
  const hits = [...inTitle, ...byAuthor].slice(0, 12).map(({ s, city, b, t }) => ({ s, city, b, t }));
  return NextResponse.json({ hits }, { headers: { "Cache-Control": "public, max-age=300" } });
}
