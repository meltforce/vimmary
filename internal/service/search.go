package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

// ErrInvalidQuery reports a search or list parameter that is none of the
// values it may take.
var ErrInvalidQuery = errors.New("invalid query parameter")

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
	results, warnings, err := s.rank(ctx, userID, query, limit, source)
	if err != nil {
		return nil, nil, err
	}
	if len(results) > limit {
		results = results[:limit]
	}
	return results, warnings, nil
}

// rank returns every row the two searches found, fused and ordered, down to
// the score cutoff. limit only sizes how deep each search looks; the caller
// cuts the list.
func (s *Service) rank(ctx context.Context, userID int, query string, limit int, source string) ([]HybridMatch, []string, error) {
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

	return results, warnings, nil
}

// Orders of a search.
const (
	SortRelevance = "relevance"
	SortNewest    = "newest"
)

// maxPassagesPerItem caps how many passages one result may carry.
const maxPassagesPerItem = 50

// SearchOptions narrow and shape a search. The zero value is the search as
// it always was: both sources, by relevance, no passages.
type SearchOptions struct {
	Limit  int
	Offset int
	// Source is "youtube", "podcast" or empty for both.
	Source string
	// Passages is how many passages each result carries. 0 skips the
	// passages, the term statistics and everything else that reads the
	// rows' text.
	Passages int
	// Where narrows passages, and with them the results, to the summary
	// or the transcript. A result found by meaning alone has no passage
	// of either and appears only under "all".
	Where string
	// Sort is "relevance" (default) or "newest".
	Sort string
	// Channel keeps the results of one channel, matched verbatim.
	Channel string
}

// SearchItem is one result. Without passages it is the HybridMatch it always
// was; with them it also carries what a result row shows.
type SearchItem struct {
	HybridMatch
	ThumbnailURL    string     `json:"thumbnail_url,omitempty"`
	DurationSeconds int        `json:"duration_seconds,omitempty"`
	ReadAt          *time.Time `json:"read_at,omitempty"`
	// MatchedIn says where the term stands in this row: "summary+transcript",
	// "summary", "transcript", or "none" for a row found by meaning or by
	// its title, channel or a topic.
	MatchedIn string `json:"matched_in,omitempty"`
	// PassageCount is every passage of the row; Passages holds the first.
	PassageCount int       `json:"passage_count"`
	Passages     []Passage `json:"passages,omitempty"`
}

// SearchAnswer is a page of results with the figures above them.
type SearchAnswer struct {
	// Count is the results in this answer.
	Count   int          `json:"count"`
	Results []SearchItem `json:"results"`
	// Warnings name a search that failed while the other answered.
	Warnings []string `json:"warnings,omitempty"`
	// TotalItems is every row the query found under the given source and
	// channel; ByKeyword of them contain the query in title, channel,
	// topics, summary or transcript, ByMeaning were found by meaning alone.
	TotalItems int `json:"total_items"`
	ByKeyword  int `json:"by_keyword"`
	ByMeaning  int `json:"by_meaning"`
	// HasMore says another page follows this one.
	HasMore bool `json:"has_more"`
	// Channels are the channels of all found rows with their counts,
	// before the channel filter: the choices of that filter.
	Channels []storage.ChannelCount `json:"channels"`
	// PassagesTotal is how often the query stands in the summaries and
	// transcripts of all found rows. It counts occurrences, so it can be
	// a little above the sum of the rows' passage counts, where two
	// occurrences close together make one passage. Only with passages.
	PassagesTotal int `json:"passages_total"`
	// Term is where the query stands in the whole library. Only with
	// passages.
	Term *storage.TermStats `json:"term,omitempty"`
}

