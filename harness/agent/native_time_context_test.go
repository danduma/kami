package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"kami/harness/session"
)

func timeContextEvents(t *testing.T, events []sessionformat.Event) []sessionformat.Event {
	t.Helper()
	var found []sessionformat.Event
	for _, event := range events {
		if event.Type != "user/message" {
			continue
		}
		var data struct {
			Source struct {
				Kind     string `json:"kind"`
				Form     string `json:"form"`
				Sections []struct {
					Name string `json:"name"`
					Text string `json:"text"`
				} `json:"sections"`
			} `json:"source"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		}
		if err := json.Unmarshal(event.Data, &data); err != nil {
			t.Fatal(err)
		}
		if data.Source.Kind != "time-context" {
			continue
		}
		if data.Source.Form != "snapshot" || len(data.Source.Sections) != 1 ||
			data.Source.Sections[0].Name != "time-context" || len(data.Content) != 1 ||
			data.Content[0].Type != "text" || data.Content[0].Text != data.Source.Sections[0].Text {
			t.Fatalf("invalid durable time snapshot: %s", event.Data)
		}
		found = append(found, event)
	}
	return found
}

func TestNativeTimeContextIsDurableAndRefreshesByInterval(t *testing.T) {
	header := sessionformat.Header{Type: "session", Version: 4, ID: "clock", CreatedAt: 1, CWD: "/workspace"}
	journal := &nativeTestJournal{}
	live, err := sessionformat.NewLiveSession(header, journal)
	if err != nil {
		t.Fatal(err)
	}
	model := &nativeInstructionModel{}
	loop, err := NewNativeLoop(live, model, "provider", "model", "system", nil, 3, 3)
	if err != nil {
		t.Fatal(err)
	}
	if err := loop.EnableTimeContext("UTC", 10*time.Minute); err != nil {
		t.Fatal(err)
	}
	if _, err := loop.RunTextTurn(context.Background(), "remind me later"); err != nil {
		t.Fatal(err)
	}
	first := timeContextEvents(t, live.DurableEvents())
	if len(first) != 1 || !strings.Contains(string(first[0].Data), "[UTC]") ||
		!strings.Contains(string(first[0].Data), "Browser time zone for this request: unavailable") {
		t.Fatalf("first time context = %#v", first)
	}
	foundInModel := false
	for _, message := range model.observed[0] {
		foundInModel = foundInModel || strings.Contains(message.Content, "Time sampled while preparing turn 1, step 1:")
	}
	if !foundInModel {
		t.Fatal("the model did not receive the durable time snapshot")
	}
	if _, err := loop.RunTextTurn(context.Background(), "same clock window"); err != nil {
		t.Fatal(err)
	}
	if count := len(timeContextEvents(t, live.DurableEvents())); count != 1 {
		t.Fatalf("ten-minute refresh appended %d snapshots", count)
	}
	secondJournal := &nativeTestJournal{events: append([]sessionformat.Event(nil), live.DurableEvents()...)}
	restored, err := sessionformat.RestoreLiveSession(sessionformat.PhysicalArtifact{Header: header, Events: live.DurableEvents()}, secondJournal)
	if err != nil {
		t.Fatal(err)
	}
	resumeModel := &nativeInstructionModel{}
	resume, err := NewNativeLoop(restored, resumeModel, "provider", "model", "system", nil, 3, 3)
	if err != nil {
		t.Fatal(err)
	}
	if err := resume.EnableTimeContext("UTC", 10*time.Minute); err != nil {
		t.Fatal(err)
	}
	if _, err := resume.RunTextTurn(context.Background(), "after cold resume"); err != nil {
		t.Fatal(err)
	}
	if count := len(timeContextEvents(t, restored.DurableEvents())); count != 1 {
		t.Fatalf("cold resume forgot the last clock sample: %d", count)
	}
	if err := resume.EnableTimeContext("UTC", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := resume.RunTextTurn(context.Background(), "refresh now"); err != nil {
		t.Fatal(err)
	}
	if count := len(timeContextEvents(t, restored.DurableEvents())); count != 2 {
		t.Fatalf("zero refresh did not inject again: %d", count)
	}
	if err := sessionformat.ValidateV4Relationships(restored.DurableEvents()); err != nil {
		t.Fatalf("time context broke v4 relationships: %v", err)
	}
	if path := os.Getenv("SERVERAGENTS_V4_TIME_CONTEXT_EXPORT_PATH"); path != "" {
		if err := os.WriteFile(path, nativeTestJournalJSONL(t, header, secondJournal), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestExternalTimeSampleUsesInboxAndKeepsNormalRefresh(t *testing.T) {
	journal := &nativeTestJournal{}
	live, err := sessionformat.NewLiveSession(sessionformat.Header{Type: "session", Version: 4, ID: "external-clock", CreatedAt: 1, CWD: "/workspace"}, journal)
	if err != nil {
		t.Fatal(err)
	}
	defer live.Close()
	model := &nativeInstructionModel{}
	loop, err := NewNativeLoop(live, model, "provider", "model", "system", nil, 3, 3)
	if err != nil {
		t.Fatal(err)
	}
	if err := loop.EnableTimeContext("UTC", 10*time.Minute); err != nil {
		t.Fatal(err)
	}
	for _, label := range []string{"first", "second"} {
		before := live.Position()
		message, err := loop.SampleTimeContext()
		if err != nil {
			t.Fatal(err)
		}
		if live.Position() != before {
			t.Fatal("sampling wrote to the journal")
		}
		if _, err := loop.InjectMessage(t.Context(), message); err != nil {
			t.Fatal(err)
		}
		if _, err := loop.AcceptText(t.Context(), label); err != nil {
			t.Fatal(err)
		}
		if ran, _, err := loop.RunNext(t.Context()); err != nil || !ran {
			t.Fatalf("run: %v %v", ran, err)
		}
	}
	clocks := timeContextEvents(t, live.DurableEvents())
	if len(clocks) != 2 || !strings.Contains(string(clocks[0].Data), "preparing turn 1, step 1") || !strings.Contains(string(clocks[1].Data), "preparing turn 2, step 1") {
		t.Fatalf("external per-turn clocks: %+v", clocks)
	}
	// An ordinary immediate third turn continues to obey the existing interval.
	if _, err := loop.RunTextTurn(t.Context(), "normal refresh rule"); err != nil {
		t.Fatal(err)
	}
	if clocks := timeContextEvents(t, live.DurableEvents()); len(clocks) != 2 {
		t.Fatalf("normal refresh rule changed: %d clocks", len(clocks))
	}
	if err := sessionformat.ValidateV4Relationships(live.DurableEvents()); err != nil {
		t.Fatal(err)
	}
}

func TestNativeTimeContextTimestampAndDuration(t *testing.T) {
	clock := &nativeTimeContext{zone: "Asia/Shanghai", location: time.FixedZone("Asia/Shanghai", 8*3600)}
	stamp := nativeTimeTimestamp(time.Date(2026, 10, 12, 1, 2, 3, 0, time.UTC), clock)
	if stamp != "2026-10-12T09:02:03+08:00[Asia/Shanghai]" {
		t.Fatalf("timestamp = %q", stamp)
	}
	if got := nativeTimeDuration(25*time.Hour + 2*time.Minute + 3*time.Second); got != "1d 1h 2m 3s" {
		t.Fatalf("elapsed = %q", got)
	}
}

func TestNativeTimeContextUsesRequestZoneAndDetectsMixedZones(t *testing.T) {
	for _, check := range []struct {
		name   string
		zones  []string
		wanted string
		stamp  string
	}{
		{name: "resolved", zones: []string{"Asia/Shanghai"}, wanted: "Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.", stamp: "+08:00[Asia/Shanghai]"},
		{name: "mixed", zones: []string{"Asia/Shanghai", "America/New_York"}, wanted: `Browser time zone for this request: mixed ["America/New_York","Asia/Shanghai"]. Ask the user to clarify otherwise-unqualified dates and times.`, stamp: "[UTC]"},
	} {
		t.Run(check.name, func(t *testing.T) {
			header := sessionformat.Header{Type: "session", Version: 4, ID: "clock-zone", CreatedAt: 1}
			journal := &nativeTestJournal{}
			live, err := sessionformat.NewLiveSession(header, journal)
			if err != nil {
				t.Fatal(err)
			}
			loop, err := NewNativeLoop(live, &nativeInstructionModel{}, "provider", "model", "system", nil, 3, 3)
			if err != nil {
				t.Fatal(err)
			}
			if err := loop.EnableTimeContext("UTC", 10*time.Minute); err != nil {
				t.Fatal(err)
			}
			for index, zone := range check.zones {
				message, err := json.Marshal(map[string]any{
					"id": "message-" + zone, "role": "user", "source": map[string]any{"kind": "user", "rpcId": "request-" + zone, "clientTimeZone": zone},
					"content": []any{map[string]any{"type": "text", "text": "time request"}},
				})
				if err != nil {
					t.Fatal(err)
				}
				if index == 0 {
					_, err = loop.AcceptMessage(context.Background(), message)
				} else {
					_, err = loop.SteerMessage(context.Background(), message)
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			if _, _, err := loop.RunNext(context.Background()); err != nil {
				t.Fatal(err)
			}
			events := timeContextEvents(t, live.DurableEvents())
			var snapshot struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			}
			if len(events) != 1 {
				t.Fatalf("time context = %#v", events)
			}
			if err := json.Unmarshal(events[0].Data, &snapshot); err != nil {
				t.Fatal(err)
			}
			if len(snapshot.Content) != 1 || !strings.Contains(snapshot.Content[0].Text, check.wanted) || !strings.Contains(snapshot.Content[0].Text, check.stamp) {
				t.Fatalf("time context = %#v", snapshot)
			}
			if err := sessionformat.ValidateV4Relationships(live.DurableEvents()); err != nil {
				t.Fatal(err)
			}
			if path := os.Getenv("SERVERAGENTS_V4_TIME_ZONE_EXPORT_PATH"); path != "" && check.name == "resolved" {
				if err := os.WriteFile(path, nativeTestJournalJSONL(t, header, journal), 0o600); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

// A reminder or a duty has no message of an app, and still speaks in the owner's time.
func TestNativeTimeContextFollowsTheOwner(t *testing.T) {
	owner, now := "Asia/Shanghai", time.Date(2031, 3, 10, 13, 56, 0, 0, time.UTC)
	clock := &nativeTimeContext{zone: "UTC", location: time.UTC, owner: func() string { return owner }}
	read := func(browser map[string]struct{}) string {
		t.Helper()
		message, err := sampleNativeTimeContext(clock, now, 1, 1, "model-visible message", "1s", browser, "")
		if err != nil {
			t.Fatal(err)
		}
		return string(message)
	}
	if text := read(nil); !strings.Contains(text, "2031-03-10T21:56:00+08:00[Asia/Shanghai]") || !strings.Contains(text, "give the user every time in it") || strings.Contains(text, "unavailable") {
		t.Fatalf("time context = %s", text)
	}
	owner = "Europe/Madrid" // They travelled.
	if text := read(nil); !strings.Contains(text, "14:56:00+01:00[Europe/Madrid]") {
		t.Fatalf("time context = %s", text)
	}
	if text := read(map[string]struct{}{"Asia/Tokyo": {}}); !strings.Contains(text, "22:56:00+09:00[Asia/Tokyo]") {
		t.Fatalf("the zone of the message goes first: %s", text)
	}
	owner = ""
	if text := read(nil); !strings.Contains(text, "[UTC]") || !strings.Contains(text, "unavailable") {
		t.Fatalf("time context = %s", text)
	}
}

// The apps look different, so a move from the computer to the phone cannot wait for the next look at the clock.
func TestTheModelLearnsWhichAppTheOwnerUses(t *testing.T) {
	live, err := sessionformat.NewLiveSession(sessionformat.Header{Type: "session", Version: 4, ID: "apps", CreatedAt: 1, CWD: "/workspace"}, &nativeTestJournal{})
	if err != nil {
		t.Fatal(err)
	}
	loop, err := NewNativeLoop(live, &nativeInstructionModel{}, "provider", "model", "system", nil, 3, 3)
	if err != nil {
		t.Fatal(err)
	}
	if err := loop.EnableTimeContext("UTC", 10*time.Minute); err != nil {
		t.Fatal(err)
	}
	for index, step := range []struct {
		app   string
		notes int
		says  string
	}{{"computer", 1, "Kami's app for Mac and Windows"}, {"computer", 1, ""}, {"phone", 2, "Kami's phone app"}} {
		raw, _ := json.Marshal(map[string]any{"id": fmt.Sprint("m", index), "role": "user", "source": map[string]any{"kind": "user", "rpcId": fmt.Sprint("m", index), "clientApp": step.app},
			"content": []any{map[string]any{"type": "text", "text": "hello"}}})
		if _, err := loop.AcceptMessage(context.Background(), raw); err != nil {
			t.Fatal(err)
		}
		if _, _, err := loop.RunNext(context.Background()); err != nil {
			t.Fatal(err)
		}
		notes := timeContextEvents(t, live.DurableEvents())
		if len(notes) != step.notes || !strings.Contains(string(notes[len(notes)-1].Data), step.says) {
			t.Fatalf("after a message from %s: %d notes, the last %s", step.app, len(notes), notes[len(notes)-1].Data)
		}
	}
}
