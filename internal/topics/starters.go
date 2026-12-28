package topics

import (
	"embed"
	"fmt"
	"os"
	"path"
	"strings"

	"gopkg.in/yaml.v3"
)

//go:embed starters/*.md
var starterFiles embed.FS

// Starter is a topic that is offered with scheduled tasks. The owner chooses which to turn on.
type Starter struct {
	Slug        string          `json:"-" yaml:"-"`
	Title       string          `json:"title" yaml:"title"`
	Description string          `json:"description" yaml:"description"`
	Tasks       []SuggestedTask `json:"suggestedTasks" yaml:"tasks"`
	Advice      string          `json:"advice" yaml:"-"`
}

// SuggestedTask has the times as an RRULE part; DTSTART needs the owner's time zone.
type SuggestedTask struct {
	Title        string `json:"title" yaml:"title"`
	When         string `json:"when" yaml:"when"`
	Repeat       string `json:"repeat,omitempty" yaml:"repeat"`
	At           string `json:"at,omitempty" yaml:"at"`
	AskFirst     bool   `json:"ask_first" yaml:"ask_first"`
	Instructions string `json:"instructions" yaml:"instructions"`
}

// Starters lists the topics that come with suggested tasks.
func Starters() ([]Starter, error) {
	entries, err := starterFiles.ReadDir("starters")
	if err != nil {
		return nil, err
	}
	var starters []Starter
	for _, entry := range entries {
		data, err := starterFiles.ReadFile(path.Join("starters", entry.Name()))
		if err != nil {
			return nil, err
		}
		front, text, ok := strings.Cut(strings.TrimPrefix(string(data), "---\n"), "\n---\n")
		starter := Starter{Slug: strings.TrimSuffix(entry.Name(), ".md"), Advice: strings.TrimSpace(text)}
		if !ok {
			return nil, fmt.Errorf("starter %s has no front matter", entry.Name())
		}
		if err := yaml.Unmarshal([]byte(front), &starter); err != nil {
			return nil, fmt.Errorf("starter %s: %w", entry.Name(), err)
		}
		starters = append(starters, starter)
	}
	return starters, nil
}

// StarterFor finds a starter by its file name or title.
func StarterFor(name string) (Starter, error) {
	starters, err := Starters()
	if err != nil {
		return Starter{}, err
	}
	for _, starter := range starters {
		if starter.Slug == slugOf(name) || strings.EqualFold(starter.Title, strings.TrimSpace(name)) {
			return starter, nil
		}
	}
	return Starter{}, fmt.Errorf("topic starter %q: %w", name, os.ErrNotExist)
}