// SearchDetailed is Search with paging, an order, a channel filter and, on
// request, the passages of each result and the query's statistics.
//
// The ranking is Search's. Passages are cut for the rows of the returned
// page only: a transcript is long, and reading every candidate's would cost
// far more than the page is worth.
func (s *Service) SearchDetailed(ctx context.Context, userID int, query string, opts SearchOptions) (*SearchAnswer, error) {
	where, err := parseWhere(opts.Where)
	if err != nil {
		return nil, err
	}
	switch opts.Sort {
	case "", SortRelevance, SortNewest:
	default:
		return nil, fmt.Errorf("%w: sort %q (relevance or newest)", ErrInvalidQuery, opts.Sort)
	}
	limit := opts.Limit
	if limit <= 0 {
		limit = s.searchCfg.DefaultLimit
	}
	if limit <= 0 {
		limit = 10
	}
	offset := max(0, opts.Offset)
	passages := min(max(0, opts.Passages), maxPassagesPerItem)

	// A fixed depth for the usual pages, so the figures above the results
	// do not change from one page to the next.
	ranked, warnings, err := s.rank(ctx, userID, query, max(offset+limit, 50), opts.Source)
	if err != nil {
		return nil, err
	}

	answer := &SearchAnswer{Results: []SearchItem{}, Warnings: warnings, Channels: []storage.ChannelCount{}}

	byChannel := map[string]int{}
	for _, r := range ranked {
		if r.Channel != "" {
			byChannel[r.Channel]++
		}
	}
	for channel, count := range byChannel {
		answer.Channels = append(answer.Channels, storage.ChannelCount{Channel: channel, Count: count})
	}
	sort.Slice(answer.Channels, func(i, j int) bool {
		a, b := answer.Channels[i], answer.Channels[j]
		if a.Count != b.Count {
			return a.Count > b.Count
		}
		return a.Channel < b.Channel
	})

	if opts.Channel != "" {
		kept := ranked[:0:0]
		for _, r := range ranked {
			if r.Channel == opts.Channel {
				kept = append(kept, r)
			}
		}
		ranked = kept
	}
	if opts.Sort == SortNewest {
		sort.SliceStable(ranked, func(i, j int) bool { return ranked[i].CreatedAt.After(ranked[j].CreatedAt) })
	}

	answer.TotalItems = len(ranked)
	for _, r := range ranked {
		if r.MatchType == "semantic" {
			answer.ByMeaning++
		} else {
			answer.ByKeyword++
		}
	}

	if passages == 0 {
		// The search as it always was, a page of it.
		if offset < len(ranked) {
			end := min(len(ranked), offset+limit)
			for _, r := range ranked[offset:end] {
				answer.Results = append(answer.Results, SearchItem{HybridMatch: r})
			}
			answer.HasMore = end < len(ranked)
		}
		answer.Count = len(answer.Results)
		return answer, nil
	}

	// Walk the ranked rows in batches, cutting passages, until the page is
	// full. Under "summary" or "transcript" a row without a passage of that
	// kind is not a result, so the page can need more rows than it holds.
	skipped := 0
	next := 0
	for next < len(ranked) && len(answer.Results) < limit+1 {
		batch := ranked[next:min(len(ranked), next+max(limit, 10))]
		next += len(batch)
		ids := make([]uuid.UUID, len(batch))
		for i, r := range batch {
			ids[i] = r.ID
		}
		contents, err := s.search.ListSearchContent(ctx, userID, ids)
		if err != nil {
			return nil, fmt.Errorf("load search content: %w", err)
		}
		byID := make(map[uuid.UUID]storage.SearchContent, len(contents))
		for _, c := range contents {
			byID[c.ID] = c
		}
		for _, r := range batch {
			c, ok := byID[r.ID]
			if !ok {
				continue // deleted between the search and this read
			}
			found := extractPassages(c, query, where, passages)
			if where != WhereAll && found.Total == 0 {
				continue
			}
			if skipped < offset {
				skipped++
				continue
			}
			if len(answer.Results) == limit {
				answer.HasMore = true
				break
			}
			answer.Results = append(answer.Results, SearchItem{
				HybridMatch:     r,
				ThumbnailURL:    c.ThumbnailURL,
				DurationSeconds: c.DurationSeconds,
				ReadAt:          c.ReadAt,
				MatchedIn:       found.MatchedIn,
				PassageCount:    found.Total,
				Passages:        found.Passages,
			})
		}
		if answer.HasMore {
			break
		}
	}
	answer.Count = len(answer.Results)

	term := strings.TrimSpace(query)
	allIDs := make([]uuid.UUID, len(ranked))
	for i, r := range ranked {
		allIDs[i] = r.ID
	}
	// The figures are a convenience of the page; their failure costs them,
	// not the results.
	if total, err := s.search.CountTermOccurrences(ctx, userID, term, allIDs); err != nil {
		s.log.Warn("passage count unavailable", "error", err)
	} else {
		answer.PassagesTotal = total
	}
	if stats, err := s.search.GetTermStats(ctx, userID, term, opts.Source); err != nil {
		s.log.Warn("term statistics unavailable", "error", err)
	} else {
		answer.Term = stats
	}
	return answer, nil
}

