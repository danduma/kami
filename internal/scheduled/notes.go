// Package scheduled keeps the owner's scheduled tasks. Each is a note in the memory
// folder, which is the truth. The Host keeps only what a run leaves behind.
package scheduled

import (
	"cmp"
	"os"
	"strings"

	"github.com/google/uuid"
	"kami/harness/memory"
	"kami/harness/schedule"
	"kami/internal/topics"
)

const (
	keyID       = "x-id"
	keyWhen     = "x-when"
	keySchedule = "x-schedule"
	keyChat     = "x-chat"
	keyAskFirst = "x-ask-first"

	OnSchedule = "schedule"
	OnNews     = "news"

	Active = "active"
	Paused = "paused"
	Done   = "done"

	// MainChat stands where a task names its topic, for the tasks of the main chat, such
	// as a morning message. No topic gets this slug.
	MainChat = topics.MainChat
)

// Task is work that Kami does at set times, or when something new comes in.
type Task struct {
	Note string `json:"note"` // the path of its note, which names it
	// ID is in the note and stays through every move and change. A task that is made later
	// has another one, also with the same name.
	ID    string `json:"id"`
	Topic string `json:"topic"`
	Slug  string `json:"-"`
	Title string `json:"title"`
	When  string `json:"when"`
	Times string `json:"schedule,omitempty"`
	// Chat is where it runs if that is not the chat of its topic: another chat's id,
	// schedule.NewOnce or schedule.NewEach.
	Chat         string `json:"chat,omitempty"`
	Instructions string `json:"instructions"`
	State        string `json:"state"`
	// AskFirst has every change that cannot be undone wait for the owner's button, also
	// where a connection allows changes without asking.
	AskFirst bool `json:"askFirst"`
	// NextRun has the clock of the place that the times are for.
	NextRun string `json:"nextRun,omitempty"`
	// Problem says why the task does not run although it should.
	Problem string  `json:"problem,omitempty"`
	Last    *Result `json:"lastResult,omitempty"`
}

// place reads a note's path. Those of the main chat are in me/scheduled.
func place(name string) (topic, slug string, ok bool) {
	if name, ok := strings.CutPrefix(name, schedule.MainNotes); ok {
		return MainChat, strings.TrimSuffix(name, ".md"), name != "" && !strings.Contains(name, "/")
	}
	parts := strings.Split(name, "/")
	if len(parts) != 4 || parts[0] != "topics" || parts[2] != memory.ScheduledFolder {
		return "", "", false
	}
	return parts[1], strings.TrimSuffix(parts[3], ".md"), true
}

// folderOf is where the notes of a topic's tasks are.
func folderOf(topic string) string {
	if topic == MainChat {
		return strings.TrimSuffix(schedule.MainNotes, "/")
	}
	return "topics/" + topic + "/" + memory.ScheduledFolder
}

// provisionalID is for a note that somebody wrote without an id, until the next comparison
// gives it one.
func provisionalID(path string) string {
	return uuid.NewSHA1(uuid.NameSpaceOID, []byte("kami-task/"+path)).String()
}

// bodyOf has the title as its heading, so that a heading of the instructions is not taken
// for it.
func bodyOf(title, instructions string) string { return "# " + title + "\n\n" + instructions }

func taskOf(note memory.Note) (Task, bool) {
	topic, slug, ok := place(note.Path)
	if !ok {
		return Task{}, false
	}
	task := Task{Note: note.Path, ID: note.Key(keyID), Topic: topic, Slug: slug, Title: note.Title, When: note.Key(keyWhen), Times: note.Key(keySchedule),
		Chat: note.Key(keyChat), Instructions: cmp.Or(note.Text(), note.Description, note.Title), State: Paused,
		AskFirst: strings.EqualFold(note.Key(keyAskFirst), "true")}
	switch note.State {
	case "", Active:
		task.State = Active
	case Done:
		task.State = Done
	}
	switch {
	case note.Broken:
		task.Problem = "The front matter of its note cannot be read."
	case task.When == OnSchedule && task.Times == "":
		task.Problem = "Its note does not say at what times: x-schedule is missing."
	case task.When != OnSchedule && task.When != OnNews:
		task.Problem = "Its note does not say when: x-when must be schedule or news."
	}
	return task, true
}

// read lists what the notes say. It is not complete if some of the folder cannot be read.
func (t *Tasks) read() (tasks []Task, places map[string]topics.Topic, complete bool, err error) {
	notes, err := t.folder.Notes()
	if notes == nil && err != nil {
		return nil, nil, false, err
	}
	complete = err == nil
	all, err := t.topics.List(true)
	if err != nil && len(all) == 0 {
		return nil, nil, false, err
	}
	places = map[string]topics.Topic{}
	for _, topic := range all {
		places[topic.Slug] = topic
	}
	if t.Main != nil {
		places[MainChat] = t.mainChat()
	}
	for _, note := range notes {
		task, ok := taskOf(note)
		if !ok {
			continue
		}
		if _, known := places[task.Topic]; !known && task.Problem == "" {
			task.Problem = "Its topic has no note that can be read."
		} else if task.Topic == MainChat && places[MainChat].SessionID == "" && task.Chat == "" && task.Problem == "" {
			task.Problem = "The main chat has not started yet."
		}
		tasks = append(tasks, task)
	}
	return tasks, places, complete, nil
}

func (t *Tasks) mainChat() topics.Topic {
	return topics.Topic{Slug: MainChat, Title: "Main chat", SessionID: t.Main()}
}

// home is the topic that a task is in, or the main chat.
func (t *Tasks) home(slug string) (topics.Topic, error) {
	if slug == MainChat {
		if t.Main == nil {
			return topics.Topic{}, os.ErrNotExist
		}
		return t.mainChat(), nil
	}
	return t.topics.Get(slug)
}

// chatIn is what a note in this topic says about a chat: nothing, if it is the topic's own.
func chatIn(topic topics.Topic, chat string) string {
	if chat == topic.SessionID {
		return ""
	}
	return chat
}

// placeOf gives the topic whose folder a task of this chat belongs in, and what its note
// says about the chat.
func (t *Tasks) placeOf(chat string) (topic topics.Topic, xChat string, err error) {
	slug, err := t.topics.ChatTopic(chat)
	if err != nil {
		return topics.Topic{}, "", err
	}
	if topic, err = t.home(cmp.Or(slug, MainChat)); err != nil {
		return topics.Topic{}, "", err
	}
	return topic, chatIn(topic, chat), nil
}
