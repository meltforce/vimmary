package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
	"github.com/meltforce/vimmary/internal/summary"
)

// A summary exists at up to three depths. Clients name them short, medium and
// long; the stored key of long is "deep" (videos.detail_level, user_prompts),
// which the API keeps accepting.
const (
	DepthShort  = "short"
	DepthMedium = "medium"
	DepthLong   = "long"
)

// ErrInvalidDepth reports a depth name that is none of the three.
var ErrInvalidDepth = errors.New("invalid summary depth")

// ErrNoTranscript reports a row that cannot be summarized because nothing has
// been transcribed for it yet.
var ErrNoTranscript = errors.New("no transcript available")

// LevelForDepth maps a depth name, or the stored key itself, onto the stored
// key.
func LevelForDepth(depth string) (string, bool) {
	switch depth {
	case DepthShort:
		return summary.LevelShort, true
	case DepthMedium:
		return summary.LevelMedium, true
	case DepthLong, summary.LevelDeep:
		return summary.LevelDeep, true
	}
	return depth, false
}

// DepthName is the name clients see for a stored key.
func DepthName(level string) string {
	if level == summary.LevelDeep {
		return DepthLong
	}
	return level
}

// SummaryView is one summary as the reading view, the REST API and the MCP
// tools get it. Format is "structured" when the fields below it are filled,
// and "prose" for a summary written before the structured format or by a
// custom prompt that still asks for the older one; then only Text carries it.
type SummaryView struct {
	Depth  string `json:"depth"`
	Format string `json:"format"`

	InShort     string             `json:"in_short,omitempty"`
	KeyPoints   []summary.KeyPoint `json:"key_points,omitempty"`
	Chapters    []summary.Chapter  `json:"chapters,omitempty"`
	ActionItems []string           `json:"action_items,omitempty"`
	// What a conversation adds; empty for a video.
	People        []summary.Person       `json:"people,omitempty"`
	Disagreements []summary.Disagreement `json:"disagreements,omitempty"`
	References    []summary.Reference    `json:"references,omitempty"`

	// Text is the whole summary as markdown, for both formats.
	Text        string `json:"text"`
	WordCount   int    `json:"word_count"`
	ReadMinutes int    `json:"read_minutes"`

	Language     string    `json:"language,omitempty"`
	Provider     string    `json:"provider,omitempty"`
	Model        string    `json:"model,omitempty"`
	InputTokens  int       `json:"input_tokens,omitempty"`
	OutputTokens int       `json:"output_tokens,omitempty"`
	GeneratedAt  time.Time `json:"generated_at"`
}

// Depth states.
const (
	DepthStored     = "stored"
	DepthMissing    = "missing"
	DepthGenerating = "generating"
	DepthFailed     = "failed"
)

// DepthState says whether one depth has been written, is being written, or
// failed on the last attempt.
type DepthState struct {
	Depth string `json:"depth"`
	State string `json:"state"`
	// Error is the last attempt's failure, verbatim, in state "failed".
	Error string `json:"error,omitempty"`
	// StartedAt is when the running generation began.
	StartedAt   *time.Time `json:"started_at,omitempty"`
	ReadMinutes int        `json:"read_minutes,omitempty"`
}

// VideoDetail is a row with its summary depths: which exist, and the one the
// row itself carries (videos.detail_level) laid out for reading.
type VideoDetail struct {
	*storage.Video
	// Depth names the summary in Summary and in the row's own summary column.
	Depth  string       `json:"depth"`
	Depths []DepthState `json:"depths"`
	// Structured is nil while the row has no summary.
	Structured *SummaryView `json:"structured,omitempty"`
	// Related are up to three other rows of the library that share a topic.
	Related []storage.RelatedVideo `json:"related,omitempty"`
}

// relatedLimit is how many related rows a reading view shows.
const relatedLimit = 3

// depthJob is one running or failed generation of a secondary depth.
type depthJob struct {
	startedAt time.Time
	running   bool
	err       error
}

// depthJobs tracks generations started by the length control. They live in
// memory: a restart forgets a running one, the depth reads as missing again
// and the next pick starts it afresh, which a stored state would have to be
// cleaned up to allow.
type depthJobs struct {
	mu   sync.Mutex
	jobs map[string]*depthJob
}

func depthJobKey(v *storage.Video, level string) string {
	return v.Source + "\x00" + v.ExternalID + "\x00" + level
}

