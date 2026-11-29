package storage

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Inbox item states. A row never leaves the table on triage — dismissed and
// queued rows are the dedup memory that keeps the poller from re-inserting a
// video that is still inside the feed's window.
const (
	InboxStateNew       = "new"
	InboxStateQueued    = "queued"
	InboxStateDismissed = "dismissed"
)

// ChannelSubscription is one user's followed YouTube channel.
type ChannelSubscription struct {
	ID           int        `json:"id"`
	UserID       int        `json:"user_id"`
	ChannelID    string     `json:"channel_id"`
	Title        string     `json:"title"`
	ThumbnailURL string     `json:"thumbnail_url,omitempty"`
	Enabled      bool       `json:"enabled"`
	LastPolledAt *time.Time `json:"last_polled_at,omitempty"`
	LastError    string     `json:"last_error,omitempty"`
	// FeedMisses counts the poll cycles in a row that ended in 404 on every
	// attempt; a successful fetch resets it. LastSuccessAt is the last poll
	// that read the feed, where LastPolledAt is the last attempt.
	FeedMisses    int        `json:"feed_misses"`
	LastSuccessAt *time.Time `json:"last_success_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
	// NewCount and LibraryCount are filled by ListChannelSubscriptions only.
	NewCount     int `json:"new_count"`
	LibraryCount int `json:"library_count"`
	// FeedNotFound is set by the service once FeedMisses says the channel is
	// gone rather than unlucky.
	FeedNotFound bool `json:"feed_not_found"`
}

// InboxItem is one video awaiting triage.
type InboxItem struct {
	ID             int        `json:"id"`
	SubscriptionID int        `json:"subscription_id"`
	UserID         int        `json:"user_id"`
	YouTubeID      string     `json:"youtube_id"`
	Title          string     `json:"title"`
	PublishedAt    *time.Time `json:"published_at,omitempty"`
	State          string     `json:"state"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
	// ChannelTitle is joined in by the list query for display.
	ChannelTitle string `json:"channel_title"`
}

const channelSubColumns = `id, user_id, channel_id, title, COALESCE(thumbnail_url, ''), ` +
	`enabled, last_polled_at, COALESCE(last_error, ''), feed_misses, last_success_at, created_at, updated_at`

