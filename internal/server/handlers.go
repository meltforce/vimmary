package server

import (
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/meltforce/meltkit/pkg/middleware"
	"github.com/meltforce/vimmary/internal/karakeep"
	"github.com/meltforce/vimmary/internal/service"
	"github.com/meltforce/vimmary/internal/storage"
)

// sourceParam resolves the `source` query parameter. An empty value takes the
// given default; "all" means no filter and yields an empty string.
func sourceParam(value, fallback string) string {
	switch value {
	case "":
		return fallback
	case "all":
		return ""
	case storage.SourceYouTube, storage.SourcePodcast:
		return value
	default:
		return fallback
	}
}

func mustUserID(w http.ResponseWriter, r *http.Request) (int, bool) {
	uid, ok := middleware.UserIDFromContext(r)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "no authenticated user"})
		return 0, false
	}
	return uid, true
}

func (s *Server) handleListVideos(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	q := r.URL.Query()
	filters := storage.ListFilters{
		Channel:      q.Get("channel"),
		ChannelExact: q.Get("channel_exact"),
		Language:     q.Get("language"),
		Topic:        q.Get("topic"),
		Status:       q.Get("status"),
		YouTubeID:    q.Get("youtube_id"),
		// The source default is youtube, not "everything". That is what keeps
		// the videos page, MCP list_recent and every older client video-only
		// once podcast rows exist. "all" opts out.
		Source: sourceParam(q.Get("source"), storage.SourceYouTube),
	}
	var err error
	if filters.Read, err = service.ReadFilter(q.Get("read")); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if filters.AddedFrom, filters.AddedTo, err = service.ListWindow(q.Get("added"), q.Get("from"), q.Get("to"), time.Now()); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))

	videos, total, err := s.svc.ListRecentRows(r.Context(), uid, filters, limit, offset)
	if err != nil {
		s.log.Error("list failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "list failed"})
		return
	}

	if videos == nil {
		videos = []service.ListedVideo{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"total":  total,
		"count":  len(videos),
		"videos": videos,
	})
}

// handleVideoFacets serves the filter controls above the library list: the
// channels and LLM topics of completed rows, with counts.
func (s *Server) handleVideoFacets(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	source := sourceParam(r.URL.Query().Get("source"), storage.SourceYouTube)
	facets, err := s.svc.ListVideoFacets(r.Context(), uid, source)
	if err != nil {
		s.log.Error("list facets failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "list facets failed"})
		return
	}
	writeJSON(w, http.StatusOK, facets)
}

// handleConsolidateTopics runs the LLM-backed topic merge over the caller's
// library. Synchronous: one model call plus one UPDATE per affected row.
func (s *Server) handleConsolidateTopics(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	result, err := s.svc.ConsolidateTopics(r.Context(), uid)
	if err != nil {
		s.log.Error("topic consolidation failed", "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleSubmitVideo(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	var body struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.URL == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "url is required"})
		return
	}

	youtubeID := karakeep.ExtractYouTubeID(body.URL)
	if youtubeID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid YouTube URL"})
		return
	}

	s.svc.ProcessVideoAsync(uid, youtubeID, "")
	writeJSON(w, http.StatusAccepted, map[string]string{"status": "accepted", "youtube_id": youtubeID})
}

func (s *Server) handleGetVideo(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	video, err := s.svc.VideoDetail(r.Context(), uid, id)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
			return
		}
		s.log.Error("get video failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "get video failed"})
		return
	}

	writeJSON(w, http.StatusOK, video)
}

// handleGetSummary serves one stored depth of a summary. 404 means the depth
// has not been written; reading never writes one.
func (s *Server) handleGetSummary(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	view, err := s.svc.SummaryAtDepth(r.Context(), uid, id, chi.URLParam(r, "depth"))
	switch {
	case errors.Is(err, service.ErrInvalidDepth):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.Is(err, storage.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "summary not found"})
	case err != nil:
		s.log.Error("get summary failed", "video_id", id, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "get summary failed"})
	default:
		writeJSON(w, http.StatusOK, view)
	}
}

