package service

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

// HybridMatch is a search result from hybrid (keyword + semantic) search.
type HybridMatch struct {
	ID        uuid.UUID       `json:"id"`
	YouTubeID string          `json:"youtube_id"`
	Source    string          `json:"source"`
	SourceURL string          `json:"source_url,omitempty"`
	Title     string          `json:"title"`
	Channel   string          `json:"channel"`
	Summary   string          `json:"summary"`
	Metadata  json.RawMessage `json:"metadata"`
	Score     float64         `json:"score"`
	MatchType string          `json:"match_type"`
	CreatedAt time.Time       `json:"created_at"`
}

// Search runs hybrid (keyword + semantic) search with RRF merging.
// An empty source searches videos and podcasts alike.
func (s *Service) Search(ctx context.Context, userID int, query string, limit int, source string) ([]HybridMatch, []string, error) {
	if limit == 0 {
		limit = s.searchCfg.DefaultLimit
	}
	fetchLimit := limit * 3
	if fetchLimit < 30 {
		fetchLimit = 30
	}

	type textResult struct {
		matches []storage.VideoMatch
		err     error
	}
	type semanticResult struct {
		matches []storage.VideoMatch
		err     error
	}

	textCh := make(chan textResult, 1)
	semCh := make(chan semanticResult, 1)

	go func() {
		matches, err := s.search.TextSearchVideos(ctx, userID, query, fetchLimit, source)
		textCh <- textResult{matches, err}
	}()

	go func() {
		embedding, err := s.embedder.Embed(ctx, query)
		if err != nil {
			semCh <- semanticResult{nil, err}
			return
		}
		matches, err := s.search.SearchVideos(ctx, userID, embedding, s.embedder.Model(), s.searchCfg.DefaultThreshold, fetchLimit, source)
		semCh <- semanticResult{matches, err}
	}()

	textRes := <-textCh
	semRes := <-semCh

	if textRes.err != nil && semRes.err != nil {
		return nil, nil, fmt.Errorf("both searches failed: text=%w, semantic=%v", textRes.err, semRes.err)
	}

	var warnings []string
	if semRes.err != nil {
		s.log.Warn("semantic search unavailable", "error", semRes.err)
		warnings = append(warnings, "Semantic search temporarily unavailable. Results from keyword search only.")
	}
	if textRes.err != nil {
		s.log.Warn("text search failed", "error", textRes.err)
		warnings = append(warnings, "Keyword search failed. Results from semantic search only.")
	}

	// RRF merge
	const K = 60
	type entry struct {
		HybridMatch
		hasText     bool
		hasSemantic bool
	}
	merged := make(map[uuid.UUID]*entry)

	if textRes.err == nil {
		for rank, m := range textRes.matches {
			e, ok := merged[m.ID]
			if !ok {
				e = &entry{HybridMatch: HybridMatch{
					ID: m.ID, YouTubeID: m.YouTubeID,
					Source: m.Source, SourceURL: m.SourceURL, Title: m.Title,
					Channel: m.Channel, Summary: m.Summary, Metadata: m.Metadata,
					CreatedAt: m.CreatedAt,
				}}
				merged[m.ID] = e
			}
			e.Score += 1.0 / float64(K+rank+1)
			e.hasText = true
		}
	}

	if semRes.err == nil {
		for rank, m := range semRes.matches {
			e, ok := merged[m.ID]
			if !ok {
				e = &entry{HybridMatch: HybridMatch{
					ID: m.ID, YouTubeID: m.YouTubeID,
					Source: m.Source, SourceURL: m.SourceURL, Title: m.Title,
					Channel: m.Channel, Summary: m.Summary, Metadata: m.Metadata,
					CreatedAt: m.CreatedAt,
				}}
				merged[m.ID] = e
			}
			e.Score += 1.0 / float64(K+rank+1)
			e.hasSemantic = true
		}
	}

	results := make([]HybridMatch, 0, len(merged))
	for _, e := range merged {
		switch {
		case e.hasText && e.hasSemantic:
			e.MatchType = "both"
		case e.hasText:
			e.MatchType = "keyword"
		default:
			e.MatchType = "semantic"
		}
		results = append(results, e.HybridMatch)
	}

	sort.Slice(results, func(i, j int) bool {
		return results[i].Score > results[j].Score
	})

	// Drop results below the configured ratio of the top score
	if len(results) > 0 {
		cutoff := results[0].Score * s.searchCfg.ScoreCutoffRatio
		for i, r := range results {
			if r.Score < cutoff {
				results = results[:i]
				break
			}
		}
	}

	if len(results) > limit {
		results = results[:limit]
	}
	if results == nil {
		results = []HybridMatch{}
	}

	return results, warnings, nil
}

