-- 034: blocking a player who isn't signed in (a guest id, migration 033) failed on the foreign key
-- to auth.users. Blocked ids can be guests too. Safe to run once after 033.

alter table public.quest_dm_blocks drop constraint if exists quest_dm_blocks_blocked_fkey;