// handleSummaryPDF serves one stored depth as a PDF download.
func (s *Server) handleSummaryPDF(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	name, data, err := s.svc.SummaryPDF(r.Context(), uid, id, chi.URLParam(r, "depth"))
	switch {
	case errors.Is(err, service.ErrInvalidDepth):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.Is(err, storage.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "summary not found"})
	case err != nil:
		s.log.Error("summary pdf failed", "video_id", id, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "summary pdf failed"})
	default:
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.Header().Set("Cache-Control", "private, no-cache")
		_, _ = w.Write(data)
	}
}

// handleTranscriptMarkdown serves the full transcript as a Markdown file.
// Like the PDF it is REST-only: an MCP client reads the transcript through
// get_video. `?inline=1` serves the same text for the reader to read, without
// the download header.
func (s *Server) handleTranscriptMarkdown(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	name, text, err := s.svc.TranscriptMarkdown(r.Context(), uid, id)
	switch {
	case errors.Is(err, storage.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "transcript not found"})
	case err != nil:
		s.log.Error("transcript markdown failed", "video_id", id, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "transcript export failed"})
	default:
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		if r.URL.Query().Get("inline") != "1" {
			w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
		}
		w.Header().Set("Content-Length", strconv.Itoa(len(text)))
		w.Header().Set("Cache-Control", "private, no-cache")
		_, _ = w.Write([]byte(text))
	}
}

// handleEnsureSummary is the length control. 200 with state "stored" for a
// depth that exists, 202 with "generating" for one it started or found
// running. It never rewrites a stored depth; resummarize does.
func (s *Server) handleEnsureSummary(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	state, err := s.svc.EnsureSummary(r.Context(), uid, id, chi.URLParam(r, "depth"))
	switch {
	case errors.Is(err, service.ErrInvalidDepth):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.Is(err, storage.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
	case errors.Is(err, service.ErrNoTranscript):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "no transcript to summarize yet"})
	case err != nil:
		s.log.Error("ensure summary failed", "video_id", id, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "starting the summary failed"})
	case state.State == service.DepthStored:
		writeJSON(w, http.StatusOK, state)
	default:
		writeJSON(w, http.StatusAccepted, state)
	}
}

// handleGetVideoSegments serves the timed transcript for the player. The
// service fetches and stores segments on first use, so a miss here is a live
// InnerTube call — 502 signals the transient failure and the client keeps the
// plain transcript.
func (s *Server) handleGetVideoSegments(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	segments, err := s.svc.GetTranscriptSegments(r.Context(), uid, id)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
			return
		}
		s.log.Error("get segments failed", "video_id", id, "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "segments fetch failed"})
		return
	}

	if segments == nil {
		segments = json.RawMessage("[]")
	}
	writeJSON(w, http.StatusOK, map[string]any{
		// "[]" is 2 bytes; anything longer is at least one segment.
		"available": len(segments) > 2,
		"segments":  segments,
	})
}

// handleMarkRead records that the reading view opened a summary. 404 covers
// a row that is not the user's and one that is not finished yet.
func (s *Server) handleMarkRead(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}
	if err := s.svc.MarkRead(r.Context(), uid, id); err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "no finished summary with this ID"})
			return
		}
		s.log.Error("mark read failed", "video_id", id, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "mark read failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "read"})
}

