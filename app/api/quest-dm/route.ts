// Private messages between Find posters & friends players (migrations 032, 033). Sending needs
// sign-in; anyone can receive. A player who isn't signed in proves who they are with a secret kept
// in their browser (header X-Quest-Secret): their public id, the one others see in the hall, is a
// hash of it, so knowing the id doesn't open the inbox.
// GET: my conversations (last 14 days) and who I blocked. POST { to, toNick, body, name }: send one
// (signed in), at most 30 an hour, not if either side blocked the other. PATCH { read }: mark a
// conversation read. PUT { block, on }: block or unblock a player. DELETE { id }: delete a message
// in one of my conversations (sent or received), for both of us; DELETE { with }: the whole
// conversation with that player. The browser pings the recipient
// over the city's Realtime channel (no content) so they fetch; everyone else sees nothing.
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { authedUser } from "@/lib/authed";
import { adminClient } from "@/lib/supabase";
import { cleanName, nickFor } from "@/lib/questNames";

const PER_HOUR = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLS = "id, sender, recipient, from_nick, to_nick, body, created_at, read_at";

// The public id for a guest's secret: SHA-256, laid out as a uuid (the browser does the same).
function guestId(secret: string | null): string | null {
  if (!secret || !/^[A-Za-z0-9_-]{32,128}$/.test(secret)) return null;
  const h = createHash("sha256").update(secret).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
// Who's asking: a signed-in reader, else a guest with their secret.
async function whoIs(req: Request) {
  const me = await authedUser(req);
  if (me) return me;
  const uid = guestId(req.headers.get("x-quest-secret"));
  return uid ? { db: adminClient(), uid } : null;
}

export async function GET(req: Request) {
  const me = await whoIs(req);
  if (!me) return NextResponse.json({ error: "Who are you?" }, { status: 401 });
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
  if (error) return NextResponse.json({ error: "Your message wasn't sent." }, { status: 500 });
  return NextResponse.json({ message: data });
}

export async function PATCH(req: Request) {
  const me = await whoIs(req);
  if (!me) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  const { read } = ((await req.json().catch(() => ({}))) as { read?: string }) ?? {};
  if (!read || !UUID.test(read)) return NextResponse.json({ error: "Which conversation?" }, { status: 400 });
  await me.db.from("quest_dm").update({ read_at: new Date().toISOString() }).eq("recipient", me.uid).eq("sender", read).is("read_at", null);
  return NextResponse.json({ ok: true });
}

export async function PUT(req: Request) {
  const me = await whoIs(req);
  if (!me) return NextResponse.json({ error: "Sign in." }, { status: 401 });
  const { block, on } = ((await req.json().catch(() => ({}))) as { block?: string; on?: boolean }) ?? {};
  if (!block || !UUID.test(block) || block === me.uid) return NextResponse.json({ error: "Who?" }, { status: 400 });
  const { error } = on === false
    ? await me.db.from("quest_dm_blocks").delete().eq("blocker", me.uid).eq("blocked", block)
    : await me.db.from("quest_dm_blocks").upsert({ blocker: me.uid, blocked: block });
  if (error) return NextResponse.json({ error: "Couldn't save that." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const me = await whoIs(req);
  if (!me) return NextResponse.json({ error: "Who are you?" }, { status: 401 });
  const { id, with: other } = ((await req.json().catch(() => ({}))) as { id?: string; with?: string }) ?? {};
  if (other && UUID.test(other)) {
    await me.db.from("quest_dm").delete().or(`and(sender.eq.${me.uid},recipient.eq.${other}),and(sender.eq.${other},recipient.eq.${me.uid})`);
    return NextResponse.json({ ok: true });
  }
  if (!id || !UUID.test(id)) return NextResponse.json({ error: "Which message?" }, { status: 400 });
  const { data } = await me.db.from("quest_dm").delete().eq("id", id).or(`sender.eq.${me.uid},recipient.eq.${me.uid}`).select("id");
  if (!data?.length) return NextResponse.json({ error: "Message not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
