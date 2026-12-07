-- 032: private messages between players in Find posters (app/api/quest-dm, components/NeuripsQuest.tsx).
-- Signed-in players only. Only the server reads and writes these tables: it checks sign-in, length,
-- a rate limit (30 an hour) and blocks both ways. Names are what each player chose to show in the
-- hall (nickname or a picked name), never emails. Safe to run once after 031.

create table if not exists public.quest_dm (
  id         uuid primary key default gen_random_uuid(),
  sender     uuid not null references auth.users(id) on delete cascade,
  recipient  uuid not null references auth.users(id) on delete cascade,
  from_nick  text not null check (char_length(from_nick) between 1 and 40),
  to_nick    text not null check (char_length(to_nick) between 1 and 40),
  body       text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  read_at    timestamptz,
  check (sender <> recipient)
);
create index if not exists quest_dm_inbox on public.quest_dm (recipient, created_at desc);
create index if not exists quest_dm_outbox on public.quest_dm (sender, created_at desc);
alter table public.quest_dm enable row level security;

-- Blocking a player stops messages both ways.
create table if not exists public.quest_dm_blocks (
  blocker    uuid not null references auth.users(id) on delete cascade,
  blocked    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);
alter table public.quest_dm_blocks enable row level security;
-- No policies: anon and signed-in clients can't touch either table directly, the service role can.
