package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// SearchContent is what the passages of a search hit are cut from: the row's
// summary, its structured form where one is stored for it, and its transcript
// with timing where it has any. It also carries what a result row shows.
type SearchContent struct {
	ID          uuid.UUID
	Summary     string
	DetailLevel string
	// Structured is the content of the stored depth at the row's own level,
	// and nil unless that depth's text is the row's summary: where the two
	// disagree the summary column is the newer one (see summaryViews in
	// internal/service).
	Structured      json.RawMessage
	Transcript      string
	Segments        json.RawMessage
	ThumbnailURL    string
	DurationSeconds int
	ReadAt          *time.Time
}

// ListSearchContent returns the content of the given rows of one user. Rows
// of other users and unknown IDs are absent from the answer.
func (db *DB) ListSearchContent(ctx context.Context, userID int, ids []uuid.UUID) ([]SearchContent, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := db.Pool.Query(ctx, `
		SELECT v.id, v.summary, v.detail_level, v.transcript, v.transcript_segments,
		       COALESCE(v.thumbnail_url, ''), COALESCE(v.duration_seconds, 0), v.read_at,
		       (SELECT s.content FROM video_summaries s
		        WHERE s.source = v.source AND s.external_id = v.external_id
		          AND s.level = v.detail_level AND s.text = v.summary)
		FROM videos v
		WHERE v.user_id = $1 AND v.id = ANY($2)`, userID, ids)
	if err != nil {
		return nil, fmt.Errorf("list search content: %w", err)
	}
	defer rows.Close()

	var out []SearchContent
	for rows.Next() {
		var c SearchContent
		var segments, structured []byte
		if err := rows.Scan(&c.ID, &c.Summary, &c.DetailLevel, &c.Transcript, &segments,
			&c.ThumbnailURL, &c.DurationSeconds, &c.ReadAt, &structured); err != nil {
			return nil, fmt.Errorf("scan search content: %w", err)
		}
		c.Segments, c.Structured = segments, structured
		out = append(out, c)
	}
	return out, rows.Err()
}

// TermCount is how many rows contain a term and how often in total.
type TermCount struct {
	Items       int `json:"items"`
	Occurrences int `json:"occurrences"`
}

// TermStats is where a search term stands in one user's library: how often
// it is written in summaries and said in transcripts, since when, and in
// whose rows.
type TermStats struct {
	Term          string    `json:"term"`
	InSummaries   TermCount `json:"in_summaries"`
	InTranscripts TermCount `json:"in_transcripts"`
	// FirstSeen is when the oldest row that contains the term was added.
	FirstSeen *time.Time `json:"first_seen,omitempty"`
	// MostFrom is the channel with the most rows that contain the term.
	MostFrom *ChannelCount `json:"most_from,omitempty"`
	// Topics are the most frequent topics of the rows that contain it.
	Topics []TopicCount `json:"topics"`
}

// occurrences counts how often the lower-cased $2 is in a lower-cased
// column. Literal: unlike the ILIKE of the keyword search, % and _ in the
// term match only themselves.
func occurrences(column string) string {
	return `((length(lower(` + column + `)) - length(replace(lower(` + column + `), lower($2), ''))) / length(lower($2)))`
}

// termHits selects the finished rows of a user that contain the term in the
// summary or the transcript, with the number of occurrences in each. $2 is
// the term, $3 the optional source.
var termHits = `
	SELECT id, channel, created_at, metadata,
	       ` + occurrences("summary") + ` AS in_summary,
	       ` + occurrences("transcript") + ` AS in_transcript
	FROM videos
	WHERE user_id = $1 AND status = 'completed'
	  AND ($3::text IS NULL OR source = $3)
	  AND (strpos(lower(summary), lower($2)) > 0 OR strpos(lower(transcript), lower($2)) > 0)`

// GetTermStats counts a term over one source, or over both when source is
// empty. An empty term has no statistics.
func (db *DB) GetTermStats(ctx context.Context, userID int, term, source string) (*TermStats, error) {
	stats := &TermStats{Term: term, Topics: []TopicCount{}}
	if term == "" {
		return stats, nil
	}
	var sourceArg any
	if source != "" {
		sourceArg = source
	}

	err := db.Pool.QueryRow(ctx, `
		WITH hits AS (`+termHits+`)
		SELECT COUNT(*) FILTER (WHERE in_summary > 0), COALESCE(SUM(in_summary), 0),
		       COUNT(*) FILTER (WHERE in_transcript > 0), COALESCE(SUM(in_transcript), 0),
		       MIN(created_at)
		FROM hits`, userID, term, sourceArg).Scan(
		&stats.InSummaries.Items, &stats.InSummaries.Occurrences,
		&stats.InTranscripts.Items, &stats.InTranscripts.Occurrences,
		&stats.FirstSeen)
	if err != nil {
		return nil, fmt.Errorf("term counts: %w", err)
	}

	rows, err := db.Pool.Query(ctx, `
		WITH hits AS (`+termHits+`)
		SELECT channel, COUNT(*) FROM hits WHERE channel <> ''
		GROUP BY channel ORDER BY COUNT(*) DESC, channel LIMIT 1`, userID, term, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("term channels: %w", err)
	}
	for rows.Next() {
		var c ChannelCount
		if err := rows.Scan(&c.Channel, &c.Count); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan term channel: %w", err)
		}
		stats.MostFrom = &c
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = db.Pool.Query(ctx, `
		WITH hits AS (`+termHits+`)
		SELECT topic, COUNT(*) FROM hits,
			jsonb_array_elements_text(CASE WHEN jsonb_typeof(metadata->'topics') = 'array'
				THEN metadata->'topics' ELSE '[]'::jsonb END) AS topic
		GROUP BY topic ORDER BY COUNT(*) DESC, topic LIMIT 5`, userID, term, sourceArg)
	if err != nil {
		return nil, fmt.Errorf("term topics: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var t TopicCount
		if err := rows.Scan(&t.Topic, &t.Count); err != nil {
			return nil, fmt.Errorf("scan term topic: %w", err)
		}
		stats.Topics = append(stats.Topics, t)
	}
	return stats, rows.Err()
}

// CountTermOccurrences adds up how often a term is written in the summaries
// and said in the transcripts of the given rows of one user.
func (db *DB) CountTermOccurrences(ctx context.Context, userID int, term string, ids []uuid.UUID) (int, error) {
	if term == "" || len(ids) == 0 {
		return 0, nil
	}
	var total int
	err := db.Pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(`+occurrences("summary")+` + `+occurrences("transcript")+`), 0)
		FROM videos WHERE user_id = $1 AND id = ANY($3)`, userID, term, ids).Scan(&total)
	if err != nil {
		return 0, fmt.Errorf("count term occurrences: %w", err)
	}
	return total, nil
}
