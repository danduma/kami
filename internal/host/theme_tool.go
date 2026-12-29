package host

import (
	"bytes"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"

	"kami/harness/agent"
	"kami/harness/agentpreset"
	"kami/harness/content"
	"kami/internal/agentfs"
	"kami/internal/themes"
	"kami/internal/topics"
)

const themeSkill = "chat-themes"

//go:embed skills/chat-themes
var themeSkillFiles embed.FS

// seedThemeSkill tells Kami how to make themes. It follows updates until the owner changes it.
func seedThemeSkill(home string) error {
	bundle, err := fs.Sub(themeSkillFiles, "skills/"+themeSkill)
	if err != nil {
		return err
	}
	return seedSkillFolder(bundle, filepath.Join(home, "skills", themeSkill), filepath.Join(home, ".chat-themes-version"))
}

// themeTool gives chats their look. It cannot delete a theme: only the owner can, in the app.
type themeTool struct {
	store     *themes.Store
	topics    *topics.Service
	chat      string
	workspace string
	// attached loads a picture of the chat by its ID.
	attached func(context.Context, string) (content.ImageInput, error)
}

func themeTools(tool themeTool, selection agentpreset.Selection) []agent.Tool {
	if tool.store == nil || !selection.Allows("chat_theme", agentpreset.BuiltinToolSource("chat_theme")) {
		return nil
	}
	return []agent.Tool{tool}
}

type themeArgs struct {
	Action      string `json:"action"`
	Theme       string `json:"theme"`
	Topic       string `json:"topic"`
	Name        string `json:"name"`
	Picture     string `json:"picture"`
	DarkPicture string `json:"dark_picture"`
	Fit         string `json:"fit"`
	Color       string `json:"color"`
	Replace     string `json:"replace"`
}

var themeActions = []string{"list", "use", "save"}

func (themeTool) Spec() agent.ToolSpec {
	text := func(description string) map[string]string {
		return map[string]string{"type": "string", "description": description}
	}
	parameters, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"action"}, "properties": map[string]any{
		"action":       map[string]any{"type": "string", "enum": themeActions},
		"theme":        text("use: a theme from list, or standard for no theme. Leave it out to give the chat only a color."),
		"topic":        text("use: slug of a topic, for its chat and those of its chats that have no theme of their own. Without it, this chat."),
		"color":        text("Like #2b93a0. use: instead of the color of the theme. save: leave it out for the main color of the picture."),
		"name":         text("save: a short name in the user's language."),
		"picture":      text("save: path of a JPEG, PNG or WebP file, or the ID of a picture in this chat (sha256:...)."),
		"dark_picture": text("save: the same for the dark look. Without it the picture is dimmed there."),
		"fit":          map[string]any{"type": "string", "enum": []string{themes.Cover, themes.Tile}, "description": "save: cover fills the chat, tile repeats lines on a transparent ground."},
		"replace":      text("save: one of the user's own themes, to put this in its place."),
	}})
	return agent.ToolSpec{Name: "chat_theme", Description: "Change how a chat looks to the user: its background and the color of the bubbles. Change it only when they ask. Load the skill chat-themes before you make a new theme. The user can also choose themes, add a photo and delete their own themes under Chat theme in the menu of a chat.", Parameters: parameters}
}

func (themeTool) decode(raw json.RawMessage) (themeArgs, error) {
	var args themeArgs
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&args); err != nil {
		return args, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return args, errors.New("chat_theme needs one argument object")
	}
	switch {
	case !slices.Contains(themeActions, args.Action):
		return args, fmt.Errorf("chat_theme action must be one of %s", strings.Join(themeActions, ", "))
	case args.Action == "use" && args.Theme == "" && args.Color == "":
		return args, errors.New("chat_theme use needs theme or color")
	case args.Action == "save" && (strings.TrimSpace(args.Name) == "" || args.Picture == ""):
		return args, errors.New("chat_theme save needs name and picture")
	}
	return args, nil
}

func (t themeTool) Validate(raw json.RawMessage) error { _, err := t.decode(raw); return err }

