package host

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"

	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/assembly"
	"kami/harness/clock"
	"kami/harness/failure"
	"kami/harness/memory"
	sessionformat "kami/harness/session"
	"kami/harness/skills"
	"kami/harness/tools"
	"kami/internal/proactive"
)

// reflectionPresetID is the composition of the nightly look back. It is no choice for a chat.
const reflectionPresetID = "kami-reflection"

const reflectionSkill = "self-reflection"

const (
	reflectionTimeout = 10 * time.Minute
	reflectionSteps   = 24
	reflectionPause   = 20 * time.Hour // at least, between two of them
	reflectionBack    = 7 * 24 * time.Hour

	reflectedOwner   = 1_500 // characters of one message
	reflectedAnswer  = 500
	reflectedChats   = 80_000 // characters of all chats
	reflectedNotes   = 30_000
	reflectedLessons = 40
)

//go:embed reflection_prompt.md
var reflectionPrompt string

//go:embed skills/self-reflection
var reflectionFiles embed.FS

// seedReflection gives Kami the skill for looking back at its work. It follows updates until
// the owner changes or deletes it.
func seedReflection(home string) error {
	bundle, err := fs.Sub(reflectionFiles, "skills/"+reflectionSkill)
	if err != nil {
		return err
	}
	return seedSkillFolder(bundle, filepath.Join(home, "skills", reflectionSkill), filepath.Join(home, ".self-reflection-version"))
}

func reflectionPresetDefinition() agentpreset.Definition {
	names, none, noSources, withContext := []string{"session_search"}, []string{}, []agentpreset.SourceRef{}, false
	return agentpreset.Definition{
		ID: reflectionPresetID, Name: "Look back",
		Persona:        agentpreset.PersonaSpec{Prefix: reflectionPrompt, Complete: true, IncludeRuntimeContext: &withContext},
		Tools:          agentpreset.Selection{AllowNames: &names},
		Skills:         agentpreset.Selection{AllowNames: &none},
		RuntimeSources: agentpreset.Selection{AllowSources: &noSources},
	}
}

// reflection looks back at the owner's chats once a night and suggests lessons. It sees the
// work from outside, with nothing at hand but the chats, the notes and its one tool.
type reflection struct {
	ctx     context.Context // It ends with the Host.
	b       *backgroundService
	lessons *lessons
	skills  *skills.Registry
	busy    atomic.Bool
	running sync.WaitGroup
}

// start looks back if it is time and the owner wrote something since. Nothing waits for it.
func (r *reflection) start() {
	if r == nil || r.ctx.Err() != nil || !r.busy.CompareAndSwap(false, true) {
		return
	}
	release := clock.Hold()
	r.running.Go(func() {
		defer release()
		defer r.busy.Store(false)
		ctx, cancel := context.WithTimeout(r.ctx, reflectionTimeout)
		defer cancel()
		if err := r.look(ctx); err != nil && r.ctx.Err() == nil {
			slog.Warn("look back at the chats", "error", err)
			failure.Report(ctx, err, "looking back at the chats")
		}
	})
}

// wait returns when it has ended, after the context has.
func (r *reflection) wait() { r.running.Wait() }

func (r *reflection) look(ctx context.Context) error {
	now := clock.Now()
	last, err := r.lessons.store.LookedAt()
	if err != nil {
		return err
	}
	if now.Sub(last) < reflectionPause {
		return nil
	}
	known, err := r.lessons.store.List()
	if err != nil {
		return err
	}
	waiting := 0
	for _, lesson := range known {
		if lesson.State == proactive.LessonWaiting {
			waiting++
		}
	}
	if waiting >= lessonsWaiting {
		return nil // They read what was said since once they have answered.
	}
	since := now.Add(-reflectionBack)
	if last.After(since) {
		since = last
	}
	said, err := r.said(ctx, since)
	if err != nil {
		return err
	}
	if said == "" {
		return nil
	}
	text, err := r.material(ctx, now, since, said, known)
	if err != nil {
		return err
	}
	if err := r.run(ctx, text); err != nil {
		return err
	}
	slog.Info("reflection.done", "since", since)
	return r.lessons.store.Looked(now)
}

func (r *reflection) run(ctx context.Context, text string) error {
	b, main := r.b, r.b.service.Snapshot().MainSessionID
	factory, identity, folder, err := b.aside(reflectionPresetID, "reflection", b.native.WorkspaceForSession(main), reflectionSteps)
	if err != nil {
		return err
	}
	factory.ResolveTurnModel = func(context.Context) (agent.TurnModel, error) { return b.models.backgroundRoute(main) }
	factory.LocalToolSource = func(context.Context, string) ([]agent.Tool, error) {
		own := []agent.Tool{proposeLesson{lessons: r.lessons, chat: func() string { return main }}}
		if folder != nil {
			own = append(own, readOnlyMemory{tools.NativeMemory{Folder: folder}})
		}
		return own, nil
	}
	live, err := factory.ActivateWithSessionOptions(ctx, identity, assembly.NativeSessionOptions{Meta: &assembly.NativeSessionMeta{ParentSession: &main}})
	if err != nil {
		return err
	}
	defer func() { _ = live.Close() }()
	message, _ := json.Marshal(map[string]any{
		"id": uuid.NewString(), "role": "user", "source": map[string]string{"kind": "reflection"},
		"content": []map[string]string{{"type": "text", "text": text}},
	})
	if _, err := live.Agent.AcceptMessage(ctx, message); err != nil {
		return err
	}
	_, _, err = live.Agent.RunNext(ctx)
	return err
}

