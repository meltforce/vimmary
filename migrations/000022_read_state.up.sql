-- When a user opened a summary. NULL is unread, which is what the dot in the
-- lists shows; nothing sets it back to NULL.
--
-- The column is per row, like the Karakeep bookmark: two users who have the
-- same video read it independently, so none of the content fan-out in
-- internal/storage/videos.go touches it.
ALTER TABLE videos ADD COLUMN read_at TIMESTAMPTZ;

-- Everything already summarized counts as read. Without this the whole
-- library would appear unread on the day the column arrives, and the dot
-- would mean "existed before the redesign" rather than "new since you
-- looked".
UPDATE videos SET read_at = updated_at WHERE status = 'completed';
