package storage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	pgvector "github.com/pgvector/pgvector-go"
)

// Content sources. `videos` holds both kinds of row, discriminated by this column.
const (
	SourceYouTube = "youtube"
	SourcePodcast = "podcast"
)

type Video struct {
	ID                  uuid.UUID       `json:"id"`
	UserID              int             `json:"user_id"`
	KarakeepBookmarkID  string          `json:"karakeep_bookmark_id,omitempty"`
	YouTubeID           string          `json:"youtube_id"`
	Source              string          `json:"source"`
	ExternalID          string          `json:"external_id"`
	SourceURL           string          `json:"source_url,omitempty"`
	SourceFeedID        string          `json:"source_feed_id,omitempty"`
	ThumbnailURL        string          `json:"thumbnail_url,omitempty"`
	PublishedAt         *time.Time      `json:"published_at,omitempty"`
	Title               string          `json:"title"`
	Channel             string          `json:"channel"`
	DurationSeconds     int             `json:"duration_seconds,omitempty"`
	Language            string          `json:"language,omitempty"`
	Transcript          string          `json:"transcript,omitempty"`
	Summary             string          `json:"summary,omitempty"`
	DetailLevel         string          `json:"detail_level"`
	SummaryProvider     string          `json:"summary_provider,omitempty"`
	SummaryModel        string          `json:"summary_model,omitempty"`
	SummaryInputTokens  int             `json:"summary_input_tokens,omitempty"`
	SummaryOutputTokens int             `json:"summary_output_tokens,omitempty"`
	Metadata            json.RawMessage `json:"metadata"`
	Status              string          `json:"status"`
	ErrorMessage        string          `json:"error_message,omitempty"`
	CreatedAt           time.Time       `json:"created_at"`
	UpdatedAt           time.Time       `json:"updated_at"`
	// ReadAt is when this user opened the summary; nil is unread.
	ReadAt *time.Time `json:"read_at,omitempty"`
}

// TranscriptSegment is one timed caption line as stored in
// videos.transcript_segments and served to the player. The keys are compact
// because a three-hour video carries thousands of these on every player load:
// s = start seconds, d = duration seconds, t = text.
type TranscriptSegment struct {
	Start    float64 `json:"s"`
	Duration float64 `json:"d"`
	Text     string  `json:"t"`
}

type VideoMatch struct {
	ID         uuid.UUID       `json:"id"`
	YouTubeID  string          `json:"youtube_id"`
	Source     string          `json:"source"`
	SourceURL  string          `json:"source_url,omitempty"`
	Title      string          `json:"title"`
	Channel    string          `json:"channel"`
	Summary    string          `json:"summary"`
	Metadata   json.RawMessage `json:"metadata"`
	Similarity float64         `json:"similarity"`
	CreatedAt  time.Time       `json:"created_at"`
}

type VideoStats struct {
	TotalCount           int            `json:"total_count"`
	TotalDurationSeconds int64          `json:"total_duration_seconds"`
	// UnreadCount is the finished rows nobody opened yet.
	UnreadCount          int            `json:"unread_count"`
	ByStatus             map[string]int `json:"by_status"`
	BySource             map[string]int `json:"by_source"`
	ByChannel            []ChannelCount `json:"by_channel"`
	TopTopics            []TopicCount   `json:"top_topics"`
	DailyActivity        []DailyCount   `json:"daily_activity"`
	SummaryTokens        TokenTotals    `json:"summary_tokens"`
}

// TokenTotals is what the summaries now stored for a user's rows cost to
// write: every row's own summary, and every further depth stored for its
// content. A summary that Resummarize replaced is not in it — only the tokens
// of the latest write are kept — so this is the cost of what is stored, not
// of everything ever generated. Content shared with another user counts for
// each of them, as it does in every other figure.
type TokenTotals struct {
	Input     int64 `json:"input"`
	Output    int64 `json:"output"`
	Summaries int   `json:"summaries"`
}

type ChannelCount struct {
	Channel string `json:"channel"`
	Count   int    `json:"count"`
}

type TopicCount struct {
	Topic string `json:"topic"`
	Count int    `json:"count"`
}

type DailyCount struct {
	Date  string `json:"date"`
	Count int    `json:"count"`
}

// videoColumns is the SELECT list for every Video read, in the order scanVideo
// expects. youtube_id is NULL on podcast rows, so it is coalesced and
// Video.YouTubeID stays a plain string.
const videoColumns = `id, user_id, karakeep_bookmark_id, COALESCE(youtube_id, ''), ` +
	`title, channel, duration_seconds, language, transcript, summary, detail_level, ` +
	`summary_provider, summary_model, summary_input_tokens, summary_output_tokens, ` +
	`metadata, status, COALESCE(error_message, ''), created_at, updated_at, ` +
	`source, external_id, COALESCE(source_url, ''), COALESCE(source_feed_id, ''), ` +
	`COALESCE(thumbnail_url, ''), published_at, read_at`

// videoColumnsNoTranscript is videoColumns with the transcript replaced by an
// empty string, for list queries where the full text is dead weight.
const videoColumnsNoTranscript = `id, user_id, karakeep_bookmark_id, COALESCE(youtube_id, ''), ` +
	`title, channel, duration_seconds, language, '', summary, detail_level, ` +
	`summary_provider, summary_model, summary_input_tokens, summary_output_tokens, ` +
	`metadata, status, COALESCE(error_message, ''), created_at, updated_at, ` +
	`source, external_id, COALESCE(source_url, ''), COALESCE(source_feed_id, ''), ` +
	`COALESCE(thumbnail_url, ''), published_at, read_at`

// rowScanner is satisfied by both pgx.Row and pgx.Rows.
type rowScanner interface {
	Scan(dest ...any) error
}

