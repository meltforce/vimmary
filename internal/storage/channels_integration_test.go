package storage_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/meltforce/vimmary/internal/storage"
)

func TestChannelSubscriptionLifecycle(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	channelID := "UCtest_lifecycle_0000000"
	t.Cleanup(func() {
		_, _ = store.Pool.Exec(ctx,
			`DELETE FROM channel_subscriptions WHERE user_id = 1 AND channel_id = $1`, channelID)
	})

	sub, err := store.UpsertChannelSubscription(ctx, 1, channelID, "First Title", "https://img")
	if err != nil {
		t.Fatalf("UpsertChannelSubscription: %v", err)
	}
	if !sub.Enabled || sub.Title != "First Title" || sub.ThumbnailURL != "https://img" {
		t.Errorf("subscription = %+v", sub)
	}

	// Disable, then re-follow: the upsert revives and refreshes it.
	if err := store.SetChannelEnabled(ctx, 1, sub.ID, false); err != nil {
		t.Fatalf("SetChannelEnabled: %v", err)
	}
	revived, err := store.UpsertChannelSubscription(ctx, 1, channelID, "New Title", "")
	if err != nil {
		t.Fatalf("re-upsert: %v", err)
	}
	if revived.ID != sub.ID {
		t.Errorf("re-following created row %d, want the original %d", revived.ID, sub.ID)
	}
	if !revived.Enabled || revived.Title != "New Title" {
		t.Errorf("revived = %+v, want re-enabled with the fresh title", revived)
	}

	// Foreign-user access answers ErrNotFound.
	if _, err := store.GetChannelSubscription(ctx, 2, sub.ID); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("foreign-user get err = %v, want ErrNotFound", err)
	}
	if err := store.SetChannelEnabled(ctx, 2, sub.ID, true); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("foreign-user enable err = %v, want ErrNotFound", err)
	}
	if err := store.DeleteChannelSubscription(ctx, 2, sub.ID); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("foreign-user delete err = %v, want ErrNotFound", err)
	}

	// Error bookkeeping round trip.
	if err := store.SetChannelError(ctx, sub.ID, "status 404", true); err != nil {
		t.Fatalf("SetChannelError: %v", err)
	}
	got, _ := store.GetChannelSubscription(ctx, 1, sub.ID)
	if got.LastError != "status 404" || got.LastPolledAt == nil {
		t.Errorf("after error: %+v", got)
	}
	if err := store.SetChannelPolled(ctx, sub.ID); err != nil {
		t.Fatalf("SetChannelPolled: %v", err)
	}
	got, _ = store.GetChannelSubscription(ctx, 1, sub.ID)
	if got.LastError != "" {
		t.Errorf("last_error = %q, want it cleared", got.LastError)
	}
}

// feed_misses counts only the cycles that ended in 404, survives a failure of
// another kind, and goes back to zero with the first successful poll, which
// is also the only thing that moves last_success_at.
func TestChannelFeedMisses(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	channelID := "UCtest_feedmisses_000000"
	t.Cleanup(func() {
		_, _ = store.Pool.Exec(ctx,
			`DELETE FROM channel_subscriptions WHERE user_id = 1 AND channel_id = $1`, channelID)
	})
	sub, err := store.UpsertChannelSubscription(ctx, 1, channelID, "Misses", "")
	if err != nil {
		t.Fatalf("UpsertChannelSubscription: %v", err)
	}
	if sub.FeedMisses != 0 || sub.LastSuccessAt != nil {
		t.Fatalf("fresh subscription = %d misses, last success %v", sub.FeedMisses, sub.LastSuccessAt)
	}

	get := func() *storage.ChannelSubscription {
		t.Helper()
		got, err := store.GetChannelSubscription(ctx, 1, sub.ID)
		if err != nil {
			t.Fatalf("GetChannelSubscription: %v", err)
		}
		return got
	}

	for range 2 {
		if err := store.SetChannelError(ctx, sub.ID, "channel feed returned status 404", true); err != nil {
			t.Fatalf("SetChannelError: %v", err)
		}
	}
	if err := store.SetChannelError(ctx, sub.ID, "channel feed returned status 503", false); err != nil {
		t.Fatalf("SetChannelError: %v", err)
	}
	got := get()
	if got.FeedMisses != 2 {
		t.Errorf("feed_misses = %d, want 2: two 404 cycles, and the 503 neither counts nor resets", got.FeedMisses)
	}
	if got.LastSuccessAt != nil {
		t.Errorf("last_success_at = %v after failures only, want none", got.LastSuccessAt)
	}
	if got.LastPolledAt == nil {
		t.Error("last_polled_at should move on a failed poll")
	}

	if err := store.SetChannelPolled(ctx, sub.ID); err != nil {
		t.Fatalf("SetChannelPolled: %v", err)
	}
	got = get()
	if got.FeedMisses != 0 || got.LastSuccessAt == nil {
		t.Errorf("after a successful poll: %d misses, last success %v", got.FeedMisses, got.LastSuccessAt)
	}
	success := *got.LastSuccessAt

	if err := store.SetChannelError(ctx, sub.ID, "channel feed returned status 404", true); err != nil {
		t.Fatalf("SetChannelError: %v", err)
	}
	got = get()
	if got.FeedMisses != 1 || got.LastSuccessAt == nil || !got.LastSuccessAt.Equal(success) {
		t.Errorf("after one more miss: %d misses, last success %v (was %v)", got.FeedMisses, got.LastSuccessAt, success)
	}

	// The list carries the same columns, and the channel's library rows by name.
	video := &storage.Video{
		ID: uuid.New(), UserID: 1, YouTubeID: "feedmiss_" + uuid.NewString()[:8],
		Channel: "Misses", DetailLevel: "medium", Status: "completed",
	}
	if err := store.InsertVideo(ctx, video); err != nil {
		t.Fatalf("InsertVideo: %v", err)
	}
	t.Cleanup(func() { _ = store.DeleteVideo(ctx, 1, video.ID) })
	subs, err := store.ListChannelSubscriptions(ctx, 1)
	if err != nil {
		t.Fatalf("ListChannelSubscriptions: %v", err)
	}
	found := false
	for _, s := range subs {
		if s.ID != sub.ID {
			continue
		}
		found = true
		if s.FeedMisses != 1 || s.LastSuccessAt == nil || s.LibraryCount != 1 {
			t.Errorf("listed = %d misses, last success %v, %d in library", s.FeedMisses, s.LastSuccessAt, s.LibraryCount)
		}
	}
	if !found {
		t.Error("the subscription is missing from the list")
	}
}

