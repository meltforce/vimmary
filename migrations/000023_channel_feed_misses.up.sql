-- How often in a row a channel's feed has answered 404, and when it last
-- answered at all.
--
-- YouTube's per-channel feed answers 404 for a live channel in about half of
-- all requests, and a poll cycle that fails on every retry leaves only
-- last_error behind. That one string cannot tell a channel that is unlucky
-- this half hour from one that was renamed or deleted: only a 404 on every
-- attempt over several cycles means the latter. feed_misses counts those
-- cycles; any successful fetch resets it.
--
-- last_polled_at moves on a failed poll as well, so it cannot say since when
-- a feed has been missing. last_success_at does. For existing rows it starts
-- as the last poll where that poll left no error.
ALTER TABLE channel_subscriptions ADD COLUMN feed_misses INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channel_subscriptions ADD COLUMN last_success_at TIMESTAMPTZ;

UPDATE channel_subscriptions SET last_success_at = last_polled_at WHERE last_error IS NULL;