func (s *Server) handleResummarize(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	var body struct {
		Level    string `json:"level"`
		Language string `json:"language"`
		Provider string `json:"provider"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	if body.Level == "" {
		body.Level = "deep"
	}

	if err := s.svc.ResummarizeAsync(uid, id, body.Level, body.Language, body.Provider); err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
			return
		}
		if errors.Is(err, service.ErrInvalidDepth) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		s.log.Error("resummarize failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "resummarize failed"})
		return
	}

	writeJSON(w, http.StatusAccepted, map[string]string{"status": "processing", "level": body.Level})
}

func (s *Server) handleRetryVideo(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	if err := s.svc.RetryVideo(r.Context(), uid, id); err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
			return
		}
		s.log.Error("retry failed", "error", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusAccepted, map[string]string{"status": "retrying"})
}

func (s *Server) handleDeleteVideo(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	if err := s.svc.DeleteVideo(r.Context(), uid, id); err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
			return
		}
		s.log.Error("delete video failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "delete failed"})
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleTranscribeVideo(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}

	if err := s.svc.TranscribeVideo(r.Context(), uid, id); err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
			return
		}
		s.log.Error("transcribe failed", "error", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusAccepted, map[string]string{"status": "transcribing"})
}

func (s *Server) handleTranscribeAll(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	count, err := s.svc.TranscribeAllNoCaptions(r.Context(), uid)
	if err != nil {
		s.log.Error("transcribe all failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "transcribe all failed"})
		return
	}

	writeJSON(w, http.StatusAccepted, map[string]int{"transcribing": count})
}

func (s *Server) handleBackfillMetadata(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	count, err := s.svc.BackfillMetadata(r.Context(), uid)
	if err != nil {
		s.log.Error("backfill metadata failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "backfill metadata failed"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]int{"updated": count})
}

func (s *Server) handleRetryAllFailed(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	count, err := s.svc.RetryAllFailed(r.Context(), uid)
	if err != nil {
		s.log.Error("retry all failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "retry all failed"})
		return
	}

	writeJSON(w, http.StatusAccepted, map[string]int{"retried": count})
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	query := r.URL.Query().Get("q")
	if query == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "q parameter is required"})
		return
	}

	q := r.URL.Query()
	opts := service.SearchOptions{
		// Search defaults to both kinds; the results carry `source` so the
		// caller can tell them apart.
		Source:  sourceParam(q.Get("source"), ""),
		Where:   q.Get("where"),
		Sort:    q.Get("sort"),
		Channel: q.Get("channel_exact"),
	}
	opts.Limit, _ = strconv.Atoi(q.Get("limit"))
	opts.Offset, _ = strconv.Atoi(q.Get("offset"))
	// Without `passages` the answer is the one older clients know, plus
	// counts; with it each result carries its passages.
	opts.Passages, _ = strconv.Atoi(q.Get("passages"))

	answer, err := s.svc.SearchDetailed(r.Context(), uid, query, opts)
	if err != nil {
		if errors.Is(err, service.ErrInvalidQuery) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		s.log.Error("search failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "search failed"})
		return
	}
	writeJSON(w, http.StatusOK, answer)
}

// handleVideoPassages serves every passage of one row for a query: what a
// search result holds back behind "N more passages".
func (s *Server) handleVideoPassages(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid video ID"})
		return
	}
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	found, err := s.svc.VideoPassages(r.Context(), uid, id, q.Get("q"), q.Get("where"), limit)
	switch {
	case errors.Is(err, service.ErrInvalidQuery):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	case errors.Is(err, storage.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "video not found"})
	case err != nil:
		s.log.Error("passages failed", "video_id", id, "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "passages failed"})
	default:
		writeJSON(w, http.StatusOK, map[string]any{
			"matched_in":    found.MatchedIn,
			"passage_count": found.Total,
			"in_summary":    found.InSummary,
			"in_transcript": found.InTranscript,
			"passages":      found.Passages,
		})
	}
}

func (s *Server) handleStats(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	stats, err := s.svc.Stats(r.Context(), uid, sourceParam(r.URL.Query().Get("source"), ""))
	if err != nil {
		s.log.Error("stats failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "stats failed"})
		return
	}

	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) handleGetFeed(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	token, err := s.svc.GetFeedInfo(r.Context(), uid)
	if err != nil {
		s.log.Error("get feed info failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to get feed info"})
		return
	}

	base := "https://" + r.Host + "/feed/atom/" + token
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"urls": map[string]string{
			"videos":   base,
			"podcasts": base + "/podcasts",
			"all":      base + "/all",
		},
	})
}

func (s *Server) handleGetWebhook(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	token, err := s.svc.GetWebhookInfo(r.Context(), uid)
	if err != nil {
		s.log.Error("get webhook info failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to get webhook info"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{
		"token": token,
	})
}

func (s *Server) handleGetKarakeepStatus(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	hasKey, err := s.svc.HasKarakeepAPIKey(r.Context(), uid)
	if err != nil {
		s.log.Error("get karakeep status failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to get status"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"configured": hasKey,
		"base_url":   s.svc.KarakeepBaseURL(),
	})
}

func (s *Server) handleImportKarakeep(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	result, err := s.svc.ImportKarakeepBookmarks(r.Context(), uid)
	if err != nil {
		s.log.Error("karakeep import failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusAccepted, result)
}

func (s *Server) handleSetKarakeepKey(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	var body struct {
		APIKey string `json:"api_key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.APIKey == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "api_key is required"})
		return
	}

	if err := s.svc.SetKarakeepAPIKey(r.Context(), uid, body.APIKey); err != nil {
		s.log.Error("set karakeep key failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save key"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "saved"})
}