// said gives what was said in the owner's chats, with the number of each message of theirs.
// It is empty if they wrote nothing. If there is too much, the latest stays.
func (r *reflection) said(ctx context.Context, since time.Time) (string, error) {
	type chat struct {
		text string
		at   int64
	}
	var chats []chat
	for cursor := ""; ; {
		page, err := r.b.native.List(ctx, cursor, 100)
		if err != nil {
			return "", err
		}
		for _, header := range page.Sessions {
			if !readableHostSession(header) {
				continue
			}
			events, err := r.lessons.chat(ctx, header.ID)
			if err != nil {
				if ctx.Err() != nil {
					return "", ctx.Err()
				}
				slog.Warn("read a chat to look back at", "chat", header.ID, "error", err)
				continue
			}
			if lines, at := saidIn(events, since.UnixMilli()); at > 0 {
				chats = append(chats, chat{fmt.Sprintf("<chat id=%q title=%q>\n%s\n</chat>", header.ID, r.lessons.name(header.ID), lines), at})
			}
		}
		if page.NextCursor == "" || page.NextCursor == cursor {
			break
		}
		cursor = page.NextCursor
	}
	slices.SortFunc(chats, func(a, b chat) int { return int(b.at - a.at) })
	var out []string
	room := reflectedChats
	for _, c := range chats {
		if room -= len([]rune(c.text)); room < 0 && len(out) > 0 {
			out = append(out, "(More chats were left out. session_search has them.)")
			break
		}
		out = append(out, c.text)
	}
	return strings.Join(out, "\n\n"), nil
}

// saidIn gives the messages since a time, and when the owner wrote last. That is 0 if they
// did not.
func saidIn(events []sessionformat.Event, since int64) (text string, last int64) {
	var lines []string
	for _, event := range events {
		if event.Time < since {
			continue
		}
		if words, ok := wordsOfOwner(event); ok && strings.TrimSpace(words.text) != "" {
			last = max(last, event.Time)
			lines = append(lines, fmt.Sprintf("[%d] %s User: %s", event.Seq, time.UnixMilli(event.Time).UTC().Format("2006-01-02 15:04"), cut(words.text, reflectedOwner)))
		} else if event.Type == "assistant/message" {
			if said := visibleText(event); said != "" {
				lines = append(lines, "Kami: "+cut(said, reflectedAnswer))
			}
		}
	}
	room, from := reflectedChats/2, len(lines)
	for from > 0 && room > 0 {
		from--
		room -= len([]rune(lines[from]))
	}
	return strings.Join(lines[from:], "\n"), last
}

func (r *reflection) material(ctx context.Context, now, since time.Time, said string, known []proactive.Lesson) (string, error) {
	var out strings.Builder
	section := func(name, text string) {
		if strings.TrimSpace(text) != "" {
			fmt.Fprintf(&out, "<%s>\n%s\n</%s>\n\n", name, strings.TrimSpace(text), name)
		}
	}
	section("method", r.method(ctx))
	notes, err := r.lessons.folder.Notes()
	if err != nil {
		return "", err
	}
	section("rules_and_ways_of_working", r.guides(notes))
	section("suggested_before", suggestedBefore(known))
	feedback, err := r.b.feedbackSince(ctx, since)
	if err != nil {
		return "", err
	}
	if len(feedback) > 0 {
		data, _ := json.Marshal(feedback)
		section("feedback", "What the user said with the buttons under messages of Kami: stop, poor or good.\n"+string(data))
	}
	section("said_since", said)
	fmt.Fprintf(&out, "It is %s UTC. Look back at what was said since %s.", now.UTC().Format("Monday, 2 January 2006, 15:04"), since.UTC().Format("2 January, 15:04"))
	return out.String(), nil
}

// method is the skill as the owner has it. If they deleted it, the one that Kami came with.
func (r *reflection) method(ctx context.Context) string {
	if found, ok, err := r.skills.Find(ctx, skills.Lookup{}, reflectionSkill); err == nil && ok {
		if loaded, ok, err := found.Load(ctx); err == nil && ok && strings.TrimSpace(loaded.Value.Content) != "" {
			return loaded.Value.Content
		}
	}
	text, _ := reflectionFiles.ReadFile("skills/" + reflectionSkill + "/SKILL.md")
	return string(text)
}

// guides are the notes that a lesson can change, in full while there is room.
func (r *reflection) guides(notes []memory.Note) string {
	var out strings.Builder
	room := reflectedNotes
	for _, note := range notes {
		if !r.lessons.guides(note) {
			continue
		}
		text := note.Text()
		if room -= len([]rune(text)); room < 0 {
			text = "(read it with memory)"
		}
		fmt.Fprintf(&out, "<note path=%q>\n%s\n</note>\n", note.Path, text)
	}
	return out.String()
}

func suggestedBefore(known []proactive.Lesson) string {
	var out strings.Builder
	for _, lesson := range known[max(0, len(known)-reflectedLessons):] {
		at := lesson.At
		if lesson.EndedAt > 0 {
			at = lesson.EndedAt
		}
		fmt.Fprintf(&out, "- %s since %s: %s. %s\n", lesson.State, time.UnixMilli(at).UTC().Format("2006-01-02 15:04"), lesson.Title, cut(strings.Join(strings.Fields(lesson.Text), " "), 300))
	}
	if out.Len() == 0 {
		return ""
	}
	return "For each one that was kept, see whether it has helped since. Do not suggest the refused and undone ones again.\n" + out.String()
}