// VideoPassages returns the passages of one row for a query: what a result
// holds back behind "N more passages".
func (s *Service) VideoPassages(ctx context.Context, userID int, id uuid.UUID, query, where string, limit int) (*ItemPassages, error) {
	where, err := parseWhere(where)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(query) == "" {
		return nil, fmt.Errorf("%w: q is required", ErrInvalidQuery)
	}
	contents, err := s.search.ListSearchContent(ctx, userID, []uuid.UUID{id})
	if err != nil {
		return nil, fmt.Errorf("load search content: %w", err)
	}
	if len(contents) == 0 {
		return nil, storage.ErrNotFound
	}
	if limit <= 0 || limit > 500 {
		limit = 500
	}
	found := extractPassages(contents[0], query, where, limit)
	return &found, nil
}

// Presets of the "added" filter of a list.
const (
	AddedWeek  = "week"
	AddedMonth = "month"
	AddedYear  = "year"
)

// ListWindow turns the date parameters of a list into bounds on created_at.
// added is a preset counted back from now (the last 7, 30 or 365 days);
// from and to are dates (2026-11-01) or RFC 3339 times, from inclusive, to
// exclusive, with a bare to date meaning through the end of that day. A
// preset and an explicit from do not combine.
func ListWindow(added, from, to string, now time.Time) (*time.Time, *time.Time, error) {
	var lower, upper *time.Time
	switch added {
	case "", "any":
	case AddedWeek, AddedMonth, AddedYear:
		days := map[string]int{AddedWeek: 7, AddedMonth: 30, AddedYear: 365}[added]
		t := now.AddDate(0, 0, -days)
		lower = &t
	default:
		return nil, nil, fmt.Errorf("%w: added %q (week, month or year)", ErrInvalidQuery, added)
	}
	parse := func(name, value string, endOfDay bool) (*time.Time, error) {
		if value == "" {
			return nil, nil
		}
		if t, err := time.Parse(time.RFC3339, value); err == nil {
			return &t, nil
		}
		t, err := time.ParseInLocation("2006-01-02", value, now.Location())
		if err != nil {
			return nil, fmt.Errorf("%w: %s %q (a date like 2026-11-01 or an RFC 3339 time)", ErrInvalidQuery, name, value)
		}
		if endOfDay {
			t = t.AddDate(0, 0, 1)
		}
		return &t, nil
	}
	f, err := parse("from", from, false)
	if err != nil {
		return nil, nil, err
	}
	if f != nil {
		if lower != nil {
			return nil, nil, fmt.Errorf("%w: added and from exclude each other", ErrInvalidQuery)
		}
		lower = f
	}
	if upper, err = parse("to", to, true); err != nil {
		return nil, nil, err
	}
	return lower, upper, nil
}

// ReadFilter reads the read-state parameter of a list: "unread", "read", or
// empty or "all" for both.
func ReadFilter(value string) (string, error) {
	switch value {
	case "", "all":
		return "", nil
	case storage.ReadUnread, storage.ReadRead:
		return value, nil
	}
	return "", fmt.Errorf("%w: read %q (all, unread or read)", ErrInvalidQuery, value)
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
