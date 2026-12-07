// Find posters & friends chat, one per city (Sydney, Atlanta, Paris), shared by all its poster
// sessions. GET ?s=<city>: the latest messages, for anyone (older per-session messages in that city
// included); POST { s, body }:
// post one, signed in only, at most 30 an hour; DELETE { id }: delete one of your own. Players show as nicknames (lib/questNames.ts),
// or as a name they picked ({ name }, checked by cleanName); never user ids or emails. Others in the hall get new messages over Supabase Realtime from the poster.
import { NextResponse } from "next/server";
import { authedUser } from "@/lib/authed";
import { cleanName, nickFor } from "@/lib/questNames";
import { adminClient } from "@/lib/supabase";

// A city, or one of its sessions (older clients): both mean the city's chat.
const SESSION = /^(Sydney|Atlanta|Paris)( Poster Session \d)?$/;
const cityOf = (s: string) => s.split(" ")[0];
const PER_HOUR = 30;

export async function GET(req: Request) {
  const s = new URL(req.url).searchParams.get("s") ?? "";
  if (!SESSION.test(s)) return NextResponse.json({ error: "Which session?" }, { status: 400 });
  const { data } = await adminClient()
    .from("quest_chat")
    .select("id, nick, body, created_at")
    .like("session", `${cityOf(s)}%`)
    .order("created_at", { ascending: false })
    .limit(60);
  return NextResponse.json({ messages: (data ?? []).reverse() }, { headers: { "Cache-Control": "public, s-maxage=5" } });
}

export async function POST(req: Request) {
  const me = await authedUser(req);
  if (!me) return NextResponse.json({ error: "Sign in to chat." }, { status: 401 });
  const { s, body, name } = ((await req.json().catch(() => ({}))) as { s?: string; body?: string; name?: string }) ?? {};
  const text = (body ?? "").replace(/\s+/g, " ").trim();
  if (!s || !SESSION.test(s)) return NextResponse.json({ error: "Which session?" }, { status: 400 });
  if (!text || text.length > 280) return NextResponse.json({ error: "Messages are 1 to 280 characters." }, { status: 400 });
  const { db, uid } = me;
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("quest_chat").select("id", { count: "exact", head: true }).eq("user_id", uid).gte("created_at", since);
  if ((count ?? 0) >= PER_HOUR) return NextResponse.json({ error: "That's a lot of messages. Try again in a while." }, { status: 429 });
  const { data, error } = await db
    .from("quest_chat")
    .insert({ session: cityOf(s), user_id: uid, nick: cleanName(name) ?? nickFor(uid), body: text })
    .select("id, nick, body, created_at")
    .single();
  if (error) return NextResponse.json({ error: "Your message wasn't sent." }, { status: 500 });
  return NextResponse.json({ message: data });
}

export async function DELETE(req: Request) {
  const me = await authedUser(req);
  if (!me) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  const { id } = ((await req.json().catch(() => ({}))) as { id?: string }) ?? {};
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Which message?" }, { status: 400 });
  const { data } = await me.db.from("quest_chat").delete().eq("id", id).eq("user_id", me.uid).select("id");
  if (!data?.length) return NextResponse.json({ error: "Only your own messages can be deleted." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