func (d *depthJobs) get(key string) (depthJob, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	job, ok := d.jobs[key]
	if !ok {
		return depthJob{}, false
	}
	return *job, true
}

// start registers a running job and reports false when one is running already.
func (d *depthJobs) start(key string) (depthJob, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if job, ok := d.jobs[key]; ok && job.running {
		return *job, false
	}
	if d.jobs == nil {
		d.jobs = make(map[string]*depthJob)
	}
	job := &depthJob{startedAt: time.Now(), running: true}
	d.jobs[key] = job
	return *job, true
}

// finish records the outcome: a success is forgotten (the stored row speaks
// for it), a failure stays until the depth is picked again.
func (d *depthJobs) finish(key string, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if err == nil {
		delete(d.jobs, key)
		return
	}
	if job, ok := d.jobs[key]; ok {
		job.running = false
		job.err = err
	}
}

// viewOf lays a stored summary out for clients.
func viewOf(s storage.StoredSummary) *SummaryView {
	v := &SummaryView{
		Depth:        DepthName(s.Level),
		Format:       "prose",
		Text:         s.Text,
		WordCount:    s.WordCount,
		ReadMinutes:  summary.ReadMinutes(s.WordCount),
		Language:     s.Language,
		Provider:     s.Provider,
		Model:        s.Model,
		InputTokens:  s.InputTokens,
		OutputTokens: s.OutputTokens,
		GeneratedAt:  s.CreatedAt,
	}
	if len(s.Content) == 0 {
		return v
	}
	var st summary.Structured
	if err := json.Unmarshal(s.Content, &st); err != nil || st.InShort == "" {
		return v
	}
	v.Format = "structured"
	v.InShort = st.InShort
	v.KeyPoints = st.KeyPoints
	v.Chapters = st.Chapters
	v.ActionItems = st.ActionItems
	v.People = st.People
	v.Disagreements = st.Disagreements
	v.References = st.References
	return v
}

// proseViewOf is the row's own summary as a view, for a row whose depth table
// has no entry that matches it: one summarized before the table existed, or
// rewritten since by an image that does not know the table.
func proseViewOf(v *storage.Video) *SummaryView {
	words := summary.WordCount(v.Summary)
	return &SummaryView{
		Depth:        DepthName(v.DetailLevel),
		Format:       "prose",
		Text:         v.Summary,
		WordCount:    words,
		ReadMinutes:  summary.ReadMinutes(words),
		Language:     v.Language,
		Provider:     v.SummaryProvider,
		Model:        v.SummaryModel,
		InputTokens:  v.SummaryInputTokens,
		OutputTokens: v.SummaryOutputTokens,
		GeneratedAt:  v.UpdatedAt,
	}
}

// summaryViews returns the summaries a row has, by stored key. The row's own
// depth is reconciled with the summary column: the column is what every list,
// feed and search reads, so where the two disagree the column wins.
func summaryViews(v *storage.Video, stored []storage.StoredSummary) map[string]*SummaryView {
	views := make(map[string]*SummaryView, len(stored)+1)
	for _, s := range stored {
		views[s.Level] = viewOf(s)
	}
	if v.Summary == "" {
		return views
	}
	own, ok := LevelForDepth(v.DetailLevel)
	if !ok {
		own = summary.LevelMedium
	}
	if cur, ok := views[own]; !ok || cur.Text != v.Summary {
		view := proseViewOf(v)
		view.Depth = DepthName(own)
		views[own] = view
	}
	return views
}

