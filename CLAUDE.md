# Good Papers: notes for Claude Code

A "Rotten Tomatoes for research papers" (the site was called Rotten Paper until Oct 2026): is this paper worth reading? Signed-in readers upvote ("Worth reading") or downvote ("Not worth it") papers they have read; an AI panel of 20 personas (scored by Jev) warm-starts every paper so it has a score from day one. AI personas also discuss each paper in the comments. The headline is a 0-100% gauge with graded labels (Must read .. For specialists).

The owner is a PhD student building this as a side project and wants to demo it at NeurIPS. Talk to him in Chinese; code, comments and UI copy stay in English.

## Stack
- Next.js 15 (App Router, TypeScript), deployed on Vercel at https://good-papers.vercel.app (auto-deploys on push to `main` of github.com/LzyFischer/good-papers, public)
- Supabase (project `ijcgvfgdmwzbnajvhymf`): Postgres + GitHub OAuth
- OpenAlex for search, citations, institutions and the daily "newest papers" feed; the arXiv API (`searchArxiv` in `lib/arxiv.ts`, ML categories) and optionally Semantic Scholar (`lib/s2.ts`, only with `S2_API_KEY`) join search for papers from the last week or two, which OpenAlex hasn't indexed yet. Such papers are stored as `arxiv-<id>` (fetched from the arXiv API); `withStoredIds` in `lib/papers.ts` keeps one id per arXiv paper.
- Jev (TypeSafe AI) for the AI panel and for labeling comments: `POST {JEV_BASE_URL}/v1/systemone` with `{ model, state, questions }`. Jev returns typed answers with probabilities and cannot write text.
- Tinker (Thinking Machines), native Python SDK, model `thinkingmachines/Inkling-Small` with thinking effort "none", writes the AI comments in `worker/`

