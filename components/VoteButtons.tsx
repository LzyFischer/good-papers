"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { browserClient } from "@/lib/supabase";
import { signIn, useSession } from "./AuthButton";
import { Icon } from "./Icons";
import { getMyVotes, setMyVote, type Vote } from "./myVotes";

export type PaperStub = {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  url: string | null;
};

// What readers and the AI panel said, revealed once you've voted ("you vs everyone").
export type Reveal = { readerFresh: number; readerTotal: number; aiYes: number; aiTotal: number; coi: number; open?: boolean };

// compact: just the two buttons, for cards on the home page shelves.
export function VoteButtons({ paper, reveal, compact = false }: { paper: PaperStub; reveal?: Reveal; compact?: boolean }) {
  const router = useRouter();
  const { session, ready } = useSession();
  // undefined: no vote; true/false: fresh/rotten; null: read it, abstained.
  const [vote, setVote] = useState<Vote | undefined>(undefined);
  // Whether we know yet if this reader voted: until then the "vote to see" line stays hidden,
  // or it flashes for readers who did (the page refreshes after a vote and this remounts).
  const [known, setKnown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // compact cards: a short "who agrees with you" note that pops up after a vote.
  const [agree, setAgree] = useState<string | null>(null);

  useEffect(() => {
    if (!session) {
      setVote(undefined);
      setKnown(ready);
      return;
    }
    getMyVotes(session.user.id).then((m) => {
      setVote(m.has(paper.id) ? m.get(paper.id) : undefined);
      setKnown(true);
    });
  }, [session, ready, paper.id]);

  async function cast(choice: Vote) {
    if (!session) {
      signIn();
      return;
    }
    const next = vote === choice ? undefined : choice;
    const supabase = browserClient();
    setBusy(true);
    setError(null);

    let err = null;
    if (next === undefined) {
      ({ error: err } = await supabase.from("ratings").delete().eq("user_id", session.user.id).eq("paper_id", paper.id));
    } else {
      ({ error: err } = await supabase
        .from("papers")
        .upsert({ ...paper, authors: paper.authors.slice(0, 40) }, { onConflict: "id", ignoreDuplicates: true }));
      if (!err) {
        ({ error: err } = await supabase
          .from("ratings")
          .upsert({ user_id: session.user.id, paper_id: paper.id, worth_reading: next }, { onConflict: "user_id,paper_id" }));
      }
    }
    setBusy(false);
    if (err) {
      setError(`Your vote wasn't saved: ${err.message}`);
      return;
    }
    await setMyVote(session.user.id, paper.id, next);
    setVote(next);
    setAgree(null);
    // Reveal this paper's score everywhere on the page right away (GateRevealer).
    window.dispatchEvent(new CustomEvent("gp-voted", { detail: { id: paper.id, prev: vote, next } }));
    // Only the paper page reloads its numbers. Cards update in place (ReaderCounts): reloading
    // a list would reorder it under you, and the home shelves are cached anyway.
    // The new score and tallies, for the cards on this page (LiveScore, ReaderCounts).
    supabase
      .from("paper_scores")
      .select("score, reader_fresh, reader_total, ai_fresh, ai_total")
      .eq("id", paper.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        window.dispatchEvent(
          new CustomEvent("gp-score", { detail: { id: paper.id, score: data.score, fresh: data.reader_fresh, total: data.reader_total } }),
        );
        if (compact && next !== undefined && next !== null) setAgree(agreeNote(next, data));
      });
    fetch("/api/voted", { method: "POST", headers: { Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ id: paper.id }) })
      .catch(() => {})
      // after this paper's cached page is rebuilt (the score above already updated in place)
      .then(() => reveal && router.refresh());
  }

  // The paper page is cached for 10 minutes, so after a vote the Readers split follows the
  // fresh tallies ("gp-score") rather than the cached ones.
  const [live, setLive] = useState<{ fresh: number; total: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; fresh: number | null; total: number | null }>).detail;
      if (d?.id === paper.id && d.total !== null) setLive({ fresh: d.fresh ?? 0, total: d.total });
    };
    window.addEventListener("gp-score", on);
    return () => window.removeEventListener("gp-score", on);
  }, [paper.id]);
  if (reveal && live) reveal = { ...reveal, readerFresh: live.fresh, readerTotal: live.total };

  const voted = vote !== undefined;
  const shown = voted || Boolean(reveal?.open); // the Trending teaser shows the split to everyone
  const pct = reveal?.readerTotal ? Math.round((reveal.readerFresh / reveal.readerTotal) * 100) : null;

  if (compact) {
    return (
      <div className="vote vote--compact" title={error ?? "Only vote on papers you've read"}>
        {agree && (
          <span key={agree} className="vote-pop" role="status" onAnimationEnd={() => setAgree(null)}>
            {agree}
          </span>
        )}
        <button className="vbtn f" aria-pressed={vote === true} aria-label="Upvote: worth reading" disabled={busy} onClick={() => cast(true)}>
          <Icon name="up" />
          <span>Worth it</span>
        </button>
        <button className="vbtn r" aria-pressed={vote === false} aria-label="Downvote: not for me" disabled={busy} onClick={() => cast(false)}>
          <Icon name="down" />
          <span>Not worth it</span>
        </button>
      </div>
    );
  }

  return (
    <div className="vote-wrap">
      {reveal && (
        <>
          <span className="sc-num">{pct === null ? "–" : !shown ? "?" : `${pct}%`}</span>
          {reveal.readerTotal > 0 && !shown && known && (
            <span className="sc-sub">
              {`${reveal.readerTotal} reader${reveal.readerTotal === 1 ? "" : "s"} voted. Vote to see how they split.`}
            </span>
          )}
          {voted && vote !== null && <AgreeSlot id={paper.id}><YouVsEveryone vote={vote} reveal={reveal} /></AgreeSlot>}
        </>
      )}
      <div className="vote">
        <button className="vbtn f" aria-pressed={vote === true} aria-label="Upvote: worth reading" disabled={busy} onClick={() => cast(true)}>
          <Icon name="up" />
          <span>Worth reading</span>
        </button>
        <button className="vbtn r" aria-pressed={vote === false} aria-label="Downvote: not for me" disabled={busy} onClick={() => cast(false)}>
          <Icon name="down" />
          <span>Not worth it</span>
        </button>
      </div>
      <p className="hint">
        Only vote on papers you&apos;ve read.{!session && " Sign in to vote."}
      </p>
      {error && (
        <p className="hint" role="status">
          {error}
        </p>
      )}
    </div>
  );
}

