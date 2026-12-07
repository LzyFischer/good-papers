-- 033: players who aren't signed in can receive private messages in Find posters & friends.
-- Their id is a hash of a secret kept in their browser (app/api/quest-dm checks it), not an
-- account, so the recipient and blocker columns no longer point at auth.users. Senders are still
-- signed in (sender keeps its foreign key). Safe to run once after 032.

alter table public.quest_dm drop constraint if exists quest_dm_recipient_fkey;
alter table public.quest_dm_blocks drop constraint if exists quest_dm_blocks_blocker_fkey;