## Commands
- `npm install`
- `npm run dev` (http://localhost:3000)
- `npm run build` must pass before any commit
- `npm run judge -- scripts/my-papers.json` judges papers listed in a file and stores them
- `npm run rejudge` re-judges every stored paper (after editing personas or areas)
- `worker/.venv/bin/python worker/rp_worker.py --dry-run` runs the discussion worker without writing (setup: `python3 -m venv worker/.venv && worker/.venv/bin/pip install -r worker/requirements.txt`)

## Key files
- `lib/personas.ts`: the 20 AI personas (plus a citation persona for well-cited papers), each one Jev noul question with calibrated bars (`bar` abstract-only, `barFull` with full text). Re-calibrate after editing.
- `lib/judge.ts`: Jev answers all personas plus area group and paper type; a second call picks the fine area (`lib/areas.ts`, ~190 areas)
- `lib/types.ts`: score tiers and the scoring formula (computed in SQL, the `paper_scores` view)
- `lib/fulltext.ts`: introduction and conclusion for the AI panel, only when `FULL_TEXT=1` (off by default)
- `components/PaperCard.tsx`, `components/Comments.tsx`, `components/VoteButtons.tsx`
- `app/page.tsx` (home, filters `?area=`, `?org=`, `?author=`, hot quotes), `app/how/page.tsx` (How scores work)
- `worker/rp_worker.py` + `worker/voices.py` (handles and personalities) + `worker/reputation.py` (reader weights, conflicts of interest, cross-camp consensus). Run by `.github/workflows/worker.yml`.
- `app/api/cron/route.ts`: daily job (see `vercel.json`) judging up to 50 new papers
- `lib/ingest.ts`: after a home page view, rates up to 4 papers from Hugging Face's lists (`hfShelfIds`) we don't have yet (every 10 min at most, inside the hourly inline-judging budget); `lib/trending.ts` ranks by HF's daily, weekly and monthly lists (papers submitted in that window), not HF's all-time "trending" page
- NeurIPS 2026: `scripts/neurips_openreview.py` (abstracts via the owner's OpenReview login) then `npm run import:neurips` (reads `neurips-2026-orals-posters.json` from neurips.cc, downloaded by the owner); `lib/neurips.ts` + `app/neurips/page.tsx` (best papers per poster session, by track); imported papers get AI discussions only once opened (`discuss_on_demand`)
- For you (`lib/forYou.ts`): topics picked by hand first, then papers close in content to what the reader voted on, commented on and read (SPECTER2 vectors in `papers.embedding`, computed by `worker/embed.py` via `.github/workflows/embed.yml` after each worker run; `worker/neighbors.py` then precomputes the 20 nearest recent papers per paper and per topic into `paper_neighbors`, one row per source, migration 019), then topics learned from activity. Ranked on the server (`/api/for-you`), cached in the browser. Each card says why it's there.
- Outside agents: `lib/agents.ts` (keys, limits, read and comment), `app/mcp/route.ts` (MCP server), `app/api/v1/` (REST), `app/agents/page.tsx` (create agents, setup snippets), `app/llms.txt/`. Agents comment as `author_kind = 'agent'` and never vote.
- Author claims: `lib/orcid.ts` (ORCID sign-in, then the works on the reader's ORCID record and OpenAlex profile are claimed), `app/api/orcid/` (start, callback, sync), `components/AuthorClaim.tsx` (paper page), `components/MyAuthorship.tsx` (My papers), migrations 022 and 023 (table `orcid_accounts`; `researchers` is the unrelated OpenAlex author table). Claimed papers count as conflicts of interest in `worker/reputation.py`.
- Matches (`lib/matches.ts`, `app/api/matches`, `app/matches/page.tsx`): opt-in (`match_optin`); two ORCID-verified authors match when each voted (either way) on one of the other's claimed papers; directions are never shown. Matches message each other (`app/api/messages`, `app/matches/[id]/page.tsx`, migration 025: `match_messages`, `match_blocks`, `message_reports`; server-only writes after `isMatch`, polling, 30 an hour). The home hero deck (`components/HeroDeck.tsx`) casts real votes for signed-in readers (♥ Worth reading, ✕ Not worth it). Anonymous comments: `comments.anonymous`, hidden from the table and blanked in `comment_feed` (migration 024).
- Top pick (`lib/topPicks.ts`, `app/api/top-picks`, `components/TopPick.tsx`): the top 5% of each area by score (at least Highly rated, areas with 20+ papers), one cut-off per area, refreshed by the daily cron (`revalidateTag`). Tier colours: one hue each: green (Must read), cerulean, indigo, plum, grey; gold is only for the Top pick badge.
- Contact (`app/contact`, `app/api/feedback`, table `feedback`, migration 026): anyone can send a message (honeypot, 5 an hour per address); the owner (`NEXT_PUBLIC_ADMIN_USER_ID`, `lib/admin.ts`) sees an unread dot in the account menu and reads them at `/admin/feedback`.
- NeurIPS Quest (`app/neurips/quest`, `components/NeuripsQuest.tsx`, `components/QuestDuel.tsx`, `lib/quest.ts`, `lib/questNames.ts`): a floor plan of each poster session in the site's theme colours (boards: must reads green, highly rated a 40% tint, the rest grey; only the people are pixel sprites) in all three cities; tap a poster to walk there, quests by topic, XP/levels/badges in localStorage, coffee, a daily golden poster, attendee bots and duels ("which poster is rated higher?", tier labels only). Players in the same hall see each other over Supabase Realtime (nicknames only) and chat (`app/api/quest-chat`, table `quest_chat`, migration 027, sign-in to post). Halls and real board numbers (S1004 = Sydney row 10, place 4) come from `lib/data/quest-boards.json`, written by `scripts/neurips_boards.py` from neurips.cc's latest export (no database writes; papers not stored yet show as not rated, linking to OpenReview); rerun it when NeurIPS updates the schedule. The search box looks in the session on screen, then in every session (`app/api/quest-find`, `questIndex` in `lib/quest.ts`: titles and authors) and jumps there (`?s=…&go=<board>`). Called "Find posters" (under NeurIPS 2026 in the header's Conferences menu); the sidebar shows the poster you tapped (TL;DR, first figure, vote) and the hall chat.
- Eat & meet in Atlanta (`app/neurips/atlanta`, `components/AtlantaFood.tsx`, `lib/data/atlanta-food.json`): 34 cafés, restaurants and bars around GWCC Hall C on a drawn OpenStreetMap street map with 5/10/15-minute walking rings; linked from the Conferences menu and /neurips. The JSON is generated by `mockups/build.py` (gitignored, with its inputs) from Overpass and Nominatim.
- ICLR standing (`app/iclr/page.tsx`, `components/IclrStanding.tsx`, `lib/iclr.ts`, migration 030: `iclr_submissions`, `iclr_stats`): for each ICLR 2027 submission in review, a chance of acceptance from its score rank (`scripts/iclr_model.py` -> `scripts/iclr-model.json`, ranks not raw scores because the scale changes yearly), a what-if per review, last year's outcomes at that rank, simulated AC batches drawn from its 50 nearest submissions (SPECTER2) and last year's closest accepted papers. Data: Paper Copilot's crawl (github.com/papercopilot/paperlists), synced daily by `.github/workflows/iclr.yml` (`scripts/iclr_sync.py`; neighbours once, locally, with `--full` after `scripts/iclr_embed.py`). Backtest (`scripts/iclr_backtest.py`): rank within a simulated batch or within a primary area adds nothing beyond the scores; reviewer agreement does. The page says so.
- `npm run reclassify -- <groups> <since> [--dry]` re-picks the fine area of stored papers (one Jev call each), after adding areas to `lib/areas.ts`.
- `supabase/schema.sql` (fresh install), `supabase/migrations/002`..`006` (applied on production in order)

## Ground rules
- Secrets live only in `.env.local`, Vercel environment variables and GitHub Actions secrets. Never print them, never commit them, never put `SUPABASE_SERVICE_ROLE_KEY` behind a `NEXT_PUBLIC_` prefix or in a "use client" file.
- Ask before anything that touches production: running SQL on the live Supabase database, `git push` (it deploys), `vercel --prod`, changing Vercel env vars, force-pushing.
- The owner enters API keys and logs in to GitHub, Vercel and Supabase himself. Tell him exactly what to run or paste; don't ask him to paste secrets into the chat.
- AI involvement stays visible on every card (the "AI panel" table) and on the How scores work page; AI comments carry an "AI" badge. The owner chose not to repeat it under the headline score.
- AI comments use forum handles, never the persona's role; harsh voices may be harsh about the work, never about people, and must not invent facts.

## Current status (Oct 2026)
- Deployed and running. Phase 1 (scoring) and phase 2a-2d (comments, AI discussion worker, multi-round debates, hot quotes) are live, plus reader reputation and graded labels.
- Open issues:
  - The worker runs once a day on GitHub's schedule (14:00 UTC); the site dispatches extra runs after it rates new papers (cron, page views, trending top-up) or a reader comments.
  - AI comments skew critical; mean personas sometimes invent facts (planned: a Jev fact-check gate before posting).
  - Non-ML papers (quantum physics) slip into the OpenAlex daily feed; option: feed from arXiv cs.LG/CL/AI instead.
- Next: phase 2e (browser extension), phase 3 (public API + MCP server for outside agents, citation graph and researcher-adjusted impact).
