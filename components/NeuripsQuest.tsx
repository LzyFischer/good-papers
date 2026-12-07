"use client";
// NeurIPS Quest: a poster session drawn as a floor plan of the hall, in the site's colours. Tap any poster and the explorer
// walks there; pick topics for a quest of the best posters in them. Wandering attendees drop
// hints, coffee speeds you up, and one golden poster is hidden in every hall. Visits and votes
// earn XP, levels and badges (kept in this browser); signed-in readers' votes are real votes.
// Everyone in the same hall sees each other (Supabase Realtime presence: nickname and where
// they're headed, nothing else) and can chat (app/api/quest-chat, signed in to post); each message
// shows in a bubble over its sender's head. Players can pick a name instead of the nickname
// (kept in this browser, gp_quest_name).
// Real board numbers and halls (lib/quest.ts, from neurips.cc's export).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { City, QuestPaper, QuestSession } from "@/lib/quest";
import { SHIRTS, cleanName, idHash, nickFor } from "@/lib/questNames";
import { browserClient } from "@/lib/supabase";
import { signIn, useSession } from "./AuthButton";
import { setMyVote } from "./myVotes";
import { QuestDuel, makePairs, type Answer, type Opponent } from "./QuestDuel";

const CITY_LIST: City[] = ["Sydney", "Atlanta", "Paris"];
const ZONES: Record<City, string> = { Sydney: "Australia/Sydney", Atlanta: "America/New_York", Paris: "Europe/Paris" };
const QUEST_SIZE = 8;
const STORE = "gp_quest";
const MUTE = "gp_quest_mute";
const SAY_MS = 6000; // how long a chat message stays over its sender's head

// ---- Hall geometry, in canvas pixels. Islands of double-sided boards with aisles between. ----
// Laid out from the real board numbers: S1004 is row 10, place 4. Long rows are cut into
// shorter lines; two lines face each other on an island; islands sit in banks with cross
// corridors between, so a 1,050-board Sydney hall and a 200-board Paris one both fit the screen.
const X0 = 4, AISLE = 16, ISL_W = 10, BOARD_W = 4, CELL_H = 6, Y0 = 30, GAP = 18;
type Pt = { x: number; y: number };
type Spot = { x: number; y: number; face: number; stand: Pt };
type Island = { x: number; y: number; n: number; label: string | null };
type Hall = { w: number; h: number; corr: number[]; bottom: number; door: Pt; islands: Island[]; spots: Map<string, Spot> };
function hallFor(papers: QuestPaper[]): Hall {
  const rows = new Map<number, QuestPaper[]>();
  for (const p of [...papers].sort((a, b) => a.r - b.r || a.k - b.k)) rows.set(p.r, [...(rows.get(p.r) ?? []), p]);
  const lens = [...rows.values()].map((r) => r.length);
  // Pick the line length and number of banks that come closest to a 3:2 map.
  let best = { score: Infinity, L: 30, banks: 1 };
  for (let L = 8; L <= 32; L++) {
    const chunks = lens.map((n) => Math.ceil(n / L));
    const per = Math.max(...lens.map((n, i) => Math.ceil(n / chunks[i])));
    const islands = chunks.reduce((a, b) => a + Math.ceil(b / 2), 0); // a row starts on a fresh island
    for (let banks = 1; banks <= 4; banks++) {
      const ipb = Math.ceil(islands / banks);
      const w = X0 * 2 + AISLE + ipb * (ISL_W + AISLE), h = Y0 + banks * (per * CELL_H + GAP) + 26;
      const cut = chunks.reduce((a, b) => a + b, 0) / lens.length - 1; // rows cut into pieces
      const score = Math.abs(Math.log(w / h / 1.5)) + 0.15 * cut + (w > 480 ? 1 : 0);
      if (score < best.score) best = { score, L, banks };
    }
  }
  const lines: { row: number; ps: QuestPaper[] }[] = [];
  for (const [row, ps] of rows) {
    if (lines.length % 2) lines.push({ row: lines[lines.length - 1].row, ps: [] }); // one row per island
    const c = Math.ceil(ps.length / best.L), size = Math.ceil(ps.length / c);
    for (let i = 0; i < ps.length; i += size) lines.push({ row, ps: ps.slice(i, i + size) });
  }
  const per = Math.max(1, ...lines.map((l) => l.ps.length));
  const nIsl = Math.ceil(lines.length / 2), ipb = Math.ceil(nIsl / best.banks), banks = Math.ceil(nIsl / ipb);
  const bankH = per * CELL_H + GAP;
  const w = X0 * 2 + AISLE + ipb * (ISL_W + AISLE);
  const bottom = Y0 + banks * bankH - GAP + 7;
  const corr = [Y0 - 8, ...Array.from({ length: banks - 1 }, (_, j) => Y0 + (j + 1) * bankH - GAP / 2), bottom];
  const islands: Island[] = [], spots = new Map<string, Spot>();
  for (let i = 0; i < nIsl; i++) {
    const col = i % ipb, y0 = Y0 + Math.floor(i / ipb) * bankH, ix = X0 + AISLE + col * (ISL_W + AISLE);
    const pair = lines.slice(i * 2, i * 2 + 2);
    const prev = lines[i * 2 - 1];
    islands.push({ x: ix, y: y0, n: Math.max(...pair.map((l) => l.ps.length)), label: !prev || prev.row !== pair[0].row ? String(pair[0].row) : null });
    pair.forEach((l, face) => l.ps.forEach((p, pos) => spots.set(p.id, {
      x: face ? ix + ISL_W - BOARD_W : ix, y: y0 + pos * CELL_H + 1, face,
      stand: { x: aisleX(face ? col + 1 : col), y: y0 + pos * CELL_H + 3 },
    })));
  }
  return { w, h: bottom + 26, corr, bottom, door: { x: aisleX(Math.round(ipb / 2)), y: bottom + 20 }, islands, spots };
}
const aisleX = (k: number) => X0 + AISLE / 2 + k * (ISL_W + AISLE);
// Aisles run up and down through every bank; to switch aisles, walk to the best cross corridor.
function route(from: Pt, to: Pt, hall: Hall): Pt[] {
  if (Math.abs(from.x - to.x) < 1) return [to];
  const cy = from.y > hall.bottom ? hall.bottom
    : hall.corr.reduce((a, c) => (Math.abs(from.y - c) + Math.abs(to.y - c) < Math.abs(from.y - a) + Math.abs(to.y - a) ? c : a), hall.corr[0]);
  return [{ x: from.x, y: cy }, { x: to.x, y: cy }, to];
}
const pathLen = (pts: Pt[], start: Pt) => pts.reduce(([d, p], q) => [d + Math.abs(p.x - q.x) + Math.abs(p.y - q.y), q] as [number, Pt], [0, start] as [number, Pt])[0];
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7) >>> 0;
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

// ---- Progress, kept in this browser ----
type Progress = { xp: number; steps: number; votes: number; mustSeen: number; coffee: number; duelsWon: number; visited: string[]; done: string[]; gold: string[]; badges: string[]; topics: string[] };
const EMPTY: Progress = { xp: 0, steps: 0, votes: 0, mustSeen: 0, coffee: 0, duelsWon: 0, visited: [], done: [], gold: [], badges: [], topics: [] };
function load(): Progress {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(STORE) ?? "{}") };
  } catch {
    return EMPTY;
  }
}
const LEVELS = ["Poster Rookie", "Hall Wanderer", "Board Hunter", "Poster Sage", "Area Chair", "Best Paper Committee"];
const levelOf = (xp: number) => Math.min(LEVELS.length - 1, Math.floor(xp / 100));
const BADGES: { id: string; icon: string; name: string; how: string; got: (p: Progress) => boolean }[] = [
  { id: "first", icon: "👣", name: "First Steps", how: "Visit a poster", got: (p) => p.visited.length >= 1 },
  { id: "must", icon: "💎", name: "Must-read Hunter", how: "Visit 5 must reads", got: (p) => p.mustSeen >= 5 },
  { id: "coffee", icon: "☕", name: "Caffeinated", how: "Grab 5 coffees", got: (p) => p.coffee >= 5 },
  { id: "gold", icon: "🌟", name: "Treasure Hunter", how: "Find a golden poster", got: (p) => p.gold.length >= 1 },
  { id: "critic", icon: "🗳️", name: "Critic", how: "Cast 10 votes", got: (p) => p.votes >= 10 },
  { id: "quest", icon: "🏆", name: "Quest Complete", how: "Finish a session's quest", got: (p) => p.done.length >= 1 },
  { id: "marathon", icon: "🏃", name: "Marathon", how: "Finish 3 sessions", got: (p) => p.done.length >= 3 },
  { id: "duel", icon: "⚔️", name: "Duelist", how: "Win a duel", got: (p) => p.duelsWon >= 1 },
  { id: "globe", icon: "🌏", name: "Globetrotter", how: "Finish quests in 2 cities", got: (p) => new Set(p.done.map((s) => s.split(" ")[0])).size >= 2 },
];