// mustAdmin resolves the caller and requires that they are admin.
// It answers 404 rather than 403 for a non-admin, so the response does not
// confirm that an admin-only surface exists — the same reasoning as the Atom
// feed token in server.go.
func (s *Server) mustAdmin(w http.ResponseWriter, r *http.Request) (int, bool) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return 0, false
	}
	admin, err := s.svc.IsAdmin(r.Context(), uid)
	if err != nil {
		s.log.Error("admin check failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to check permissions"})
		return 0, false
	}
	if !admin {
		http.NotFound(w, r)
		return 0, false
	}
	return uid, true
}

func (s *Server) handleGetLLMSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.mustAdmin(w, r); !ok {
		return
	}

	settings, err := s.svc.GetLLMSettings(r.Context())
	if err != nil {
		s.log.Error("get llm settings failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to get settings"})
		return
	}

	writeJSON(w, http.StatusOK, settings)
}

// handleSetLLMSettings updates the service-wide LLM configuration. Every field
// is a pointer, because absent and empty mean different things here: absent
// leaves the value alone, empty clears it. The Anthropic key is meant to be
// clearable, which is why this does not reject empty the way the Karakeep
// handler does.
//
// Keys are applied before the provider, so one request can supply a key and
// select the provider it belongs to.
func (s *Server) handleSetLLMSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.mustAdmin(w, r); !ok {
		return
	}

	var body struct {
		MistralAPIKey   *string `json:"mistral_api_key"`
		AnthropicAPIKey *string `json:"anthropic_api_key"`
		Provider        *string `json:"provider"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	if body.MistralAPIKey != nil {
		if err := s.svc.SetLLMKey(r.Context(), "mistral", strings.TrimSpace(*body.MistralAPIKey)); err != nil {
			s.log.Error("set mistral key failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save key"})
			return
		}
	}
	if body.AnthropicAPIKey != nil {
		if err := s.svc.SetLLMKey(r.Context(), "claude", strings.TrimSpace(*body.AnthropicAPIKey)); err != nil {
			s.log.Error("set anthropic key failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save key"})
			return
		}
	}
	if body.Provider != nil {
		if err := s.svc.SetSummaryProvider(r.Context(), strings.TrimSpace(*body.Provider)); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}

	settings, err := s.svc.GetLLMSettings(r.Context())
	if err != nil {
		s.log.Error("get llm settings failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "saved, but failed to read back"})
		return
	}

	writeJSON(w, http.StatusOK, settings)
}

func (s *Server) handleGetPrompts(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	info, err := s.svc.GetSummaryPrompts(r.Context(), uid,
		sourceParam(r.URL.Query().Get("source"), storage.SourceYouTube))
	if err != nil {
		s.log.Error("get prompts failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to get prompts"})
		return
	}

	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleSetPrompt(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	var body struct {
		Source string `json:"source"`
		Level  string `json:"level"`
		Prompt string `json:"prompt"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Level == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "level is required"})
		return
	}
	if body.Source == "" {
		body.Source = r.URL.Query().Get("source")
	}
	body.Source = sourceParam(body.Source, storage.SourceYouTube)

	if err := s.svc.SetSummaryPrompt(r.Context(), uid, body.Source, body.Level, body.Prompt); err != nil {
		s.log.Error("set prompt failed", "error", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "saved"})
}

