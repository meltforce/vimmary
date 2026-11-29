-- One stored summary per piece of content and depth.
--
-- Until now a row of `videos` carried one summary: videos.summary at
-- videos.detail_level. The reading view offers three depths (short, medium,
-- deep) that are written when first picked and kept afterwards, so each depth
-- needs a place of its own. `content` is the structured form (in short, key
-- points, chapters); it is NULL for a summary a custom prompt produced in the
-- older prose format. `text` is the same summary as markdown.
--
-- The key is the content, not a row of `videos`: a summary is shared by every
-- user's row for one (source, external_id), like the transcript (000018).
--
-- videos.summary, detail_level and the token columns stay as they are and
-- keep holding the depth written last by ingest or Resummarize. An image
-- from before this migration reads and writes only those, and nothing here
-- changes them.
CREATE TABLE video_summaries (
    source        TEXT        NOT NULL,
    external_id   TEXT        NOT NULL,
    level         TEXT        NOT NULL CHECK (level IN ('short', 'medium', 'deep')),
    content       JSONB,
    text          TEXT        NOT NULL,
    language      TEXT        NOT NULL DEFAULT '',
    provider      TEXT        NOT NULL DEFAULT '',
    model         TEXT        NOT NULL DEFAULT '',
    input_tokens  INTEGER     NOT NULL DEFAULT 0,
    output_tokens INTEGER     NOT NULL DEFAULT 0,
    word_count    INTEGER     NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (source, external_id, level)
);