// ---- Sprites: the explorer and the attendees share one body, in different colors ----
const BODY = [
  ["..HHH..", ".HHHHH.", ".FFFFF.", ".FEFEF.", "..FFF..", ".SSSSS.", "FSSSSSF", ".LL.LL.", ".B...B."],
  ["..HHH..", ".HHHHH.", ".FFFFF.", ".FEFEF.", "..FFF..", ".SSSSS.", "FSSSSSF", "..LLL..", "..BB..."],
];
const ME = { H: "#4a2c1a", F: "#f2c39a", E: "#14161a", S: "#d2f54a", L: "#30354d", B: "#14161a" };
const FOLKS = [
  { H: "#14161a", F: "#e0ac82", S: "#e05a5a" }, { H: "#d9b14a", F: "#f2c39a", S: "#33b0dd" },
  { H: "#8a3f2a", F: "#b07850", S: "#c37ad2" }, { H: "#6f7480", F: "#f2c39a", S: "#4fbf4f" }, { H: "#3a2a1a", F: "#8a5a3a", S: "#f4efe2" },
];
const QUIPS = [
  "Reviewer 2 says: needs more baselines.", "Is this SOTA?", "Free coffee somewhere around here ☕", "Has anyone seen the GPUs?",
  "I just came from the oral session.", "My advisor told me to network…", "Scaling is all you need?", "Ablations or it didn't happen.",
  "There's a golden poster in this hall!", "Rebuttal season is over. Finally.",
];

type Other = Pt & { path: Pt[]; nick: string; look: { H: string; F: string; S: string } };
type Chat = { id: string; nick: string; body: string; created_at: string };
type Dm = { id: string; sender: string; recipient: string; from_nick: string; to_nick: string; body: string; created_at: string; read_at: string | null };
const lookFor = (id: string) => {
  const h = idHash(id);
  return { H: ["#14161a", "#4a2c1a", "#d9b14a", "#8a3f2a"][h % 4], F: ["#f2c39a", "#e0ac82", "#b07850", "#8a5a3a"][(h >>> 3) % 4], S: SHIRTS[(h >>> 5) % SHIRTS.length] };
};
// Attendees you can challenge to a duel; skill is their chance of picking the right poster.
const PERSONAS = [
  { name: "Reviewer 2", skill: 0.8 }, { name: "Sleepy Postdoc", skill: 0.55 }, { name: "Eager Undergrad", skill: 0.45 },
  { name: "Area Chair", skill: 0.75 }, { name: "Hype Bot", skill: 0.35 }, { name: "Senior Prof", skill: 0.7 },
  { name: "Industry Recruiter", skill: 0.5 }, { name: "Lost Tourist", skill: 0.3 },
];
type Npc = Pt & { path: Pt[]; look: (typeof FOLKS)[number]; talkUntil: number; name: string; skill: number };
// Someone on the map you tapped: an attendee bot or another player.
type Target = Pt & { nick: string; id?: string; skill?: number };
type Duel = { id: string; pairs: [string, string][]; opp: Opponent };
type Float = Pt & { text: string; t0: number };
type Spark = Pt & { vx: number; vy: number; t0: number; color: string };

// ---- 8-bit sounds (square waves), off when muted ----
let audio: AudioContext | null = null;
function beep(notes: number[], step = 0.08, vol = 0.04) {
  try {
    audio ??= new AudioContext();
    const t0 = audio.currentTime;
    notes.forEach((f, i) => {
      const o = audio!.createOscillator(), g = audio!.createGain();
      o.type = "square";
      o.frequency.value = f;
      g.gain.setValueAtTime(vol, t0 + i * step);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + (i + 1) * step);
      o.connect(g).connect(audio!.destination);
      o.start(t0 + i * step);
      o.stop(t0 + (i + 1) * step);
    });
  } catch {}
}
const SFX = {
  tap: [330], arrive: [523, 659, 784], coin: [988, 1319], vote: [660, 880], gold: [523, 659, 784, 1047, 1319, 1568],
  badge: [784, 988, 1175, 1568], win: [523, 523, 523, 659, 784, 659, 784, 1047],
};