func (s *Server) handleGetProviders(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	prefProvider, prefModel, _ := s.svc.GetModelPreference(r.Context(), uid)

	writeJSON(w, http.StatusOK, map[string]any{
		"providers":         s.svc.AvailableProviders(r.Context()),
		"default":           s.svc.DefaultProvider(r.Context()),
		"selected_provider": prefProvider,
		"selected_model":    prefModel,
	})
}

func (s *Server) handleListModels(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	allModels := s.svc.ListAllModels(r.Context())
	prefProvider, prefModel, _ := s.svc.GetModelPreference(r.Context(), uid)

	writeJSON(w, http.StatusOK, map[string]any{
		"models":            allModels,
		"selected_provider": prefProvider,
		"selected_model":    prefModel,
	})
}

func (s *Server) handleGetModelPreferences(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	provider, model, err := s.svc.GetModelPreference(r.Context(), uid)
	if err != nil {
		s.log.Error("get model preferences failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to get model preferences"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{
		"provider": provider,
		"model":    model,
	})
}

func (s *Server) handleSetModel(w http.ResponseWriter, r *http.Request) {
	uid, ok := mustUserID(w, r)
	if !ok {
		return
	}

	var body struct {
		Provider string `json:"provider"`
		Model    string `json:"model"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request"})
		return
	}

	if err := s.svc.SetModelPreference(r.Context(), uid, body.Provider, body.Model); err != nil {
		s.log.Error("set model failed", "error", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "saved"})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// handleShareSubmit is the share-sheet entry point: a plain GET whose only
// parameter is the video URL, so an iOS Shortcut, a bookmarklet or a link can
// hand a video to vimmary without composing a JSON body. It sits inside the
// identity group, which means the Tailscale login of the calling device is the
// whole authentication — the webhook token exists to name a specific user on a
// route that has no identity, and this route has one.
//
// A GET with a side effect is a deliberate trade: any page a tailnet user
// visits could queue a summary for them. The cost of that is one queued job,
// against a share target that no other method can provide.
//
// Both outcomes redirect to the list rather than answering JSON, because the
// caller here is a browser tab the user is looking at. The list polls every
// three seconds while the queue moves, so the row appears without a reload.
func (s *Server) handleShareSubmit(w http.ResponseWriter, r *http.Request) {
	uid, ok := middleware.UserIDFromContext(r)
	if !ok {
		http.Redirect(w, r, "/?submit_error=identity", http.StatusSeeOther)
		return
	}

	youtubeID := karakeep.ExtractYouTubeID(r.URL.Query().Get("url"))
	if youtubeID == "" {
		http.Redirect(w, r, "/?submit_error=invalid_url", http.StatusSeeOther)
		return
	}

	// No bookmark ID: nothing is written back to Karakeep for a video that was
	// never bookmarked there (internal/service/process.go:250).
	s.svc.ProcessVideoAsync(uid, youtubeID, "")
	http.Redirect(w, r, "/?submitted="+youtubeID, http.StatusSeeOther)
}