func (t themeTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	args, err := t.decode(raw)
	if err != nil {
		return "", err
	}
	switch args.Action {
	case "use":
		return t.use(args)
	case "save":
		return t.save(ctx, args)
	}
	return t.list()
}

func (t themeTool) list() (string, error) {
	type row struct {
		Theme string `json:"theme"`
		Name  string `json:"name"`
		Color string `json:"color"`
		Fit   string `json:"fit"`
		Own   bool   `json:"own,omitempty"`
	}
	view, err := t.store.View()
	if err != nil {
		return "", err
	}
	_, problems, err := t.store.List()
	if err != nil {
		return "", err
	}
	out := struct {
		Themes   []row          `json:"themes"`
		ThisChat *themes.Choice `json:"thisChat,omitempty"`
		Topic    *themes.Choice `json:"fromItsTopic,omitempty"`
		Folder   string         `json:"folderOfOwnThemes"`
		Problems []string       `json:"problems,omitempty"`
	}{Folder: t.store.Folder()}
	for _, theme := range view.Themes {
		out.Themes = append(out.Themes, row{theme.Slug, theme.Name, theme.Color, theme.Fit, theme.Own})
	}
	if choice, ok := view.Chats[t.chat]; ok {
		out.ThisChat = &choice
	} else if topic, ok := t.topicOfChat(); ok {
		if choice, ok := view.Chats[topic.SessionID]; ok {
			out.Topic = &choice
		}
	}
	for _, problem := range problems {
		out.Problems = append(out.Problems, problem.Error())
	}
	data, err := json.Marshal(out)
	return string(data), err
}

func (t themeTool) topicOfChat() (topics.Topic, bool) {
	if t.topics == nil {
		return topics.Topic{}, false
	}
	slug, err := t.topics.ChatTopic(t.chat)
	if err != nil || slug == "" {
		return topics.Topic{}, false
	}
	topic, err := t.topics.Get(slug)
	return topic, err == nil
}

func (t themeTool) use(args themeArgs) (string, error) {
	chat, where := t.chat, "This chat"
	if args.Topic != "" {
		if t.topics == nil {
			return "", errors.New("topics are not available")
		}
		topic, err := t.topics.Find(args.Topic)
		if err != nil {
			return "", err
		}
		chat, where = topic.SessionID, "The topic "+topic.Title
	}
	if err := t.store.Choose(chat, themes.Choice{Theme: args.Theme, Color: args.Color}); err != nil {
		return "", err
	}
	if args.Theme == themes.Standard {
		return where + " has the standard look now. The user sees it at once.", nil
	}
	return where + " has its new look now. The user sees it at once.", nil
}

func (t themeTool) save(ctx context.Context, args themeArgs) (string, error) {
	draft := themes.Draft{Name: args.Name, Color: args.Color, Fit: args.Fit, Replace: args.Replace}
	var err error
	if draft.Picture, err = t.picture(ctx, args.Picture); err != nil {
		return "", err
	}
	if args.DarkPicture != "" {
		if draft.Dark, err = t.picture(ctx, args.DarkPicture); err != nil {
			return "", err
		}
	}
	theme, err := t.store.Save(draft)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("Saved the theme %s with the color %s. No chat has it yet, unless it replaced one: call use with theme %s.", theme.Slug, theme.Color, theme.Slug), nil
}

const maxThemeSource = 20 << 20

func (t themeTool) picture(ctx context.Context, from string) ([]byte, error) {
	if strings.HasPrefix(from, "sha256:") {
		if t.attached == nil {
			return nil, errors.New("pictures of the chat are not available; give the path of a file")
		}
		image, err := t.attached(ctx, from)
		return image.Data, err
	}
	read, err := agentfs.ContainerView{DefaultWorkdir: t.workspace}.ReadFile(from, maxThemeSource)
	if err != nil {
		return nil, err
	}
	if read.Truncated {
		return nil, errors.New("the picture is over 20 MB")
	}
	return read.Content, nil
}
