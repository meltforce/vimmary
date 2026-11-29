package mcp

import (
	"log/slog"

	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"
	mkmcp "github.com/meltforce/meltkit/pkg/mcp"
	"github.com/meltforce/vimmary/internal/service"
)

var (
	UserIDFromContext = mkmcp.UserIDFromContext
	WithUserID        = mkmcp.WithUserID
)

func New(svc *service.Service, version string, log *slog.Logger) *server.MCPServer {
	s := mkmcp.NewServer("vimmary", version, `Vimmary is the user's personal library of YouTube videos and podcast episodes with AI-generated summaries.

It contains summaries and transcripts of YouTube videos the user has watched, bookmarked, or saved, and of podcast episodes from feeds they subscribe to. Use this whenever the user asks about videos or podcasts they have seen or heard, topics from that content, or wants to recall something from it.

ALWAYS use this when the user:
- Asks what they watched, listened to, bookmarked, or saved ("what did I watch about X", "which podcast covered X")
- Wants to find or recall an item ("that video about Docker", "the one from Lex Fridman", "the episode with the linguist")
- Asks about topics covered in their library ("what do I know about self-hosting")
- Wants statistics about their habits ("how many videos", "top channels", "how many podcast hours")
- References YouTube or podcast content in any way

Video summaries are generated when a video is bookmarked in Karakeep; podcast summaries when an episode finishes transcribing in cast2md.

Use search_videos for semantic search across every summary and transcript, of both kinds.
Use get_video to retrieve the full summary and transcript for a specific item. Its "structured" field is the summary laid out (in_short, key_points with timestamps in seconds, chapters); "depths" says which of short, medium and long are stored.
Use get_summary to read another stored depth, or with generate=true to have a missing one written.
Use list_recent to browse recent items — it lists videos unless the source argument says otherwise.
Use resummarize to rewrite a summary at one depth; it replaces what is stored there.
Use stats for aggregate statistics, optionally per source.`)

	h := &handlers{svc: svc, log: log}

	s.AddTools(
		server.ServerTool{Tool: toolSearchVideos, Handler: h.searchVideos},
		server.ServerTool{Tool: toolGetVideo, Handler: h.getVideo},
		server.ServerTool{Tool: toolGetSummary, Handler: h.getSummary},
		server.ServerTool{Tool: toolResummarize, Handler: h.resummarize},
		server.ServerTool{Tool: toolListRecent, Handler: h.listRecent},
		server.ServerTool{Tool: toolStats, Handler: h.stats},
	)

	return s
}

type handlers struct {
	svc *service.Service
	log *slog.Logger
}

var toolSearchVideos = mcp.NewTool("search_videos",
	mcp.WithDescription("Search the user's library of YouTube videos and podcast episodes by topic, keyword, or meaning. Use for questions like 'videos about Docker', 'that talk about productivity', 'which podcast covered AI regulation'."),
	mcp.WithString("query",
		mcp.Required(),
		mcp.Description("Natural language search query."),
	),
	mcp.WithString("source",
		mcp.Description("Restrict to 'youtube' or 'podcast'. Default: both."),
	),
	mcp.WithNumber("limit",
		mcp.Description("Maximum number of results. Default: 10."),
	),
	mcp.WithNumber("offset",
		mcp.Description("Skip this many results, for the next page. Default: 0."),
	),
	mcp.WithNumber("passages",
		mcp.Description("Passages per result, up to 50. Each is the place in the summary (in short, key point, chapter) or the transcript where the query stands, with the second it is at where known; a result found by meaning alone carries its in-short instead. The answer then also has 'term': how often the query is written and said across the library. Default: 0, no passages."),
	),
	mcp.WithString("where",
		mcp.Description("With passages: 'summary' or 'transcript' keeps only results that have the query there. Default: 'all'."),
	),
	mcp.WithString("sort",
		mcp.Description("'relevance' (default) or 'newest'."),
	),
	mcp.WithString("channel",
		mcp.Description("Keep the results of one channel or show (exact name)."),
	),
)