func scanChannelSubscription(row rowScanner) (*ChannelSubscription, error) {
	var s ChannelSubscription
	err := row.Scan(&s.ID, &s.UserID, &s.ChannelID, &s.Title, &s.ThumbnailURL,
		&s.Enabled, &s.LastPolledAt, &s.LastError, &s.FeedMisses, &s.LastSuccessAt, &s.CreatedAt, &s.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &s, nil
}

// ListChannelSubscriptions returns every channel one user follows, with the
// count of items still awaiting triage and of the channel's rows in the
// library. The library count goes by channel name, which is all a video row
// carries of its channel.
func (db *DB) ListChannelSubscriptions(ctx context.Context, userID int) ([]ChannelSubscription, error) {
	rows, err := db.Pool.Query(ctx, `
		SELECT `+channelSubColumns+`,
			(SELECT COUNT(*) FROM inbox_items i
			 WHERE i.subscription_id = channel_subscriptions.id AND i.state = 'new') AS new_count,
			(SELECT COUNT(*) FROM videos v
			 WHERE v.user_id = channel_subscriptions.user_id AND v.source = 'youtube'
			   AND v.status = 'completed' AND v.channel = channel_subscriptions.title) AS library_count
		FROM channel_subscriptions
		WHERE user_id = $1 ORDER BY title, channel_id`, userID)
	if err != nil {
		return nil, fmt.Errorf("list channel subscriptions: %w", err)
	}
	defer rows.Close()

	var subs []ChannelSubscription
	for rows.Next() {
		var s ChannelSubscription
		err := rows.Scan(&s.ID, &s.UserID, &s.ChannelID, &s.Title, &s.ThumbnailURL,
			&s.Enabled, &s.LastPolledAt, &s.LastError, &s.FeedMisses, &s.LastSuccessAt,
			&s.CreatedAt, &s.UpdatedAt, &s.NewCount, &s.LibraryCount)
		if err != nil {
			return nil, fmt.Errorf("scan channel subscription: %w", err)
		}
		subs = append(subs, s)
	}
	return subs, rows.Err()
}

// ListEnabledChannelSubscriptions returns the enabled subscriptions of every
// user — the poller's work list.
func (db *DB) ListEnabledChannelSubscriptions(ctx context.Context) ([]ChannelSubscription, error) {
	rows, err := db.Pool.Query(ctx,
		`SELECT `+channelSubColumns+` FROM channel_subscriptions
		 WHERE enabled ORDER BY user_id, id`)
	if err != nil {
		return nil, fmt.Errorf("list enabled channel subscriptions: %w", err)
	}
	defer rows.Close()

	var subs []ChannelSubscription
	for rows.Next() {
		s, err := scanChannelSubscription(rows)
		if err != nil {
			return nil, fmt.Errorf("scan channel subscription: %w", err)
		}
		subs = append(subs, *s)
	}
	return subs, rows.Err()
}

func (db *DB) GetChannelSubscription(ctx context.Context, userID, id int) (*ChannelSubscription, error) {
	return scanChannelSubscription(db.Pool.QueryRow(ctx,
		`SELECT `+channelSubColumns+` FROM channel_subscriptions
		 WHERE id = $1 AND user_id = $2`, id, userID))
}

// UpsertChannelSubscription creates or revives a subscription. Re-following a
// channel re-enables it and refreshes title and artwork.
func (db *DB) UpsertChannelSubscription(ctx context.Context, userID int, channelID, title, thumbnailURL string) (*ChannelSubscription, error) {
	row := db.Pool.QueryRow(ctx, `
		INSERT INTO channel_subscriptions (user_id, channel_id, title, thumbnail_url)
		VALUES ($1, $2, $3, NULLIF($4, ''))
		ON CONFLICT (user_id, channel_id) DO UPDATE SET
			title         = EXCLUDED.title,
			thumbnail_url = EXCLUDED.thumbnail_url,
			enabled       = TRUE,
			updated_at    = NOW()
		RETURNING `+channelSubColumns, userID, channelID, title, thumbnailURL)
	sub, err := scanChannelSubscription(row)
	if err != nil {
		return nil, fmt.Errorf("upsert channel subscription: %w", err)
	}
	return sub, nil
}

// UpdateChannelIdentity stores a freshly resolved title and artwork. Unlike
// the upsert it leaves `enabled` alone, so an artwork backfill cannot revive
// a paused subscription.
func (db *DB) UpdateChannelIdentity(ctx context.Context, id int, title, thumbnailURL string) error {
	_, err := db.Pool.Exec(ctx, `
		UPDATE channel_subscriptions
		SET title = CASE WHEN $2 <> '' THEN $2 ELSE title END,
			thumbnail_url = NULLIF($3, ''),
			updated_at = NOW()
		WHERE id = $1`, id, title, thumbnailURL)
	if err != nil {
		return fmt.Errorf("update channel identity: %w", err)
	}
	return nil
}

func (db *DB) SetChannelEnabled(ctx context.Context, userID, id int, enabled bool) error {
	tag, err := db.Pool.Exec(ctx, `
		UPDATE channel_subscriptions SET enabled = $3, updated_at = NOW()
		WHERE id = $1 AND user_id = $2`, id, userID, enabled)
	if err != nil {
		return fmt.Errorf("set channel enabled: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// DeleteChannelSubscription unfollows a channel. Its inbox items go with it
// via the cascade, so re-following re-imports the feed's current window.
func (db *DB) DeleteChannelSubscription(ctx context.Context, userID, id int) error {
	tag, err := db.Pool.Exec(ctx,
		`DELETE FROM channel_subscriptions WHERE id = $1 AND user_id = $2`, id, userID)
	if err != nil {
		return fmt.Errorf("delete channel subscription: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// SetChannelPolled records a successful poll: it clears the last error and
// the count of missed feeds.
func (db *DB) SetChannelPolled(ctx context.Context, id int) error {
	_, err := db.Pool.Exec(ctx, `
		UPDATE channel_subscriptions
		SET last_polled_at = NOW(), last_success_at = NOW(), last_error = NULL,
			feed_misses = 0, updated_at = NOW()
		WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("set channel polled: %w", err)
	}
	return nil
}

// SetChannelError records a failed poll. feedNotFound says the feed answered
// 404 on every attempt of this cycle, which counts towards feed_misses; any
// other failure (no response, a 5xx, a database error) says nothing about
// whether the channel exists and leaves the count where it is.
func (db *DB) SetChannelError(ctx context.Context, id int, message string, feedNotFound bool) error {
	_, err := db.Pool.Exec(ctx, `
		UPDATE channel_subscriptions
		SET last_error = $2, last_polled_at = NOW(), updated_at = NOW(),
			feed_misses = feed_misses + CASE WHEN $3 THEN 1 ELSE 0 END
		WHERE id = $1`, id, message, feedNotFound)
	if err != nil {
		return fmt.Errorf("set channel error: %w", err)
	}
	return nil
}

// InsertInboxItem writes one item and reports whether it was new, filling
// item.ID on a fresh insert. A conflict on (user_id, youtube_id) is the dedup
// working, not an error.
func (db *DB) InsertInboxItem(ctx context.Context, item *InboxItem) (bool, error) {
	err := db.Pool.QueryRow(ctx, `
		INSERT INTO inbox_items (subscription_id, user_id, youtube_id, title, published_at)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (user_id, youtube_id) DO NOTHING
		RETURNING id`,
		item.SubscriptionID, item.UserID, item.YouTubeID, item.Title, item.PublishedAt).Scan(&item.ID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("insert inbox item: %w", err)
	}
	return true, nil
}

const inboxItemColumns = `i.id, i.subscription_id, i.user_id, i.youtube_id, i.title, ` +
	`i.published_at, i.state, i.created_at, i.updated_at, s.title`

func scanInboxItem(row rowScanner) (*InboxItem, error) {
	var i InboxItem
	err := row.Scan(&i.ID, &i.SubscriptionID, &i.UserID, &i.YouTubeID, &i.Title,
		&i.PublishedAt, &i.State, &i.CreatedAt, &i.UpdatedAt, &i.ChannelTitle)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &i, nil
}

// ListInboxItems returns one user's items in one state, newest first, plus the
// total for that state. subscriptionID narrows to one channel; 0 means all.
func (db *DB) ListInboxItems(ctx context.Context, userID int, state string, subscriptionID, limit, offset int) ([]InboxItem, int, error) {
	if state == "" {
		state = InboxStateNew
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}

	where := `i.user_id = $1 AND i.state = $2`
	args := []any{userID, state}
	if subscriptionID > 0 {
		where += ` AND i.subscription_id = $3`
		args = append(args, subscriptionID)
	}

	var total int
	err := db.Pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM inbox_items i WHERE `+where, args...).Scan(&total)
	if err != nil {
		return nil, 0, fmt.Errorf("count inbox items: %w", err)
	}

	args = append(args, limit, offset)
	rows, err := db.Pool.Query(ctx, fmt.Sprintf(`
		SELECT `+inboxItemColumns+`
		FROM inbox_items i
		JOIN channel_subscriptions s ON s.id = i.subscription_id
		WHERE `+where+`
		ORDER BY i.published_at DESC NULLS LAST, i.id DESC
		LIMIT $%d OFFSET $%d`, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list inbox items: %w", err)
	}
	defer rows.Close()

	var items []InboxItem
	for rows.Next() {
		item, err := scanInboxItem(rows)
		if err != nil {
			return nil, 0, fmt.Errorf("scan inbox item: %w", err)
		}
		items = append(items, *item)
	}
	return items, total, rows.Err()
}

func (db *DB) GetInboxItem(ctx context.Context, userID, id int) (*InboxItem, error) {
	return scanInboxItem(db.Pool.QueryRow(ctx, `
		SELECT `+inboxItemColumns+`
		FROM inbox_items i
		JOIN channel_subscriptions s ON s.id = i.subscription_id
		WHERE i.id = $1 AND i.user_id = $2`, id, userID))
}

// ListUnprobedInboxItems returns items still listed as new that have not been
// through the Shorts probe, oldest first, capped at limit.
//
// Two kinds of row land here. Rows inserted before the probe existed (commit
// 09e10ed, 2026-08-23 14:45) were never probed at all — six Shorts from a 12:02
// poll were still listed as new when this was written. Rows whose probe failed
// were let through on purpose, because losing a real video to a flaky probe is
// worse than one dismissal, and without this query that decision would never be
// revisited.
func (db *DB) ListUnprobedInboxItems(ctx context.Context, limit int) ([]InboxItem, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := db.Pool.Query(ctx, `
		SELECT `+inboxItemColumns+`
		FROM inbox_items i
		JOIN channel_subscriptions s ON s.id = i.subscription_id
		WHERE i.state = $1 AND i.shorts_checked_at IS NULL
		ORDER BY i.id
		LIMIT $2`, InboxStateNew, limit)
	if err != nil {
		return nil, fmt.Errorf("list unprobed inbox items: %w", err)
	}
	defer rows.Close()

	var items []InboxItem
	for rows.Next() {
		item, err := scanInboxItem(rows)
		if err != nil {
			return nil, fmt.Errorf("scan inbox item: %w", err)
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

// MarkInboxItemProbed records a conclusive Shorts probe. A failed probe leaves
// the column NULL, so the next pass retries it rather than recording the
// fail-open answer as fact.
func (db *DB) MarkInboxItemProbed(ctx context.Context, id int) error {
	_, err := db.Pool.Exec(ctx,
		`UPDATE inbox_items SET shorts_checked_at = NOW() WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("mark inbox item probed: %w", err)
	}
	return nil
}

func (db *DB) SetInboxItemState(ctx context.Context, userID, id int, state string) error {
	tag, err := db.Pool.Exec(ctx, `
		UPDATE inbox_items SET state = $3, updated_at = NOW()
		WHERE id = $1 AND user_id = $2`, id, userID, state)
	if err != nil {
		return fmt.Errorf("set inbox item state: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// LatestYouTubeIDForChannel returns the newest video one user's library holds
// from a channel, by the channel's name. The name is all a video row carries
// of its channel, so one of its videos is the way to the channel itself.
func (db *DB) LatestYouTubeIDForChannel(ctx context.Context, userID int, channel string) (string, error) {
	var id string
	err := db.Pool.QueryRow(ctx, `
		SELECT youtube_id FROM videos
		WHERE user_id = $1 AND source = 'youtube' AND channel = $2 AND youtube_id IS NOT NULL
		ORDER BY created_at DESC LIMIT 1`, userID, channel).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("latest video for channel: %w", err)
	}
	return id, nil
}

// ChannelMissingArt is one library channel without a cached avatar, with a
// sample video to resolve it through.
type ChannelMissingArt struct {
	UserID    int
	Channel   string
	YouTubeID string
}

// ListChannelsMissingArt returns YouTube library channels that have no avatar
// from any source — no subscription artwork and no fresh channel_art row. A
// failed resolution (thumbnail_url NULL) is retried only after the cool-down.
func (db *DB) ListChannelsMissingArt(ctx context.Context, limit int) ([]ChannelMissingArt, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := db.Pool.Query(ctx, `
		SELECT v.user_id, v.channel,
			(array_agg(v.youtube_id ORDER BY v.created_at DESC))[1]
		FROM videos v
		LEFT JOIN channel_subscriptions cs
			ON cs.user_id = v.user_id AND cs.title = v.channel AND cs.thumbnail_url IS NOT NULL
		LEFT JOIN channel_art ca ON ca.user_id = v.user_id AND ca.channel = v.channel
		WHERE v.source = 'youtube' AND v.channel <> '' AND v.youtube_id IS NOT NULL
			AND cs.id IS NULL
			AND (ca.channel IS NULL
				OR (ca.thumbnail_url IS NULL AND ca.fetched_at < NOW() - INTERVAL '7 days'))
		GROUP BY v.user_id, v.channel
		ORDER BY COUNT(*) DESC
		LIMIT $1`, limit)
	if err != nil {
		return nil, fmt.Errorf("list channels missing art: %w", err)
	}
	defer rows.Close()

	var missing []ChannelMissingArt
	for rows.Next() {
		var m ChannelMissingArt
		if err := rows.Scan(&m.UserID, &m.Channel, &m.YouTubeID); err != nil {
			return nil, fmt.Errorf("scan channel missing art: %w", err)
		}
		missing = append(missing, m)
	}
	return missing, rows.Err()
}

// UpsertChannelArt records a resolution attempt. An empty thumbnail stores
// NULL — the negative cache the cool-down in ListChannelsMissingArt reads.
func (db *DB) UpsertChannelArt(ctx context.Context, userID int, channel, thumbnailURL string) error {
	_, err := db.Pool.Exec(ctx, `
		INSERT INTO channel_art (user_id, channel, thumbnail_url, fetched_at)
		VALUES ($1, $2, NULLIF($3, ''), NOW())
		ON CONFLICT (user_id, channel) DO UPDATE SET
			thumbnail_url = EXCLUDED.thumbnail_url,
			fetched_at    = NOW()`, userID, channel, thumbnailURL)
	if err != nil {
		return fmt.Errorf("upsert channel art: %w", err)
	}
	return nil
}

// DismissAllInbox dismisses every new item of one user and returns how many.
func (db *DB) DismissAllInbox(ctx context.Context, userID int) (int, error) {
	tag, err := db.Pool.Exec(ctx, `
		UPDATE inbox_items SET state = 'dismissed', updated_at = NOW()
		WHERE user_id = $1 AND state = 'new'`, userID)
	if err != nil {
		return 0, fmt.Errorf("dismiss all inbox items: %w", err)
	}
	return int(tag.RowsAffected()), nil
}