// ListRecent returns recent completed videos with optional filters.
func (s *Service) ListRecent(ctx context.Context, userID int, filters storage.ListFilters, limit, offset int) ([]storage.Video, int, error) {
	if limit == 0 {
		limit = 20
	}
	return s.db.ListRecent(ctx, userID, filters, limit, offset)
}

// ListedVideo is a row as a list shows it: the row, plus what a feed needs of
// its own summary without fetching each one. InShort and ChapterCount are set
// for a structured summary only; a prose row has its text in Summary.
type ListedVideo struct {
	storage.Video
	InShort      string `json:"in_short,omitempty"`
	ChapterCount int    `json:"chapter_count,omitempty"`
	ReadMinutes  int    `json:"read_minutes,omitempty"`
}

// ListRecentRows is ListRecent with each row's teaser fields, for the feeds
// of the web UI and MCP list_recent. It costs one more query per page, not
// one per row.
func (s *Service) ListRecentRows(ctx context.Context, userID int, filters storage.ListFilters, limit, offset int) ([]ListedVideo, int, error) {
	videos, total, err := s.ListRecent(ctx, userID, filters, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	ids := make([]uuid.UUID, len(videos))
	for i, v := range videos {
		ids[i] = v.ID
	}
	own, err := s.db.ListOwnSummaries(ctx, userID, ids)
	if err != nil {
		return nil, 0, err
	}
	rows := make([]ListedVideo, len(videos))
	for i, v := range videos {
		rows[i] = listedVideo(v, own)
	}
	return rows, total, nil
}

// listedVideo derives the teaser fields of one row. Without a stored depth
// that matches the row, the read time comes from the summary column.
func listedVideo(v storage.Video, own map[uuid.UUID]storage.OwnSummary) ListedVideo {
	row := ListedVideo{Video: v}
	if v.Summary == "" {
		return row
	}
	stored, ok := own[v.ID]
	if !ok {
		row.ReadMinutes = summary.ReadMinutes(summary.WordCount(v.Summary))
		return row
	}
	row.ReadMinutes = summary.ReadMinutes(stored.WordCount)
	var st summary.Structured
	if len(stored.Content) > 0 && json.Unmarshal(stored.Content, &st) == nil {
		row.InShort = st.InShort
		row.ChapterCount = len(st.Chapters)
	}
	return row
}

// ListVideoFacets returns the library's navigable dimensions — channels and
// LLM topics with counts. An empty source covers both kinds.
func (s *Service) ListVideoFacets(ctx context.Context, userID int, source string) (*storage.VideoFacets, error) {
	return s.db.ListVideoFacets(ctx, userID, source)
}

// GetVideo returns a single video by ID.
func (s *Service) GetVideo(ctx context.Context, userID int, id uuid.UUID) (*storage.Video, error) {
	return s.db.GetVideo(ctx, userID, id)
}

// Stats returns aggregate statistics. An empty source covers both kinds.
func (s *Service) Stats(ctx context.Context, userID int, source string) (*storage.VideoStats, error) {
	return s.db.GetStats(ctx, userID, source)
}
