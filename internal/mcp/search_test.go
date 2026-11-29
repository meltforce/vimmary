package mcp

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// search_videos answers as it always did unless passages are asked for;
// with them each result carries its passages and the answer the term's
// statistics.
func TestSearchVideos_PassagesOnRequest(t *testing.T) {
	h, store := newTestHandlers(t)
	id := rowWithMediumSummary(t, store)
	ctx := WithUserID(context.Background(), 1)
	// A word of its own, so other tests' rows in the shared database do not match.
	word := "zyx" + strings.ReplaceAll(uuid.NewString()[:8], "-", "")
	if _, err := store.Pool.Exec(ctx, `UPDATE videos SET transcript = $2 WHERE id = $1`, id, "they said "+word+" once"); err != nil {
		t.Fatal(err)
	}

	res, err := h.searchVideos(ctx, call(map[string]any{"query": word}))
	if err != nil {
		t.Fatal(err)
	}
	body, isErr := text(t, res)
	if isErr {
		t.Fatalf("search_videos answered an error: %s", body)
	}
	var plain struct {
		Count   int               `json:"count"`
		Results []json.RawMessage `json:"results"`
	}
	if err := json.Unmarshal([]byte(body), &plain); err != nil {
		t.Fatal(err)
	}
	if plain.Count != 1 || len(plain.Results) != 1 {
		t.Fatalf("plain search: %s", body)
	}
	if strings.Contains(string(plain.Results[0]), `"passages"`) || strings.Contains(body, `"term"`) {
		t.Errorf("a search without passages carries them: %s", body)
	}
	for _, field := range []string{`"id"`, `"title"`, `"summary"`, `"score"`, `"match_type":"keyword"`} {
		if !strings.Contains(string(plain.Results[0]), field) {
			t.Errorf("result lost %s: %s", field, plain.Results[0])
		}
	}

	res, _ = h.searchVideos(ctx, call(map[string]any{"query": word, "passages": float64(3)}))
	body, isErr = text(t, res)
	if isErr {
		t.Fatalf("with passages: %s", body)
	}
	var detailed struct {
		Results []struct {
			MatchedIn    string `json:"matched_in"`
			PassageCount int    `json:"passage_count"`
			Passages     []struct {
				Kind  string `json:"kind"`
				Text  string `json:"text"`
				Exact bool   `json:"exact"`
			} `json:"passages"`
		} `json:"results"`
		Term struct {
			InTranscripts struct {
				Items int `json:"items"`
			} `json:"in_transcripts"`
		} `json:"term"`
		PassagesTotal int `json:"passages_total"`
	}
	if err := json.Unmarshal([]byte(body), &detailed); err != nil {
		t.Fatalf("%v\n%s", err, body)
	}
	r := detailed.Results[0]
	if r.MatchedIn != "transcript" || r.PassageCount != 1 || r.Passages[0].Kind != "transcript" || !r.Passages[0].Exact || !strings.Contains(r.Passages[0].Text, word) {
		t.Errorf("result = %+v", r)
	}
	if detailed.Term.InTranscripts.Items != 1 || detailed.PassagesTotal != 1 {
		t.Errorf("term %+v, passages total %d", detailed.Term, detailed.PassagesTotal)
	}

	res, _ = h.searchVideos(ctx, call(map[string]any{"query": word, "where": "title"}))
	if body, isErr := text(t, res); !isErr || !strings.Contains(body, "invalid query parameter") {
		t.Errorf("unknown where: error=%v body=%s", isErr, body)
	}
}

// list_recent takes the read state and the added window, and refuses values
// it does not know.
func TestListRecent_ReadAndAdded(t *testing.T) {
	h, store := newTestHandlers(t)
	id := rowWithMediumSummary(t, store)
	ctx := WithUserID(context.Background(), 1)
	var youtubeID string
	if err := store.Pool.QueryRow(ctx, `SELECT youtube_id FROM videos WHERE id = $1`, id).Scan(&youtubeID); err != nil {
		t.Fatal(err)
	}

	total := func(args map[string]any) int {
		t.Helper()
		args["youtube_id"] = youtubeID
		res, err := h.listRecent(ctx, call(args))
		if err != nil {
			t.Fatal(err)
		}
		body, isErr := text(t, res)
		if isErr {
			t.Fatalf("list_recent(%v): %s", args, body)
		}
		var got struct {
			Total int `json:"total"`
		}
		if err := json.Unmarshal([]byte(body), &got); err != nil {
			t.Fatal(err)
		}
		return got.Total
	}

	if total(map[string]any{}) != 1 || total(map[string]any{"read": "unread"}) != 1 || total(map[string]any{"read": "read"}) != 0 {
		t.Error("a fresh row is listed as unread and not as read")
	}
	if err := store.MarkVideoRead(ctx, 1, id); err != nil {
		t.Fatal(err)
	}
	if total(map[string]any{"read": "unread"}) != 0 || total(map[string]any{"read": "read"}) != 1 {
		t.Error("an opened row is listed as read and not as unread")
	}
	if total(map[string]any{"added": "week"}) != 1 || total(map[string]any{"to": "2020-01-01"}) != 0 {
		t.Error("the added window does not bound the list")
	}

	for _, bad := range []map[string]any{{"read": "seen"}, {"added": "decade"}, {"from": "yesterday"}} {
		res, _ := h.listRecent(ctx, call(bad))
		if body, isErr := text(t, res); !isErr || !strings.Contains(body, "invalid query parameter") {
			t.Errorf("%v: error=%v body=%s", bad, isErr, body)
		}
	}
}