var toolGetVideo = mcp.NewTool("get_video",
	mcp.WithDescription("Get the full summary, transcript, and metadata of a specific video from the user's library. Use after finding a video via search or list to get complete details."),
	mcp.WithString("id",
		mcp.Required(),
		mcp.Description("UUID of the video."),
	),
)

var toolGetSummary = mcp.NewTool("get_summary",
	mcp.WithDescription("Get the summary of a video or episode at one depth: short (in short and key points), medium (adds the chapters) or long (chapters retold in full). Returns the stored summary; a depth that has not been written is reported as missing unless generate is true, which starts writing it in the background."),
	mcp.WithString("id",
		mcp.Required(),
		mcp.Description("UUID of the video."),
	),
	mcp.WithString("depth",
		mcp.Description("'short', 'medium' or 'long'. Default: medium."),
	),
	mcp.WithBoolean("generate",
		mcp.Description("Start writing the depth when it is not stored. The answer then carries state 'generating'; call again without generate to read it once done. Default: false."),
	),
)

var toolResummarize = mcp.NewTool("resummarize",
	mcp.WithDescription("Rewrite the summary of a video at one depth, replacing what is stored there. The rewritten depth becomes the summary lists and search show."),
	mcp.WithString("id",
		mcp.Required(),
		mcp.Description("UUID of the video to resummarize."),
	),
	mcp.WithString("level",
		mcp.Description("Depth: 'short', 'medium' or 'long' ('deep' is accepted for long). Default: long."),
	),
	mcp.WithString("language",
		mcp.Description("Override language for the summary (e.g. 'de', 'en', 'fr'). If omitted, uses the detected transcript language."),
	),
	mcp.WithString("provider",
		mcp.Description("Summarizer provider to use (e.g. 'claude', 'mistral'). If omitted, uses the default provider."),
	),
)

var toolListRecent = mcp.NewTool("list_recent",
	mcp.WithDescription("Browse the user's recently watched or bookmarked YouTube videos. Use for 'what did I watch recently', 'latest videos', 'show me my videos'. Supports filtering by channel, language, or topic."),
	mcp.WithString("channel",
		mcp.Description("Filter by channel name (partial match)."),
	),
	mcp.WithString("language",
		mcp.Description("Filter by language code (e.g. 'en', 'de')."),
	),
	mcp.WithString("topic",
		mcp.Description("Filter by topic tag."),
	),
	mcp.WithString("source",
		mcp.Description("Which kind to list: 'youtube' (default), 'podcast', or 'all'."),
	),
	mcp.WithString("youtube_id",
		mcp.Description("Return only the video with this YouTube ID (e.g. 'dQw4w9WgXcQ')."),
	),
	mcp.WithString("read",
		mcp.Description("'unread' for summaries the user has not opened yet, 'read' for the others. Default: both."),
	),
	mcp.WithString("added",
		mcp.Description("Only items added in the last 'week', 'month' or 'year'."),
	),
	mcp.WithString("from",
		mcp.Description("Only items added on or after this date (2026-11-01) or RFC 3339 time. Not together with 'added'."),
	),
	mcp.WithString("to",
		mcp.Description("Only items added up to and including this date, or before this RFC 3339 time."),
	),
	mcp.WithNumber("limit",
		mcp.Description("Number of results per page. Default: 20."),
	),
	mcp.WithNumber("offset",
		mcp.Description("Pagination offset. Default: 0."),
	),
)

var toolStats = mcp.NewTool("stats",
	mcp.WithDescription("Get statistics about the user's library: total count, breakdown by source, top channels and shows, top topics, daily activity, and the input and output tokens the stored summaries cost. Use for 'how many videos do I have', 'what channels do I watch most', 'my top topics'."),
	mcp.WithString("source",
		mcp.Description("Restrict the counts to 'youtube' or 'podcast'. Default: both."),
	),
)