func TestInboxItemsLifecycle(t *testing.T) {
	store := setupTestDB(t)
	ctx := context.Background()
	channelID := "UCtest_inbox_00000000000"
	// A user of its own: DismissAllInbox is user-wide, and the service
	// package's poll tests put inbox items under user 1 in the same database
	// while this runs.
	uid, err := store.GetOrCreateUser(ctx, "inbox-"+uuid.NewString()[:8]+"@example.com", "Inbox Lifecycle")
	if err != nil {
		t.Fatalf("GetOrCreateUser: %v", err)
	}
	t.Cleanup(func() {
		_, _ = store.Pool.Exec(ctx,
			`DELETE FROM channel_subscriptions WHERE user_id = $1 AND channel_id = $2`, uid, channelID)
	})

	sub, err := store.UpsertChannelSubscription(ctx, uid, channelID, "Inbox Channel", "")
	if err != nil {
		t.Fatalf("UpsertChannelSubscription: %v", err)
	}

	older := time.Date(2026, 8, 19, 8, 0, 0, 0, time.UTC)
	newer := older.Add(2 * time.Hour)
	first := &storage.InboxItem{SubscriptionID: sub.ID, UserID: uid, YouTubeID: "inbtest_1", Title: "Older", PublishedAt: &older}
	second := &storage.InboxItem{SubscriptionID: sub.ID, UserID: uid, YouTubeID: "inbtest_2", Title: "Newer", PublishedAt: &newer}

	for _, item := range []*storage.InboxItem{first, second} {
		fresh, err := store.InsertInboxItem(ctx, item)
		if err != nil {
			t.Fatalf("InsertInboxItem: %v", err)
		}
		if !fresh {
			t.Fatalf("insert of %s reported not fresh", item.YouTubeID)
		}
	}

	// The conflict is the dedup: same video again reports not fresh.
	fresh, err := store.InsertInboxItem(ctx, first)
	if err != nil {
		t.Fatalf("duplicate InsertInboxItem: %v", err)
	}
	if fresh {
		t.Error("duplicate insert reported fresh, want the conflict to swallow it")
	}

	items, total, err := store.ListInboxItems(ctx, uid, "", sub.ID, 0, 0)
	if err != nil {
		t.Fatalf("ListInboxItems: %v", err)
	}
	if total != 2 || len(items) != 2 {
		t.Fatalf("list = %d/%d, want 2/2", len(items), total)
	}
	if items[0].YouTubeID != "inbtest_2" {
		t.Errorf("first item = %s, want the newest", items[0].YouTubeID)
	}
	if items[0].ChannelTitle != "Inbox Channel" {
		t.Errorf("channel title = %q", items[0].ChannelTitle)
	}

	// State transition removes the item from the new list.
	if err := store.SetInboxItemState(ctx, uid, items[0].ID, storage.InboxStateQueued); err != nil {
		t.Fatalf("SetInboxItemState: %v", err)
	}
	if err := store.SetInboxItemState(ctx, 1, items[1].ID, storage.InboxStateQueued); !errors.Is(err, storage.ErrNotFound) {
		t.Errorf("foreign-user state change err = %v, want ErrNotFound", err)
	}
	_, total, _ = store.ListInboxItems(ctx, uid, "", sub.ID, 0, 0)
	if total != 1 {
		t.Errorf("new list holds %d, want 1 after queuing one", total)
	}

	// DismissAll reports how many it touched and leaves queued rows alone.
	dismissed, err := store.DismissAllInbox(ctx, uid)
	if err != nil {
		t.Fatalf("DismissAllInbox: %v", err)
	}
	if dismissed != 1 {
		t.Errorf("dismissed = %d, want 1", dismissed)
	}

	// The new-count join on the subscription list.
	subs, err := store.ListChannelSubscriptions(ctx, uid)
	if err != nil {
		t.Fatalf("ListChannelSubscriptions: %v", err)
	}
	for _, s := range subs {
		if s.ID == sub.ID && s.NewCount != 0 {
			t.Errorf("new_count = %d, want 0 after triage", s.NewCount)
		}
	}

	// Unfollow cascades the items away.
	if err := store.DeleteChannelSubscription(ctx, uid, sub.ID); err != nil {
		t.Fatalf("DeleteChannelSubscription: %v", err)
	}
	var remaining int
	if err := store.Pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM inbox_items WHERE subscription_id = $1`, sub.ID).Scan(&remaining); err != nil {
		t.Fatalf("count remaining: %v", err)
	}
	if remaining != 0 {
		t.Errorf("%d inbox items survived the unfollow, want 0", remaining)
	}
}
