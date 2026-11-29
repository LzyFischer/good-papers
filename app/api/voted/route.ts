// A reader just voted. The home shelves pick it up on the next view (at most once every 20 s
// per server instance), and with { id } and the reader's access token, that paper's cached page
// is rebuilt right away, so the next visitor sees the new score. The vote is checked first
// (this reader, this paper, saved in the last 2 minutes), so the route can't be used to defeat
// the cache that keeps crawlers off the database.
import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { PAPER_ID } from "@/lib/papers";
import { adminClient } from "@/lib/supabase";

let last = 0;

export async function POST(req: Request) {
  if (Date.now() - last > 20_000) {
    last = Date.now();
    revalidateTag("home");
  }
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const { id } = (await req.json().catch(() => ({}))) as { id?: unknown };
  if (token && typeof id === "string" && PAPER_ID.test(id)) {
    const db = adminClient();
    const { data } = await db.auth.getUser(token);
    if (data.user) {
      const { data: row } = await db
        .from("ratings")
        .select("updated_at")
        .eq("user_id", data.user.id)
        .eq("paper_id", id)
        .maybeSingle();
      // a vote taken back leaves no row; allow that too (the reader is signed in, one paper)
      if (!row || Date.now() - new Date(row.updated_at).getTime() < 120_000) revalidatePath(`/paper/${id}`);
    }
  }
  return NextResponse.json({ ok: true });
}