export function NeuripsQuest({ city, sessions, session, papers, labels, go }: {
  city: City; sessions: QuestSession[]; session: QuestSession | null; papers: QuestPaper[]; labels: Record<string, string>; go?: string;
}) {
  const router = useRouter();
  const { session: auth, ready } = useSession();
  const hall = useMemo(() => hallFor(papers), [papers]);
  const spots = hall.spots;
  const areas = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of papers) if (p.a) n.set(p.a, (n.get(p.a) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([a]) => a);
  }, [papers]);
  // Today's golden poster: one must read, the same for everyone in this session today.
  const goldKey = `${session?.name}:${new Date().toISOString().slice(0, 10)}`;
  const golden = useMemo(() => {
    const musts = papers.filter((p) => p.tone === 5);
    return musts.length ? musts[hash(goldKey) % musts.length] : null;
  }, [papers, goldKey]);

  const [prog, setProg] = useState<Progress>(EMPTY);
  const [topics, setTopics] = useState<string[]>([]);
  const [quest, setQuest] = useState<QuestPaper[]>([]);
  const [goal, setGoal] = useState<QuestPaper | null>(null);
  const [open, setOpen] = useState<QuestPaper | null>(null);
  const [voted, setVoted] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [badge, setBadge] = useState<(typeof BADGES)[number] | null>(null);
  const [won, setWon] = useState(false);
  const [muted, setMuted] = useState(false);
  const [bubble, setBubble] = useState<(Pt & { text: string }) | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [duel, setDuel] = useState<Duel | null>(null);
  const [theirs, setTheirs] = useState<Record<number, Answer>>({});
  const [invite, setInvite] = useState<{ id: string; from: string; nick: string; pairs: [string, string][]; skill?: number } | null>(null);
  const [pending, setPending] = useState<{ id: string; nick: string } | null>(null);
  const [result, setResult] = useState<{ mine: number; theirs: number; nick: string } | null>(null);
  const duelRef = useRef<{ duel: Duel | null; pending: { id: string } | null }>({ duel: null, pending: null });
  duelRef.current = { duel, pending };
  const byId = useMemo(() => new Map(papers.map((p) => [p.id, p])), [papers]);
  const walker = useRef({ x: hall.door.x, y: hall.door.y, path: [] as Pt[], walked: 0, goal: null as QuestPaper | null, boostUntil: 0 });
  const world = useRef({ coffees: [] as Pt[], npcs: [] as Npc[], floats: [] as Float[], sparks: [] as Spark[], nextTalk: 0 });
  const others = useRef(new Map<string, Other>());
  const [here, setHere] = useState(1);
  const [chat, setChat] = useState<Chat[]>([]);
  const [draft, setDraft] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  // Private messages (app/api/quest-dm): anyone can receive them, sending needs sign-in.
  const [tab, setTab] = useState<"hall" | "dm">("hall");
  const [dms, setDms] = useState<Dm[]>([]);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [dmWith, setDmWith] = useState<{ id: string; nick: string } | null>(null);
  const [dmDraft, setDmDraft] = useState("");
  const [dmError, setDmError] = useState<string | null>(null);
  const [me, setMe] = useState<{ id: string; nick: string } | null>(null);
  const [guest, setGuest] = useState<string | null>(null); // a guest's secret (see `me` below)
  const uid = me?.id;
  const token = auth?.access_token;
  const dmHeaders = useMemo((): Record<string, string> | null => {
    if (token) return { Authorization: `Bearer ${token}` };
    return guest ? { "X-Quest-Secret": guest } : null;
  }, [token, guest]);
  const loadDms = useCallback(async () => {
    if (!dmHeaders) return;
    const r = await fetch("/api/quest-dm", { headers: dmHeaders }).catch(() => null);
    if (!r?.ok) return;
    const j = (await r.json()) as { messages: Dm[]; blocked: string[] };
    setDms((old) => {
      if (j.messages.length > old.length && old.length && j.messages[j.messages.length - 1].recipient === uid) say("✉ New message");
      return j.messages;
    });
    setBlocked(j.blocked);
  }, [dmHeaders, uid]);
  const dmPing = useRef(() => {});
  dmPing.current = () => void loadDms();
  useEffect(() => {
    if (!dmHeaders) return setDms([]);
    void loadDms();
    const t = setInterval(() => void loadDms(), 45_000);
    return () => clearInterval(t);
  }, [dmHeaders, loadDms]);
  const convos = useMemo(() => {
    const by = new Map<string, { id: string; nick: string; last: string; at: string; unread: number }>();
    for (const m of dms) {
      const other = m.sender === uid ? m.recipient : m.sender;
      const c = by.get(other) ?? { id: other, nick: "", last: "", at: "", unread: 0 };
      c.nick = m.sender === uid ? m.to_nick : m.from_nick;
      c.last = m.body;
      c.at = m.created_at;
      if (m.recipient === uid && !m.read_at) c.unread++;
      by.set(other, c);
    }
    return [...by.values()].sort((a, b) => b.at.localeCompare(a.at));
  }, [dms, uid]);
  const unread = convos.reduce((n, c) => n + c.unread, 0);
  const thread = dmWith ? dms.filter((m) => m.sender === dmWith.id || m.recipient === dmWith.id) : [];
  function openDm(who: { id: string; nick: string }) {
    setTarget(null);
    setTab("dm");
    setDmWith(who);
    setDmError(null);
    document.querySelector(".quest-chatbox")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  // Opening a conversation marks it read.
  useEffect(() => {
    if (!dmHeaders || !dmWith || !dms.some((m) => m.sender === dmWith.id && !m.read_at)) return;
    const now = new Date().toISOString();
    setDms((d) => d.map((m) => (m.sender === dmWith.id && !m.read_at ? { ...m, read_at: now } : m)));
    void fetch("/api/quest-dm", { method: "PATCH", headers: { "Content-Type": "application/json", ...dmHeaders }, body: JSON.stringify({ read: dmWith.id }) });
  }, [dmWith, dms, dmHeaders]);
  async function sendDm(e: React.FormEvent) {
    e.preventDefault();
    const body = dmDraft.trim();
    if (!token || !dmWith || !body) return;
    setDmError(null);
    const r = await fetch("/api/quest-dm", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ to: dmWith.id, toNick: dmWith.nick, body, name: myName ?? undefined }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setDmError(j.error ?? "Your message wasn't sent.");
    setDmDraft("");
    setDms((d) => [...d, j.message]);
    chatChannel.current?.send({ type: "broadcast", event: "dm", payload: { to: dmWith.id } });
    sfx("tap");
  }
  async function setBlock(id: string, on: boolean) {
    if (!dmHeaders) return;
    const r = await fetch("/api/quest-dm", { method: "PUT", headers: { "Content-Type": "application/json", ...dmHeaders }, body: JSON.stringify({ block: id, on }) });
    if (!r.ok) return say(on ? "Couldn't block, try again" : "Couldn't unblock, try again");
    setBlocked((b) => (on ? [...b, id] : b.filter((x) => x !== id)));
    say(on ? "Blocked" : "Unblocked");
  }
  // Deleting: my own hall chat messages (remembered in this browser, the server checks), and any
  // message in my private conversations (gone for both). Two clicks: ✕, then Delete.
  const [mine, setMine] = useState<string[]>([]);
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    try {
      setMine(JSON.parse(localStorage.getItem("gp_quest_mine") ?? "[]"));
    } catch {}
  }, []);
  function rememberMine(id: string) {
    setMine((m) => {
      const next = [...m, id].slice(-200);
      try {
        localStorage.setItem("gp_quest_mine", JSON.stringify(next));
      } catch {}
      return next;
    });
  }
  async function deleteChat(id: string) {
    setArmed(null);
    if (!auth) return;
    const r = await fetch("/api/quest-chat", { method: "DELETE", headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.access_token}` }, body: JSON.stringify({ id }) });
    if (!r.ok) return say("Couldn't delete that");
    setChat((c) => c.filter((m) => m.id !== id));
    chatChannel.current?.send({ type: "broadcast", event: "del", payload: { id } });
  }
  async function deleteDm(m: Dm) {
    setArmed(null);
    if (!dmHeaders) return;
    const r = await fetch("/api/quest-dm", { method: "DELETE", headers: { "Content-Type": "application/json", ...dmHeaders }, body: JSON.stringify({ id: m.id }) });
    if (!r.ok) return say("Couldn't delete that");
    setDms((d) => d.filter((x) => x.id !== m.id));
    chatChannel.current?.send({ type: "broadcast", event: "dm", payload: { to: m.sender === uid ? m.recipient : m.sender } });
  }
  async function deleteConvo(other: string) {
    setArmed(null);
    if (!dmHeaders) return;
    const r = await fetch("/api/quest-dm", { method: "DELETE", headers: { "Content-Type": "application/json", ...dmHeaders }, body: JSON.stringify({ with: other }) });
    if (!r.ok) return say("Couldn't delete that");
    setDms((d) => d.filter((x) => x.sender !== other && x.recipient !== other));
    setDmWith(null);
    chatChannel.current?.send({ type: "broadcast", event: "dm", payload: { to: other } });
  }
  const delBtn = (id: string, run: () => void) =>
    armed === id ? (
      <button className="quest-del armed" onClick={run}>Delete</button>
    ) : (
      <button className="quest-del" onClick={() => setArmed(id)} aria-label="Delete this message">✕</button>
    );
  // The chat list scrolls; it follows new messages unless the reader has scrolled up to read.
  const chatList = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = chatList.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [chat, dms, dmWith, tab]);
  const channel = useRef<ReturnType<ReturnType<typeof browserClient>["channel"]> | null>(null);
  // Who I am in the hall: the account for signed-in readers; otherwise a guest whose public id is
  // a hash of a secret kept in this browser (the secret opens their private messages, the id doesn't).
  const meRef = useRef(me);
  meRef.current = me;
  const [myName, setMyName] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null); // the name being typed, while editing
  useEffect(() => {
    try {
      setMyName(cleanName(localStorage.getItem("gp_quest_name")));
    } catch {}
  }, []);
  function saveName(e: React.FormEvent | null, typed = naming) {
    e?.preventDefault();
    const n = typed?.trim() ? cleanName(typed) : null;
    if (typed?.trim() && !n) return say("2 to 24 characters, no links");
    setMyName(n);
    setNaming(null);
    try {
      if (n) localStorage.setItem("gp_quest_name", n);
      else localStorage.removeItem("gp_quest_name");
    } catch {}
  }
  useEffect(() => {
    if (!ready) return;
    const uid = auth?.user.id;
    if (uid) {
      setGuest(null);
      return setMe({ id: uid, nick: myName ?? nickFor(uid) });
    }
    let secret = "";
    try {
      secret = localStorage.getItem("gp_quest_secret") ?? "";
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(secret)) {
        secret = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
        localStorage.setItem("gp_quest_secret", secret);
      }
    } catch {
      secret = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
    }
    let live = true;
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)).then((buf) => {
      const h = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
      const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
      if (!live) return;
      setGuest(secret);
      setMe({ id, nick: myName ?? nickFor(id) });
    });
    return () => { live = false; };
  }, [ready, auth, myName]);
  // Chat messages float over their sender's head for a few seconds (drawn on the map).
  const speech = useRef(new Map<string, { text: string; until: number }>());

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const sfx = useCallback((k: keyof typeof SFX) => {
    if (!muted) beep(SFX[k], k === "win" ? 0.11 : 0.08);
  }, [muted]);

  // Load progress, topics and the mute switch once; keep topics that exist in this session.
  useEffect(() => {
    const p = load();
    setProg(p);
    const keep = p.topics.filter((t) => areas.includes(t));
    setTopics(keep.length ? keep : areas.slice(0, 2));
    try {
      setMuted(localStorage.getItem(MUTE) === "1");
    } catch {}
  }, [areas]);
  const progRef = useRef(prog);
  progRef.current = prog;
  const save = useCallback((next: Progress) => {
    // Award new badges as they unlock, one banner at a time.
    const fresh = BADGES.filter((b) => !next.badges.includes(b.id) && b.got(next));
    if (fresh.length) {
      next = { ...next, badges: [...next.badges, ...fresh.map((b) => b.id)] };
      setBadge(fresh[0]);
      setTimeout(() => sfx("badge"), 350);
    }
    progRef.current = next;
    setProg(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {}
  }, [sfx]);
  const say = (msg: string) => setToast(msg);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1600);
    return () => clearTimeout(t);
  }, [toast]);

  // A fresh hall: the explorer at the door, coffee in the aisles, attendees wandering about.
  const randomStand = useCallback(() => spots.get(pick(papers).id)!.stand, [spots, papers]);
  useEffect(() => {
    walker.current = { x: hall.door.x, y: hall.door.y, path: [], walked: 0, goal: null, boostUntil: 0 };
    if (!papers.length) return;
    world.current = {
      coffees: Array.from({ length: 3 }, () => ({ ...randomStand() })),
      npcs: Array.from({ length: Math.min(8, 3 + Math.round(papers.length / 150)) }, (_, i) => ({ ...randomStand(), path: [], look: FOLKS[i % FOLKS.length], talkUntil: 0, ...{ name: PERSONAS[i % PERSONAS.length].name, skill: PERSONAS[i % PERSONAS.length].skill } })),
      floats: [], sparks: [], nextTalk: performance.now() + 2500,
    };
    setGoal(null);
    setBubble(null);
  }, [hall, papers, randomStand]);

  // Live hall: who else is here and where they're going, plus the chat.
  useEffect(() => {
    if (!session || !me) return;
    const db = browserClient();
    const ch = db.channel(`quest:${session.name}`, { config: { presence: { key: me.id }, broadcast: { self: false } } });
    channel.current = ch;
    const place = (id: string, m: { nick: string; x: number; y: number }) => {
      if (id === me.id) return;
      const o = others.current.get(id);
      if (!o) others.current.set(id, { x: m.x, y: m.y, path: [], nick: m.nick, look: lookFor(m.nick) });
      else if (Math.abs(o.x - m.x) + Math.abs(o.y - m.y) > 1) o.path = route(o, { x: m.x, y: m.y }, hall);
    };
    ch.on("presence", { event: "sync" }, () => {
      const st = ch.presenceState<{ nick: string; x: number; y: number }>();
      for (const id of [...others.current.keys()]) if (!st[id]) others.current.delete(id);
      for (const [id, metas] of Object.entries(st)) if (metas[0]) place(id, metas[0]);
      setHere(Math.max(1, Object.keys(st).length));
    });
    ch.on("broadcast", { event: "move" }, ({ payload }) => place(payload.id, payload));
    // Duels: invites, answers and replies addressed to me.
    ch.on("broadcast", { event: "duel" }, ({ payload }) => {
      const m = payload as { kind: string; to: string; id: string; from: string; nick: string; pairs?: [string, string][]; round?: number; answer?: Answer };
      if (m.to !== me.id) return;
      const cur = duelRef.current;
      if (m.kind === "invite") {
        if (cur.duel || cur.pending) return void ch.send({ type: "broadcast", event: "duel", payload: { kind: "busy", to: m.from, id: m.id, from: me.id, nick: me.nick } });
        setInvite({ id: m.id, from: m.from, nick: m.nick, pairs: m.pairs ?? [] });
        if (!mutedRef.current) beep(SFX.badge);
      } else if (m.kind === "accept" && cur.pending?.id === m.id) {
        setPending(null);
        setTheirs({});
        setDuel({ id: m.id, pairs: m.pairs ?? [], opp: { nick: m.nick, id: m.from } });
      } else if ((m.kind === "decline" || m.kind === "busy") && cur.pending?.id === m.id) {
        setPending(null);
        setToast(m.kind === "busy" ? `${m.nick} is busy` : `${m.nick} declined`);
      } else if (m.kind === "answer" && cur.duel?.id === m.id && m.answer) {
        setTheirs((t) => ({ ...t, [m.round!]: m.answer! }));
      }
    });
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") ch.track({ nick: me.nick, x: walker.current.x, y: walker.current.y });
    });
    return () => {
      others.current.clear();
      channel.current = null;
      db.removeChannel(ch);
    };
  }, [session, me, hall]);
  // One hall chat per city, shared by all its poster sessions, on its own channel; private
  // message pings go there too (only a ping: the text comes from the server).
  const chatChannel = useRef<ReturnType<ReturnType<typeof browserClient>["channel"]> | null>(null);
  const meId = me?.id;
  useEffect(() => {
    if (!meId) return;
    const db = browserClient();
    const ch = db.channel(`quest-chat:${city}`, { config: { broadcast: { self: false } } });
    chatChannel.current = ch;
    ch.on("broadcast", { event: "chat" }, ({ payload }) => {
      const m = payload as Chat & { pid: string };
      setChat((c) => (c.some((x) => x.id === m.id) ? c : [...c, m].slice(-60)));
      if (m.pid) speech.current.set(m.pid, { text: m.body, until: performance.now() + SAY_MS });
    });
    ch.on("broadcast", { event: "dm" }, ({ payload }) => {
      if (payload?.to === meId) dmPing.current();
    });
    ch.on("broadcast", { event: "del" }, ({ payload }) => setChat((c) => c.filter((m) => m.id !== payload?.id)));
    ch.subscribe();
    fetch(`/api/quest-chat?s=${city}`)
      .then((r) => (r.ok ? r.json() : { messages: [] }))
      .then((j: { messages: Chat[] }) => setChat(j.messages ?? []))
      .catch(() => {});
    return () => {
      chatChannel.current = null;
      db.removeChannel(ch);
    };
  }, [city, meId]);
  // Tell the hall where I'm headed (only when that changes, so it stays cheap).
  const announce = useCallback((to: Pt) => {
    const ch = channel.current;
    if (!ch || !me) return;
    ch.send({ type: "broadcast", event: "move", payload: { id: me.id, nick: me.nick, x: to.x, y: to.y } });
    ch.track({ nick: me.nick, x: to.x, y: to.y });
  }, [me]);
  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!auth || !session) return signIn();
    const body = draft.trim();
    if (!body) return;
    setChatError(null);
    const r = await fetch("/api/quest-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.access_token}` },
      body: JSON.stringify({ s: city, body, name: myName ?? undefined }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setChatError(j.error ?? "Your message wasn't sent.");
    setDraft("");
    setChat((c) => [...c, j.message].slice(-60));
    rememberMine(j.message.id);
    chatChannel.current?.send({ type: "broadcast", event: "chat", payload: { ...j.message, pid: me?.id } });
    if (me) speech.current.set(me.id, { text: body, until: performance.now() + SAY_MS });
    sfx("tap");
  }

  // ---- Duels ----
  function challenge(t: Target) {
    setTarget(null);
    const pairs = makePairs(papers);
    if (pairs.length < 3) return say("Not enough rated posters here");
    if (t.skill !== undefined) { // an attendee: play right away
      setTheirs({});
      setDuel({ id: crypto.randomUUID(), pairs, opp: { nick: t.nick, skill: t.skill } });
      return sfx("badge");
    }
    if (!me || !t.id || !channel.current) return;
    const id = crypto.randomUUID();
    setPending({ id, nick: t.nick });
    channel.current.send({ type: "broadcast", event: "duel", payload: { kind: "invite", to: t.id, id, from: me.id, nick: me.nick, pairs } });
    setTimeout(() => setPending((p) => {
      if (p?.id !== id) return p;
      setToast("NO ANSWER. TRY SOMEONE ELSE");
      return null;
    }), 20000);
  }
  function answerInvite(ok: boolean) {
    if (!invite) return;
    if (invite.skill !== undefined) { // an attendee's challenge: no one to tell
      if (ok) {
        setTheirs({});
        setDuel({ id: invite.id, pairs: invite.pairs, opp: { nick: invite.nick, skill: invite.skill } });
      }
      return setInvite(null);
    }
    if (!me) return;
    channel.current?.send({ type: "broadcast", event: "duel", payload: { kind: ok ? "accept" : "decline", to: invite.from, id: invite.id, from: me.id, nick: me.nick, pairs: invite.pairs } });
    if (ok) {
      setTheirs({});
      setDuel({ id: invite.id, pairs: invite.pairs, opp: { nick: invite.nick, id: invite.from } });
    }
    setInvite(null);
  }
  // Soon after you walk in, an attendee comes over and challenges you, once per visit, so
  // everyone finds out duels exist.
  useEffect(() => {
    if (!papers.length) return;
    const t = setTimeout(() => {
      const d = duelRef.current;
      const n = world.current.npcs[0];
      if (d.duel || d.pending || !n) return;
      const pairs = makePairs(papers);
      if (pairs.length < 3) return;
      n.talkUntil = performance.now() + 5000;
      setBubble({ x: n.x, y: n.y - 11, text: "Hey! Bet I can spot the better poster faster than you." });
      setTimeout(() => setBubble(null), 5000);
      setInvite((cur) => cur ?? { id: crypto.randomUUID(), from: "attendee", nick: n.name, pairs, skill: n.skill });
      if (!mutedRef.current) beep(SFX.badge);
    }, 9000 + Math.random() * 6000);
    return () => clearTimeout(t);
  }, [papers]);
  function duelOver(mine: number, theirs: number) {
    const opp = duel?.opp;
    setDuel(null);
    if (!opp) return;
    const win = mine > theirs, draw = mine === theirs;
    const cur = progRef.current;
    save({ ...cur, xp: cur.xp + (win ? 30 : draw ? 15 : 5), duelsWon: cur.duelsWon + (win ? 1 : 0) });
    setResult({ mine, theirs, nick: opp.nick });
    sfx(win ? "win" : "tap");
  }

  // The quest: the best posters in the chosen topics, in walking order from the door.
  useEffect(() => {
    const pool = papers.filter((p) => !topics.length || (p.a && topics.includes(p.a))).sort((a, b) => b.pct - a.pct).slice(0, QUEST_SIZE);
    const out: QuestPaper[] = [];
    let at: Pt = hall.door;
    const left = [...pool];
    while (left.length) {
      left.sort((a, b) => pathLen(route(at, spots.get(a.id)!.stand, hall), at) - pathLen(route(at, spots.get(b.id)!.stand, hall), at));
      const p = left.shift()!;
      out.push(p);
      at = spots.get(p.id)!.stand;
    }
    setQuest(out);
  }, [topics, papers, hall, spots]);

  function toggleTopic(a: string) {
    const next = topics.includes(a) ? topics.filter((t) => t !== a) : [...topics, a];
    setTopics(next);
    save({ ...progRef.current, topics: next });
  }

  const visited = new Set(prog.visited);
  const remaining = quest.filter((p) => !visited.has(p.id));
  function goTo(p: QuestPaper) {
    const w = walker.current;
    w.goal = p;
    w.path = route({ x: w.x, y: w.y }, spots.get(p.id)!.stand, hall);
    announce(spots.get(p.id)!.stand);
    // On a phone the map scrolls sideways: bring the poster into view.
    const sc = canvas.current?.parentElement?.parentElement;
    if (sc && sc.scrollWidth > sc.clientWidth) sc.scrollTo({ left: (spots.get(p.id)!.stand.x / hall.w) * sc.scrollWidth - sc.clientWidth / 2, behavior: "smooth" });
    setGoal(p);
    setOpen(p);
    sfx("tap");
  }
  // Walk to a board by its number ("S1004", "#s1004", "1004") or a few words of its title.
  // Not in this session? Look through every session in all three cities (app/api/quest-find):
  // one match opens that hall and walks to the board; several are listed to pick from.
  const [find, setFind] = useState("");
  const [elsewhere, setElsewhere] = useState<{ s: string; city: City; b: string; t: string }[] | null>(null);
  const hallLink = (h: { s: string; b: string }) => `/neurips/quest?s=${encodeURIComponent(h.s)}&go=${h.b}`;
  async function findBoard(e: React.FormEvent) {
    e.preventDefault();
    const q = find.trim().toLowerCase().replace(/^#/, "");
    setElsewhere(null);
    if (!q) return;
    const hit = papers.find((p) => p.b.toLowerCase() === q || p.b.slice(1) === q) ?? papers.find((p) => p.t.toLowerCase().includes(q)) ?? papers.find((p) => p.au.some((a) => a.toLowerCase().includes(q)));
    if (hit) return goTo(hit);
    if (/^[sap]?\d{3,4}$/.test(q)) return say("No such board in this session");
    if (q.length < 3) return say("Type a few more letters");
    say("Searching all sessions…");
    const res = await fetch(`/api/quest-find?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => null);
    const hits = ((res?.hits ?? []) as { s: string; city: City; b: string; t: string }[]).filter((h) => h.s !== session?.name);
    if (!hits.length) return say("Not found in any session");
    if (hits.length === 1) {
      say(`Off to ${hits[0].s}…`);
      return router.push(hallLink(hits[0]));
    }
    say(`${hits.length} matches in other sessions`);
    setElsewhere(hits);
  }
  // Arrived from a search in another session: walk to the board once the hall is drawn.
  const went = useRef("");
  useEffect(() => {
    if (!go || went.current === `${session?.name}|${go}`) return;
    const p = papers.find((x) => x.b === go);
    if (!p) return;
    went.current = `${session?.name}|${go}`;
    const t = setTimeout(() => goTo(p), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go, papers, session]);
  // The open poster's first figure, read when it's opened (no description: title, authors and tier only).
  const [more, setMore] = useState<{ id: string; thumbnail: string | null } | null>(null);
  useEffect(() => {
    if (!open || open.x) return;
    let live = true;
    browserClient().from("papers").select("id, thumbnail").eq("id", open.id).maybeSingle()
      .then(({ data }) => { if (live && data) setMore(data as { id: string; thumbnail: string | null }); });
    return () => { live = false; };
  }, [open]);
  function nextStop() {
    if (walker.current.path.length) return say("On my way…");
    const next = remaining[0];
    if (next) goTo(next);
    else say("All quest posters visited ★");
  }

  // Arriving at a poster counts as a visit: XP, sparkles, and the poster card.
  const arrive = useCallback(
    (p: QuestPaper) => {
      setOpen(p);
      setGoal(null);
      const s = spots.get(p.id)!, now = performance.now(), wd = world.current;
      const isGold = golden?.id === p.id && !progRef.current.gold.includes(goldKey);
      for (let i = 0; i < (isGold ? 28 : 12); i++) {
        wd.sparks.push({ x: s.x + 2, y: s.y + 2, vx: (Math.random() - 0.5) * 60, vy: -20 - Math.random() * 50, t0: now, color: pick(isGold ? ["#ffcc33", "#fff6c2", "#ffffff"] : ["#d2f54a", "#ffcc33", "#33b0dd"]) });
      }
      const cur = progRef.current;
      if (isGold) {
        wd.floats.push({ x: s.x, y: s.y - 4, text: "+50 gold!", t0: now });
        save({ ...cur, xp: cur.xp + 50, gold: [...cur.gold, goldKey] });
        sfx("gold");
        say("🌟 You found the golden poster!");
        return;
      }
      if (cur.visited.includes(p.id)) return sfx("tap");
      const must = p.tone === 5;
      const gain = 10 + (must ? 5 : 0);
      wd.floats.push({ x: s.x, y: s.y - 4, text: `+${gain}`, t0: now });
      save({ ...cur, xp: cur.xp + gain, visited: [...cur.visited, p.id], mustSeen: cur.mustSeen + (must ? 1 : 0), steps: cur.steps + Math.round(walker.current.walked / 3) });
      walker.current.walked = 0;
      sfx("arrive");
    },
    [save, sfx, spots, golden, goldKey],
  );
  const grabCoffee = useCallback(
    (c: Pt) => {
      const wd = world.current, w = walker.current, now = performance.now();
      wd.coffees = wd.coffees.filter((x) => x !== c);
      setTimeout(() => wd.coffees.push({ ...randomStand() }), 4000);
      w.boostUntil = now + 6000;
      wd.floats.push({ x: c.x - 6, y: c.y - 10, text: "+5 ☕", t0: now });
      const cur = progRef.current;
      save({ ...cur, xp: cur.xp + 5, coffee: cur.coffee + 1 });
      sfx("coin");
      say("☕ Caffeine! Speed up");
    },
    [save, sfx, randomStand],
  );

  // Quest complete once every poster on it has been visited.
  useEffect(() => {
    if (!session || !quest.length || quest.some((p) => !visited.has(p.id)) || prog.done.includes(session.name)) return;
    setWon(true);
    setTimeout(() => sfx("win"), 600);
    save({ ...progRef.current, xp: progRef.current.xp + 50, done: [...progRef.current.done, session.name] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prog.visited, quest]);

  async function vote(p: QuestPaper, up: boolean) {
    if (!auth) return say("Sign in so your vote counts");
    const db = browserClient();
    const { error } = await db.from("ratings").upsert({ user_id: auth.user.id, paper_id: p.id, worth_reading: up }, { onConflict: "user_id,paper_id" });
    if (error) return say("Vote not saved, try again");
    await setMyVote(auth.user.id, p.id, up);
    window.dispatchEvent(new CustomEvent("gp-voted", { detail: { id: p.id, prev: undefined, next: up } }));
    fetch("/api/voted", { method: "POST", headers: { Authorization: `Bearer ${auth.access_token}` }, body: JSON.stringify({ id: p.id }) }).catch(() => {});
    if (voted[p.id] === undefined) save({ ...progRef.current, xp: progRef.current.xp + 5, votes: progRef.current.votes + 1 });
    setVoted((v) => ({ ...v, [p.id]: up }));
    sfx("vote");
    say(up ? "+5 XP · vote cast ♥" : "+5 XP · vote cast");
  }

  // ---- The game loop ----
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ quest, visited, open, arrive, grabCoffee, golden, goldFound: prog.gold.includes(goldKey) });
  live.current = { quest, visited, open, arrive, grabCoffee, golden, goldFound: prog.gold.includes(goldKey) };
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const g = cv.getContext("2d")!;
    // Draw at the screen's resolution (a whole number of device pixels per map pixel), so the
    // pixel art stays sharp and the text is rendered, not a blown-up 8px bitmap.
    let S = 1;
    const fit = () => {
      const s = Math.max(1, Math.min(8, Math.round((cv.getBoundingClientRect().width * devicePixelRatio) / hall.w)));
      if (s !== S || cv.width !== hall.w * s) { S = s; cv.width = hall.w * s; cv.height = hall.h * s; }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(cv);
    // Colours and type from the theme's CSS variables. Boards are neutral except the well rated:
    // must reads in the top tier's colour, highly rated ones in a 40% tint of it. Visited ones fade.
    const css = getComputedStyle(cv), v = (n: string) => css.getPropertyValue(n).trim();
    const disp = v("--display") || "sans-serif", body = v("--body") || "sans-serif";
    const P = {
      floor: v("--surface"), grid: v("--line"), wall: v("--line-strong"), door: v("--lime"), text: v("--ink"), muted: v("--muted"),
      frame: v("--line-strong"), core: v("--line"), must: v("--t5"), plain: v("--line-strong"),
      seen: v("--line"), tag: v("--surface"),
      fTitle: `700 8px ${disp}`, fRow: `600 5px ${body}`, fNick: `600 6px ${body}`, fFloat: `800 7px ${disp}`,
    };
    const boardColor = (p: QuestPaper) => (p.x || p.tone < 4 ? P.plain : P.must);
    let raf = 0, last = performance.now();
    const step = (o: Pt & { path: Pt[] }, v: number) => {
      const b = o.path[0], dx = b.x - o.x, dy = b.y - o.y, d = Math.hypot(dx, dy);
      if (d <= v) { o.x = b.x; o.y = b.y; o.path.shift(); return d; }
      o.x += (dx / d) * v; o.y += (dy / d) * v;
      return v;
    };
    const sprite = (x: number, y: number, f: number, c: Record<string, string>) =>
      BODY[f].forEach((row, j) => [...row].forEach((ch, i) => {
        if (ch === ".") return;
        g.fillStyle = c[ch] ?? ME[ch as keyof typeof ME];
        g.fillRect(Math.round(x) - 3 + i, Math.round(y) - 9 + j, 1, 1);
      }));
    const frame = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const { quest, visited, open, golden, goldFound } = live.current;
      const wd = world.current, w = walker.current;
      const qIds = new Set(quest.map((p) => p.id));
      g.setTransform(S, 0, 0, S, 0, 0);
      g.imageSmoothingEnabled = false;
      // floor, walls, entrance
      g.fillStyle = P.floor;
      g.fillRect(0, 0, hall.w, hall.h);
      g.strokeStyle = P.grid; g.lineWidth = 1 / S;
      g.beginPath();
      for (let x = 8; x < hall.w; x += 8) { g.moveTo(x, 0); g.lineTo(x, hall.h); }
      for (let y = 8; y < hall.h; y += 8) { g.moveTo(0, y); g.lineTo(hall.w, y); }
      g.stroke();
      const wall = 2;
      g.fillStyle = P.wall;
      g.fillRect(0, 0, hall.w, wall); g.fillRect(0, 0, wall, hall.h); g.fillRect(hall.w - wall, 0, wall, hall.h); g.fillRect(0, hall.h - wall, hall.w, wall);
      g.fillStyle = P.door;
      g.fillRect(hall.door.x - 10, hall.h - 4, 20, 4);
      g.font = P.fTitle;
      g.fillStyle = P.text;
      const room = session?.room ?? "Hall";
      for (let px = 8; px > 4 && g.measureText(room).width > hall.w - 18; px--) g.font = P.fTitle.replace("8px", `${px - 1}px`);
      g.fillText(room, 9, 17);
      g.font = P.fTitle;
      g.fillStyle = P.muted;
      const door = "Entrance";
      g.fillText(door, hall.door.x - g.measureText(door).width / 2, hall.h - 9);
      // islands and boards
      g.font = P.fRow;
      for (const isl of hall.islands) {
        // White island with a hairline edge, so the gap between two boards shows.
        g.fillStyle = P.floor;
        g.fillRect(isl.x - 1, isl.y - 1, ISL_W + 2, isl.n * CELL_H + 1);
        g.strokeStyle = P.frame; g.lineWidth = 1 / S;
        g.strokeRect(isl.x - 1, isl.y - 1, ISL_W + 2, isl.n * CELL_H + 1);
        g.fillStyle = P.core;
        g.fillRect(isl.x + BOARD_W, isl.y, ISL_W - 2 * BOARD_W, isl.n * CELL_H - 1);
        if (isl.label) { // the row number, as on the hall's signs
          g.fillStyle = P.muted;
          g.fillText(isl.label, isl.x + ISL_W / 2 - g.measureText(isl.label).width / 2, isl.y - 2);
        }
      }
      const pulse = Math.floor(t / 300) % 2;
      for (const p of papers) {
        const s = spots.get(p.id)!;
        const seen = visited.has(p.id), inQ = qIds.has(p.id), gold = golden?.id === p.id && !goldFound;
        g.fillStyle = gold ? (Math.floor(t / 160) % 2 ? "#ffcc33" : "#fff6c2") : seen ? P.seen : inQ ? (pulse ? P.text : P.muted) : boardColor(p);
        if (!gold && !seen && !inQ && !p.x && p.tone === 4) { // highly rated: a tint of the must-read green
          g.fillStyle = P.floor; g.fillRect(s.x, s.y, BOARD_W, CELL_H - 2);
          g.fillStyle = P.must; g.globalAlpha = 0.4;
        }
        g.fillRect(s.x, s.y, BOARD_W, CELL_H - 2);
        g.globalAlpha = 1;
        if (gold) { // twinkles around the golden poster
          g.fillStyle = "#fff6c2";
          const k = Math.floor(t / 200) % 4;
          g.fillRect(s.x + [-2, 5, 6, -3][k], s.y + [-2, -1, 4, 5][k], 1, 1);
        } else if (inQ && !seen) { // star flag over each quest poster
          const fx = s.face ? s.x + BOARD_W + 1 : s.x - 4;
          g.fillStyle = P.text;
          g.fillRect(fx + 1, s.y - 2, 1, 1); g.fillRect(fx, s.y - 1, 3, 1); g.fillRect(fx + 1, s.y, 1, 1);
        }
        if (open?.id === p.id || w.goal?.id === p.id) {
          g.strokeStyle = P.text;
          g.lineWidth = 1;
          g.strokeRect(s.x - 0.5, s.y - 0.5, BOARD_W + 1, CELL_H - 1);
        }
      }
      // coffee cups with a wisp of steam
      for (const c of wd.coffees) {
        g.fillStyle = "#b5713a"; g.fillRect(c.x - 2, c.y - 3, 4, 4);
        g.fillStyle = "#4a2a14"; g.fillRect(c.x - 1, c.y - 3, 2, 1);
        g.fillStyle = "#b5713a"; g.fillRect(c.x + 2, c.y - 2, 1, 2);
        g.fillStyle = P.muted; g.fillRect(c.x - 1 + (Math.floor(t / 250) % 2), c.y - 6, 1, 2);
      }
      // the route ahead, as dots
      if (w.path.length) {
        g.fillStyle = P.text;
        let a: Pt = { x: w.x, y: w.y };
        for (const b of w.path) {
          const n = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
          for (let k = 0; k < n; k += 3) g.fillRect(Math.round(a.x + ((b.x - a.x) * k) / n), Math.round(a.y + ((b.y - a.y) * k) / n), 1, 1);
          a = b;
        }
      }
      // attendees wander between posters; now and then one says something
      for (const n of wd.npcs) {
        if (n.talkUntil < t) {
          if (!n.path.length) n.path = route(n, randomStand(), hall);
          step(n, 28 * dt);
        }
        sprite(n.x, n.y, n.path.length && n.talkUntil < t ? Math.floor(t / 180) % 2 : 0, n.look);
      }
      if (t > wd.nextTalk && wd.npcs.length) {
        const n = pick(wd.npcs);
        const hint = quest.find((p) => !visited.has(p.id));
        const line = hint && Math.random() < 0.5 ? `Board #${hint.b} is a ${hint.tier.toLowerCase()}! Go see it.` : pick(QUIPS);
        n.talkUntil = t + 3500;
        wd.nextTalk = t + 6000 + Math.random() * 4000;
        setBubble({ x: n.x, y: n.y - 11, text: line });
        setTimeout(() => setBubble((b) => (b?.text === line ? null : b)), 3500);
      }
      // other players, with their nicknames
      g.font = P.fNick;
      for (const o of others.current.values()) {
        if (o.path.length) step(o, 120 * dt);
        sprite(o.x, o.y, o.path.length ? Math.floor(t / 120) % 2 : 0, o.look);
        const tw = g.measureText(o.nick).width;
        g.fillStyle = P.tag;
        g.fillRect(Math.round(o.x - tw / 2) - 1, Math.round(o.y) - 18, Math.ceil(tw) + 2, 8);
        g.fillStyle = P.text;
        g.fillText(o.nick, Math.round(o.x - tw / 2), Math.round(o.y) - 11);
      }
      // the explorer
      if (w.path.length) {
        const v = (w.boostUntil > t ? 210 : 120) * dt;
        w.walked += step(w, v);
        if (!w.path.length) {
          const goal = w.goal;
          w.goal = null;
          if (goal) live.current.arrive(goal);
        }
      }
      for (const c of wd.coffees) if (Math.abs(c.x - w.x) < 4 && Math.abs(c.y - w.y) < 5) { live.current.grabCoffee(c); break; }
      if (w.boostUntil > t) { // speed lines
        g.fillStyle = "rgba(210,245,74,.7)";
        g.fillRect(Math.round(w.x) - 6, Math.round(w.y) - 5, 2, 1);
        g.fillRect(Math.round(w.x) - 7, Math.round(w.y) - 2, 3, 1);
      }
      sprite(w.x, w.y, w.path.length ? Math.floor(t / 120) % 2 : 0, ME);
      // sparkles and floating XP
      wd.sparks = wd.sparks.filter((s) => t - s.t0 < 700);
      for (const s of wd.sparks) {
        const k = (t - s.t0) / 1000;
        g.fillStyle = s.color;
        g.fillRect(Math.round(s.x + s.vx * k), Math.round(s.y + s.vy * k + 60 * k * k), 1, 1);
      }
      wd.floats = wd.floats.filter((f) => t - f.t0 < 1100);
      g.font = P.fFloat;
      for (const f of wd.floats) {
        const k = (t - f.t0) / 1100;
        g.fillStyle = P.floor;
        const fy = Math.round(f.y - k * 14);
        g.fillText(f.text, f.x + 1, fy + 1);
        g.fillStyle = P.text;
        g.fillText(f.text, f.x, fy);
      }
      // what people just said, over their heads
      for (const [id, m] of speech.current) {
        if (m.until < t) { speech.current.delete(id); continue; }
        const o = others.current.get(id);
        if (id === meRef.current?.id) sayBox(w.x, w.y - 10, m.text);
        else if (o) sayBox(o.x, o.y - 19, m.text);
      }
      raf = requestAnimationFrame(frame);
    };
    // A speech bubble whose tail points down at (x, y): up to three lines, clipped to the hall.
    const sayBox = (x: number, y: number, text: string) => {
      g.font = P.fNick;
      const lines: string[] = [];
      let cur = "";
      for (const word of text.split(" ")) {
        const next = cur ? `${cur} ${word}` : word;
        if (cur && g.measureText(next).width > 84) { lines.push(cur); cur = word; } else cur = next;
      }
      if (cur) lines.push(cur);
      const L = lines.slice(0, 3);
      if (lines.length > 3) L[2] = `${L[2].slice(0, -1)}…`;
      const bw = Math.min(hall.w - 4, Math.max(...L.map((l) => g.measureText(l).width)) + 6), bh = L.length * 7 + 3;
      const bx = Math.max(2, Math.min(hall.w - bw - 2, x - bw / 2)), by = Math.max(2, y - bh - 3);
      const tx = Math.max(bx + 3, Math.min(bx + bw - 3, x));
      g.fillStyle = P.tag; g.strokeStyle = P.frame; g.lineWidth = 1 / S;
      g.beginPath(); g.roundRect(bx, by, bw, bh, 2); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(tx - 2, by + bh - 0.5); g.lineTo(tx, by + bh + 3); g.lineTo(tx + 2, by + bh - 0.5); g.fill();
      g.fillStyle = P.text;
      L.forEach((l, i) => g.fillText(l, bx + 3, by + 7 + i * 7, bw - 6));
    };
    document.fonts.ready.then(() => (raf = requestAnimationFrame(frame)));
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [hall, papers, spots, session, randomStand]);

  // Tap a poster to walk to it, an attendee to hear them out, or a coffee to grab it.
  function clickMap(e: React.MouseEvent<HTMLCanvasElement>) {
    const cv = canvas.current!;
    const r = cv.getBoundingClientRect(), k = hall.w / r.width;
    const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    const wd = world.current, w = walker.current;
    const npc = wd.npcs.find((n) => Math.abs(n.x - x) < 5 && y > n.y - 11 && y < n.y + 2);
    if (npc) {
      npc.talkUntil = performance.now() + 6000;
      setBubble(null);
      setTarget({ x: npc.x, y: npc.y - 11, nick: npc.name, skill: npc.skill });
      return sfx("tap");
    }
    const player = [...others.current.entries()].find(([, o]) => Math.abs(o.x - x) < 5 && y > o.y - 18 && y < o.y + 2);
    if (player) {
      setTarget({ x: player[1].x, y: player[1].y - 18, nick: player[1].nick, id: player[0] });
      return sfx("tap");
    }
    setTarget(null);
    const cup = wd.coffees.find((c) => Math.abs(c.x - x) < 5 && Math.abs(c.y - y) < 6);
    if (cup) {
      w.goal = null;
      w.path = route({ x: w.x, y: w.y }, cup, hall);
      announce(cup);
      return sfx("tap");
    }
    const hit = papers.find((p) => {
      const s = spots.get(p.id)!;
      return x >= s.x - 2 && x <= s.x + BOARD_W + 2 && y >= s.y - 1.5 && y <= s.y + CELL_H;
    });
    if (hit) goTo(hit);
  }
  function toggleMute() {
    setMuted((m) => {
      try {
        localStorage.setItem(MUTE, m ? "0" : "1");
      } catch {}
      return !m;
    });
  }

  const lvl = levelOf(prog.xp);
  const share = session
    ? `NeurIPS 2026 · Find posters & friends · ${session.name.replace(" Poster Session ", " S")} · ${quest.length}/${quest.length} posters ★ · Lv.${lvl + 1} ${LEVELS[lvl]} · goodpapers.org/neurips/quest`
    : "";
  const tz = session ? ZONES[session.city] : "UTC";
  const when = (iso: string | null, o: Intl.DateTimeFormatOptions) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o }).format(new Date(iso)) : "");

  return (
    <main className="quest">
      <div className="quest-wrap">
        <header className="quest-head">
          <div>
            <p className="quest-crumb"><Link href="/neurips">← NeurIPS 2026</Link></p>
            <h1>Find posters &amp; friends</h1>
            <p className="quest-sub">Every board in the hall, and who&apos;s walking it. Type a board number or title, tap a poster to walk there, or tap a player to say hi.</p>
          </div>
          <div className="quest-player">
            <b>Lv.{lvl + 1} {LEVELS[lvl]}</b>
            <span className="quest-xp"><i style={{ width: `${prog.xp % 100}%` }} /></span>
            <small>{prog.xp} XP · {prog.steps} steps · {prog.badges.length}/{BADGES.length} badges</small>
          </div>
        </header>

        <nav className="quest-tabs" aria-label="City">
          {CITY_LIST.map((c) => (
            <Link key={c} href={`/neurips/quest?city=${c}`} aria-current={c === city ? "page" : undefined}>{c}</Link>
          ))}
        </nav>
        <nav className="quest-sessions" aria-label="Poster session">
          {sessions.filter((s) => s.city === city).map((s) => (
            <Link key={s.name} href={`/neurips/quest?s=${encodeURIComponent(s.name)}`} aria-current={s.name === session?.name ? "page" : undefined}>
              <b>S{s.name.split(" ").pop()}{prog.done.includes(s.name) ? " ★" : ""}</b>
              <small>{new Intl.DateTimeFormat("en-US", { timeZone: ZONES[s.city], weekday: "short", hour: "numeric" }).format(new Date(s.start ?? 0))}</small>
            </Link>
          ))}
        </nav>

        {!session ? (
          <p className="quest-empty">No poster sessions here yet.</p>
        ) : (
          <>
            <p className="quest-when">
              ● {when(session.start, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}–
              {when(session.end, { hour: "numeric", minute: "2-digit" })} {session.city} time · {session.room} · {papers.length} posters
            </p>
            <form className="quest-find" onSubmit={findBoard}>
              <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Board (${papers[0]?.b ?? "S1004"}), title or author`} aria-label="Find a poster by board number, title or author" />
              <button className="quest-btn">Find</button>
            </form>
            {elsewhere && (
              <ul className="quest-elsewhere" aria-label="Matches in other sessions">
                {elsewhere.map((h) => (
                  <li key={`${h.s}|${h.b}`}>
                    <Link href={hallLink(h)} onClick={() => setElsewhere(null)}>
                      <b>{h.s.replace(/^(Sydney|Atlanta|Paris) /, "$1 · ")} · #{h.b}</b>
                      <span>{h.t}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="quest-chips" aria-label="Topics">
              {areas.map((a) => (
                <button key={a} aria-pressed={topics.includes(a)} onClick={() => toggleTopic(a)}>{labels[a] ?? a}</button>
              ))}
            </div>

            <div className="quest-game">
              <div>
                <div className="quest-screen">
                  <div className="quest-scroll" style={{ minWidth: `${hall.w * 1.25}px` }}>
                  <canvas ref={canvas} width={hall.w} height={hall.h} onClick={clickMap} aria-label={`Map of ${session.room}`} />
                  {target && (
                    <div className="quest-bubble quest-target" style={{ left: `${Math.min(80, Math.max(20, (target.x / hall.w) * 100))}%`, top: `${(target.y / hall.h) * 100}%` }}>
                      <b>{target.nick}</b>
                      {target.skill !== undefined ? <small>Attendee · skill {Math.round(target.skill * 10)}/10</small> : <small>Player</small>}
                      <span className="quest-row">
                        <button className="quest-btn" onClick={() => challenge(target)}>⚔️ Challenge</button>
                        {target.id && <button className="quest-btn alt" onClick={() => openDm({ id: target.id!, nick: target.nick })}>✉ Message</button>}
                        <button className="quest-btn alt" onClick={() => setTarget(null)}>✕</button>
                      </span>
                    </div>
                  )}
                  {bubble && (
                    <div className="quest-bubble" style={{ left: `${Math.min(80, Math.max(20, (bubble.x / hall.w) * 100))}%`, top: `${(bubble.y / hall.h) * 100}%` }}>
                      {bubble.text}
                    </div>
                  )}
                  </div>
                </div>
                <div className="quest-hud">
                  <button className="quest-btn" onClick={nextStop}>{prog.visited.some((id) => quest.some((q) => q.id === id)) ? "Next quest poster ›" : "▶ Start quest"}</button>
                  <span className="quest-count">{quest.length - remaining.length}/{quest.length} quest</span>
                  <span className="quest-count quest-here" title={me ? `You are ${me.nick}` : undefined}>👥 {here} here</span>
                  <button className="quest-btn alt quest-mute" onClick={toggleMute} aria-label={muted ? "Sound on" : "Sound off"}>{muted ? "🔇" : "🔊"}</button>
                </div>
                <div className="quest-legend">
                  <span><i style={{ background: "var(--ink)" }} />Your quest</span>
                  <span><i style={{ background: "#ffcc33" }} />Golden poster (+50)</span>
                  <span><i style={{ background: "var(--t5)" }} />Must read</span>
                  <span><i style={{ background: "color-mix(in srgb, var(--t5) 40%, var(--surface))" }} />Highly rated</span>
                  <span><i style={{ background: "var(--line-strong)" }} />Others</span>
                  <span><i style={{ background: "var(--line)", boxShadow: "inset 0 0 0 1px var(--line-strong)" }} />Visited</span>
                  <span>☕ Coffee: speed boost</span>
                </div>
              </div>

              <aside className="quest-side">
                <section className="quest-box" aria-label="Poster">
                  <h2>Poster</h2>
                  {open ? (
                    <div className="quest-card" aria-label={open.t}>
                      <div className="quest-card-top">
                        <span className="quest-board">#{open.b} · row {open.r}</span>
                        <span className="quest-tier" style={{ background: open.x ? "var(--muted)" : `var(--t${Math.max(1, open.tone)})` }}>
                          {open.tier}{voted[open.id] !== undefined ? ` ${open.pct}%` : ""}
                        </span>
                        <button className="quest-x" onClick={() => setOpen(null)} aria-label="Close">✕</button>
                      </div>
                      {more?.id === open.id && more.thumbnail && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="quest-thumb" src={more.thumbnail} alt="" />
                      )}
                      <h3>{open.t}</h3>
                      <p className="quest-meta">{open.au.join(", ")}{open.au.length >= 3 ? " et al." : ""}</p>
                      {open.a && labels[open.a] && <p className="quest-meta">{labels[open.a]}</p>}
                      <div className="quest-row">
                        {!open.x && <button className="quest-btn" onClick={() => vote(open, true)} aria-pressed={voted[open.id] === true}>♥ Worth it</button>}
                        {!open.x && <button className="quest-btn alt" onClick={() => vote(open, false)} aria-pressed={voted[open.id] === false}>✕ Nope</button>}
                        <button className="quest-btn alt" onClick={() => goTo(open)}>Walk there</button>
                        {open.x ? (
                          open.f && <a className="quest-btn alt" href={`https://openreview.net/forum?id=${open.f}`} target="_blank" rel="noopener noreferrer">OpenReview →</a>
                        ) : (
                          <Link className="quest-btn alt" href={`/paper/${open.id}`}>Paper →</Link>
                        )}
                      </div>
                      {open.x && <p className="quest-meta">Not rated on Good Papers yet.</p>}
                      {!auth && !open.x && (
                        <p className="quest-meta">
                          <button className="quest-link" onClick={() => signIn()}>Sign in</button> so your votes count.
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="quest-meta">Tap a poster on the map, or find one by its board number.</p>
                  )}
                </section>
                <section className="quest-box quest-chatbox" aria-label="Chat">
                  <div className="quest-chat-head">
                    <div className="quest-chat-tabs" role="tablist">
                      <button role="tab" aria-selected={tab === "hall"} onClick={() => setTab("hall")}>{city} chat</button>
                      <button role="tab" aria-selected={tab === "dm"} onClick={() => { setTab("dm"); setDmWith(null); }}>
                        Messages{unread > 0 && <i aria-label={`${unread} unread`}>{unread}</i>}
                      </button>
                    </div>
                    <span className="quest-live" title="Players in this poster session's hall">{here} in this hall</span>
                  </div>
                  <div className="quest-chat">
                    {tab === "hall" ? (
                      <>
                        <ol className="quest-chat-list" aria-live="polite" ref={chatList} onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
                          {chat.length === 0 && <li className="quest-meta">No messages yet. Say hi 👋</li>}
                          {chat.map((m) => (
                            <li key={m.id}>
                              <b>{m.nick}</b> {m.body}
                              {auth && mine.includes(m.id) && delBtn(m.id, () => deleteChat(m.id))}
                            </li>
                          ))}
                        </ol>
                        {auth ? (
                          <form onSubmit={sendChat} className="quest-chat-form">
                            <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={280} placeholder="Which poster is worth it?" aria-label="Message" />
                            <button className="quest-btn">Send</button>
                          </form>
                        ) : (
                          <p className="quest-meta"><button className="quest-link" onClick={() => signIn()}>Sign in</button> to chat.</p>
                        )}
                      </>
                    ) : dmWith ? (
                      <>
                        <div className="quest-dm-top">
                          <button className="quest-link" onClick={() => setDmWith(null)}>‹ All</button>
                          <b>{dmWith.nick}</b>
                          {thread.length > 0 && (armed === `chat:${dmWith.id}` ? (
                            <button className="quest-del armed" onClick={() => deleteConvo(dmWith.id)}>Delete chat for both</button>
                          ) : (
                            <button className="quest-link quest-block" onClick={() => setArmed(`chat:${dmWith.id}`)}>Delete chat</button>
                          ))}
                          <button className="quest-link quest-block" onClick={() => setBlock(dmWith.id, !blocked.includes(dmWith.id))}>{blocked.includes(dmWith.id) ? "Unblock" : "Block"}</button>
                        </div>
                        <ol className="quest-chat-list quest-dm-list" aria-live="polite" ref={chatList} onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
                          {thread.length === 0 && <li className="quest-meta">Say hi to {dmWith.nick}. Only the two of you see these messages.</li>}
                          {thread.map((m) => (
                            <li key={m.id} className={m.sender === uid ? "mine" : undefined}>
                              <span>{m.body}</span>
                              <small>
                                {new Date(m.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                                {delBtn(m.id, () => deleteDm(m))}
                              </small>
                            </li>
                          ))}
                        </ol>
                        {blocked.includes(dmWith.id) ? (
                          <p className="quest-meta">You blocked {dmWith.nick}. Neither of you can message the other.</p>
                        ) : !auth ? (
                          <p className="quest-meta"><button className="quest-link" onClick={() => signIn()}>Sign in</button> to send {dmWith.nick} a message. Messages sent to you here arrive without signing in.</p>
                        ) : (
                          <form onSubmit={sendDm} className="quest-chat-form">
                            <input value={dmDraft} onChange={(e) => setDmDraft(e.target.value)} maxLength={500} placeholder={`Message ${dmWith.nick}`} aria-label={`Message ${dmWith.nick}`} autoFocus />
                            <button className="quest-btn">Send</button>
                          </form>
                        )}
                        {dmError && <p className="quest-meta">{dmError}</p>}
                      </>
                    ) : (
                      <ol className="quest-chat-list quest-convos" ref={chatList}>
                        {convos.length === 0 && (
                          <li className="quest-meta">
                            No messages yet. Tap a player on the map, then ✉ Message.
                            {!auth && <> Others can message you without you signing in; <button className="quest-link" onClick={() => signIn()}>sign in</button> to send your own.</>}
                          </li>
                        )}
                        {convos.map((c) => (
                          <li key={c.id}>
                            <button onClick={() => openDm(c)}>
                              <b>{c.nick}</b>
                              {c.unread > 0 && <i>{c.unread}</i>}
                              <span>{c.last}</span>
                            </button>
                          </li>
                        ))}
                      </ol>
                    )}
                    {naming === null ? (
                      <p className="quest-as">
                        You&apos;re <b>{me?.nick ?? "…"}</b>
                        <button className="quest-link" onClick={() => setNaming(myName ?? "")}>{myName ? "Rename" : "Pick a name"}</button>
                      </p>
                    ) : (
                      <form className="quest-as" onSubmit={saveName}>
                        <input value={naming} onChange={(e) => setNaming(e.target.value)} maxLength={24} placeholder={me ? nickFor(me.id) : "Your name"} aria-label="Your name in the hall" autoFocus />
                        <button className="quest-btn">Save</button>
                        {myName && <button type="button" className="quest-link" onClick={() => saveName(null, "")}>Use nickname</button>}
                        <button type="button" className="quest-link" onClick={() => setNaming(null)}>Cancel</button>
                        <small>Others in the hall see this name on the map and on your messages.</small>
                      </form>
                    )}
                    {chatError && <p className="quest-meta">{chatError}</p>}
                  </div>
                </section>
              </aside>
            </div>
            <p className="quest-note">Board numbers and halls from NeurIPS&apos;s published schedule; rows are drawn to scale in order, not to the hall&apos;s exact floor plan. Progress and badges are kept in this browser.</p>
          </>
        )}
      </div>

      {toast && <div className="quest-toast" role="status">{toast}</div>}
      {badge && (
        <div className="quest-modal" role="dialog" aria-label="Badge unlocked" onClick={() => setBadge(null)}>
          <div className="quest-modal-box">
            <p className="quest-kicker">Badge unlocked!</p>
            <div className="quest-big">{badge.icon}</div>
            <h3>{badge.name}</h3>
            <p className="quest-meta">{badge.how}</p>
            <button className="quest-btn">OK</button>
          </div>
        </div>
      )}
      {duel && (
        <QuestDuel
          key={duel.id}
          papers={byId}
          pairs={duel.pairs}
          opp={duel.opp}
          theirs={theirs}
          onAnswer={(round, answer) => {
            if (duel.opp.id && me) channel.current?.send({ type: "broadcast", event: "duel", payload: { kind: "answer", to: duel.opp.id, id: duel.id, from: me.id, nick: me.nick, round, answer } });
          }}
          onDone={duelOver}
          sfx={sfx}
        />
      )}
      {invite && !duel && (
        <div className="quest-modal" role="dialog" aria-label="Duel invite">
          <div className="quest-modal-box">
            <p className="quest-kicker">⚔️ Challenge!</p>
            <h3>{invite.nick} wants to duel</h3>
            {invite.skill !== undefined && <p className="quest-meta">An attendee · skill {Math.round(invite.skill * 10)}/10. Tap anyone on the map to challenge them yourself.</p>}
            <p className="quest-meta">5 rounds: which poster did readers rate higher? 10 seconds each.</p>
            <div className="quest-row">
              <button className="quest-btn" onClick={() => answerInvite(true)}>Accept</button>
              <button className="quest-btn alt" onClick={() => answerInvite(false)}>Not now</button>
            </div>
          </div>
        </div>
      )}
      {pending && <div className="quest-toast" role="status">Waiting for {pending.nick}…</div>}
      {result && !duel && !badge && (
        <div className="quest-modal" role="dialog" aria-label="Duel result">
          <div className="quest-modal-box">
            <p className="quest-kicker">{result.mine > result.theirs ? "You win!" : result.mine === result.theirs ? "Draw!" : "You lose…"}</p>
            <div className="quest-big">{result.mine > result.theirs ? "🏆" : result.mine === result.theirs ? "🤝" : "💀"}</div>
            <h3>{result.mine} – {result.theirs} vs {result.nick}</h3>
            <p className="quest-meta">+{result.mine > result.theirs ? 30 : result.mine === result.theirs ? 15 : 5} XP</p>
            <div className="quest-row">
              <button className="quest-btn" onClick={() => setResult(null)}>OK</button>
            </div>
          </div>
        </div>
      )}
      {won && !badge && session && (
        <div className="quest-modal" role="dialog" aria-label="Quest complete">
          <div className="quest-modal-box">
            <p className="quest-kicker">Quest complete!</p>
            <div className="quest-big">★</div>
            <h3>{session.name}</h3>
            <p className="quest-meta">{quest.length} posters · +50 XP bonus · Lv.{lvl + 1} {LEVELS[lvl]}</p>
            <div className="quest-row">
              <button className="quest-btn" onClick={() => { navigator.clipboard?.writeText(share).catch(() => {}); say("Copied! Share it"); }}>Copy result</button>
              <button className="quest-btn alt" onClick={() => setWon(false)}>Keep exploring</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
