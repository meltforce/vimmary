package storage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	pgvector "github.com/pgvector/pgvector-go"
)

// StoredSummary is one row of video_summaries: the summary of one piece of
// content at one depth. Content is the structured form as JSON and nil for a
// prose summary.
type StoredSummary struct {
	Level        string
	Content      json.RawMessage
	Text         string
	Language     string
	Provider     string
	Model        string
	InputTokens  int
	OutputTokens int
	WordCount    int
	CreatedAt    time.Time
}

// PrimarySummary is what a summary writes onto the `videos` rows when it
// becomes the one lists, search, feeds and Karakeep show: the metadata derived
// from it and its embedding. A nil embedding clears the stored one, as
// UpdateVideoSummary does.
type PrimarySummary struct {
	Embedding      []float32
	EmbeddingModel string
	Metadata       json.RawMessage
}

// SaveSummary stores a summary for the content the row named by id belongs
// to, replacing a stored summary of the same depth. With primary set it also
// becomes the summary on every `videos` row of that content and marks them
// completed; without, those rows are not touched. Both writes happen in one
// transaction, so the depth table and the summary column never disagree
// about a summary this method wrote.
func (db *DB) SaveSummary(ctx context.Context, id uuid.UUID, sum StoredSummary, primary *PrimarySummary) error {
	tx, err := db.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin save summary: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var content any
	if len(sum.Content) > 0 {
		content = []byte(sum.Content)
	}
	tag, err := tx.Exec(ctx, `
		INSERT INTO video_summaries
			(source, external_id, level, content, text, language, provider, model,
			 input_tokens, output_tokens, word_count, created_at)
		SELECT source, external_id, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW()
		FROM videos WHERE id = $1
		ON CONFLICT (source, external_id, level) DO UPDATE SET
			content = EXCLUDED.content, text = EXCLUDED.text, language = EXCLUDED.language,
			provider = EXCLUDED.provider, model = EXCLUDED.model,
			input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens,
			word_count = EXCLUDED.word_count, created_at = EXCLUDED.created_at
	`, id, sum.Level, content, sum.Text, sum.Language, sum.Provider, sum.Model,
		sum.InputTokens, sum.OutputTokens, sum.WordCount)
	if err != nil {
		return fmt.Errorf("save summary: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}

	if primary != nil {
		var embeddingArg, embeddingModelArg any
		if primary.Embedding != nil {
			embeddingArg = pgvector.NewVector(primary.Embedding)
			embeddingModelArg = primary.EmbeddingModel
		}
		// The same statement as UpdateVideoSummary: every row of the content.
		if _, err := tx.Exec(ctx, `
			UPDATE videos SET summary = $1, detail_level = $2, summary_provider = $3,
				summary_model = $4, summary_input_tokens = $5, summary_output_tokens = $6,
				embedding = $7, embedding_model = $8, metadata = $9,
				status = 'completed', error_message = NULL, updated_at = NOW()
			WHERE (source, external_id) = (SELECT source, external_id FROM videos WHERE id = $10)
		`, sum.Text, sum.Level, sum.Provider, sum.Model, sum.InputTokens, sum.OutputTokens,
			embeddingArg, embeddingModelArg, primary.Metadata, id); err != nil {
			return fmt.Errorf("update video summary: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit save summary: %w", err)
	}
	return nil
}

const storedSummaryColumns = `s.level, s.content, s.text, s.language, s.provider, s.model,
	s.input_tokens, s.output_tokens, s.word_count, s.created_at`

func scanStoredSummary(row rowScanner) (*StoredSummary, error) {
	var s StoredSummary
	var content []byte
	if err := row.Scan(&s.Level, &content, &s.Text, &s.Language, &s.Provider, &s.Model,
		&s.InputTokens, &s.OutputTokens, &s.WordCount, &s.CreatedAt); err != nil {
		return nil, err
	}
	s.Content = content
	return &s, nil
}

// GetSummary returns the stored summary of one depth for a row of this user,
// or ErrNotFound when that depth has not been written.
func (db *DB) GetSummary(ctx context.Context, userID int, id uuid.UUID, level string) (*StoredSummary, error) {
	s, err := scanStoredSummary(db.Pool.QueryRow(ctx, `
		SELECT `+storedSummaryColumns+`
		FROM video_summaries s
		JOIN videos v ON v.source = s.source AND v.external_id = s.external_id
		WHERE v.id = $1 AND v.user_id = $2 AND s.level = $3
	`, id, userID, level))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get summary: %w", err)
	}
	return s, nil
}

// ListSummaries returns every stored depth for a row of this user. An item
// summarized before the depth table existed has none.
func (db *DB) ListSummaries(ctx context.Context, userID int, id uuid.UUID) ([]StoredSummary, error) {
	rows, err := db.Pool.Query(ctx, `
		SELECT `+storedSummaryColumns+`
		FROM video_summaries s
		JOIN videos v ON v.source = s.source AND v.external_id = s.external_id
		WHERE v.id = $1 AND v.user_id = $2
	`, id, userID)
	if err != nil {
		return nil, fmt.Errorf("list summaries: %w", err)
	}
	defer rows.Close()

	var out []StoredSummary
	for rows.Next() {
		s, err := scanStoredSummary(rows)
		if err != nil {
			return nil, fmt.Errorf("scan summary: %w", err)
		}
		out = append(out, *s)
	}
	return out, rows.Err()
}

// OwnSummary is the stored depth that matches a row's own summary: the entry
// of video_summaries at the row's detail_level whose text is the summary
// column's text.
type OwnSummary struct {
	Content   json.RawMessage
	WordCount int
}

// ListOwnSummaries returns, for the given rows of one user, the stored depth
// behind each row's own summary, keyed by row ID. A row is absent when it has
// none: one summarized before the depth table, or one whose column an older
// image rewrote since — a stored depth whose text differs from the column is
// stale, and the column is what lists, feeds and search show.
func (db *DB) ListOwnSummaries(ctx context.Context, userID int, ids []uuid.UUID) (map[uuid.UUID]OwnSummary, error) {
	out := make(map[uuid.UUID]OwnSummary, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := db.Pool.Query(ctx, `
		SELECT v.id, s.content, s.word_count
		FROM videos v
		JOIN video_summaries s
		  ON s.source = v.source AND s.external_id = v.external_id
		 AND s.level = v.detail_level AND s.text = v.summary
		WHERE v.user_id = $1 AND v.id = ANY($2)
	`, userID, ids)
	if err != nil {
		return nil, fmt.Errorf("list own summaries: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id uuid.UUID
		var content []byte
		var own OwnSummary
		if err := rows.Scan(&id, &content, &own.WordCount); err != nil {
			return nil, fmt.Errorf("scan own summary: %w", err)
		}
		own.Content = content
		out[id] = own
	}
	return out, rows.Err()
}