// VideoDetail returns a row of this user with its summary depths.
func (s *Service) VideoDetail(ctx context.Context, userID int, id uuid.UUID) (*VideoDetail, error) {
	video, err := s.db.GetVideo(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	stored, err := s.db.ListSummaries(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	views := summaryViews(video, stored)

	own, ok := LevelForDepth(video.DetailLevel)
	if !ok {
		own = summary.LevelMedium
	}
	detail := &VideoDetail{
		Video:      video,
		Depth:      DepthName(own),
		Structured: views[own],
	}
	for _, level := range summary.Levels {
		detail.Depths = append(detail.Depths, s.depthState(video, level, views[level]))
	}
	if video.Status == "completed" {
		// A convenience of the reading view; its failure costs the list, not
		// the summary.
		related, err := s.db.ListRelated(ctx, userID, id, relatedLimit)
		if err != nil {
			s.log.Warn("related rows unavailable", "video_id", id, "error", err)
		}
		detail.Related = related
	}
	return detail, nil
}

// MarkRead records that the user opened a summary in the reading view. MCP
// has no counterpart on purpose: get_video is an agent looking something up,
// and clearing the unread mark there would hide summaries from the person
// who has not seen them.
func (s *Service) MarkRead(ctx context.Context, userID int, id uuid.UUID) error {
	return s.db.MarkVideoRead(ctx, userID, id)
}

func (s *Service) depthState(video *storage.Video, level string, view *SummaryView) DepthState {
	state := DepthState{Depth: DepthName(level), State: DepthMissing}
	if view != nil {
		state.State = DepthStored
		state.ReadMinutes = view.ReadMinutes
		return state
	}
	if job, ok := s.depthJobs.get(depthJobKey(video, level)); ok {
		if job.running {
			started := job.startedAt
			state.State = DepthGenerating
			state.StartedAt = &started
		} else if job.err != nil {
			state.State = DepthFailed
			state.Error = job.err.Error()
		}
	}
	return state
}

// SummaryAtDepth returns one stored depth of a row, or storage.ErrNotFound
// when that depth has not been written.
func (s *Service) SummaryAtDepth(ctx context.Context, userID int, id uuid.UUID, depth string) (*SummaryView, error) {
	_, view, err := s.summaryAtDepth(ctx, userID, id, depth)
	return view, err
}

// summaryAtDepth is SummaryAtDepth with the row it belongs to.
func (s *Service) summaryAtDepth(ctx context.Context, userID int, id uuid.UUID, depth string) (*storage.Video, *SummaryView, error) {
	level, ok := LevelForDepth(depth)
	if !ok {
		return nil, nil, fmt.Errorf("%w: %q (short, medium or long)", ErrInvalidDepth, depth)
	}
	video, err := s.db.GetVideo(ctx, userID, id)
	if err != nil {
		return nil, nil, err
	}
	stored, err := s.db.ListSummaries(ctx, userID, id)
	if err != nil {
		return nil, nil, err
	}
	view, ok := summaryViews(video, stored)[level]
	if !ok {
		return nil, nil, storage.ErrNotFound
	}
	return video, view, nil
}

// EnsureSummary is the length control: it reports a depth that is stored, and
// starts writing one that is not. A stored depth is never written again here
// — only Resummarize does that — so picking it costs no model call. The
// generation runs in the background; its state is in the answer and in every
// later VideoDetail.
func (s *Service) EnsureSummary(ctx context.Context, userID int, id uuid.UUID, depth string) (DepthState, error) {
	level, ok := LevelForDepth(depth)
	if !ok {
		return DepthState{}, fmt.Errorf("%w: %q (short, medium or long)", ErrInvalidDepth, depth)
	}
	video, err := s.db.GetVideo(ctx, userID, id)
	if err != nil {
		return DepthState{}, err
	}
	stored, err := s.db.ListSummaries(ctx, userID, id)
	if err != nil {
		return DepthState{}, err
	}
	if view := summaryViews(video, stored)[level]; view != nil {
		return s.depthState(video, level, view), nil
	}
	if video.Transcript == "" {
		return DepthState{}, ErrNoTranscript
	}

	key := depthJobKey(video, level)
	if _, started := s.depthJobs.start(key); started {
		go func() {
			// Detached from the request: the reader may close the page and
			// find the depth stored on the next visit.
			bg := context.Background()
			// A job that finished between this request's look at the stored
			// depths and its start has already written the depth; writing it
			// again would be a second model call for nothing.
			if _, err := s.db.GetSummary(bg, userID, id, level); err == nil {
				s.depthJobs.finish(key, nil)
				return
			}
			_, err := s.summarizeAndStore(bg, summarizeRequest{
				userID:     userID,
				video:      video,
				transcript: video.Transcript,
				title:      video.Title,
				language:   video.Language,
				level:      level,
				secondary:  true,
			})
			if err != nil {
				s.log.Error("summary depth generation failed", "video_id", id, "level", level, "error", err)
			} else {
				s.log.Info("summary depth generated", "video_id", id, "source", video.Source, "level", level)
			}
			s.depthJobs.finish(key, err)
		}()
	}
	return s.depthState(video, level, nil), nil
}
