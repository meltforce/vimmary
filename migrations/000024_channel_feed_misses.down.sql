ALTER TABLE channel_subscriptions DROP COLUMN IF EXISTS last_success_at;
ALTER TABLE channel_subscriptions DROP COLUMN IF EXISTS feed_misses;
