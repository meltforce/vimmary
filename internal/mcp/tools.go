package mcp

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/mark3labs/mcp-go/mcp"
	"github.com/meltforce/vimmary/internal/service"
	"github.com/meltforce/vimmary/internal/storage"
)

// normalizeSource resolves the optional `source` argument. "all" means both
// kinds and yields an empty filter.
func normalizeSource(value, fallback string) string {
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

func (h *handlers) searchVideos(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
	query, err := req.RequireString("query")
	if err != nil {
		return mcp.NewToolResultError("query is required"), nil
	}

	opts := service.SearchOptions{
		Limit:    req.GetInt("limit", 0),
		Offset:   req.GetInt("offset", 0),
		Source:   normalizeSource(req.GetString("source", ""), ""),
		Passages: req.GetInt("passages", 0),
		Where:    req.GetString("where", ""),
		Sort:     req.GetString("sort", ""),
		Channel:  req.GetString("channel", ""),
	}

	userID := UserIDFromContext(ctx)
	result, err := h.svc.SearchDetailed(ctx, userID, query, opts)
	if err != nil {
		if errors.Is(err, service.ErrInvalidQuery) {
			return mcp.NewToolResultError(err.Error()), nil
		}
		h.log.Error("search failed", "error", err)
		return mcp.NewToolResultError(fmt.Sprintf("search failed: %v", err)), nil
	}

	resp, err := mcp.NewToolResultJSON(result)
	if err != nil {
		return mcp.NewToolResultError("serialization failed"), nil
	}
	return resp, nil
}

func (h *handlers) getVideo(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
	idStr, err := req.RequireString("id")
	if err != nil {
		return mcp.NewToolResultError("id is required"), nil
	}
	id, err := uuid.Parse(idStr)
	if err != nil {
		return mcp.NewToolResultError("invalid video ID"), nil
	}

	userID := UserIDFromContext(ctx)
	video, err := h.svc.VideoDetail(ctx, userID, id)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			return mcp.NewToolResultError("video not found"), nil
		}
		h.log.Error("get video failed", "error", err)
		return mcp.NewToolResultError(fmt.Sprintf("get video failed: %v", err)), nil
	}

	resp, err := mcp.NewToolResultJSON(video)
	if err != nil {
		return mcp.NewToolResultError("serialization failed"), nil
	}
	return resp, nil
}

// getSummary returns one depth of a summary. With generate it starts writing
// a depth that is missing; it never rewrites a stored one.
func (h *handlers) getSummary(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
	idStr, err := req.RequireString("id")
	if err != nil {
		return mcp.NewToolResultError("id is required"), nil
	}
	id, err := uuid.Parse(idStr)
	if err != nil {
		return mcp.NewToolResultError("invalid video ID"), nil
	}
	depth := req.GetString("depth", service.DepthMedium)
	userID := UserIDFromContext(ctx)

	view, err := h.svc.SummaryAtDepth(ctx, userID, id, depth)
	if err == nil {
		resp, err := mcp.NewToolResultJSON(view)
		if err != nil {
			return mcp.NewToolResultError("serialization failed"), nil
		}
		return resp, nil
	}
	if errors.Is(err, service.ErrInvalidDepth) {
		return mcp.NewToolResultError(err.Error()), nil
	}
	if !errors.Is(err, storage.ErrNotFound) {
		h.log.Error("get summary failed", "error", err)
		return mcp.NewToolResultError(fmt.Sprintf("get summary failed: %v", err)), nil
	}
	if !req.GetBool("generate", false) {
		return mcp.NewToolResultError(fmt.Sprintf(
			"no %s summary is stored for this item (or the item does not exist). Call again with generate=true to write one; get_video lists the stored depths.", depth)), nil
	}

	state, err := h.svc.EnsureSummary(ctx, userID, id, depth)
	if err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			return mcp.NewToolResultError("video not found"), nil
		}
		return mcp.NewToolResultError(fmt.Sprintf("starting the summary failed: %v", err)), nil
	}
	resp, err := mcp.NewToolResultJSON(state)
	if err != nil {
		return mcp.NewToolResultError("serialization failed"), nil
	}
	return resp, nil
}

func (h *handlers) resummarize(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
	idStr, err := req.RequireString("id")
	if err != nil {
		return mcp.NewToolResultError("id is required"), nil
	}
	id, err := uuid.Parse(idStr)
	if err != nil {
		return mcp.NewToolResultError("invalid video ID"), nil
	}

	level := req.GetString("level", "deep")
	language := req.GetString("language", "")
	provider := req.GetString("provider", "")
	userID := UserIDFromContext(ctx)

	if err := h.svc.Resummarize(ctx, userID, id, level, language, provider); err != nil {
		h.log.Error("resummarize failed", "error", err)
		return mcp.NewToolResultError(fmt.Sprintf("resummarize failed: %v", err)), nil
	}

	return mcp.NewToolResultText(fmt.Sprintf("Summary rewritten at the '%s' depth.", level)), nil
}

func (h *handlers) listRecent(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
	filters := storage.ListFilters{
		Channel:   req.GetString("channel", ""),
		Language:  req.GetString("language", ""),
		Topic:     req.GetString("topic", ""),
		YouTubeID: req.GetString("youtube_id", ""),
		// Same default as the REST route: videos unless asked otherwise.
		Source: normalizeSource(req.GetString("source", ""), storage.SourceYouTube),
	}
	var err error
	if filters.Read, err = service.ReadFilter(req.GetString("read", "")); err != nil {
		return mcp.NewToolResultError(err.Error()), nil
	}
	if filters.AddedFrom, filters.AddedTo, err = service.ListWindow(
		req.GetString("added", ""), req.GetString("from", ""), req.GetString("to", ""), time.Now()); err != nil {
		return mcp.NewToolResultError(err.Error()), nil
	}
	limit := req.GetInt("limit", 0)
	offset := req.GetInt("offset", 0)

	userID := UserIDFromContext(ctx)
	videos, total, err := h.svc.ListRecentRows(ctx, userID, filters, limit, offset)
	if err != nil {
		h.log.Error("list recent failed", "error", err)
		return mcp.NewToolResultError(fmt.Sprintf("list failed: %v", err)), nil
	}

	resp, err := mcp.NewToolResultJSON(map[string]any{
		"total":  total,
		"count":  len(videos),
		"videos": videos,
	})
	if err != nil {
		return mcp.NewToolResultError("serialization failed"), nil
	}
	return resp, nil
}

func (h *handlers) stats(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
	userID := UserIDFromContext(ctx)
	stats, err := h.svc.Stats(ctx, userID, normalizeSource(req.GetString("source", ""), ""))
	if err != nil {
		h.log.Error("stats failed", "error", err)
		return mcp.NewToolResultError(fmt.Sprintf("stats failed: %v", err)), nil
	}

	resp, err := mcp.NewToolResultJSON(stats)
	if err != nil {
		return mcp.NewToolResultError("serialization failed"), nil
	}
	return resp, nil
}