// On the paper page the overall card has room under the score (data-agree-slot in
// PaperHero); the "voters agree with you" line goes there, or stays here without one.
function AgreeSlot({ id, children }: { id: string; children: React.ReactNode }) {
  const [slot, setSlot] = useState<Element | null>(null);
  useEffect(() => setSlot(document.querySelector(`[data-agree-slot="${CSS.escape(id)}"]`)), [id]);
  return slot ? createPortal(children, slot) : <>{children}</>;
}

function YouVsEveryone({ vote, reveal }: { vote: boolean; reveal: Reveal }) {
  // Everyone else who weighed in: other readers plus the AI panel.
  const others = Math.max(0, reveal.readerTotal - 1); // your own vote is in the count
  const readersSame = Math.max(0, (vote ? reveal.readerFresh : reveal.readerTotal - reveal.readerFresh) - 1);
  const aiSame = vote ? reveal.aiYes : reveal.aiTotal - reveal.aiYes;
  const total = others + reveal.aiTotal;
  if (!total) return null;
  const same = readersSame + aiSame;
  return <p className="reveal">{same === 0 ? "No other voters agree with you yet" : same === 1 ? "1 voter agrees with you" : `${same} voters agree with you`}</p>;
}

// "16 agree with you": other readers and the AI reviewers, counted together. Reader counts
// include the vote just cast, so it's taken off first. Null when nobody agrees.
function agreeNote(
  up: boolean,
  d: { reader_fresh: number | null; reader_total: number | null; ai_fresh: number | null; ai_total: number | null },
): string | null {
  const others = Math.max(0, (d.reader_total ?? 0) - 1);
  const othersUp = Math.max(0, (d.reader_fresh ?? 0) - (up ? 1 : 0));
  const aiTotal = d.ai_total ?? 0;
  const aiUp = d.ai_fresh ?? 0;
  const agree = up ? othersUp + aiUp : others - othersUp + (aiTotal - aiUp);
  return agree > 0 ? `${agree} agree with you` : null;
}
