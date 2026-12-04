// NeurIPS Quest (app/neurips/quest): every poster session as a pixel-art hall to walk.
// Halls and board numbers come from neurips.cc's export (lib/data/quest-boards.json, written by
// scripts/neurips_boards.py); scores from the database, cached for an hour. Papers we haven't
// stored yet still get their board, shown as not rated.
import { unstable_cache } from "next/cache";
import { tierOf } from "@/components/Score";
import { serverClient } from "./supabase";
import type { Score } from "./types";
import BOARDS from "./data/quest-boards.json";

export const CITIES = ["Sydney", "Atlanta", "Paris"] as const;
export type City = (typeof CITIES)[number];

export type QuestSession = { name: string; city: City; n: number; start: string | null; end: string | null; room: string | null };
// One poster, trimmed for the client: a session holds up to ~1,050 of them.
// b: the board ("S1004"); r, k: its row and place in the row (S1004 is row 10, place 4).
// x: not stored here yet (no score, no vote; links to OpenReview), with its forum id in f.
export type QuestPaper = {
  id: string; t: string; au: string[]; a: string | null; tone: number; tier: string; pct: number;
  b: string; r: number; k: number; x?: 1; f?: string;
};

type Board = [string, string | null, string?, string?, string[]?];
const DATA = BOARDS as unknown as { sessions: Omit<QuestSession, "n">[]; boards: Record<string, Board[]> };

export async function questSessions(): Promise<QuestSession[]> {
  return DATA.sessions.map((s) => ({ ...s, n: DATA.boards[s.name]?.length ?? 0 }));
}

export const questPapers = unstable_cache(
  async (session: string): Promise<QuestPaper[]> => {
    const boards = DATA.boards[session] ?? [];
    const ids = boards.map((b) => b[1]).filter((x): x is string => Boolean(x));
    const scores = new Map<string, Score>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await serverClient().from("paper_scores").select("id, title, authors, area, score, reader_total, ai_total").in("id", ids.slice(i, i + 200));
      for (const s of (data ?? []) as Score[]) scores.set(s.id, s);
    }
    return boards.map(([b, id, forum, title, authors]) => {
      const n = Number(b.slice(1));
      const place = { b, r: Math.floor(n / 100), k: n % 100 };
      const s = id ? scores.get(id) : undefined;
      if (!s) {
        return { id: id ?? `nips26-${forum}`, t: title ?? "Untitled", au: authors ?? [], a: null, tone: 0, tier: "Not rated yet", pct: 0, ...place, x: 1 as const, ...(forum ? { f: forum } : {}) };
      }
      const t = tierOf(s);
      return { id: s.id, t: s.title, au: (s.authors ?? []).slice(0, 3), a: s.area, tone: t?.tone ?? 0, tier: t?.label ?? "Not rated yet", pct: t?.pct ?? 0, ...place };
    });
  },
  ["quest-papers-boards"],
  { revalidate: 3600, tags: ["neurips-quest"] },
);

// Every board in every session, with its title and authors, for finding a poster that isn't in
// the session on screen (app/api/quest-find). Titles of stored papers come from the database.
export type QuestHit = { s: string; city: City; b: string; t: string; au: string };
export const questIndex = unstable_cache(
  async (): Promise<QuestHit[]> => {
    const ids = new Set(Object.values(DATA.boards).flat().map((b) => b[1]).filter((x): x is string => Boolean(x)));
    const meta = new Map<string, { t: string; au: string }>();
    const all = [...ids];
    for (let i = 0; i < all.length; i += 300) {
      const { data } = await serverClient().from("papers").select("id, title, authors").in("id", all.slice(i, i + 300));
      for (const p of (data ?? []) as { id: string; title: string; authors: string[] | null }[]) meta.set(p.id, { t: p.title, au: (p.authors ?? []).slice(0, 12).join(", ") });
    }
    const city = new Map(DATA.sessions.map((s) => [s.name, s.city]));
    return Object.entries(DATA.boards).flatMap(([s, boards]) =>
      boards.map(([b, id, , title, authors]) => {
        const m = id ? meta.get(id) : undefined;
        return { s, city: city.get(s)!, b, t: m?.t ?? title ?? "Untitled", au: m?.au ?? (authors ?? []).join(", ") };
      }),
    );
  },
  ["quest-index"],
  { revalidate: 3600, tags: ["neurips-quest"] },
);