func scanVideo(row rowScanner) (*Video, error) {
	var v Video
	err := row.Scan(&v.ID, &v.UserID, &v.KarakeepBookmarkID, &v.YouTubeID,
		&v.Title, &v.Channel, &v.DurationSeconds, &v.Language, &v.Transcript,
		&v.Summary, &v.DetailLevel, &v.SummaryProvider,
		&v.SummaryModel, &v.SummaryInputTokens, &v.SummaryOutputTokens, &v.Metadata,
		&v.Status, &v.ErrorMessage, &v.CreatedAt, &v.UpdatedAt,
		&v.Source, &v.ExternalID, &v.SourceURL, &v.SourceFeedID,
		&v.ThumbnailURL, &v.PublishedAt, &v.ReadAt)
	if err != nil {
		// Every single-row lookup in this file goes through here, so this is the
		// one place the driver's sentinel becomes ErrNotFound. In scanVideos the
		// branch is unreachable — rows.Next() gates the call.
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &v, nil
}

func scanVideos(rows pgx.Rows) ([]Video, error) {
	defer rows.Close()
	var videos []Video
	for rows.Next() {
		v, err := scanVideo(rows)
		if err != nil {
			return nil, fmt.Errorf("scan video: %w", err)
		}
		videos = append(videos, *v)
	}
	return videos, rows.Err()
}

// normalize fills in the defaults a row needs before it is written.
func (v *Video) normalize() {
	if v.Source == "" {
		v.Source = SourceYouTube
	}
	if v.ExternalID == "" {
		v.ExternalID = v.YouTubeID
	}
	if v.Metadata == nil {
		v.Metadata = json.RawMessage(`{}`)
	}
}

// youtubeIDArg returns NULL for an empty YouTube ID. Writing the empty string
// instead would make two podcast rows collide on UNIQUE(user_id, youtube_id).
func (v *Video) youtubeIDArg() any {
	if v.YouTubeID == "" {
		return nil
	}
	return v.YouTubeID
}

const insertVideoSQL = `
	INSERT INTO videos (id, user_id, karakeep_bookmark_id, youtube_id, title, channel,
		duration_seconds, language, transcript, summary, detail_level, summary_provider,
		summary_model, summary_input_tokens, summary_output_tokens,
		embedding, metadata, status,
		source, external_id, source_url, source_feed_id, thumbnail_url, published_at)
	VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
		$19, $20, NULLIF($21, ''), NULLIF($22, ''), NULLIF($23, ''), $24)`

func (v *Video) insertArgs() []any {
	var embeddingArg any
	return []any{v.ID, v.UserID, v.KarakeepBookmarkID, v.youtubeIDArg(), v.Title, v.Channel,
		v.DurationSeconds, v.Language, v.Transcript, v.Summary, v.DetailLevel, v.SummaryProvider,
		v.SummaryModel, v.SummaryInputTokens, v.SummaryOutputTokens,
		embeddingArg, v.Metadata, v.Status,
		v.Source, v.ExternalID, v.SourceURL, v.SourceFeedID, v.ThumbnailURL, v.PublishedAt}
}

func (db *DB) InsertVideo(ctx context.Context, v *Video) error {
	v.normalize()
	if _, err := db.Pool.Exec(ctx, insertVideoSQL, v.insertArgs()...); err != nil {
		return fmt.Errorf("insert video: %w", err)
	}
	return nil
}

// EnsureVideoRow inserts the row if the (user, source, external ID) triple is
// new and returns whatever row exists afterwards. Concurrent pollers and a
// manual submission for the same episode therefore converge on one row.
func (db *DB) EnsureVideoRow(ctx context.Context, v *Video) (*Video, error) {
	v.normalize()
	_, err := db.Pool.Exec(ctx,
		insertVideoSQL+` ON CONFLICT (user_id, source, external_id) DO NOTHING`,
		v.insertArgs()...)
	if err != nil {
		return nil, fmt.Errorf("ensure video row: %w", err)
	}
	return db.GetBySourceID(ctx, v.UserID, v.Source, v.ExternalID)
}

func (db *DB) GetByYouTubeID(ctx context.Context, userID int, youtubeID string) (*Video, error) {
	return scanVideo(db.Pool.QueryRow(ctx,
		`SELECT `+videoColumns+` FROM videos WHERE user_id = $1 AND youtube_id = $2`,
		userID, youtubeID))
}

// GetBySourceID looks a row up by its source-native identifier.
func (db *DB) GetBySourceID(ctx context.Context, userID int, source, externalID string) (*Video, error) {
	return scanVideo(db.Pool.QueryRow(ctx,
		`SELECT `+videoColumns+`
		FROM videos WHERE user_id = $1 AND source = $2 AND external_id = $3`,
		userID, source, externalID))
}

// AdoptSharedContent fills the row named by id from another user's finished row
// for the same content, and reports whether one was found.
//
// It is the ingest short-circuit. The transcript, the summary and the embedding
// are properties of the video or episode, not of the person who bookmarked it,
// so a second user's ingest copies them instead of paying for a second
// InnerTube fetch, a second Voxtral run, a second LLM call and a second
// embedding.
//
// The copy is done in SQL rather than by reading a Video and writing it back:
// the embedding column has no field on Video, and a round trip through Go would
// silently drop the vector, leaving the row out of the search index.
//
// COALESCE guards the three columns a sibling may legitimately lack — a row
// ingested before migration 000013 carries no thumbnail — so adopting cannot
// clear a value this row already has.
func (db *DB) AdoptSharedContent(ctx context.Context, id uuid.UUID) (bool, error) {
	tag, err := db.Pool.Exec(ctx, `
		UPDATE videos AS target SET
			transcript            = src.transcript,
			transcript_segments   = src.transcript_segments,
			summary               = src.summary,
			detail_level          = src.detail_level,
			summary_provider      = src.summary_provider,
			summary_model         = src.summary_model,
			summary_input_tokens  = src.summary_input_tokens,
			summary_output_tokens = src.summary_output_tokens,
			embedding             = src.embedding,
			embedding_model       = src.embedding_model,
			metadata              = src.metadata,
			title                 = src.title,
			channel               = src.channel,
			language              = src.language,
			duration_seconds      = src.duration_seconds,
			thumbnail_url         = COALESCE(src.thumbnail_url, target.thumbnail_url),
			published_at          = COALESCE(src.published_at, target.published_at),
			source_url            = COALESCE(src.source_url, target.source_url),
			status                = 'completed',
			error_message         = NULL,
			updated_at            = NOW()
		FROM (
			SELECT * FROM videos
			WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $1)
			  AND status = 'completed' AND id <> $1
			ORDER BY updated_at DESC
			LIMIT 1
		) AS src
		WHERE target.id = $1
	`, id)
	if err != nil {
		return false, fmt.Errorf("adopt shared content: %w", err)
	}
	return tag.RowsAffected() > 0, nil
}

// The five Update* methods below address every row carrying the same
// (source, external_id), not the row named by the id. That is what keeps the
// shared content shared: a regeneration started by any user becomes the version
// all users see, last write wins. The id argument names the row whose content
// identity is meant, and the subquery resolves it — an id that matches nothing
// yields a NULL tuple, no rows, and the existing ErrNotFound.
//
// UpdateVideoStatus is deliberately not among them: `processing`, `failed` and
// the error message belong to one attempt by one user, and fanning a failure
// out would mark every user's row failed. The success path lifts the siblings
// anyway, because UpdateVideoSummary sets status = 'completed'.

func (db *DB) UpdateBookmarkID(ctx context.Context, id uuid.UUID, bookmarkID string) error {
	_, err := db.Pool.Exec(ctx,
		`UPDATE videos SET karakeep_bookmark_id = $1, updated_at = NOW() WHERE id = $2`,
		bookmarkID, id)
	return err
}

func (db *DB) GetVideo(ctx context.Context, userID int, id uuid.UUID) (*Video, error) {
	return scanVideo(db.Pool.QueryRow(ctx,
		`SELECT `+videoColumns+` FROM videos WHERE id = $1 AND user_id = $2`,
		id, userID))
}

// MarkVideoRead records that the user opened the summary. Only the first
// opening counts, and only a finished row can be read: a row still in the
// queue has nothing to open, and marking it would hide its dot before the
// summary exists.
func (db *DB) MarkVideoRead(ctx context.Context, userID int, id uuid.UUID) error {
	tag, err := db.Pool.Exec(ctx, `
		UPDATE videos SET read_at = COALESCE(read_at, NOW())
		WHERE id = $1 AND user_id = $2 AND status = 'completed'`, id, userID)
	if err != nil {
		return fmt.Errorf("mark video read: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// RelatedVideo is another finished row of the same user that shares a topic.
type RelatedVideo struct {
	ID      uuid.UUID `json:"id"`
	Source  string    `json:"source"`
	Title   string    `json:"title"`
	Channel string    `json:"channel"`
	// Topic is the shared topic named as the reason: the rarest one in the
	// user's library, because "shares ai" says less than "shares harness".
	Topic string `json:"topic"`
	// Shared is how many topics the two rows have in common.
	Shared int `json:"shared"`
}

// ListRelated returns up to limit finished rows that share a topic with the
// row named by id, the most overlap first, then the newest. It spans both
// sources on purpose: an episode can be what relates to a video.
func (db *DB) ListRelated(ctx context.Context, userID int, id uuid.UUID, limit int) ([]RelatedVideo, error) {
	rows, err := db.Pool.Query(ctx, `
		WITH own AS (
			SELECT jsonb_array_elements_text(metadata->'topics') AS topic
			FROM videos
			WHERE id = $2 AND user_id = $1 AND jsonb_typeof(metadata->'topics') = 'array'
		), usage AS (
			SELECT t.topic, count(*) AS n
			FROM videos v
			CROSS JOIN LATERAL jsonb_array_elements_text(v.metadata->'topics') AS t(topic)
			WHERE v.user_id = $1 AND v.status = 'completed'
			  AND jsonb_typeof(v.metadata->'topics') = 'array'
			  AND t.topic IN (SELECT topic FROM own)
			GROUP BY t.topic
		), shared AS (
			SELECT v.id, t.topic, u.n
			FROM videos v
			CROSS JOIN LATERAL jsonb_array_elements_text(v.metadata->'topics') AS t(topic)
			JOIN usage u ON u.topic = t.topic
			WHERE v.user_id = $1 AND v.id <> $2 AND v.status = 'completed'
			  AND jsonb_typeof(v.metadata->'topics') = 'array'
		)
		SELECT v.id, v.source, v.title, v.channel,
		       (array_agg(s.topic ORDER BY s.n, s.topic))[1] AS topic,
		       count(DISTINCT s.topic) AS shared
		FROM shared s
		JOIN videos v ON v.id = s.id
		GROUP BY v.id, v.source, v.title, v.channel, v.created_at
		ORDER BY shared DESC, v.created_at DESC
		LIMIT $3`, userID, id, limit)
	if err != nil {
		return nil, fmt.Errorf("list related: %w", err)
	}
	defer rows.Close()

	var out []RelatedVideo
	for rows.Next() {
		var r RelatedVideo
		if err := rows.Scan(&r.ID, &r.Source, &r.Title, &r.Channel, &r.Topic, &r.Shared); err != nil {
			return nil, fmt.Errorf("scan related: %w", err)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (db *DB) UpdateVideoSummary(ctx context.Context, id uuid.UUID, summary string, detailLevel string, provider string, model string, inputTokens, outputTokens int, embedding []float32, embeddingModel string, metadata json.RawMessage) error {
	var embeddingArg, embeddingModelArg any
	if embedding != nil {
		embeddingArg = pgvector.NewVector(embedding)
		embeddingModelArg = embeddingModel
	}
	tag, err := db.Pool.Exec(ctx, `
		UPDATE videos SET summary = $1, detail_level = $2, summary_provider = $3,
			summary_model = $4, summary_input_tokens = $5, summary_output_tokens = $6,
			embedding = $7, embedding_model = $8, metadata = $9,
			status = 'completed', error_message = NULL, updated_at = NOW()
		WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $10)
	`, summary, detailLevel, provider, model, inputTokens, outputTokens, embeddingArg, embeddingModelArg, metadata, id)
	if err != nil {
		return fmt.Errorf("update video summary: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// EmbeddingCandidate is a finished row whose embedding is missing or was
// produced by a model other than the configured one.
type EmbeddingCandidate struct {
	ID      uuid.UUID
	Title   string
	Summary string
}

// ListStaleEmbeddings returns up to limit completed rows whose embedding was
// not produced by model — rows from before a model change, and rows whose
// embedding call failed at summary time. One row per (source, external_id):
// UpdateVideoEmbedding writes every sibling, so a second one would be embedded
// twice.
func (db *DB) ListStaleEmbeddings(ctx context.Context, model string, limit int) ([]EmbeddingCandidate, error) {
	rows, err := db.Pool.Query(ctx, `
		SELECT id, title, summary FROM (
			SELECT DISTINCT ON (source, external_id) id, title, summary, updated_at
			FROM videos
			WHERE status = 'completed'
			  AND COALESCE(summary, '') <> ''
			  AND embedding_model IS DISTINCT FROM $1
			ORDER BY source, external_id, updated_at DESC
		) AS stale
		ORDER BY updated_at DESC
		LIMIT $2
	`, model, limit)
	if err != nil {
		return nil, fmt.Errorf("list stale embeddings: %w", err)
	}
	defer rows.Close()
	var out []EmbeddingCandidate
	for rows.Next() {
		var c EmbeddingCandidate
		if err := rows.Scan(&c.ID, &c.Title, &c.Summary); err != nil {
			return nil, fmt.Errorf("scan stale embedding: %w", err)
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// UpdateVideoEmbedding replaces the embedding of every row sharing the content
// of id, like the other derived-field writers above.
func (db *DB) UpdateVideoEmbedding(ctx context.Context, id uuid.UUID, embedding []float32, model string) error {
	tag, err := db.Pool.Exec(ctx, `
		UPDATE videos SET embedding = $1, embedding_model = $2
		WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $3)
	`, pgvector.NewVector(embedding), model, id)
	if err != nil {
		return fmt.Errorf("update video embedding: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (db *DB) UpdateVideoMetadata(ctx context.Context, id uuid.UUID, title, channel, language string, durationSeconds int) error {
	_, err := db.Pool.Exec(ctx, `
		UPDATE videos SET title = $1, channel = $2, language = $3,
			duration_seconds = $4, updated_at = NOW()
		WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $5)
	`, title, channel, language, durationSeconds, id)
	if err != nil {
		return fmt.Errorf("update video metadata: %w", err)
	}
	return nil
}

func (db *DB) UpdateVideoTranscript(ctx context.Context, id uuid.UUID, transcript, title, channel, language string, durationSeconds int, segments json.RawMessage) error {
	tag, err := db.Pool.Exec(ctx, `
		UPDATE videos SET transcript = $1, title = $2, channel = $3, language = $4,
			duration_seconds = $5, transcript_segments = $6, updated_at = NOW()
		WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $7)
	`, transcript, title, channel, language, durationSeconds, segmentsArg(segments), id)
	if err != nil {
		return fmt.Errorf("update video transcript: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// segmentsArg maps a nil segment payload to SQL NULL, keeping the column's
// tri-state: NULL = never fetched, '[]' = fetched and empty (negative cache).
func segmentsArg(segments json.RawMessage) any {
	if segments == nil {
		return nil
	}
	return segments
}

// GetVideoSegments returns the raw transcript_segments payload, nil when the
// column is NULL. The column travels with no other read — videoColumns
// deliberately excludes it, the way videoColumnsNoTranscript blanks the
// transcript for list queries.
func (db *DB) GetVideoSegments(ctx context.Context, userID int, id uuid.UUID) (json.RawMessage, error) {
	var segments []byte
	err := db.Pool.QueryRow(ctx,
		`SELECT transcript_segments FROM videos WHERE id = $1 AND user_id = $2`,
		id, userID).Scan(&segments)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get video segments: %w", err)
	}
	return segments, nil
}

func (db *DB) UpdateVideoSegments(ctx context.Context, id uuid.UUID, segments json.RawMessage) error {
	tag, err := db.Pool.Exec(ctx,
		`UPDATE videos SET transcript_segments = $1, updated_at = NOW()
		 WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $2)`,
		segmentsArg(segments), id)
	if err != nil {
		return fmt.Errorf("update video segments: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (db *DB) UpdateVideoStatus(ctx context.Context, id uuid.UUID, status, errorMsg string) error {
	_, err := db.Pool.Exec(ctx, `
		UPDATE videos SET status = $1, error_message = $2, updated_at = NOW()
		WHERE id = $3
	`, status, errorMsg, id)
	return err
}

// The three batch queries below feed the YouTube pipeline, which addresses rows
// by their YouTube ID. Without the source filter the first failed podcast row
// would produce jobs with an empty YouTube ID.

func (db *DB) ListFailedVideos(ctx context.Context, userID int) ([]Video, error) {
	rows, err := db.Pool.Query(ctx,
		`SELECT `+videoColumnsNoTranscript+`
		FROM videos WHERE user_id = $1 AND status = 'failed' AND source = 'youtube'`,
		userID)
	if err != nil {
		return nil, fmt.Errorf("list failed videos: %w", err)
	}
	return scanVideos(rows)
}

func (db *DB) ListVideosWithoutMetadata(ctx context.Context, userID int) ([]Video, error) {
	rows, err := db.Pool.Query(ctx,
		`SELECT `+videoColumnsNoTranscript+`
		FROM videos WHERE user_id = $1 AND title = '' AND source = 'youtube'`,
		userID)
	if err != nil {
		return nil, fmt.Errorf("list videos without metadata: %w", err)
	}
	return scanVideos(rows)
}

func (db *DB) ListNoCaptionsVideos(ctx context.Context, userID int) ([]Video, error) {
	rows, err := db.Pool.Query(ctx,
		`SELECT `+videoColumnsNoTranscript+`
		FROM videos WHERE user_id = $1 AND status = 'no_captions' AND source = 'youtube'`,
		userID)
	if err != nil {
		return nil, fmt.Errorf("list no_captions videos: %w", err)
	}
	return scanVideos(rows)
}

// ListStalePodcasts returns podcast rows that have been pending or processing
// for longer than the given number of minutes, across all users. A restart in
// the middle of processing, a queue overflow and a crashed job all look the
// same from here, and all three are fixed by re-queuing.
func (db *DB) ListStalePodcasts(ctx context.Context, olderThanMinutes int, limit int) ([]Video, error) {
	rows, err := db.Pool.Query(ctx,
		`SELECT `+videoColumnsNoTranscript+`
		FROM videos
		WHERE source = 'podcast'
		  AND status IN ('pending', 'processing')
		  AND updated_at < NOW() - make_interval(mins => $1)
		ORDER BY updated_at ASC
		LIMIT $2`,
		olderThanMinutes, limit)
	if err != nil {
		return nil, fmt.Errorf("list stale podcasts: %w", err)
	}
	return scanVideos(rows)
}

func (db *DB) DeleteVideo(ctx context.Context, userID int, id uuid.UUID) error {
	tag, err := db.Pool.Exec(ctx, `DELETE FROM videos WHERE id = $1 AND user_id = $2`, id, userID)
	if err != nil {
		return fmt.Errorf("delete video: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return db.deleteOrphanSummaries(ctx)
}

func (db *DB) DeleteByBookmarkID(ctx context.Context, userID int, bookmarkID string) error {
	if _, err := db.Pool.Exec(ctx, `DELETE FROM videos WHERE karakeep_bookmark_id = $1 AND user_id = $2`, bookmarkID, userID); err != nil {
		return err
	}
	return db.deleteOrphanSummaries(ctx)
}

// deleteOrphanSummaries removes the stored depths of content no user has a
// row for any more. Left behind, they would be shown as already written when
// the same video is added again and summarized afresh. A user deleted with
// their rows leaves orphans until the next delete, which is harmless: nothing
// reads a summary without a row to reach it through.
func (db *DB) deleteOrphanSummaries(ctx context.Context) error {
	_, err := db.Pool.Exec(ctx, `
		DELETE FROM video_summaries s
		WHERE NOT EXISTS (
			SELECT 1 FROM videos v
			WHERE v.source = s.source AND v.external_id = s.external_id
		)`)
	if err != nil {
		return fmt.Errorf("delete orphan summaries: %w", err)
	}
	return nil
}

func scanMatches(rows pgx.Rows, what string) ([]VideoMatch, error) {
	defer rows.Close()
	var matches []VideoMatch
	for rows.Next() {
		var m VideoMatch
		if err := rows.Scan(&m.ID, &m.YouTubeID, &m.Source, &m.SourceURL, &m.Title,
			&m.Channel, &m.Summary, &m.Metadata, &m.Similarity, &m.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan %s: %w", what, err)
		}
		matches = append(matches, m)
	}
	return matches, rows.Err()
}

// SearchVideos runs the semantic match against rows embedded with model, the
// model the query embedding came from. An empty source searches both kinds.
func (db *DB) SearchVideos(ctx context.Context, userID int, embedding []float32, model string, threshold float64, limit int, source string) ([]VideoMatch, error) {
	var sourceArg any
	if source != "" {
		sourceArg = source
	}
	rows, err := db.Pool.Query(ctx, `
		SELECT id, youtube_id, source, source_url, title, channel, summary, metadata, similarity, created_at
		FROM match_videos($1, $2, $3, $4, $5, $6)
	`, pgvector.NewVector(embedding), model, userID, threshold, limit, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("search videos: %w", err)
	}
	return scanMatches(rows, "video match")
}

// TextSearchVideos runs the keyword match. An empty source searches both kinds.
func (db *DB) TextSearchVideos(ctx context.Context, userID int, query string, limit int, source string) ([]VideoMatch, error) {
	var sourceArg any
	if source != "" {
		sourceArg = source
	}
	rows, err := db.Pool.Query(ctx, `
		SELECT id, COALESCE(youtube_id, ''), source, COALESCE(source_url, ''), title, channel,
		       summary, metadata, 0.0::float8 AS similarity, created_at
		FROM videos
		WHERE user_id = $1
		  AND status = 'completed'
		  AND ($4::text IS NULL OR source = $4)
		  AND (
		    title ILIKE '%' || $2 || '%'
		    OR channel ILIKE '%' || $2 || '%'
		    OR summary ILIKE '%' || $2 || '%'
		    OR transcript ILIKE '%' || $2 || '%'
		    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(metadata->'topics') t WHERE t ILIKE '%' || $2 || '%')
		  )
		ORDER BY created_at DESC
		LIMIT $3
	`, userID, query, limit, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("text search videos: %w", err)
	}
	return scanMatches(rows, "text match")
}

type ListFilters struct {
	Channel string
	// ChannelExact matches the stored channel value verbatim. The facet UI
	// sends it, because its values come from the column itself and an ILIKE
	// partial match would conflate "Go" with "Google".
	ChannelExact string
	Language     string
	Topic        string
	Status       string
	Source       string
	// YouTubeID matches one video exactly. It is how a client that submitted
	// a URL finds the row it produced: the submit endpoint answers with the
	// YouTube ID only, because the row is inserted later by the worker.
	YouTubeID string
	// Read is ReadUnread or ReadRead; empty lists both. Read state exists
	// for a finished row only, so either value also leaves out rows that
	// are still in the queue or failed.
	Read string
	// AddedFrom and AddedTo bound created_at: from inclusive, to exclusive.
	AddedFrom *time.Time
	AddedTo   *time.Time
}

// Values of ListFilters.Read.
const (
	ReadUnread = "unread"
	ReadRead   = "read"
)

// listedStatuses are the statuses the list shows when no status filter is
// given.
var listedStatuses = []string{"completed", "failed", "processing", "pending", "no_captions"}

func (db *DB) ListRecent(ctx context.Context, userID int, filters ListFilters, limit, offset int) ([]Video, int, error) {
	// Every caller-supplied value is a bind parameter. Until 2026-11-08 the
	// status was interpolated into the SQL text, which let ?status= of
	// GET /api/v1/videos carry arbitrary SQL.
	query := `SELECT ` + videoColumnsNoTranscript + ` FROM videos WHERE user_id = $1`
	countQuery := `SELECT COUNT(*) FROM videos WHERE user_id = $1`
	args := []any{userID}
	argN := 2

	addFilter := func(clauseFmt string, value any) {
		clause := fmt.Sprintf(clauseFmt, argN)
		query += clause
		countQuery += clause
		args = append(args, value)
		argN++
	}

	if filters.Status != "" {
		addFilter(` AND status = $%d`, filters.Status)
	} else {
		addFilter(` AND status = ANY($%d)`, listedStatuses)
	}
	if filters.Source != "" {
		addFilter(` AND source = $%d`, filters.Source)
	}
	if filters.YouTubeID != "" {
		addFilter(` AND youtube_id = $%d`, filters.YouTubeID)
	}
	if filters.Channel != "" {
		addFilter(` AND channel ILIKE '%%' || $%d || '%%'`, filters.Channel)
	}
	if filters.ChannelExact != "" {
		addFilter(` AND channel = $%d`, filters.ChannelExact)
	}
	if filters.Language != "" {
		addFilter(` AND language = $%d`, filters.Language)
	}
	if filters.Topic != "" {
		addFilter(` AND metadata->'topics' ? $%d`, filters.Topic)
	}
	switch filters.Read {
	case ReadUnread:
		addFilter(` AND read_at IS NULL AND status = $%d`, "completed")
	case ReadRead:
		addFilter(` AND read_at IS NOT NULL AND status = $%d`, "completed")
	}
	if filters.AddedFrom != nil {
		addFilter(` AND created_at >= $%d`, *filters.AddedFrom)
	}
	if filters.AddedTo != nil {
		addFilter(` AND created_at < $%d`, *filters.AddedTo)
	}

	var total int
	if err := db.Pool.QueryRow(ctx, countQuery, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count videos: %w", err)
	}

	query += fmt.Sprintf(` ORDER BY created_at DESC LIMIT $%d OFFSET $%d`, argN, argN+1)
	args = append(args, limit, offset)

	rows, err := db.Pool.Query(ctx, query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list videos: %w", err)
	}
	videos, err := scanVideos(rows)
	if err != nil {
		return nil, 0, err
	}
	return videos, total, nil
}

// ChannelFacet is one channel of the library with its count and, when the
// channel is followed (or is a subscribed podcast feed), its artwork. The
// artwork joins in by title: the subscription's title and the video rows'
// channel column both carry YouTube's author name, so they match for rows
// that arrived through any path.
type ChannelFacet struct {
	Channel      string `json:"channel"`
	Count        int    `json:"count"`
	ThumbnailURL string `json:"thumbnail_url,omitempty"`
}

// VideoFacets are the navigable dimensions of the library: the channels and
// the LLM topics of completed rows, with counts. They feed the filter controls
// above the list — the values come from the columns themselves, which is why
// the list query matches them with ChannelExact rather than ILIKE.
type VideoFacets struct {
	Channels []ChannelFacet `json:"channels"`
	Topics   []TopicCount   `json:"topics"`
	// Languages are the language codes of the rows, the most frequent
	// first. A summary is written in its source's language unless a
	// resummarize asked for another, so this is the summary language as
	// far as the row records it.
	Languages []LanguageCount `json:"languages"`
}

// LanguageCount is one language code with the number of finished rows in it.
type LanguageCount struct {
	Language string `json:"language"`
	Count    int    `json:"count"`
}

// ListVideoFacets aggregates over one source, or over both when it is empty.
// Only completed rows count: a facet is a way into readable summaries, and a
// pending row has none.
func (db *DB) ListVideoFacets(ctx context.Context, userID int, source string) (*VideoFacets, error) {
	var sourceArg any
	if source != "" {
		sourceArg = source
	}
	const srcClause = ` AND ($2::text IS NULL OR source = $2)`

	facets := &VideoFacets{Channels: []ChannelFacet{}, Topics: []TopicCount{}, Languages: []LanguageCount{}}

	// Artwork preference: the followed channel's avatar, the podcast feed's
	// cover, the cached avatar the poller resolved through one of the
	// channel's videos, and only then the newest video's thumbnail — the
	// transitional state while the cache has not reached a channel yet.
	rows, err := db.Pool.Query(ctx, `
		SELECT v.channel, COUNT(*),
			COALESCE(
				MAX(cs.thumbnail_url),
				MAX(ps.image_url),
				MAX(ca.thumbnail_url),
				(array_agg(v.thumbnail_url ORDER BY v.created_at DESC)
					FILTER (WHERE v.thumbnail_url IS NOT NULL AND v.thumbnail_url <> ''))[1],
				'')
		FROM videos v
		LEFT JOIN channel_subscriptions cs ON cs.user_id = v.user_id AND cs.title = v.channel
		LEFT JOIN podcast_subscriptions ps ON ps.user_id = v.user_id AND ps.feed_title = v.channel
		LEFT JOIN channel_art ca ON ca.user_id = v.user_id AND ca.channel = v.channel
		WHERE v.user_id = $1 AND v.status = 'completed' AND v.channel <> ''`+
		strings.ReplaceAll(srcClause, "source", "v.source")+`
		GROUP BY v.channel ORDER BY COUNT(*) DESC, v.channel`, userID, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("list channel facets: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var c ChannelFacet
		if err := rows.Scan(&c.Channel, &c.Count, &c.ThumbnailURL); err != nil {
			return nil, fmt.Errorf("scan channel facet: %w", err)
		}
		facets.Channels = append(facets.Channels, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	topicRows, err := db.Pool.Query(ctx, `
		SELECT topic, COUNT(*) FROM videos,
			jsonb_array_elements_text(metadata->'topics') AS topic
		WHERE user_id = $1 AND status = 'completed'`+srcClause+`
		GROUP BY topic ORDER BY COUNT(*) DESC, topic`, userID, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("list topic facets: %w", err)
	}
	defer topicRows.Close()
	for topicRows.Next() {
		var t TopicCount
		if err := topicRows.Scan(&t.Topic, &t.Count); err != nil {
			return nil, fmt.Errorf("scan topic facet: %w", err)
		}
		facets.Topics = append(facets.Topics, t)
	}
	if err := topicRows.Err(); err != nil {
		return nil, err
	}

	langRows, err := db.Pool.Query(ctx, `
		SELECT language, COUNT(*) FROM videos
		WHERE user_id = $1 AND status = 'completed' AND language <> ''`+srcClause+`
		GROUP BY language ORDER BY COUNT(*) DESC, language`, userID, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("list language facets: %w", err)
	}
	defer langRows.Close()
	for langRows.Next() {
		var l LanguageCount
		if err := langRows.Scan(&l.Language, &l.Count); err != nil {
			return nil, fmt.Errorf("scan language facet: %w", err)
		}
		facets.Languages = append(facets.Languages, l)
	}
	return facets, langRows.Err()
}

// VideoTopics is one row's id with its topic tags, for bulk topic rewrites.
type VideoTopics struct {
	ID     uuid.UUID
	Topics []string
}

// ListTopicCounts returns every topic tag of one user with its usage count,
// most used first, across all sources and statuses — topic maintenance covers
// the whole library, unlike the facets, which only navigate completed rows.
func (db *DB) ListTopicCounts(ctx context.Context, userID int) ([]TopicCount, error) {
	rows, err := db.Pool.Query(ctx, `
		SELECT topic, COUNT(*) FROM videos,
			jsonb_array_elements_text(metadata->'topics') AS topic
		WHERE user_id = $1
		GROUP BY topic ORDER BY COUNT(*) DESC, topic`, userID)
	if err != nil {
		return nil, fmt.Errorf("list topic counts: %w", err)
	}
	defer rows.Close()

	var counts []TopicCount
	for rows.Next() {
		var t TopicCount
		if err := rows.Scan(&t.Topic, &t.Count); err != nil {
			return nil, fmt.Errorf("scan topic count: %w", err)
		}
		counts = append(counts, t)
	}
	return counts, rows.Err()
}

// ListVideoTopics returns every row that carries topic tags.
func (db *DB) ListVideoTopics(ctx context.Context, userID int) ([]VideoTopics, error) {
	rows, err := db.Pool.Query(ctx, `
		SELECT id, metadata->'topics' FROM videos
		WHERE user_id = $1 AND jsonb_array_length(COALESCE(metadata->'topics', '[]'::jsonb)) > 0`,
		userID)
	if err != nil {
		return nil, fmt.Errorf("list video topics: %w", err)
	}
	defer rows.Close()

	var result []VideoTopics
	for rows.Next() {
		var vt VideoTopics
		var raw []byte
		if err := rows.Scan(&vt.ID, &raw); err != nil {
			return nil, fmt.Errorf("scan video topics: %w", err)
		}
		if err := json.Unmarshal(raw, &vt.Topics); err != nil {
			return nil, fmt.Errorf("decode topics for %s: %w", vt.ID, err)
		}
		result = append(result, vt)
	}
	return result, rows.Err()
}

// UpdateVideoTopics rewrites one row's topic tags inside metadata, leaving
// key_points and action_items untouched.
func (db *DB) UpdateVideoTopics(ctx context.Context, id uuid.UUID, topics []string) error {
	payload, err := json.Marshal(topics)
	if err != nil {
		return fmt.Errorf("marshal topics: %w", err)
	}
	tag, err := db.Pool.Exec(ctx, `
		UPDATE videos
		SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{topics}', $1::jsonb),
			updated_at = NOW()
		WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $2)`,
		payload, id)
	if err != nil {
		return fmt.Errorf("update video topics: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// GetStats aggregates over one source, or over both when source is empty.
func (db *DB) GetStats(ctx context.Context, userID int, source string) (*VideoStats, error) {
	stats := &VideoStats{
		ByStatus: make(map[string]int),
		BySource: make(map[string]int),
	}

	var sourceArg any
	if source != "" {
		sourceArg = source
	}
	// $2 is the optional source filter, repeated in every query below.
	const srcClause = ` AND ($2::text IS NULL OR source = $2)`

	if err := db.Pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM videos WHERE user_id = $1`+srcClause,
		userID, sourceArg).Scan(&stats.TotalCount); err != nil {
		return nil, fmt.Errorf("count videos: %w", err)
	}

	if err := db.Pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(duration_seconds), 0)
		FROM videos
		WHERE user_id = $1 AND status = 'completed' AND duration_seconds IS NOT NULL`+srcClause,
		userID, sourceArg).Scan(&stats.TotalDurationSeconds); err != nil {
		return nil, fmt.Errorf("sum durations: %w", err)
	}

	if err := db.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM videos
		WHERE user_id = $1 AND status = 'completed' AND read_at IS NULL`+srcClause,
		userID, sourceArg).Scan(&stats.UnreadCount); err != nil {
		return nil, fmt.Errorf("count unread: %w", err)
	}

	// By status
	rows, err := db.Pool.Query(ctx, `
		SELECT status, COUNT(*) FROM videos WHERE user_id = $1`+srcClause+`
		GROUP BY status ORDER BY COUNT(*) DESC
	`, userID, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("status counts: %w", err)
	}
	for rows.Next() {
		var status string
		var count int
		if err := rows.Scan(&status, &count); err != nil {
			rows.Close()
			return nil, err
		}
		stats.ByStatus[status] = count
	}
	rows.Close()

	// By source — always unfiltered, so the UI can offer the other tab's count.
	rows, err = db.Pool.Query(ctx, `
		SELECT source, COUNT(*) FROM videos WHERE user_id = $1 GROUP BY source
	`, userID)
	if err != nil {
		return nil, fmt.Errorf("source counts: %w", err)
	}
	for rows.Next() {
		var src string
		var count int
		if err := rows.Scan(&src, &count); err != nil {
			rows.Close()
			return nil, err
		}
		stats.BySource[src] = count
	}
	rows.Close()

	// By channel
	rows, err = db.Pool.Query(ctx, `
		SELECT COALESCE(channel, 'unknown'), COUNT(*) as cnt
		FROM videos WHERE user_id = $1 AND status = 'completed'`+srcClause+`
		GROUP BY channel ORDER BY cnt DESC LIMIT 10
	`, userID, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("channel counts: %w", err)
	}
	for rows.Next() {
		var cc ChannelCount
		if err := rows.Scan(&cc.Channel, &cc.Count); err != nil {
			rows.Close()
			return nil, err
		}
		stats.ByChannel = append(stats.ByChannel, cc)
	}
	rows.Close()

	// Top topics
	rows, err = db.Pool.Query(ctx, `
		SELECT topic, COUNT(*) as cnt
		FROM videos, jsonb_array_elements_text(metadata->'topics') AS topic
		WHERE user_id = $1 AND status = 'completed'`+srcClause+`
		GROUP BY topic ORDER BY cnt DESC LIMIT 10
	`, userID, sourceArg)
	if err != nil && err != pgx.ErrNoRows {
		return nil, fmt.Errorf("top topics: %w", err)
	}
	for rows.Next() {
		var tc TopicCount
		if err := rows.Scan(&tc.Topic, &tc.Count); err != nil {
			rows.Close()
			return nil, err
		}
		stats.TopTopics = append(stats.TopTopics, tc)
	}
	rows.Close()

	// Daily activity (last 30 days)
	rows, err = db.Pool.Query(ctx, `
		SELECT created_at::date::text AS day, COUNT(*)
		FROM videos
		WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '30 days'`+srcClause+`
		GROUP BY day ORDER BY day
	`, userID, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("daily activity: %w", err)
	}
	for rows.Next() {
		var dc DailyCount
		if err := rows.Scan(&dc.Date, &dc.Count); err != nil {
			rows.Close()
			return nil, err
		}
		stats.DailyActivity = append(stats.DailyActivity, dc)
	}
	rows.Close()

	// Summary tokens. The row's own summary is counted from the row, which an
	// older image also writes; the depth table adds the levels beside it. The
	// row's own level is left out of the table's share, because SaveSummary
	// writes that summary to both places.
	if err := db.Pool.QueryRow(ctx, `
		WITH mine AS (
			SELECT source, external_id, detail_level, COALESCE(summary, '') AS summary,
			       summary_input_tokens, summary_output_tokens
			FROM videos
			WHERE user_id = $1`+srcClause+`
		), own AS (
			SELECT COALESCE(SUM(summary_input_tokens), 0) AS input,
			       COALESCE(SUM(summary_output_tokens), 0) AS output,
			       COUNT(*) AS n
			FROM mine WHERE summary <> ''
		), beside AS (
			SELECT COALESCE(SUM(s.input_tokens), 0) AS input,
			       COALESCE(SUM(s.output_tokens), 0) AS output,
			       COUNT(*) AS n
			FROM video_summaries s
			JOIN mine m ON m.source = s.source AND m.external_id = s.external_id
			WHERE m.summary = '' OR s.level <> m.detail_level
		)
		SELECT own.input + beside.input, own.output + beside.output, own.n + beside.n
		FROM own, beside`,
		userID, sourceArg).Scan(&stats.SummaryTokens.Input, &stats.SummaryTokens.Output, &stats.SummaryTokens.Summaries); err != nil {
		return nil, fmt.Errorf("summary tokens: %w", err)
	}

	if stats.ByChannel == nil {
		stats.ByChannel = []ChannelCount{}
	}
	if stats.TopTopics == nil {
		stats.TopTopics = []TopicCount{}
	}
	if stats.DailyActivity == nil {
		stats.DailyActivity = []DailyCount{}
	}

	return stats, nil
}
