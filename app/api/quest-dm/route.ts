// Private messages between Find posters & friends players (migration 032). Signed in only.
// GET: my conversations (last 14 days) and who I blocked. POST { to, toNick, body, name }: send one,
// at most 30 an hour, not if either side blocked the other. PATCH { read }: mark a conversation read.
// PUT { block, on }: block or unblock a player. The browser pings the recipient over the hall's
// Realtime channel (no content) so they fetch; everyone else sees nothing.
import { NextResponse } from "next/server";
import { authedUser } from "@/lib/authed";
import { cleanName, nickFor } from "@/lib/questNames";

const PER_HOUR = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLS = "id, sender, recipient, from_nick, to_nick, body, created_at, read_at";

export async function GET(req: Request) {
  const me = await authedUser(req);
  if (!me) return NextResponse.json({ error: "Sign in to see your messages." }, { status: 401 });
  const { db, uid } = me;
  const since = new Date(Date.now() - 14 * 86400_000).toISOString();
  const [{ data }, { data: blocks }] = await Promise.all([
    db.from("quest_dm").select(COLS).or(`sender.eq.${uid},recipient.eq.${uid}`).gte("created_at", since).order("created_at", { ascending: true }).limit(300),
    db.from("quest_dm_blocks").select("blocked").eq("blocker", uid),
  ]);
  return NextResponse.json(
    { messages: data ?? [], blocked: (blocks ?? []).map((b) => b.blocked) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: Request) {
  const me = await authedUser(req);
  if (!me) return NextResponse.json({ error: "Sign in to send messages." }, { status: 401 });
  const { to, toNick, body, name } = ((await req.json().catch(() => ({}))) as { to?: string; toNick?: string; body?: string; name?: string }) ?? {};
  const { db, uid } = me;
  const text = (body ?? "").replace(/\s+/g, " ").trim();
  if (!to || !UUID.test(to) || to === uid) return NextResponse.json({ error: "Who to?" }, { status: 400 });
  if (!text || text.length > 500) return NextResponse.json({ error: "Messages are 1 to 500 characters." }, { status: 400 });
  const since = new Date(Date.now() - 3600_000).toISOString();
  const [{ count }, { count: blocked }] = await Promise.all([
    db.from("quest_dm").select("id", { count: "exact", head: true }).eq("sender", uid).gte("created_at", since),
    db.from("quest_dm_blocks").select("blocker", { count: "exact", head: true }).or(`and(blocker.eq.${uid},blocked.eq.${to}),and(blocker.eq.${to},blocked.eq.${uid})`),
  ]);
  if ((count ?? 0) >= PER_HOUR) return NextResponse.json({ error: "That's a lot of messages. Try again in a while." }, { status: 429 });
  if (blocked) return NextResponse.json({ error: "You can't message this player." }, { status: 403 });
  const { data, error } = await db
    .from("quest_dm")
    .insert({ sender: uid, recipient: to, from_nick: cleanName(name) ?? nickFor(uid), to_nick: cleanName(toNick) ?? nickFor(to), body: text })
    .select(COLS)
    .single();
  // A recipient who isn't a signed-in player fails the foreign key.
  if (error) return NextResponse.json({ error: error.code === "23503" ? "That player isn't signed in, so they can't get messages." : "Your message wasn't sent." }, { status: error.code === "23503" ? 400 : 500 });
  return NextResponse.json({ message: data });
}

export async function PATCH(req: Request) {
  const me = await authedUser(req);
  if (!me) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  const { read } = ((await req.json().catch(() => ({}))) as { read?: string }) ?? {};
  if (!read || !UUID.test(read)) return NextResponse.json({ error: "Which conversation?" }, { status: 400 });
  await me.db.from("quest_dm").update({ read_at: new Date().toISOString() }).eq("recipient", me.uid).eq("sender", read).is("read_at", null);
  return NextResponse.json({ ok: true });
}

export async function PUT(req: Request) {
  const me = await authedUser(req);
  if (!me) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  const { block, on } = ((await req.json().catch(() => ({}))) as { block?: string; on?: boolean }) ?? {};
  if (!block || !UUID.test(block) || block === me.uid) return NextResponse.json({ error: "Who?" }, { status: 400 });
  const { error } = on === false
    ? await me.db.from("quest_dm_blocks").delete().eq("blocker", me.uid).eq("blocked", block)
    : await me.db.from("quest_dm_blocks").upsert({ blocker: me.uid, blocked: block });
  if (error) return NextResponse.json({ error: "Couldn't save that." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
